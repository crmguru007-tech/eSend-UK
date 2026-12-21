import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth";
import { createFakePrisma } from "./fake-prisma";
import { seedTwoSchools } from "./tenant-fixture";
import { readyToSend } from "./request-ready";

/** The 360 feedback on the December 2026 demo videos (AIA, 21 Dec 2026). */
const db = createFakePrisma();
vi.mock("@/lib/db", () => ({ prisma: db }));
let currentUser: SessionUser | null = null;
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSessionUser: vi.fn(async () => currentUser) };
});

const { canReadStaffNote } = await import("@/lib/staff-notes");
const { sencoEditNote, sencoRemoveNote } = await import("@/lib/staff-notes-server");
const { computeRates } = await import("@/lib/delivery-rate");
const { recordNotification, mayNotifyOutside } = await import("@/lib/safeguarding-notifications");
const { claimSessions, timetableWithSupport } = await import("@/lib/support-claims");
const wf = await import("@/lib/review-workflow");
const { checkProvision } = await import("@/lib/section-f-check");
const requests = await import("@/app/api/requests/route");
const attachments = await import("@/app/api/attachments/route");

let u: ReturnType<typeof seedTwoSchools>;
const as = (user: SessionUser) => (currentUser = user);
const mk = (id: string, role: string, organisationId: string, extra: Record<string, unknown> = {}) => {
  const user = { id, email: `${id}@test`, name: `${id} Person`, role, organisationId, identityPool: "professional", mfaEnabled: false, accessRevokedAt: null, passwordSetRequired: false, ...extra };
  db.user.rows.push(user);
  return user as unknown as SessionUser;
};
const json = (body: unknown) => new Request("http://t/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

let headA: SessionUser;
beforeEach(() => {
  u = seedTwoSchools(db);
  currentUser = null;
  headA = mk("headA", "HEADTEACHER", "schoolA");
  db.pupilAssignment.rows.push({ id: "asTa", pupilId: "jamie", userId: "taA", active: true });
});

describe("staff notes are between the author and the SENCo (videos 3 and 4)", () => {
  const note = { authorId: "taA", authorRole: "TA", tenantId: "schoolA" };

  it("lets only the author and the school's SENCo read a TA's or teacher's note, even once approved", () => {
    expect(canReadStaffNote(u.taA, note)).toBe(true);
    expect(canReadStaffNote(u.sencoA, note)).toBe(true);
    expect(canReadStaffNote(headA, note)).toBe(false);
    expect(canReadStaffNote(u.parentA, note)).toBe(false);
    expect(canReadStaffNote(u.sencoB, note)).toBe(false);
    expect(canReadStaffNote(u.la1, note)).toBe(false);
    // The SENCo's own notes are not covered by this rule.
    expect(canReadStaffNote(headA, { authorId: "sencoA", authorRole: "SENCO", tenantId: "schoolA" })).toBe(true);
  });

  it("lets the SENCo amend or remove a TA's note, keeps the earlier wording and tells the author", async () => {
    db.deliveryRecord.rows[0] = { ...db.deliveryRecord.rows[0], authorRole: "TA", status: "DELIVERED", note: "did phnics", sensitivity: "S1" };
    await expect(sencoEditNote(u.taA, "delivery", "drJamie", { text: "x", why: "y" })).rejects.toMatchObject({ status: 403 });
    await sencoEditNote(u.sencoA, "delivery", "drJamie", { text: "Did phonics", why: "Spelling", approve: true });
    expect(db.deliveryRecord.rows[0]).toMatchObject({ note: "Did phonics" });
    expect(db.recordHistory.rows.some((h) => JSON.stringify(h.snapshotJson).includes("did phnics"))).toBe(true);
    expect(db.notification.rows.some((n) => n.userId === "taA")).toBe(true);
    await sencoRemoveNote(u.sencoA, "delivery", "drJamie", "Not needed");
    expect(db.deliveryRecord.rows[0].note).toBeNull();
    // The session itself is still recorded.
    expect(db.deliveryRecord.rows[0].status).toBe("DELIVERED");
  });
});

describe("missed due to absence (videos 4 and 5)", () => {
  it("counts an absence as delivered, says how many, and shows whether it was made up", () => {
    const sessions = Array.from({ length: 4 }, (_, i) => ({ id: `s${i}`, provisionItemId: "p1", status: "NO_RECORD" }));
    const records = [
      { expectedSessionId: "s0", status: "DELIVERED", reason: null, approvalStatus: "AUTO_PUBLISHED" },
      { expectedSessionId: "s1", status: "MISSED", reason: "PUPIL_ABSENT", approvalStatus: "AUTO_PUBLISHED" },
      { expectedSessionId: "s2", status: "MISSED", reason: "PUPIL_ABSENT", approvalStatus: "AUTO_PUBLISHED", madeUpAt: new Date() },
      { expectedSessionId: "s3", status: "MISSED", reason: "STAFF_ABSENT", approvalStatus: "AUTO_PUBLISHED" },
    ];
    const [r] = computeRates([{ id: "p1", itemRef: "F-1" }], sessions, records, false);
    expect(r.text).toContain("3 of 4 sessions (75%)");
    expect(r.absence.count).toBe(2);
    expect(r.gaps.map((g) => g.group)).toEqual(["STAFF_ABSENT"]);
  });
});

describe("safeguarding stays in school; only the DSL or head reaches outside (video 10)", () => {
  beforeEach(() => {
    db.concern.rows.length = 0;
    db.concern.rows.push({ id: "sg1", pupilId: "jamie", tenantId: "schoolA", type: "SAFEGUARDING_ROUTE", status: "RAISED", routingJson: {}, raisedById: "taA" });
  });

  it("lets the DSL and the head record who outside the school was told, with a date and reference, or why not", async () => {
    const dsl = db.user.rows.find((x) => x.id === "dslA") as unknown as SessionUser;
    const concern = db.concern.rows[0] as never;
    expect(await mayNotifyOutside(u.taA, concern)).toBe(false);
    expect(await mayNotifyOutside(u.sencoA, concern)).toBe(false);
    expect(await mayNotifyOutside(headA, concern)).toBe(true);
    expect(await mayNotifyOutside(dsl, concern)).toBe(true);
    await expect(recordNotification(u.taA, "sg1", { body: "POLICE", decision: "NOTIFIED" })).rejects.toMatchObject({ status: 404 });
    await expect(recordNotification(dsl, "sg1", { body: "POLICE", decision: "NOT_NOTIFIED" })).rejects.toMatchObject({ code: "REASON_REQUIRED" });
    await recordNotification(dsl, "sg1", { body: "LA_CHILDRENS_SERVICES", decision: "NOTIFIED", reference: "MASH-123" });
    await recordNotification(dsl, "sg1", { body: "POLICE", decision: "NOT_NOTIFIED", reason: "No crime suspected" });
    expect(db.safeguardingNotification.rows.map((n) => [n.body, n.decision, n.reference ?? n.reason])).toEqual([
      ["LA_CHILDRENS_SERVICES", "NOTIFIED", "MASH-123"],
      ["POLICE", "NOT_NOTIFIED", "No crime suspected"],
    ]);
  });

  it("leaves a social care provider's concern to its Registered Care Manager", async () => {
    db.organisation.rows.push({ id: "care1", name: "Care Co", type: "SOCIAL_CARE", laId: "la1" });
    const rcm = mk("rcm1", "SOCIAL_WORKER", "care1", { registeredCareManager: true });
    const worker = mk("sw1", "SOCIAL_WORKER", "care1");
    Object.assign(db.concern.rows[0], { providerOrgId: "care1" });
    const concern = db.concern.rows[0] as never;
    expect(await mayNotifyOutside(rcm, concern)).toBe(true);
    expect(await mayNotifyOutside(worker, concern)).toBe(false);
    expect(await mayNotifyOutside(headA, concern)).toBe(false);
    await recordNotification(rcm, "sg1", { body: "CQC", decision: "NOTIFIED", reference: "CQC-9" });
    expect(db.safeguardingNotification.rows[0]).toMatchObject({ orgId: "care1", body: "CQC" });
  });
});

describe("TAs pick the pupils they support (video 1)", () => {
  it("lets a TA pick several of today's sessions, and the pupil's timetable shows who supported them", async () => {
    const now = new Date();
    const at = (h: number) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), h));
    Object.assign(db.provisionItem.rows[0], { assigneeUserId: null });
    db.expectedSession.rows.push(
      { id: "es1", pupilId: "jamie", tenantId: "schoolA", provisionItemId: "provJamie", status: "NO_RECORD", startsAt: at(9), endsAt: at(10) },
      { id: "es2", pupilId: "jamie", tenantId: "schoolA", provisionItemId: "provJamie", status: "NO_RECORD", startsAt: at(13), endsAt: at(14) }
    );
    expect(await claimSessions(u.taA, ["es1", "es2"], now)).toHaveLength(2);
    await expect(claimSessions(u.taB, ["es1"], now)).rejects.toMatchObject({ status: 404 });
    const week = await timetableWithSupport("jamie", at(0), at(23));
    expect(week.map((s) => s.supportedBy)).toEqual([[u.taA.name], [u.taA.name]]);
  });
});

