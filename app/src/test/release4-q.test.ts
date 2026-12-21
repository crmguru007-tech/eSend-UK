import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth";
import { createFakePrisma } from "./fake-prisma";
import { seedTwoSchools } from "./tenant-fixture";

/** Release 4, epic Q: access, disclosure and data protection. */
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

const { hasRecentAuth, idleLimitMs } = await import("@/lib/auth");
const { requirePupilAccess } = await import("@/lib/authz");
const gov = await import("@/lib/governance");
const { ropaCsv } = await import("@/lib/ropa");
const { dueForDisposal } = await import("@/lib/retention");
const { timelineCsv } = await import("@/lib/timeline");
const { withdrawEntry } = await import("@/lib/entries");
const revoke = await import("@/app/api/access/revoke/route");
const privacy = await import("@/app/api/pupils/[id]/privacy/route");
const complaints = await import("@/app/api/dpo/complaints/route");
const breakGlass = await import("@/app/api/break-glass/route");
const accessReview = await import("@/app/api/access-review/route");

let u: ReturnType<typeof seedTwoSchools>;
const as = (user: SessionUser) => (currentUser = user);
const json = (body: unknown, method = "POST") => new Request("http://t/api", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const p = (id: string) => ({ params: Promise.resolve({ id }) });
const DAY = 86_400_000;
const head = { id: "headA", email: "head@a.test", name: "Head A", role: "HEADTEACHER", organisationId: "schoolA", identityPool: "professional", mfaEnabled: false } as SessionUser;

beforeEach(() => {
  u = seedTwoSchools(db);
  currentUser = null;
  db.user.rows.push({ ...head, accessRevokedAt: null, passwordSetRequired: false });
  Object.assign(db.pupil.rows[0], { dateOfBirth: new Date("2015-03-01"), upn: "A123456789012" });
  Object.assign(db.pupil.rows[1], { dateOfBirth: new Date("2014-07-09"), upn: "B999" });
});

describe("sign-in length and re-authentication (Q11)", () => {
  it("signs staff out sooner than families", () => {
    expect(idleLimitMs("TA")).toBe(15 * 60_000);
    expect(idleLimitMs("PARENT")).toBe(30 * 60_000);
  });
  it("asks for the password again before ending someone's access when the sign-in is old", async () => {
    const stale = { ...head, authAt: new Date(Date.now() - 20 * 60_000) };
    expect(hasRecentAuth(stale)).toBe(false);
    expect(hasRecentAuth({ ...head, authAt: new Date() })).toBe(true);
    as(stale);
    const r = await revoke.POST(json({ userId: "taA" }));
    expect(r.status).toBe(401);
    expect((await r.json()).error).toBe("REAUTH_REQUIRED");
  });
});

describe("who can see and who has looked (Q5, Q6, Q8)", () => {
  it("logs a view once an hour and shows the family organisation and role, not names", async () => {
    expect(await gov.logRecordView(u.sencoA, "jamie", "schoolA")).toBe(true);
    expect(await gov.logRecordView(u.sencoA, "jamie", "schoolA")).toBe(false);
    const log = await gov.accessLogForFamily("jamie");
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ role: "SENCo", organisation: "School A" });
    expect(JSON.stringify(log)).not.toContain("sencoA");
  });
  it("lets the family ask for a change and see the school's answer", async () => {
    db.pupilAssignment.rows.push({ id: "as1", pupilId: "jamie", userId: "taA", active: true });
    as(u.parentA);
    const r = await (await privacy.GET(new Request("http://t"), p("jamie"))).json();
    expect(r.whoCanSee.map((x: { organisation: string }) => x.organisation)).toEqual(expect.arrayContaining(["School A", "LA One"]));
    expect((await privacy.POST(json({ action: "request", body: "The TA should not see the health section" }), p("jamie"))).status).toBe(200);
    const reqId = db.accessChangeRequest.rows[0].id;
    expect((await privacy.POST(json({ action: "decide", requestId: reqId, agreed: true, note: "x" }), p("jamie"))).status).toBe(403);
    as(head);
    expect((await privacy.POST(json({ action: "decide", requestId: reqId, agreed: true, note: "Agreed, section restricted" }), p("jamie"))).status).toBe(200);
    as(u.parentA);
    const after = await (await privacy.GET(new Request("http://t"), p("jamie"))).json();
    expect(after.requests[0]).toMatchObject({ status: "AGREED", decisionNote: "Agreed, section restricted" });
    as(u.sencoB);
    expect((await privacy.GET(new Request("http://t"), p("jamie"))).status).toBe(403);
  });
  it("ends a service's access at once when the family withdraws consent", async () => {
    db.user.rows.push({ id: "slt", role: "HEALTH_PROFESSIONAL", organisationId: null, name: "SLT", email: "slt@nhs.test" });
    db.caseLink.rows.push(
      { id: "cl1", caseId: "c", pupilId: "jamie", userId: "slt", scope: "READ", startsAt: new Date(Date.now() - DAY), endsAt: null, grantedById: "sencoA", basis: "Parental consent given 1 Dec", endedAt: null },
      { id: "cl2", caseId: "c", pupilId: "jamie", userId: "slt", scope: "READ", startsAt: new Date(Date.now() - DAY), endsAt: null, grantedById: "sencoA", basis: "Named in Section G", endedAt: null },
    );
    const slt = { ...u.taA, id: "slt", role: "HEALTH_PROFESSIONAL", organisationId: null } as SessionUser;
    await expect(requirePupilAccess(slt, "jamie", "read")).resolves.toBeTruthy();
    as(u.parentA);
    expect((await privacy.POST(json({ action: "withdrawConsent", linkId: "cl2", reason: "x" }), p("jamie"))).status).toBe(409);
    db.caseLink.rows.find((l) => l.id === "cl2")!.endedAt = new Date();
    expect((await privacy.POST(json({ action: "withdrawConsent", linkId: "cl1", reason: "No longer needed" }), p("jamie"))).status).toBe(200);
    await expect(requirePupilAccess(slt, "jamie", "read")).rejects.toThrow();
  });
});

