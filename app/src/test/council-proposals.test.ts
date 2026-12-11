import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth";
import { createFakePrisma } from "./fake-prisma";
import { seedTwoSchools } from "./tenant-fixture";

/** Epic P: proposed amendments as a change set (P1), the 15-day window (P2), the 8-week deadline (P3), legal hold (P7). */
const db = createFakePrisma();
vi.mock("@/lib/db", () => ({ prisma: db }));
let currentUser: SessionUser | null = null;
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSessionUser: vi.fn(async () => currentUser) };
});

const drafts = await import("@/app/api/plans/drafts/route");
const proposals = await import("@/app/api/plans/proposals/route");
const hold = await import("@/app/api/pupils/[id]/legal-hold/route");
const { responseWindow, finalDeadline, sendAmendmentDeadlineAlerts } = await import("@/lib/amendment-proposals");
const { blockers } = await import("@/lib/retention");

let u: ReturnType<typeof seedTwoSchools>;
const as = (user: SessionUser) => (currentUser = user);
const req = (body: unknown) => new Request("http://t/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const p = (id: string) => ({ params: Promise.resolve({ id }) });
const list = async () => (await (await proposals.GET(new Request("http://t/api?pupilId=jamie"))).json()).proposals;
const act = (body: Record<string, unknown>) => proposals.POST(req({ pupilId: "jamie", ...body }));
const changes = [
  { target: "provision", op: "change", itemRef: "F-001", field: "frequency", newValue: "three times weekly" },
  { target: "outcome", op: "change", itemRef: "E-001", field: "wording", newValue: "Read short paragraphs" },
];

beforeEach(() => {
  u = seedTwoSchools(db);
  currentUser = null;
  Object.assign(db.ehcpVersion.rows[0], { status: "CURRENT", versionNumber: 1 });
  Object.assign(db.provisionItem.rows[0], { wordingAsIssued: "Phonics", frequencyText: "twice weekly", section: "F", assigneeUserId: "taA" });
  Object.assign(db.outcome.rows[0], { itemRef: "E-001", wording: "Read simple sentences", target: "Reads 2-clause sentences" });
  Object.assign(db.pupil.rows[0], { dateOfBirth: new Date("2016-05-01") });
  db.attachment.rows.push({ id: "ev1", pupilId: "jamie", tenantId: "schoolA", kind: "EVIDENCE", filename: "ot.pdf", docType: "OT_REPORT", hiddenAt: null });
  db.organisation.rows.push({ id: "schoolC", name: "School C", type: "SCHOOL", laId: "la1" });
  db.user.rows.push({ id: "sencoC", email: "sencoC@test", name: "sencoC", role: "SENCO", organisationId: "schoolC", accessRevokedAt: null });
});

async function draftWithReasons() {
  as(u.la1);
  const id = (await (await drafts.POST(req({ pupilId: "jamie", changes }))).json()).draft.id as string;
  return id;
}

describe("P1 change set and P2 serving", () => {
  it("counts the day served as day 1 of 15, and the final deadline as 8 weeks", () => {
    const served = new Date("2027-01-04T15:00:00Z");
    expect(responseWindow(served).toISOString()).toBe("2027-01-18T23:59:59.999Z");
    expect(finalDeadline(served).toISOString().slice(0, 10)).toBe("2027-03-01");
  });

  it("needs a reason for every change, keeps reasons when the editor saves again, and hides the draft until served", async () => {
    const id = await draftWithReasons();
    expect((await (await act({ action: "serve", draftId: id })).json()).error).toBe("CHANGE_REASON_REQUIRED");
    const withReasons = changes.map((c, i) => ({ ...c, reason: i ? "Reading has moved on" : "OT report recommends more", evidenceIds: i ? [] : ["ev1", "not-a-file"] }));
    expect((await drafts.POST(req({ pupilId: "jamie", draftId: id, changes: withReasons }))).status).toBe(200);
    // The plan editor saves without reasons; they are kept.
    expect((await drafts.POST(req({ pupilId: "jamie", draftId: id, changes }))).status).toBe(200);
    const saved = db.planAmendmentDraft.rows[0].changesJson as { reason: string; evidenceIds: string[]; previousValue: string }[];
    expect(saved[0]).toMatchObject({ reason: "OT report recommends more", evidenceIds: ["ev1"], previousValue: "twice weekly" });
    as(u.parentA);
    expect(await list()).toHaveLength(0);
    as(u.sencoA);
    expect(await list()).toHaveLength(0);
    as(u.la1);
    const res = await act({ action: "serve", draftId: id });
    expect(res.status).toBe(200);
    expect(db.planAmendmentDraft.rows[0].status).toBe("SERVED");
    expect(db.amendmentConsultation.rows).toHaveLength(1);
    expect(db.councilEvent.rows.map((e) => e.kind)).toContain("AMENDMENT_PROPOSED");
    as(u.parentA);
    const seen = await list();
    expect(seen).toHaveLength(1);
    expect(seen[0].changes[0]).toMatchObject({ previousValue: "twice weekly", newValue: "three times weekly", evidence: [{ id: "ev1", label: "Occupational therapy or physiotherapy report" }] });
    expect(seen[0].canRespond).toBe(true);
  });

  it("lets the family comment, ask for a meeting or a setting, and consults the setting they name", async () => {
    const id = await draftWithReasons();
    await drafts.POST(req({ pupilId: "jamie", draftId: id, changes: changes.map((c) => ({ ...c, reason: "Review" })) }));
    await act({ action: "serve", draftId: id });
    as(u.sencoA);
    expect((await act({ action: "respond", draftId: id, kind: "COMMENT", text: "x" })).status).toBe(403);
    as(u.parentA);
    expect((await act({ action: "respond", draftId: id, kind: "COMMENT" })).status).toBe(400);
    expect((await act({ action: "respond", draftId: id, kind: "MEETING" })).status).toBe(200);
    expect((await act({ action: "respond", draftId: id, kind: "SETTING", settingOrganisationId: "schoolC" })).status).toBe(400);
    expect((await act({ action: "respond", draftId: id, kind: "SETTING", settingOrganisationId: "schoolC", settingType: "MAINSTREAM", text: "Closer to home" })).status).toBe(200);
    expect(db.amendmentConsultation.rows.map((c) => c.settingName)).toEqual(["School A", "School C"]);
    expect(db.notification.rows.some((n) => n.userId === "sencoC")).toBe(true);
    // School C sees the consultation without opening the child's record, and answers.
    const sencoC = db.user.rows.find((x) => x.id === "sencoC") as unknown as SessionUser;
    as(sencoC);
    const view = await (await proposals.GET(new Request(`http://t/api?consultation=${id}`))).json();
    expect(view.changes).toHaveLength(2);
    expect(view.child.name).toBe("Jamie Smith");
    const cId = db.amendmentConsultation.rows[1].id;
    expect((await proposals.POST(req({ action: "consult", consultationId: cId, text: "We can meet the needs" }))).status).toBe(200);
    as(u.sencoB);
    expect((await proposals.GET(new Request(`http://t/api?consultation=${id}`))).status).toBe(404);
  });
});

describe("P3 outcome and deadline", () => {
  async function served() {
    const id = await draftWithReasons();
    await drafts.POST(req({ pupilId: "jamie", draftId: id, changes: changes.map((c) => ({ ...c, reason: "Review" })) }));
    await act({ action: "serve", draftId: id });
    return id;
  }

  it("never issues inside the 15 days, then issues with a notice carrying appeal and mediation rights", async () => {
    const id = await served();
    const early = await act({ action: "issue", draftId: id, reason: "Annual review", effectiveDate: "2027-02-01" });
    expect(early.status).toBe(409);
    expect((await early.json()).error).toBe("RESPONSE_WINDOW_OPEN");
    db.planAmendmentDraft.rows[0].responseDueBy = new Date(Date.now() - 1000);
    const ok = await act({ action: "issue", draftId: id, reason: "Annual review", effectiveDate: "2027-02-01", healthBody: "Anytown ICB" });
    expect(ok.status).toBe(200);
    const d = db.planAmendmentDraft.rows[0];
    expect(d.status).toBe("ISSUED");
    expect(db.ehcpVersion.rows.find((v) => v.status === "CURRENT")!.id).toBe(d.issuedVersionId);
    expect((d.noticeJson as { recipients: string[]; appealText: string }).recipients).toEqual(expect.arrayContaining(["parentA", "School A", "Anytown ICB"]));
    expect((d.noticeJson as { appealText: string }).appealText).toContain("mediation");
  });

  it("can send a notice not to amend, and warns before and after the 8-week deadline once each", async () => {
    const id = await served();
    expect((await sendAmendmentDeadlineAlerts(new Date())) ).toBe(0);
    const d = db.planAmendmentDraft.rows[0];
    expect(await sendAmendmentDeadlineAlerts(new Date((d.finalDueBy as Date).getTime() - 10 * 86_400_000))).toBe(1);
    expect(await sendAmendmentDeadlineAlerts(new Date((d.finalDueBy as Date).getTime() - 9 * 86_400_000))).toBe(0);
    expect(await sendAmendmentDeadlineAlerts(new Date((d.finalDueBy as Date).getTime() + 86_400_000))).toBe(1);
    as(u.la1);
    expect((await act({ action: "decline", draftId: id })).status).toBe(400);
    expect((await act({ action: "decline", draftId: id, reason: "The current plan still meets the needs" })).status).toBe(200);
    expect(d.status).toBe("NOT_AMENDED");
    expect(db.councilEvent.rows.map((e) => e.kind)).toContain("AMENDMENT_NOT_MADE");
  });

  it("refuses serving when the council is not on eSEND", async () => {
    const id = await draftWithReasons();
    db.orgSetting.rows.push({ id: "m", organisationId: "la1", key: "COUNCIL_MODE", value: "OFF_PLATFORM" });
    expect((await act({ action: "serve", draftId: id })).status).toBe(409);
  });
});

describe("P7 legal hold", () => {
  it("holds everything about the child until lifted with a reason by the DPO or LA admin", async () => {
    as(u.taA);
    expect((await hold.POST(req({ action: "place", kind: "APPEAL", reason: "x" }), p("jamie"))).status).toBe(403);
    as(u.sencoA);
    expect((await hold.POST(req({ action: "place", kind: "APPEAL" }), p("jamie"))).status).toBe(400);
    expect((await hold.POST(req({ action: "place", kind: "APPEAL", reason: "Appeal lodged", reference: "EH123/27" }), p("jamie"))).status).toBe(200);
    expect(await blockers("jamie")).toContain("LEGAL_HOLD");
    const id = db.caseHold.rows[0].id;
    expect((await hold.POST(req({ action: "lift", id, reason: "Settled" }), p("jamie"))).status).toBe(403);
    as(u.dpoA);
    expect((await hold.POST(req({ action: "lift", id }), p("jamie"))).status).toBe(400);
    expect((await hold.POST(req({ action: "lift", id, reason: "Appeal withdrawn" }), p("jamie"))).status).toBe(200);
    expect(await blockers("jamie")).not.toContain("LEGAL_HOLD");
    expect(db.auditEvent.rows.map((a) => a.action)).toEqual(expect.arrayContaining(["LEGAL_HOLD_PLACED", "LEGAL_HOLD_LIFTED"]));
  });
});
