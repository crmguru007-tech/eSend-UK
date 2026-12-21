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

const settings = await import("@/app/api/settings/route");
const sars = await import("@/app/api/dpo/sars/route");
const sar = await import("@/app/api/dpo/sars/[id]/route");
const breaches = await import("@/app/api/dpo/breaches/route");
const rollover = await import("@/app/api/school/rollover/route");
const group = await import("@/app/api/delivery/group/route");
const { createReport } = await import("@/lib/reports");
const { raiseConcern } = await import("@/lib/trust");
const { nextYearGroup } = await import("@/lib/year-rollover");

let u: ReturnType<typeof seedTwoSchools>;
const as = (user: SessionUser) => (currentUser = user);
const req = (body: unknown, method = "POST", url = "http://t/api") =>
  new Request(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const p = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  u = seedTwoSchools(db);
  currentUser = null;
  for (const m of [db.schoolSetting, db.sarRequest, db.breachIncident, db.observation, db.report, db.concern, db.deliveryRecord]) m.rows.length = 0;
  db.user.rows.push({ id: "headA", role: "HEADTEACHER", organisationId: "schoolA", name: "Head A", email: "head@a" });
});
const headA = () => ({ ...u.sencoA, id: "headA", role: "HEADTEACHER" }) as SessionUser;

describe("school settings (E6, E8, K6)", () => {
  it("the headteacher sets limits that reports and concerns then use", async () => {
    as(u.sencoA);
    expect((await settings.PUT(req({ reportMaxWords: 300 }, "PUT"))).status).toBe(403);
    as(headA());
    const bad = await settings.PUT(req({ reportMaxWords: 5, nonsense: 1 }, "PUT"));
    expect((await bad.json()).errors).toHaveLength(2);
    // S3: timescales need a reason and a council admin's sign-off before they apply.
    expect((await settings.PUT(req({ reportMaxWords: 300, concernAckDays: 5, concernRespondDays: 20 }, "PUT"))).status).toBe(400);
    const put = await settings.PUT(req({ reportMaxWords: 300, concernAckDays: 5, concernRespondDays: 20, reason: "Governors agreed longer cover in the holidays" }, "PUT"));
    expect(put.status).toBe(200);
    const proposal = (await put.json()).proposal;
    expect(proposal.status).toBe("PROPOSED");
    const changes = await import("@/app/api/settings/changes/route");
    expect((await changes.POST(req({ id: proposal.id, action: "approve", note: "ok" }))).status).toBe(403);
    as({ ...u.laAdmin1, authAt: new Date() } as typeof u.laAdmin1);
    expect((await changes.POST(req({ id: proposal.id, action: "approve" }))).status).toBe(400);
    expect((await changes.POST(req({ id: proposal.id, action: "approve", note: "Checked with legal" }))).status).toBe(200);
    expect((await changes.POST(req({ id: proposal.id, action: "approve", note: "again" }))).status).toBe(409);
    as(headA());
    // The law's limits hold whoever signs: the review report cannot be later than 2 weeks after the meeting.
    const illegal = await settings.PUT(req({ reviewSchoolReportWeeksAfter: 3, reason: "x" }, "PUT"));
    expect((await illegal.json()).errors.join(" ")).toContain("reg 20(7)");

    const long = Array(301).fill("word").join(" ");
    await expect(
      createReport({ pupilId: "jamie", tenantId: "schoolA", authorId: "sencoA", authorRole: "SENCO", frequency: "termly", periodStart: new Date("2026-01-01"), periodEnd: new Date("2026-03-01"), body: long, audience: "STAFF" })
    ).rejects.toMatchObject({ code: "TOO_LONG" });
    const c = await raiseConcern({ pupilId: "jamie", tenantId: "schoolA", raisedById: "parentA", type: "CONCERN", body: "x" });
    expect(Math.round(((c.ackDueAt as Date).getTime() - Date.now()) / 86_400_000)).toBe(5);
  });

  it("an LA manager can set them for schools in its area only", async () => {
    as(u.laAdmin1);
    expect((await settings.PUT(req({ reportMaxWords: 1000 }, "PUT", "http://t/api?tenantId=schoolA"))).status).toBe(200);
    expect((await settings.PUT(req({ reportMaxWords: 1000 }, "PUT", "http://t/api?tenantId=schoolB"))).status).toBe(403);
    as(u.la1);
    expect((await settings.PUT(req({ reportMaxWords: 1000 }, "PUT", "http://t/api?tenantId=schoolA"))).status).toBe(403);
  });
});

