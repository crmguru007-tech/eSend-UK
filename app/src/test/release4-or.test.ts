import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth";
import { createFakePrisma } from "./fake-prisma";
import { seedTwoSchools } from "./tenant-fixture";

/** Release 4, epics O (statutory review process) and R (safeguarding). */
const db = createFakePrisma();
vi.mock("@/lib/db", () => ({ prisma: db }));
let currentUser: SessionUser | null = null;
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSessionUser: vi.fn(async () => currentUser) };
});
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: vi.fn(), delete: vi.fn() }),
  headers: async () => new Headers(),
}));

const rs = await import("@/lib/review-statutory");
const sg = await import("@/lib/safeguarding-extra");
const { requirePupilAccess, requireConcernAccess } = await import("@/lib/authz");
const { withoutHiddenAddress } = await import("@/lib/pupil-address");
const { viewerFor } = await import("@/lib/sensitivity-server");
const concerns = await import("@/app/api/concerns/route");
const earlyRoute = await import("@/app/api/pupils/[id]/early-review/route");

let u: ReturnType<typeof seedTwoSchools>;
const as = (user: SessionUser) => (currentUser = user);
const json = (body: unknown, method = "POST") => new Request("http://t/api", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const p = (id: string) => ({ params: Promise.resolve({ id }) });
const DAY = 86_400_000;
const head = { id: "headA", email: "head@a.test", name: "Head A", role: "HEADTEACHER", organisationId: "schoolA", identityPool: "professional", mfaEnabled: false } as SessionUser;
const dslA = { id: "dslA", email: "dslA@t", name: "dslA", role: "TEACHER", organisationId: "schoolA", identityPool: "professional", mfaEnabled: false } as SessionUser;

beforeEach(() => {
  u = seedTwoSchools(db);
  currentUser = null;
  db.user.rows.push({ ...head, accessRevokedAt: null, passwordSetRequired: false });
  db.pupilAssignment.rows.push({ id: "asTa", pupilId: "jamie", userId: "taA", active: true });
  Object.assign(db.reviewPack.rows[0], { meetingDate: new Date(Date.now() + 30 * DAY), status: "DRAFT" });
});

describe("review invitations (O3)", () => {
  it("knows who the regulations require", () => {
    expect(rs.requiredFor("PARENT")).toEqual(["PARENT", "SETTING", "LA_SEN", "HEALTH", "SOCIAL_CARE"]);
    expect(rs.requiredFor("YOUNG_PERSON")[0]).toBe("YOUNG_PERSON");
    expect(rs.missingRequired(["PARENT", "SETTING"])).toEqual(["LA_SEN", "HEALTH", "SOCIAL_CARE"]);
  });

  it("pre-fills every required invitee and will not send while one is missing", async () => {
    await expect(rs.sendInvitations(u.sencoA, "packJamie")).rejects.toMatchObject({ code: expect.stringContaining("MISSING_REQUIRED_INVITEES") });
    const added = await rs.prefillInvitations(u.sencoA, "packJamie");
    expect(added).toBeGreaterThanOrEqual(5);
    const cats = db.reviewInvitation.rows.map((r) => r.category);
    for (const c of ["PARENT", "SETTING", "LA_SEN", "HEALTH", "SOCIAL_CARE"]) expect(cats).toContain(c);
    // Running it again adds nothing.
    expect(await rs.prefillInvitations(u.sencoA, "packJamie")).toBe(0);
    const out = await rs.sendInvitations(u.sencoA, "packJamie");
    expect(out.late).toBe(false);
    expect(out.letter).toContain("two weeks");
  });

  it("asks for a reason when invitations go out less than two weeks before the meeting", async () => {
    db.reviewPack.rows[0].meetingDate = new Date(Date.now() + 7 * DAY);
    await rs.prefillInvitations(u.sencoA, "packJamie");
    await expect(rs.sendInvitations(u.sencoA, "packJamie")).rejects.toMatchObject({ code: "LATE_INVITATION_NEEDS_REASON" });
    const out = await rs.sendInvitations(u.sencoA, "packJamie", "Meeting brought forward at the family's request");
    expect(out.late).toBe(true);
  });

  it("lets the family add someone, marked as their request, and stops other families", async () => {
    const inv = await rs.addInvitation(u.parentA, "packJamie", { category: "SETTING", name: "Grandma" });
    expect(inv.category).toBe("FAMILY_REQUESTED");
    expect(inv.requestedByFamily).toBe(true);
    await expect(rs.addInvitation(u.parentB, "packJamie", { category: "ADVISER", name: "X" })).rejects.toMatchObject({ status: 403 });
    await expect(rs.addInvitation(u.taA, "packJamie", { category: "ADVISER", name: "X" })).rejects.toMatchObject({ status: 403 });
  });

  it("tells advisers six weeks ahead, once", async () => {
    db.reviewPack.rows[0].meetingDate = new Date(Date.now() + 20 * DAY);
    await rs.addInvitation(u.sencoA, "packJamie", { category: "HEALTH", name: "Dr H" });
    expect(await rs.sendAdviserNotices()).toBe(1);
    expect(await rs.sendAdviserNotices()).toBe(0);
  });
});

describe("phase transfer deadlines (O9)", () => {
  const now = new Date(Date.UTC(2026, 9, 1));
  it("uses 15 February for most moves and 31 March for post-16", () => {
    expect(rs.phaseTransfer("Year 6", null, now)?.deadline.toISOString().slice(0, 10)).toBe("2027-02-15");
    expect(rs.phaseTransfer("Year 11", null, now)?.deadline.toISOString().slice(0, 10)).toBe("2027-03-31");
    expect(rs.phaseTransfer("Year 2", null, now)?.ifMovingSchool).toBe(true);
    expect(rs.phaseTransfer("Year 4", null, now)).toBeNull();
  });
  it("alerts the SENCo once per school year", async () => {
    db.pupil.rows[0].yearGroup = "Year 6";
    db.ehcpVersion.rows[0].status = "CURRENT";
    expect(await rs.phaseTransferAlerts(now)).toBe(1);
    expect(await rs.phaseTransferAlerts(now)).toBe(0);
  });
});

describe("early review requests (O10)", () => {
  it("lets the family ask and the council agree, which opens a review", async () => {
    db.ehcpVersion.rows[0].status = "CURRENT";
    as(u.parentA);
    const r = await earlyRoute.POST(json({ action: "request", reason: "Things changed a lot after the move" }), p("jamie"));
    expect(r.status).toBe(200);
    const req = db.earlyReviewRequest.rows[0] as { id: string };
    await expect(rs.decideEarlyReview(u.la2, req.id, true, "ok", new Date())).rejects.toMatchObject({ status: 403 });
    await expect(rs.decideEarlyReview(u.la1, req.id, true, "ok")).rejects.toMatchObject({ code: "MEETING_DATE_REQUIRED" });
    const d = await rs.decideEarlyReview(u.la1, req.id, true, "Agreed: placement has changed", new Date(Date.now() + 20 * DAY));
    expect(d.status).toBe("AGREED");
    expect(db.reviewPack.rows.some((x) => x.earlyReviewRequestId === req.id)).toBe(true);
  });
});

describe("review meeting (O11, O12)", () => {
  it("calendar invitations have a neutral title and no name", () => {
    const ics = rs.meetingIcs({ id: "packJamie", meetingDate: new Date("2027-01-10T10:00:00Z"), meetingLink: "https://meet.example/x" });
    expect(ics).toContain("SUMMARY:Review meeting");
    expect(ics).not.toContain("Smith");
  });
  it("compares each outcome with the last review", async () => {
    db.reviewPack.rows.push({ id: "oldPack", pupilId: "jamie", tenantId: "schoolA", meetingDate: new Date(Date.now() - 300 * DAY), frozenAt: new Date(), snapshotJson: { outcomes: [{ ref: "E1", latestRating: "NOT_STARTED" }] } });
    db.reviewPack.rows[0].snapshotJson = { outcomes: [{ ref: "E1", latestRating: "ACHIEVED", evidence: "Reading log" }, { ref: "E2" }] };
    const c = await rs.outcomeComparison("packJamie");
    expect(c.rows[0].itemRef).toBe("E1");
    expect(c.rows[0].last).not.toBe(c.rows[0].now);
    expect(c.rows[1].last).toBe("Not in the last review");
  });
});

describe("safeguarding holds (R3)", () => {
  it("lets the safeguarding lead hold the whole record back from a named person, without telling them", async () => {
    await requirePupilAccess(u.taA, "jamie", "read");
    await expect(sg.placeHold(u.taA, "jamie", { entityType: "CASE", hiddenFromUserId: "sencoA", reason: "x" })).rejects.toMatchObject({ status: 403 });
    const hold = await sg.placeHold(dslA, "jamie", { entityType: "CASE", hiddenFromUserId: "taA", reason: "Allegation under investigation" });
    await expect(requirePupilAccess(u.taA, "jamie", "read")).rejects.toMatchObject({ status: 403 });
    await sg.liftHold(dslA, hold.id);
    expect(db.accessBlock.rows.length).toBe(0);
  });
  it("holds one concern back from one person", async () => {
    await sg.placeHold(dslA, "jamie", { entityType: "concern", entityId: "conJamie", hiddenFromUserId: "sencoA", reason: "x" });
    await expect(requireConcernAccess(u.sencoA, "conJamie", "read")).rejects.toMatchObject({ status: 404 });
    expect((await sg.heldFrom("sencoA", "jamie")).has("concern:conJamie")).toBe(true);
    expect((await sg.heldFrom("taA", "jamie")).size).toBe(0);
  });
});

describe("concerns about adults (R4)", () => {
  it("sends a concern about an adult to the head, and leaves the LADO referral to the DSL or head", async () => {
    db.orgSetting.rows.push({ id: "s1", organisationId: "la1", key: sg.LADO_SETTING, value: "lado@la1.test" });
    as(u.taA);
    const r = await concerns.POST(json({ pupilId: "jamie", type: "SAFEGUARDING_ROUTE", body: "An adult did something", aboutAdult: true }));
    expect(r.status).toBe(200);
    // 360 feedback (video 10): nothing leaves the school automatically; the DSL or head makes the referral.
    expect(db.emailOutbox.rows.some((e) => e.toEmail === "lado@la1.test")).toBe(false);
    const c = db.concern.rows.find((x) => x.body === "An adult did something")!;
    expect(c.routingJson).toMatchObject({ employerLead: ["headA"], ladoReferralNeeded: true, ladoContactKnown: true });
  });
  it("keeps a concern about the headteacher away from the headteacher, even when they are the safeguarding lead", async () => {
    db.user.rows.find((x) => x.id === "headA")!.designatedSafeguardingLead = true;
    as(u.taA);
    await concerns.POST(json({ pupilId: "jamie", type: "SAFEGUARDING_ROUTE", body: "About the head", aboutAdult: true, aboutHeadteacher: true }));
    const c = db.concern.rows.find((x) => x.body === "About the head")!;
    const routing = c.routingJson as { dsl: string[]; employerLead: string[] };
    expect(routing.dsl).not.toContain("headA");
    expect(routing.employerLead).toEqual([]);
    expect(db.notification.rows.some((n) => n.userId === "headA")).toBe(false);
    as(head);
    const res = await concerns.GET(new Request("http://t/api/concerns?pupilId=jamie"));
    const list = await res.json();
    if (!list.concerns) throw new Error(JSON.stringify(list));
    expect(list.concerns.some((x: { id: string }) => x.id === c.id)).toBe(false);
    as(dslA);
    const dslList = await (await concerns.GET(new Request("http://t/api/concerns?pupilId=jamie"))).json();
    expect(dslList.concerns.some((x: { id: string }) => x.id === c.id)).toBe(true);
  });
});

describe("no safeguarding lead named (R5)", () => {
  it("stops assigned staff opening records until the school names one", async () => {
    db.user.rows.find((x) => x.id === "dslA")!.designatedSafeguardingLead = false;
    await expect(requirePupilAccess(u.taA, "jamie", "read")).rejects.toMatchObject({ code: "DSL_NOT_NAMED" });
    await requirePupilAccess(u.sencoA, "jamie", "read");
  });
});

describe("care and protection status (R6)", () => {
  it("lets the SENCo set it, tells the Virtual School, and hides it from a TA", async () => {
    db.orgSetting.rows.push({ id: "s2", organisationId: "la1", key: sg.VIRTUAL_SCHOOL_SETTING, value: "vsh@la1.test" });
    await expect(sg.setStatusFlags(u.taA, "jamie", { lookedAfter: true })).rejects.toMatchObject({ status: 403 });
    const out = await sg.setStatusFlags(u.sencoA, "jamie", { lookedAfter: true });
    expect(out.vshEmailed).toBe(true);
    const pupil = db.pupil.rows[0] as { tenantId: string; lookedAfter?: boolean; address?: string | null; addressRestricted?: boolean };
    expect("lookedAfter" in withoutHiddenAddress(await viewerFor(u.taA), pupil)).toBe(false);
    expect(withoutHiddenAddress(await viewerFor(u.sencoA), pupil).lookedAfter).toBe(true);
    // The audit names which flags changed, never their values.
    const audit = db.auditEvent.rows.find((a) => a.action === "PUPIL_STATUS_FLAGS_SET")!;
    expect(JSON.stringify(audit)).not.toContain('"lookedAfter":true');
  });
});

describe("sharing decisions (R7)", () => {
  it("needs a lawful basis and a reason, and only the lead records them", async () => {
    const input = { sharedWith: "Police", what: "Chronology", decision: "SHARED" as const, reason: "s47 enquiry", lawfulBasis: "" };
    await expect(sg.recordShare(dslA, "jamie", input)).rejects.toMatchObject({ code: "LAWFUL_BASIS_REQUIRED" });
    await expect(sg.recordShare(u.taA, "jamie", { ...input, lawfulBasis: "S47_ENQUIRY" })).rejects.toMatchObject({ status: 403 });
    const row = await sg.recordShare(dslA, "jamie", { ...input, lawfulBasis: "S47_ENQUIRY" });
    expect(row.lawfulBasis).toBe("S47_ENQUIRY");
    expect((await sg.sharesFor(dslA, "jamie")).length).toBe(1);
  });
});

describe("safer recruitment (R8)", () => {
  it("only the head confirms the checks", async () => {
    await expect(sg.confirmSaferRecruitment(u.sencoA, "taA", true)).rejects.toMatchObject({ status: 403 });
    const r = await sg.confirmSaferRecruitment(head, "taA", true, true);
    expect(r.saferRecruitmentConfirmedAt).toBeInstanceOf(Date);
    await expect(sg.confirmSaferRecruitment(head, "taB", true)).rejects.toMatchObject({ status: 404 });
  });
});