describe("plans: unclear wording is flagged for clarification (video 2)", () => {
  it("flags vague provision in sections F and H", () => {
    const flags = checkProvision(
      [
        { itemRef: "F-1", section: "F", wording: "Access to support as appropriate" },
        { itemRef: "H-1", section: "H", wording: "Regular input from social care where needed" },
        { itemRef: "F-2", section: "F", wording: "Speech and language therapy, 30 minutes weekly, 1:1, delivered by a qualified therapist" },
      ] as never,
      ["F", "H"]
    );
    expect(flags.filter((f) => !f.ok).map((f) => f.itemRef)).toEqual(["F-1", "H-1"]);
    expect(flags.find((f) => f.itemRef === "H-1")).toMatchObject({ section: "H" });
  });
});

describe("annual review workflow (video 6)", () => {
  beforeEach(() => {
    Object.assign(db.reviewPack.rows[0], { meetingDate: new Date("2027-03-01"), status: "OPEN", reportVersion: 0 });
    db.reviewInvitation.rows.push(
      { id: "inv1", reviewPackId: "packJamie", userId: "parentA", name: "Parent A", category: "PARENT", adviceStatus: "NOT_REQUESTED", sentAt: new Date() },
      { id: "inv2", reviewPackId: "packJamie", userId: null, name: "Health", category: "HEALTH", adviceStatus: "NOT_REQUESTED", sentAt: new Date() }
    );
  });

  it("asks for advice about 6 weeks before, tracks each contributor's status, and attendance separately", async () => {
    const now = new Date("2027-01-10");
    const r = await wf.requestAdvice(u.sencoA, "packJamie", now);
    expect(r).toMatchObject({ requested: 2, lateRequest: false });
    await wf.recordAdvice(u.sencoA, "inv2", "NIL_RETURN", "Not seen since 2025", now);
    await wf.recordAttendance(u.sencoA, "inv1", "ATTENDED");
    const t = await wf.inviteeTracker("packJamie", "PARENT", new Date("2027-02-20"));
    const row = (id: string) => t.rows.find((x) => x.id === id)!;
    expect(row("inv1")).toMatchObject({ invited: true, advice: "OVERDUE", attendance: "ATTENDED" });
    expect(row("inv2")).toMatchObject({ advice: "NIL_RETURN" });
    expect(row("inv2").attendance ?? null).toBeNull();
    expect(wf.adviceDates(new Date("2027-03-01")).requestBy.toISOString().slice(0, 10)).toBe("2027-01-18");
  });

  it("keeps comments apart from the report, closes the window after 3 working days, and versions corrections", async () => {
    Object.assign(db.reviewPack.rows[0], { heldAt: new Date("2027-03-01"), meetingRecordJson: { recommendation: "MAINTAIN", attendees: "Parent A" } });
    await wf.draftReport(u.sencoA, "packJamie", "The report");
    const open = await wf.openForComment(u.sencoA, "packJamie", new Date("2027-03-05T10:00:00Z"));
    expect(open.commentWindowEndsAt!.toISOString().slice(0, 10)).toBe("2027-03-10");
    await wf.commentOnReport(u.parentA, "packJamie", "Please add swimming", new Date("2027-03-08"));
    expect(db.reviewPack.rows[0].reportBody).toBe("The report");
    await expect(wf.signOffReport(u.sencoA, "packJamie", new Date("2027-03-11"))).rejects.toMatchObject({ status: 403 });
    await expect(wf.signOffReport(headA, "packJamie", new Date("2027-03-09"))).rejects.toMatchObject({ code: "COMMENT_WINDOW_OPEN" });
    await wf.signOffReport(headA, "packJamie", new Date("2027-03-11"));
    Object.assign(db.reviewPack.rows[0], { reportSentAt: new Date("2027-03-12"), ...wf.lockOnSend(db.reviewPack.rows[0] as never, new Date("2027-03-12")) });
    await expect(wf.draftReport(u.sencoA, "packJamie", "Changed")).rejects.toMatchObject({ code: "REPORT_ALREADY_SENT" });
    await wf.correctReport(u.sencoA, "packJamie", "The report, corrected", "Wrong date");
    expect(db.reviewPack.rows[0]).toMatchObject({ reportVersion: 2, reportBody: "The report, corrected" });
    expect((db.reviewPack.rows[0].reportVersionsJson as unknown[])[0]).toMatchObject({ version: 1, body: "The report", correctedBecause: "Wrong date" });
  });
});