describe("subject access with redaction (K3)", () => {
  it("suggests withholding third-party content and other pupils' names, and releases a redacted pack", async () => {
    db.observation.rows.push(
      { id: "o1", pupilId: "jamie", tenantId: "schoolA", authorRole: "TA", body: "Played well with Bea at lunch", createdAt: new Date("2026-10-01") },
      { id: "o2", pupilId: "jamie", tenantId: "schoolA", authorRole: "HEALTH_PROFESSIONAL", body: "OT assessment notes", createdAt: new Date("2026-10-02") },
      { id: "o3", pupilId: "jamie", tenantId: "schoolA", authorRole: "TA", body: "Read three pages", createdAt: new Date("2026-10-03") }
    );
    db.pupil.rows.push({ id: "other", tenantId: "schoolA", legalName: "Bea Smith", status: "ACTIVE" });
    as(u.dpoA);
    const created = await sars.POST(req({ pupilId: "jamie", requesterName: "Pat Parent", receivedAt: "2026-11-01" }));
    const id = (await created.json()).request.id;
    const draft = await (await sar.GET(new Request("http://t/api"), p(id))).json();
    const byId = Object.fromEntries(draft.draft.items.map((i: { id: string; suggest: string[] }) => [i.id, i.suggest]));
    expect(byId.o1[0]).toContain("Bea");
    expect(byId.o2).toContain("Written by someone outside the school");
    expect(byId.o3).toEqual([]);

    expect((await sar.PATCH(req({ redactions: [{ type: "observation", id: "o1", reason: "" }] }, "PATCH"), p(id))).status).toBe(400);
    await sar.PATCH(req({ redactions: [{ type: "observation", id: "o1", reason: "Third-party information" }] }, "PATCH"), p(id));
    const { pack } = await (await sar.POST(req({}), p(id))).json();
    const texts = pack.records.map((r: { text: string }) => r.text);
    expect(texts).toContain("[Withheld: Third-party information]");
    expect(texts.join(" ")).not.toContain("Bea");
    expect((await sar.POST(req({}), p(id))).status).toBe(409);

    as(u.dpoB);
    expect((await sar.GET(new Request("http://t/api"), p(id))).status).toBe(404);
  });
});

describe("breach log (K8)", () => {
  it("cannot close without a recorded ICO decision and reason", async () => {
    as(u.dpoA);
    const { breach } = await (await breaches.POST(req({ summary: "Email sent to wrong parent" }))).json();
    expect((await breaches.PATCH(req({ id: breach.id, close: true }, "PATCH"))).status).toBe(400);
    await breaches.PATCH(req({ id: breach.id, contained: true, risk: "LOW" }, "PATCH"));
    expect((await breaches.PATCH(req({ id: breach.id, icoDecision: "REPORT", icoReason: "Sensitive data", close: true }, "PATCH"))).status).toBe(400);
    const closed = await (await breaches.PATCH(req({ id: breach.id, icoDecision: "NOT_REPORT", icoReason: "Recalled unread, low risk", close: true }, "PATCH"))).json();
    expect(closed.breach).toMatchObject({ status: "CLOSED", risk: "LOW" });
    expect(closed.breach.logJson.length).toBeGreaterThanOrEqual(3);
    as(u.dpoB);
    expect((await (await breaches.GET()).json()).breaches).toHaveLength(0);
    as(u.taA);
    expect((await breaches.GET()).status).toBe(403);
  });
});