describe("access review and dormant accounts (Q9, Q10)", () => {
  it("lists what is due, records the review, and ends unconfirmed access after the grace period", async () => {
    db.pupilAssignment.rows.push(
      { id: "old", pupilId: "jamie", userId: "taA", active: true, createdAt: new Date(Date.now() - 100 * DAY) },
      { id: "new", pupilId: "jamie", userId: "sencoA", active: true, createdAt: new Date() },
      { id: "stale", pupilId: "jamie", userId: "adminA", active: true, createdAt: new Date(Date.now() - 200 * DAY) },
    );
    as(head);
    const { items } = await (await accessReview.GET()).json();
    expect(items.filter((i: { due: boolean }) => i.due).map((i: { id: string }) => i.id).sort()).toEqual(["old", "stale"]);
    expect((await accessReview.POST(json({ items: [{ kind: "assignment", id: "old", keep: true }] }))).status).toBe(200);
    expect(await gov.expireUnreviewedAccess()).toBe(1);
    expect(db.pupilAssignment.rows.find((a) => a.id === "stale")!.active).toBe(false);
    expect(db.pupilAssignment.rows.find((a) => a.id === "old")!.active).toBe(true);
    as(u.taA);
    expect((await accessReview.GET()).status).toBe(403);
  });
  it("pauses accounts unused for 90 days and lets an administrator turn them back on", async () => {
    Object.assign(db.user.rows.find((x) => x.id === "taA")!, { lastLoginAt: new Date(Date.now() - 91 * DAY) });
    Object.assign(db.user.rows.find((x) => x.id === "sencoA")!, { lastLoginAt: new Date() });
    expect(await gov.suspendDormantAccounts()).toBe(1);
    expect(db.user.rows.find((x) => x.id === "taA")!.suspendedAt).toBeTruthy();
    await gov.reactivateAccount(u.adminA, "taA");
    expect(db.user.rows.find((x) => x.id === "taA")!.suspendedAt).toBeNull();
  });
});

describe("emergency and support access (Q12)", () => {
  it("gives a council manager 24 hours' read-only access to a child outside their area, then reviews it", async () => {
    as(u.laAdmin1);
    await expect(requirePupilAccess(u.laAdmin1, "bea", "read")).rejects.toThrow();
    expect((await breakGlass.POST(json({ action: "open", upn: "B999", dateOfBirth: "2014-07-09", reason: "short" }))).status).toBe(400);
    const r = await breakGlass.POST(json({ action: "open", upn: "B999", dateOfBirth: "2014-07-09", reason: "Police called about immediate risk tonight; school closed" }));
    expect(r.status).toBe(200);
    await expect(requirePupilAccess(u.laAdmin1, "bea", "read")).resolves.toBeTruthy();
    await expect(requirePupilAccess(u.laAdmin1, "bea", "plan")).rejects.toThrow();
    expect(db.notification.rows.some((n) => n.userId === "dpoB")).toBe(true);
    const g = db.breakGlassAccess.rows[0];
    g.endsAt = new Date(Date.now() - 1000);
    await expect(requirePupilAccess(u.laAdmin1, "bea", "read")).rejects.toThrow();
    as(u.dpoB);
    expect((await breakGlass.POST(json({ action: "review", id: g.id, note: "Justified; one record viewed" }))).status).toBe(200);
  });
  it("lets support in only after the school approves, for 4 hours", async () => {
    as(u.sysadmin);
    await breakGlass.POST(json({ action: "requestSupport", pupilId: "jamie", reason: "Plan import failing for this child" }));
    await expect(requirePupilAccess(u.sysadmin, "jamie", "read")).rejects.toThrow();
    const id = db.breakGlassAccess.rows[0].id;
    as(u.dpoB);
    expect((await breakGlass.POST(json({ action: "decide", id, approve: true }))).status).toBe(403);
    as(head);
    expect((await breakGlass.POST(json({ action: "decide", id, approve: true }))).status).toBe(200);
    await expect(requirePupilAccess(u.sysadmin, "jamie", "read")).resolves.toBeTruthy();
    await expect(requirePupilAccess(u.sysadmin, "jamie", "record")).rejects.toThrow();
  });
});

