import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth";
import { createFakePrisma } from "./fake-prisma";
import { seedTwoSchools } from "./tenant-fixture";

const db = createFakePrisma();
vi.mock("@/lib/db", () => ({ prisma: db }));
let currentUser: SessionUser | null = null;
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSessionUser: vi.fn(async () => currentUser) };
});

const entriesRoute = await import("@/app/api/entries/route");
const aboutRoute = await import("@/app/api/pupils/[id]/about-me/route");
const concernsRoute = await import("@/app/api/concerns/route");
const timelineRoute = await import("@/app/api/pupils/[id]/timeline/route");
const dashboardRoute = await import("@/app/api/pupils/[id]/dashboard/route");
const { weeklySessionsFromWording, scheduleDiffersFromPlan, deliverySetupPrompts } = await import("@/lib/setup-prompts");
const { schoolOversight } = await import("@/lib/oversight");

let u: ReturnType<typeof seedTwoSchools>;
const as = (user: SessionUser) => (currentUser = user);
const req = (method: string, body?: unknown, query = "") =>
  new Request(`http://test.local/api?${query}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
const p = (id: string) => ({ params: Promise.resolve({ id }) });
const timelineIds = async (user: SessionUser) => {
  as(user);
  const res = await timelineRoute.GET(new Request("http://test.local/x"), p("jamie"));
  return ((await res.json()).items as { id: string }[]).map((i) => i.id);
};

beforeEach(() => {
  u = seedTwoSchools(db);
  currentUser = null;
  db.concern.rows.length = 0;
  db.observation.rows.length = 0;
  db.comment.rows.length = 0;
  db.recordHistory.rows.length = 0;
  db.report.rows.length = 0;
  db.pupilAssignment.rows.push({ id: "asTa", pupilId: "jamie", userId: "taA", active: true });
});

describe("withdraw and edit entries (E4, D4)", () => {
  beforeEach(() => {
    db.observation.rows.push({ id: "obs", pupilId: "jamie", tenantId: "schoolA", authorId: "taA", authorRole: "TA", body: "first", audience: "PARENT", approvalStatus: "APPROVED", version: 1, createdAt: new Date() });
    db.comment.rows.push({ id: "com", pupilId: "jamie", tenantId: "schoolA", authorId: "parentA", authorRole: "PARENT", body: "hello", audience: "PARENT", approvalStatus: "APPROVED", withdrawnAt: null, createdAt: new Date() });
  });

  it("lets the author edit an observation, keeps every version and sends it back for approval", async () => {
    as(u.taA);
    const res = await entriesRoute.POST(req("POST", { kind: "observation", id: "obs", action: "edit", body: "corrected" }));
    expect(res.status).toBe(200);
    const obs = db.observation.rows[0];
    expect([obs.body, obs.version, obs.approvalStatus]).toEqual(["corrected", 2, "SUBMITTED"]);
    const hist = await (await entriesRoute.GET(req("GET", undefined, "kind=observation&id=obs"))).json();
    expect(hist.history.map((h: { snapshotJson: { body: string } }) => h.snapshotJson.body)).toEqual(["corrected", "first"]);
  });

  it("refuses edits by anyone but the author, and history to families", async () => {
    as(u.sencoA);
    expect((await entriesRoute.POST(req("POST", { kind: "observation", id: "obs", action: "edit", body: "x" }))).status).toBe(403);
    as(u.parentA);
    expect((await entriesRoute.GET(req("GET", undefined, "kind=observation&id=obs"))).status).toBe(403);
  });

  it("withdraws with a reason instead of deleting; families stop seeing it", async () => {
    // A TA's note never reaches the family (360 feedback, video 3), so this one is the SENCo's own.
    Object.assign(db.observation.rows[0], { authorId: "sencoA", authorRole: "SENCO" });
    expect(await timelineIds(u.parentA)).toContain("obs");
    as(u.sencoA);
    expect((await entriesRoute.POST(req("POST", { kind: "observation", id: "obs", action: "withdraw" }))).status).toBe(400);
    expect((await entriesRoute.POST(req("POST", { kind: "observation", id: "obs", action: "withdraw", reason: "wrong pupil" }))).status).toBe(200);
    expect(db.observation.rows).toHaveLength(1);
    expect(db.observation.rows[0].approvalStatus).toBe("WITHDRAWN");
    expect(await timelineIds(u.parentA)).not.toContain("obs");
    expect(db.auditEvent.rows.some((r) => r.action === "ENTRY_WITHDRAWN")).toBe(true);
  });

  it("lets a parent withdraw their own comment but not other people's entries", async () => {
    as(u.parentA);
    expect((await entriesRoute.POST(req("POST", { kind: "observation", id: "obs", action: "withdraw", reason: "x" }))).status).toBe(403);
    expect((await entriesRoute.POST(req("POST", { kind: "comment", id: "com", action: "withdraw", reason: "sent too early" }))).status).toBe(200);
    expect(db.comment.rows[0].withdrawnAt).toBeInstanceOf(Date);
    as(u.sencoB);
    expect((await entriesRoute.POST(req("POST", { kind: "comment", id: "com", action: "withdraw", reason: "x" }))).status).toBe(403);
  });
});

describe("About me (H4)", () => {
  it("is written by the home SENCo and read by the family", async () => {
    as(u.taA);
    expect((await aboutRoute.PUT(req("PUT", { body: "Loves trains" }), p("jamie"))).status).toBe(403);
    as(u.sencoB);
    expect((await aboutRoute.PUT(req("PUT", { body: "x" }), p("jamie"))).status).toBe(403);
    as(u.sencoA);
    expect((await aboutRoute.PUT(req("PUT", { body: "Loves trains" }), p("jamie"))).status).toBe(200);
    as(u.parentA);
    expect((await (await aboutRoute.GET(req("GET"), p("jamie"))).json()).body).toBe("Loves trains");
  });
});

describe("concerns, disputes and plan-change recommendations (K1, K5, K6, J5)", () => {
  it("keeps concerns to the raiser and senior staff, and shows the LA only plan recommendations", async () => {
    db.user.rows.push({ id: "sw", role: "SOCIAL_WORKER", organisationId: null, identityPool: "professional" });
    db.pupilAssignment.rows.push({ id: "asSw", pupilId: "jamie", userId: "sw", active: true });
    const sw = { ...u.taA, id: "sw", role: "SOCIAL_WORKER", organisationId: null } as SessionUser;

    as(u.parentA);
    expect((await concernsRoute.POST(req("POST", { pupilId: "jamie", type: "DISPUTE", body: "Date is wrong" }))).status).toBe(200);
    expect((await concernsRoute.POST(req("POST", { pupilId: "jamie", type: "PLAN_CHANGE_RECOMMENDATION", body: "x" }))).status).toBe(403);
    as(sw);
    expect((await concernsRoute.POST(req("POST", { pupilId: "jamie", type: "PLAN_CHANGE_RECOMMENDATION", body: "Needs more SALT" }))).status).toBe(200);

    const seen = async (user: SessionUser) => {
      as(user);
      return ((await (await concernsRoute.GET(req("GET", undefined, "pupilId=jamie"))).json()).concerns as { type: string }[]).map((c) => c.type).sort();
    };
    expect(await seen(u.sencoA)).toEqual(["DISPUTE", "PLAN_CHANGE_RECOMMENDATION"]);
    expect(await seen(u.taA)).toEqual([]);
    expect(await seen(u.la1)).toEqual(["PLAN_CHANGE_RECOMMENDATION"]);
    expect(await seen(u.parentA)).toEqual(["DISPUTE"]);
    expect(await timelineIds(u.taA)).not.toContain(db.concern.rows[0].id);
  });

  it("lets senior staff move a concern through its statuses; others cannot", async () => {
    as(u.parentA);
    await concernsRoute.POST(req("POST", { pupilId: "jamie", type: "CONCERN", body: "Worried" }));
    const id = db.concern.rows[0].id as string;
    expect((await concernsRoute.PATCH(req("PATCH", { id, status: "RESOLVED" }))).status).toBe(403);
    as(u.la1);
    expect((await concernsRoute.PATCH(req("PATCH", { id, status: "ACKNOWLEDGED" }))).status).toBe(403);
    as(u.sencoA);
    expect((await concernsRoute.PATCH(req("PATCH", { id, status: "ACKNOWLEDGED" }))).status).toBe(200);
    expect((await concernsRoute.PATCH(req("PATCH", { id, status: "RESOLVED", response: "Spoke to family" }))).status).toBe(200);
    expect((await concernsRoute.PATCH(req("PATCH", { id, status: "RESPONDED" }))).status).toBe(409);
  });

  it("lets anyone who can see the pupil raise a safeguarding concern (R1), and needs a body", async () => {
    as(u.la1);
    expect((await concernsRoute.POST(req("POST", { pupilId: "jamie", type: "SAFEGUARDING_ROUTE", body: "x" }))).status).toBe(200);
    expect((await concernsRoute.POST(req("POST", { pupilId: "jamie", type: "DISPUTE", body: "x" }))).status).toBe(403);
    as(u.sencoA);
    expect((await concernsRoute.POST(req("POST", { pupilId: "jamie", type: "CONCERN", body: " " }))).status).toBe(400);
  });
});

describe("external therapy not received (F4)", () => {
  it("counts sessions an outside service missed apart from school shortfalls", async () => {
    db.deliveryRecord.rows.push(
      { id: "x1", pupilId: "jamie", tenantId: "schoolA", status: "MISSED", reason: "EXTERNAL_DID_NOT_ATTEND", occurredAt: new Date() },
      { id: "x2", pupilId: "jamie", tenantId: "schoolA", status: "MISSED", reason: "STAFF_ABSENT", occurredAt: new Date() },
      { id: "x3", pupilId: "jamie", tenantId: "schoolA", status: "CANCELLED", reason: "free text from before", occurredAt: new Date() }
    );
    as(u.sencoA);
    const { kpis } = await (await dashboardRoute.GET(req("GET"), p("jamie"))).json();
    expect([kpis.notReceivedFromExternalService, kpis.notDeliveredBySchool]).toEqual([1, 2]);
  });
});

describe("delivery set-up prompts and schedule mismatch (J3, C6)", () => {
  it("reads weekly counts from common plan wording", () => {
    expect(weeklySessionsFromWording("3 x 30 minute sessions weekly")).toBe(3);
    expect(weeklySessionsFromWording("Twice a week for 20 minutes")).toBe(2);
    expect(weeklySessionsFromWording("2 sessions of 30 minutes per week")).toBe(2);
    expect(weeklySessionsFromWording("Daily phonics")).toBe(5);
    expect(weeklySessionsFromWording("Weekly SALT")).toBe(1);
    expect(weeklySessionsFromWording("Termly review")).toBeNull();
    expect(scheduleDiffersFromPlan({ frequencyText: "twice weekly", scheduleJson: { daysOfWeek: [1] } })).toEqual({ planned: 2, scheduled: 1 });
    expect(scheduleDiffersFromPlan({ frequencyText: "twice weekly", scheduleJson: { daysOfWeek: [1, 3] } })).toBeNull();
  });

  it("reads 'N x M minutes per week' as N sessions, and a weekly total of time as unclear", () => {
    // wording from the sample EHCP (docs/EHCP_Example.docx)
    expect(weeklySessionsFromWording("4 x 30 minutes per week, 1:1 or group of no more than 3.")).toBe(4);
    expect(weeklySessionsFromWording("2 x 20 minutes per week.")).toBe(2);
    expect(weeklySessionsFromWording("1 x 30 minutes per week.")).toBe(1);
    expect(weeklySessionsFromWording("3 times of 45 minutes a week")).toBe(3);
    expect(weeklySessionsFromWording("Once a week")).toBe(1);
    expect(weeklySessionsFromWording("15 hours per week (1:1 and small group, as specified in the plan).")).toBeNull();
    expect(weeklySessionsFromWording("1 x 45 minutes per fortnight, plus termly programme review with school staff.")).toBeNull();
    expect(scheduleDiffersFromPlan({ frequencyText: "4 x 30 minutes per week", scheduleJson: { daysOfWeek: [1, 2, 3, 4] } })).toBeNull();
    expect(scheduleDiffersFromPlan({ frequencyText: "4 x 30 minutes per week", scheduleJson: { daysOfWeek: [1, 2] } })).toEqual({ planned: 4, scheduled: 2 });
  });

  it("lists what to update after a new version", async () => {
    db.ehcpVersion.rows.length = 0;
    db.provisionItem.rows.length = 0;
    db.ehcpVersion.rows.push(
      { id: "v1", pupilId: "jamie", tenantId: "schoolA", versionNumber: 1, status: "SUPERSEDED" },
      { id: "v2", pupilId: "jamie", tenantId: "schoolA", versionNumber: 2, status: "CURRENT" }
    );
    db.provisionItem.rows.push(
      { id: "a1", pupilId: "jamie", planVersionId: "v1", itemRef: "F-1", section: "F", wordingAsIssued: "SALT", frequencyText: "weekly" },
      { id: "a2", pupilId: "jamie", planVersionId: "v1", itemRef: "F-2", section: "F", wordingAsIssued: "OT", frequencyText: "weekly" },
      { id: "b1", pupilId: "jamie", planVersionId: "v2", itemRef: "F-1", section: "F", wordingAsIssued: "SALT", frequencyText: "twice weekly", assigneeUserId: "taA", scheduleJson: { daysOfWeek: [2] } }
    );
    const kinds = (await deliverySetupPrompts("jamie")).map((x) => `${x.itemRef}:${x.kind}`).sort();
    expect(kinds).toEqual(["F-1:changed", "F-1:differs", "F-2:removed"]);
  });
});

describe("head's escalations (F3)", () => {
  it("lists overdue or escalated actions with their stage, two-week-old gaps and overdue concerns for one school", async () => {
    const now = new Date("2026-12-09T12:00:00Z");
    const daysAgo = (n: number) => new Date(now.getTime() - n * 86_400_000);
    db.actionItem.rows.push(
      { id: "act1", pupilId: "jamie", tenantId: "schoolA", title: "late", status: "OPEN", escalated: false, dueDate: daysAgo(10) },
      { id: "act2", pupilId: "jamie", tenantId: "schoolA", title: "recent", status: "OPEN", escalated: false, dueDate: daysAgo(2) },
      { id: "act3", pupilId: "jamie", tenantId: "schoolA", title: "flagged", status: "OPEN", escalated: true, dueDate: daysAgo(-5) },
      { id: "act4", pupilId: "bea", tenantId: "schoolB", title: "other school", status: "OPEN", escalated: true, dueDate: daysAgo(30) }
    );
    db.expectedSession.rows.push(
      { id: "g1", pupilId: "jamie", tenantId: "schoolA", status: "NO_RECORD", startsAt: daysAgo(20), endsAt: daysAgo(20) },
      { id: "g2", pupilId: "jamie", tenantId: "schoolA", status: "NO_RECORD", startsAt: daysAgo(3), endsAt: daysAgo(3) }
    );
    db.concern.rows.push(
      { id: "c1", pupilId: "jamie", tenantId: "schoolA", type: "CONCERN", status: "RAISED", respondDueAt: daysAgo(1), escalated: false },
      { id: "c2", pupilId: "jamie", tenantId: "schoolA", type: "SAFEGUARDING_ROUTE", status: "RAISED", respondDueAt: daysAgo(1), escalated: false }
    );
    const o = await schoolOversight("schoolA", now);
    // 360 feedback (videos 4, 7): an overdue action goes to the SENCo and the SLT lead for SEND straight away,
    // and to the headteacher only after a week with nobody acting on it.
    expect(o.escalatedActions.map((a) => [a.id, a.stage])).toEqual([["act1", "HEAD"], ["act2", "SLT"], ["act3", "SLT"]]);
    const head = { id: "headA", role: "HEADTEACHER", sltSendLead: false, schoolHasSltLead: true };
    expect((await schoolOversight("schoolA", now, [], head)).escalatedActions.map((a) => a.id)).toEqual(["act1"]);
    const headAlone = { ...head, schoolHasSltLead: false };
    expect((await schoolOversight("schoolA", now, [], headAlone)).escalatedActions.map((a) => a.id)).toEqual(["act1", "act2", "act3"]);
    expect(o.persistentGaps).toEqual([expect.objectContaining({ pupilId: "jamie", count: 1 })]);
    expect(o.overdueConcerns.map((c) => c.id)).toEqual(["c1"]);
    expect((await schoolOversight("schoolA", now, ["jamie"])).escalatedActions).toEqual([]);
  });
});
