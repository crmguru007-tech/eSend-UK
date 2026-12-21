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

const timelineRoute = await import("@/app/api/pupils/[id]/timeline/route");
const commentsRoute = await import("@/app/api/comments/route");
const observationsRoute = await import("@/app/api/observations/route");
const { timelineCsv } = await import("@/lib/timeline");

let u: ReturnType<typeof seedTwoSchools>;
const day = (d: string) => new Date(`${d}T10:00:00Z`);

beforeEach(() => {
  u = seedTwoSchools(db);
  currentUser = null;
  db.deliveryRecord.rows.length = 0;
  db.deliveryRecord.rows.push(
    { id: "d1", pupilId: "jamie", tenantId: "schoolA", provisionItemId: "provJamie", authorId: "taA", authorRole: "TA", status: "DELIVERED", note: "worked on phonics", occurredAt: day("2026-11-02"), approvalStatus: "AUTO_PUBLISHED", audience: "STAFF", lateEntry: false },
    { id: "d2", pupilId: "jamie", tenantId: "schoolA", provisionItemId: "provJamie", authorId: "taA", authorRole: "TA", status: "NOT_DELIVERED", reason: "STAFF_ABSENT", note: null, occurredAt: day("2026-11-20"), approvalStatus: "SUBMITTED", audience: "STAFF", lateEntry: true }
  );
  db.observation.rows.push(
    { id: "o1", pupilId: "jamie", tenantId: "schoolA", authorId: "taA", authorRole: "TA", body: "private note", audience: "SENCO_ONLY", approvalStatus: "SUBMITTED", createdAt: day("2026-11-05") },
    { id: "o2", pupilId: "jamie", tenantId: "schoolA", authorId: "taA", authorRole: "TA", body: "great progress", audience: "PARENT", approvalStatus: "APPROVED", createdAt: day("2026-11-06") }
  );
  db.comment.rows.push({ id: "c1", pupilId: "jamie", tenantId: "schoolA", authorId: "sencoA", authorRole: "SENCO", body: "=HYPERLINK(\"x\")", audience: "STAFF", approvalStatus: "APPROVED", withdrawnAt: null, createdAt: day("2026-11-07") });
  db.report.rows.length = 0;
  db.concern.rows.length = 0;
});

const get = async (user: SessionUser, query = "", pupil = "jamie") => {
  currentUser = user;
  return timelineRoute.GET(new Request(`http://test.local/api/pupils/${pupil}/timeline?${query}`), {
    params: Promise.resolve({ id: pupil }),
  });
};
const ids = async (res: Response) => ((await res.json()).items as { id: string }[]).map((i) => i.id);

describe("evidence timeline (G1)", () => {
  it("shows staff everything in date order, newest first", async () => {
    expect(await ids(await get(u.sencoA))).toEqual(["d2", "c1", "o2", "o1", "d1"]);
  });

  it("filters by date range and type", async () => {
    expect(await ids(await get(u.sencoA, "from=2026-11-05&to=2026-11-06"))).toEqual(["o2", "o1"]);
    expect(await ids(await get(u.sencoA, "types=delivery"))).toEqual(["d2", "d1"]);
  });

  it("hides SENCo-only notes from other staff unless they wrote them", async () => {
    expect(await ids(await get(u.adminA))).toEqual(["d2", "c1", "d1"]); // school admin: no observations
    db.pupilAssignment.rows.push({ id: "as1", pupilId: "jamie", userId: "taA", active: true, endedAt: null });
    expect(await ids(await get(u.taA))).toContain("o1"); // author
  });

  it("shows families only published delivery and approved parent-facing notes, never a TA's own words", async () => {
    // 360 feedback (video 3): a TA's note stays between the TA and the SENCo, even once approved.
    expect(await ids(await get(u.parentA))).toEqual(["d1"]);
    const d1 = (await (await get(u.parentA)).json()).items[0];
    expect(d1.summary).not.toContain("phonics");
    db.observation.rows.find((o) => o.id === "o2")!.authorId = "sencoA";
    db.observation.rows.find((o) => o.id === "o2")!.authorRole = "SENCO";
    expect(await ids(await get(u.parentA))).toEqual(["o2", "d1"]);
  });

  it("strips narrative from delivery lines for the LA", async () => {
    const body = await (await get(u.la1)).json();
    expect(body.items.map((i: { id: string }) => i.id)).toEqual(["d2", "d1"]);
    expect(body.items[1].summary).toBe("DELIVERED");
  });

  it("refuses other schools and other families", async () => {
    expect((await get(u.sencoB)).status).toBe(403);
    expect((await get(u.parentB)).status).toBe(403);
  });

  it("exports CSV with formula injection neutralised and audits it (G4)", async () => {
    const res = await get(u.sencoA, "format=csv");
    expect(res.headers.get("content-type")).toContain("text/csv");
    const csv = await res.text();
    expect(csv.split("\r\n")[0]).toBe("date,type,provision,outcome,author,role,status,audience,late,summary");
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(db.auditEvent.rows.some((r) => r.action === "TIMELINE_EXPORT")).toBe(true);
  });

  it("quotes commas and newlines", () => {
    const csv = timelineCsv([{ id: "x", type: "comment", at: new Date(0), authorId: null, authorName: "A, B", authorRole: null, provisionItemId: null, provisionRef: null, outcomeId: null, outcomeRef: null, status: null, audience: null, summary: "line1\nline2", lateEntry: false }]);
    expect(csv).toContain('"A, B"');
    expect(csv).toContain('"line1\nline2"');
  });
});

describe("observation and comment input (D3, E3)", () => {
  const post = (body: unknown) =>
    new Request("http://test.local/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

  it("rejects empty notes and unknown audiences", async () => {
    currentUser = u.sencoA;
    expect((await observationsRoute.POST(post({ pupilId: "jamie", body: "   " }))).status).toBe(400);
    expect((await observationsRoute.POST(post({ pupilId: "jamie", body: "ok", audience: "EVERYONE" }))).status).toBe(400);
    expect((await commentsRoute.POST(post({ pupilId: "jamie", body: "x".repeat(5001) }))).status).toBe(400);
  });

  it("keeps a family comment parent-facing and awaiting approval whatever they send", async () => {
    currentUser = u.parentA;
    const res = await commentsRoute.POST(post({ pupilId: "jamie", body: "Thanks", audience: "STAFF" }));
    expect(res.status).toBe(200);
    const { comment } = await res.json();
    expect(comment.audience).toBe("PARENT");
    expect(comment.approvalStatus).toBe("SUBMITTED");
  });
});