describe("complaints, records of processing, retention and anomalies (Q7, Q15, Q17 to Q20)", () => {
  it("records a complaint with a 30-day acknowledgement date, handled by the school's DPO only", async () => {
    as(u.parentA);
    const r = await (await complaints.POST(json({ body: "My child's address was shown to the wrong parent" }))).json();
    expect(r.complaint.tenantId).toBe("schoolA");
    expect(Math.round((new Date(r.complaint.ackDueAt).getTime() - Date.now()) / DAY)).toBe(30);
    as(u.dpoB);
    expect((await complaints.POST(json({ id: r.complaint.id, step: "acknowledge" }))).status).toBe(404);
    as(u.dpoA);
    expect((await complaints.POST(json({ id: r.complaint.id, step: "respond" }))).status).toBe(400);
    expect((await complaints.POST(json({ id: r.complaint.id, step: "respond", outcome: "Address restricted; staff retrained" }))).status).toBe(200);
    expect(db.dataComplaint.rows[0]).toMatchObject({ status: "RESPONDED", acknowledgedAt: expect.any(Date) });
  });
  it("exports the records of processing with lawful bases and the confidentiality notice", () => {
    const csv = ropaCsv("School A");
    expect(csv).toContain("Art 9(2)(g)");
    expect(csv).toContain("School A");
    expect(csv).toMatch(/Do not share it further/);
    expect(timelineCsv([])).toMatch(/Confidential/);
  });
  it("keeps a record for the longest period that applies to the case", async () => {
    Object.assign(db.pupil.rows[0], { status: "LEFT", dateOfBirth: new Date("1980-01-01") });
    db.retentionPolicy.rows.push({ id: "r1", tenantId: "schoolA", recordType: "SEN_RECORD", retainUntilYears: 25, owner: "DPO", source: "IRMS" });
    db.retentionPolicy.rows.push({ id: "r2", tenantId: "schoolA", recordType: "APPEALED", retainUntilYears: 60, owner: "DPO", source: "Legal advice" });
    expect((await dueForDisposal("schoolA")).pupils).toHaveLength(1);
    db.caseHold.rows.push({ id: "h1", pupilId: "jamie", tenantId: "schoolA", liftedAt: new Date() });
    expect((await dueForDisposal("schoolA")).pupils).toHaveLength(0);
  });
  it("alerts the DPO once to someone opening many children's records", async () => {
    for (let i = 0; i < gov.ANOMALY.distinctPupilsPerDay; i++) db.auditEvent.rows.push({ id: `v${i}`, action: "PUPIL_RECORD_VIEWED", actorId: "taA", actorRole: "TA", entityId: `p${i}`, entityType: "Pupil", createdAt: new Date() });
    expect(await gov.anomalyAlerts()).toBe(1);
    expect(db.notification.rows.some((n) => n.userId === "dpoA")).toBe(true);
    expect(await gov.anomalyAlerts()).toBe(0);
  });
  it("marks a mistaken entry as entered in error and keeps it", async () => {
    db.observation.rows.push({ id: "o1", pupilId: "jamie", tenantId: "schoolA", authorId: "taA", approvalStatus: "APPROVED", version: 1, body: "Wrong child" });
    db.pupilAssignment.rows.push({ id: "as1", pupilId: "jamie", userId: "taA", active: true });
    await withdrawEntry(u.taA, "observation", "o1", "Written on the wrong child's record", true);
    expect(db.observation.rows[0].approvalStatus).toBe("WITHDRAWN");
    expect(db.auditEvent.rows.some((a) => a.action === "ENTRY_ENTERED_IN_ERROR")).toBe(true);
    expect(db.recordHistory.rows[0].comment).toMatch(/^Entered in error/);
  });
});