describe("new academic year (M2)", () => {
  it("knows common year group formats and never guesses", () => {
    expect(["Reception", "Year 4", "Y4", "4", "Nursery", "Class Owls", ""].map(nextYearGroup)).toEqual(["Year 1", "Year 5", "Y5", "5", "Reception", null, null]);
  });

  it("previews, then moves pupils up, marks final-year pupils as left and ends TA assignments", async () => {
    Object.assign(db.pupil.rows.find((x) => x.id === "jamie")!, { yearGroup: "Year 6" });
    db.pupil.rows.push({ id: "kim", tenantId: "schoolA", legalName: "Kim Lee", yearGroup: "Year 3", status: "ACTIVE" });
    db.pupilAssignment.rows.push({ id: "a1", pupilId: "kim", userId: "taA", active: true });
    as(u.adminA);
    const preview = await (await rollover.GET(new Request("http://t/api?finalYear=Year 6"))).json();
    expect(preview.plan.find((r: { pupilId: string }) => r.pupilId === "jamie").leaver).toBe(true);
    expect((await rollover.POST(req({ finalYear: "Year 6" }))).status).toBe(400);
    const done = await (await rollover.POST(req({ finalYear: "Year 6", endAssignments: true, confirm: "ROLL OVER" }))).json();
    expect(done).toMatchObject({ moved: 1, left: 1, assignmentsEnded: 1 });
    expect(db.pupil.rows.find((x) => x.id === "kim")?.yearGroup).toBe("Year 4");
    expect(db.pupil.rows.find((x) => x.id === "jamie")?.status).toBe("LEFT");
    expect(db.pupil.rows.find((x) => x.id === "bea")?.status).toBe("ACTIVE");
    as(u.taA);
    expect((await rollover.GET(new Request("http://t/api?finalYear=Year 6"))).status).toBe(403);
  });
});

describe("group logging (D2)", () => {
  beforeEach(() => {
    db.pupil.rows.push({ id: "kim", tenantId: "schoolA", legalName: "Kim Lee", status: "ACTIVE" });
    db.provisionItem.rows.push({ id: "provKim", pupilId: "kim", tenantId: "schoolA", planVersionId: "planKim", itemRef: "F-001" });
    db.expectedSession.rows.length = 0;
    const at = new Date(Date.now() - 3600_000);
    db.expectedSession.rows.push(
      { id: "sJ", pupilId: "jamie", provisionItemId: "provJamie", tenantId: "schoolA", startsAt: at, status: "NO_RECORD" },
      { id: "sK", pupilId: "kim", provisionItemId: "provKim", tenantId: "schoolA", startsAt: at, status: "NO_RECORD" },
      { id: "sB", pupilId: "bea", provisionItemId: "provBea", tenantId: "schoolB", startsAt: at, status: "NO_RECORD" }
    );
  });

  it("records every pupil in one go, without a shared note", async () => {
    as(u.sencoA);
    expect((await group.POST(req({ sessionIds: ["sJ", "sK"], status: "DELIVERED", note: "Bea was upset" }))).status).toBe(400);
    expect((await group.POST(req({ sessionIds: ["sJ", "sK"], status: "MISSED" }))).status).toBe(400);
    const res = await group.POST(req({ sessionIds: ["sJ", "sK"], status: "DELIVERED" }));
    expect((await res.json()).recorded).toBe(2);
    expect(db.deliveryRecord.rows.map((r) => r.pupilId).sort()).toEqual(["jamie", "kim"]);
    expect((await group.POST(req({ sessionIds: ["sJ", "sK"], status: "DELIVERED" }))).status).toBe(409);
  });

  it("writes nothing when any session belongs to a pupil the person cannot record for", async () => {
    as(u.sencoA);
    expect((await group.POST(req({ sessionIds: ["sJ", "sB"], status: "DELIVERED" }))).status).toBe(403);
    expect(db.deliveryRecord.rows).toHaveLength(0);
  });
});
