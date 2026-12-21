import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionUser } from "@/lib/auth";
import { createFakePrisma } from "./fake-prisma";
import { seedTwoSchools } from "./tenant-fixture";

/** Release 4, epic N: plan accountability. */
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

const { addSchoolDays, flagUnassignedProvision, flagStaffLeaving, provisionNeedingStaff, areaOf } = await import("@/lib/accountability");
const { checkItem, checkSectionF } = await import("@/lib/section-f-check");
const { computeRates } = await import("@/lib/delivery-rate");
const { pfaDue } = await import("@/lib/outcome-progress-labels");
const { officialPlanLine, isBinding } = await import("@/lib/plan-banner");
const deliveryLog = await import("@/app/api/delivery/log/route");
const steps = await import("@/app/api/outcomes/[id]/steps/route");
const outcomeRoute = await import("@/app/api/outcomes/[id]/route");
const ratings = await import("@/app/api/outcomes/[id]/ratings/route");
const voice = await import("@/app/api/pupil-voice/route");
const concerns = await import("@/app/api/concerns/route");
const progress = await import("@/app/api/pupils/[id]/progress/route");
const specificity = await import("@/app/api/pupils/[id]/specificity/route");

let u: ReturnType<typeof seedTwoSchools>;
const as = (user: SessionUser) => (currentUser = user);
const json = (body: unknown, method = "POST") => new Request("http://t/api", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const p = (id: string) => ({ params: Promise.resolve({ id }) });
const DAY = 86_400_000;

beforeEach(() => {
  u = seedTwoSchools(db);
  currentUser = null;
  Object.assign(db.ehcpVersion.rows.find((r) => r.id === "planJamie")!, { status: "CURRENT", issueDate: new Date(Date.now() - 30 * DAY), localAuthority: "Council One" });
  Object.assign(db.provisionItem.rows.find((r) => r.id === "provJamie")!, { section: "F", wordingAsIssued: "Access to regular phonics support", isSchoolOnly: false, assigneeUserId: null });
  Object.assign(db.outcome.rows.find((r) => r.id === "outJamie")!, { itemRef: "E-001", wording: "Read simple books" });
  Object.assign(db.pupil.rows[0], { dateOfBirth: new Date("2012-05-01"), yearGroup: "Year 9" });
});

describe("school days and plan banner (N1, N3)", () => {
  it("skips weekends and closure days", () => {
    // Friday 4 Dec 2026 + 1 school day = Monday 7 Dec; with 7 Dec closed it is Tuesday 8 Dec.
    expect(addSchoolDays(new Date("2026-12-04"), 1, new Set()).toISOString().slice(0, 10)).toBe("2026-12-07");
    expect(addSchoolDays(new Date("2026-12-04"), 1, new Set(["2026-12-07"])).toISOString().slice(0, 10)).toBe("2026-12-08");
    expect(addSchoolDays(new Date("2026-12-04"), 10, new Set()).toISOString().slice(0, 10)).toBe("2026-12-18");
  });
  it("marks sections B, F and I as binding and names the official version", () => {
    expect(["B", "F", "I"].every(isBinding)).toBe(true);
    expect(isBinding("E")).toBe(false);
    expect(officialPlanLine({ versionNumber: 2, issueDate: new Date("2026-09-01"), localAuthority: "Council One", status: "CURRENT" })).toContain("version 2");
    expect(areaOf("G")).toBe("HEALTH");
    expect(areaOf("H1")).toBe("SOCIAL_CARE");
    expect(areaOf("F")).toBe("EDUCATION");
  });
});

describe("unassigned and staffing alerts (N3, N7)", () => {
  it("alerts the SENCo once when provision is still unassigned after 10 school days", async () => {
    expect(await flagUnassignedProvision()).toBe(1);
    expect(db.notification.rows.some((n) => n.userId === u.sencoA.id && /not assigned/.test(String(n.title)))).toBe(true);
    expect(await flagUnassignedProvision()).toBe(0);
  });
  it("does not alert inside the 10 school days", async () => {
    db.ehcpVersion.rows.find((r) => r.id === "planJamie")!.issueDate = new Date(Date.now() - 3 * DAY);
    expect(await flagUnassignedProvision()).toBe(0);
  });
  it("flags provision when the member of staff leaves, and lists it for the SENCo", async () => {
    db.provisionItem.rows.find((r) => r.id === "provJamie")!.assigneeUserId = u.taA.id;
    expect(await flagStaffLeaving(u.taA.id, "Left the school")).toBe(1);
    const list = await provisionNeedingStaff("schoolA");
    expect(list).toEqual([expect.objectContaining({ id: "provJamie", why: "Left the school" })]);
    expect(db.auditEvent.rows.some((a) => a.action === "PROVISION_STAFFING_FLAGGED")).toBe(true);
    expect(await provisionNeedingStaff("schoolB")).toEqual([]);
  });
});

describe("Section F specificity (N2)", () => {
  it("flags vague and unquantified wording", () => {
    const vague = checkItem("F-1", "Access to regular phonics support");
    expect(vague.ok).toBe(false);
    expect(vague.vague).toEqual(expect.arrayContaining(["access to", "regular"]));
    expect(vague.missing).toEqual(["who", "howOften", "howLong"]);
    const good = checkItem("F-2", "Speech and language therapist, 30 minutes, twice a week, 1:1");
    expect(good).toMatchObject({ ok: true, missing: [], vague: [] });
    expect(checkSectionF([{ itemRef: "G-1", section: "G", wording: "x" }])).toEqual([]);
  });
  it("is for school leads and the council, not other staff", async () => {
    as(u.sencoA);
    const r = await (await specificity.GET(new Request("http://t"), p("jamie"))).json();
    expect(r).toMatchObject({ flagged: 1, canRecommend: true });
    as(u.taA);
    expect((await specificity.GET(new Request("http://t"), p("jamie"))).status).toBe(403);
  });
});

describe("make-up sessions (N5, N6)", () => {
  beforeEach(() => {
    db.provisionItem.rows.find((r) => r.id === "provJamie")!.scheduleJson = { durationMinutes: 40, groupSize: 3 };
    db.expectedSession.rows.push({ id: "missed1", pupilId: "jamie", provisionItemId: "provJamie", tenantId: "schoolA", planVersionId: "planJamie", startsAt: new Date(Date.now() - 2 * DAY), endsAt: new Date(Date.now() - 2 * DAY + 1800_000), status: "NO_RECORD" });
  });
  const makeUp = (extra: Record<string, unknown> = {}) =>
    deliveryLog.POST(json({ pupilId: "jamie", provisionItemId: "provJamie", status: "DELIVERED", makesUpSessionId: "missed1", occurredAt: new Date().toISOString(), ...extra }));

  it("records one make-up with the schedule's minutes and group size, and refuses a second", async () => {
    as(u.sencoA);
    const r = await makeUp();
    expect(r.status).toBe(200);
    const rec = (await r.json()).record;
    expect(rec).toMatchObject({ makesUpSessionId: "missed1", durationMinutes: 40, groupSize: 3 });
    expect((await makeUp()).status).toBe(409);
  });
  it("refuses a make-up that is not delivered or that is tied to a session", async () => {
    as(u.sencoA);
    expect((await makeUp({ status: "MISSED", reason: "STAFF_ABSENT" })).status).toBe(400);
    expect((await makeUp({ expectedSessionId: "missed1" })).status).toBe(400);
  });
  it("counts a missed session made up once, as delivered", () => {
    const [rate] = computeRates(
      [{ id: "i", itemRef: "F-1" }],
      [{ id: "s1", provisionItemId: "i", status: "MISSED" }, { id: "s2", provisionItemId: "i", status: "DELIVERED" }],
      [
        { expectedSessionId: "s1", status: "MISSED", reason: "STAFF_ABSENT", approvalStatus: "APPROVED" },
        { expectedSessionId: "s2", status: "DELIVERED", reason: null, approvalStatus: "APPROVED" },
        { expectedSessionId: null, status: "DELIVERED", reason: null, approvalStatus: "APPROVED", makesUpSessionId: "s1" },
      ],
      true,
    );
    expect(rate).toMatchObject({ delivered: 2, expected: 2, recovered: 1 });
    expect(rate.text).toContain("1 made up");
  });
});

describe("steps, child views and adulthood areas (N8 to N13)", () => {
  it("lets the SENCo add steps and PfA tags, with validation", async () => {
    as(u.sencoA);
    const s = await steps.POST(json({ wording: "Blend three-letter words", agreedWithChild: true }), p("outJamie"));
    expect(s.status).toBe(200);
    const stepId = db.outcomeStep.rows[0].id;
    expect((await steps.POST(json({ stepId, status: "NOPE" }), p("outJamie"))).status).toBe(400);
    expect((await steps.POST(json({ stepId, status: "ACHIEVED" }), p("outJamie"))).status).toBe(200);
    expect((await outcomeRoute.PATCH(json({ pfaTags: ["FLYING"] }, "PATCH"), p("outJamie"))).status).toBe(400);
    expect((await outcomeRoute.PATCH(json({ pfaTags: ["INDEPENDENT_LIVING"] }, "PATCH"), p("outJamie"))).status).toBe(200);
    expect(db.outcome.rows.find((o) => o.id === "outJamie")!.pfaTagsJson).toEqual(["INDEPENDENT_LIVING"]);
    as(u.taA);
    expect((await steps.POST(json({ wording: "x" }), p("outJamie"))).status).toBe(403);
  });
  it("links child views and ratings only to this child's outcome and step", async () => {
    as(u.sencoA);
    expect((await voice.POST(json({ pupilId: "jamie", body: "I like reading now", method: "SPOKEN", helpedBy: "TA", pupilAgrees: true, outcomeId: "nope" }))).status).toBe(400);
    expect((await voice.POST(json({ pupilId: "jamie", body: "I like reading now", method: "SPOKEN", helpedBy: "TA", pupilAgrees: true, outcomeId: "outJamie" }))).status).toBe(200);
    expect((await ratings.POST(json({ rating: 3, evidenceRef: "obs", stepId: "nope" }), p("outJamie"))).status).toBe(400);
    const r = await (await progress.GET(new Request("http://t"), p("jamie"))).json();
    expect(r.pfaDue).toBe(true);
    expect(r.untagged).toBe(1);
    expect(r.outcomes[0].childViews).toHaveLength(1);
  });
  it("lets a parent raise a concern about one of their child's own provisions only", async () => {
    as(u.parentA);
    expect((await concerns.POST(json({ pupilId: "jamie", type: "CONCERN", body: "Phonics is not happening", targetType: "ProvisionItem", targetId: "provJamie" }))).status).toBe(200);
    db.provisionItem.rows.push({ id: "provBea", pupilId: "bea", tenantId: "schoolB", planVersionId: "x", itemRef: "F-9" });
    expect((await concerns.POST(json({ pupilId: "jamie", type: "CONCERN", body: "x", targetType: "ProvisionItem", targetId: "provBea" }))).status).toBe(400);
  });
  it("prompts preparing for adulthood from Year 9", () => {
    expect(pfaDue("Year 9", 13)).toBe(true);
    expect(pfaDue("Year 8", 13)).toBe(false);
    expect(pfaDue(null, 14)).toBe(true);
  });
});