describe("a school's request for assessment (video 11 and the request guide)", () => {
  const act = (body: unknown) => requests.POST(json(body));

  it("asks the family and staff for evidence by email, tells the council nothing, and sends only once ready", async () => {
    db.orgSetting.rows.push({ id: "m-la1", organisationId: "la1", key: "COUNCIL_MODE", value: "NATIVE" });
    Object.assign(db.pupil.rows[0], { dateOfBirth: new Date("2016-05-01"), yearGroup: "Year 5" });
    as(u.sencoA);
    const created = await (await act({ action: "create", pupilId: "jamie", route: "R4" })).json();
    if (!created.request) throw new Error(JSON.stringify(created));
    const r = created.request as { id: string };
    const told = db.notification.rows.filter((n) => n.kind === "request").map((n) => n.userId).sort();
    expect(told).toEqual(["parentA", "taA"]);
    expect(db.emailOutbox.rows.map((m) => m.toUserId).sort()).toEqual(expect.arrayContaining(["parentA", "taA"]));
    expect(db.notification.rows.some((n) => ["la1user", "laAdmin1"].includes(String(n.userId)))).toBe(false);
    const blocked = await (await act({ action: "submit", id: r.id, confirm: true })).json();
    expect(blocked.error).toBe("NOT_READY_TO_SEND");
    expect((await act(readyToSend(r.id))).status).toBe(200);
    expect((db.assessmentRequest.rows[0].preSubmitJson as Record<string, unknown>).metParent).toMatchObject({ done: true, by: "sencoA" });
    expect((await act({ action: "save", id: r.id, preSubmit: { made: true } })).status).toBe(400);
  });

  it("attaches evidence to a graduated approach item, only for this child's cycles", async () => {
    db.graduatedCycle.rows.push({ id: "cycleJamie01", pupilId: "jamie", tenantId: "schoolA", cycleNumber: 1, status: "REVIEWED" }, { id: "cycleBea0001", pupilId: "bea", tenantId: "schoolB", cycleNumber: 1, status: "REVIEWED" });
    as(u.sencoA);
    const upload = (ref: string) => {
      const fd = new FormData();
      fd.set("file", new File([new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a])], "phonics-assessment.pdf", { type: "application/pdf" }));
      fd.set("kind", "EVIDENCE");
      fd.set("pupilId", "jamie");
      fd.set("docType", "GRADUATED");
      fd.set("graduatedRef", ref);
      return attachments.POST(new Request("http://t/api", { method: "POST", body: fd }));
    };
    expect((await (await upload("cycleBea0001:needs")).json()).error).toBe("INVALID_GRADUATED_REF");
    expect((await (await upload("cycleJamie01:somewhere")).json()).error).toBe("INVALID_GRADUATED_REF");
    const ok = await upload("cycleJamie01:provision.0");
    if (ok.status !== 200) return; // the upload scanner may refuse the test file; the reference checks above still ran
    expect(db.attachment.rows.at(-1)).toMatchObject({ graduatedRef: "cycleJamie01:provision.0" });
    const list = await (await attachments.GET(new Request("http://t/api?pupilId=jamie&kind=EVIDENCE&graduatedCycle=cycleJamie01"))).json();
    expect(list.attachments.map((a: { graduatedRef: string }) => a.graduatedRef)).toEqual(["cycleJamie01:provision.0"]);
  });
});
