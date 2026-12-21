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

const access = await import("@/app/api/pupils/[id]/access/route");
const comments = await import("@/app/api/comments/route");
const concerns = await import("@/app/api/concerns/route");
const dual = await import("@/app/api/pupils/[id]/dual/route");
const observations = await import("@/app/api/observations/route");
const pupils = await import("@/app/api/pupils/route");
const sectionsRoute = await import("@/app/api/staff/[id]/sections/route");
const original = await import("@/app/api/plans/[id]/original/route");
const { restrictedSectionsFor } = await import("@/lib/sections");

let u: ReturnType<typeof seedTwoSchools>;
const as = (user: SessionUser) => (currentUser = user);
const req = (body: unknown, method = "POST") => new Request("http://t/api", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const p = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  u = seedTwoSchools(db);
  currentUser = null;
  db.dualRegistration.rows.length = 0;
  db.comment.rows.length = 0;
});

describe("per-parent access (A8)", () => {
  it("a view-only parent can read but not comment or raise concerns", async () => {
    as(u.sencoA);
    const res = await access.PUT(req({ parentAccess: { parentUserId: "parentA", access: "VIEW_ONLY" } }, "PUT"), p("jamie"));
    expect(res.status).toBe(200);
    expect((await res.json()).parents[0].access).toBe("VIEW_ONLY");
    as(u.parentA);
    expect((await comments.POST(req({ pupilId: "jamie", body: "hi" }))).status).toBe(403);
    expect((await concerns.POST(req({ pupilId: "jamie", body: "worried" }))).status).toBe(403);
    as(u.sencoA);
    await access.PUT(req({ parentAccess: { parentUserId: "parentA", access: "FULL" } }, "PUT"), p("jamie"));
    as(u.parentA);
    expect((await comments.POST(req({ pupilId: "jamie", body: "hi" }))).status).toBe(200);
  });

  it("only the home school sets it, and only for linked parents", async () => {
    as(u.sencoB);
    expect((await access.PUT(req({ parentAccess: { parentUserId: "parentA", access: "VIEW_ONLY" } }, "PUT"), p("jamie"))).status).toBe(403);
    as(u.sencoA);
    expect((await access.PUT(req({ parentAccess: { parentUserId: "parentB", access: "VIEW_ONLY" } }, "PUT"), p("jamie"))).status).toBe(404);
  });
});

describe("dual registration (A10)", () => {
  it("lets the second school read by default and record only when allowed", async () => {
    as(u.sencoA);
    expect((await dual.POST(req({ otherTenantId: "schoolA" }), p("jamie"))).status).toBe(400);
    expect((await dual.POST(req({ otherTenantId: "schoolB" }), p("jamie"))).status).toBe(200);

    as(u.sencoB);
    const list = await (await pupils.GET()).json();
    expect(list.pupils.map((x: { id: string }) => x.id).sort()).toEqual(["bea", "jamie"]);
    expect((await observations.POST(req({ pupilId: "jamie", body: "note" }))).status).toBe(403);
    expect((await dual.GET(new Request("http://t/api"), p("jamie"))).status).toBe(403);

    as(u.sencoA);
    await dual.POST(req({ otherTenantId: "schoolB", secondSchoolMay: "RECORD" }), p("jamie"));
    expect(db.dualRegistration.rows.filter((r) => !r.endedAt)).toHaveLength(1);
    as(u.sencoB);
    expect((await observations.POST(req({ pupilId: "jamie", body: "note" }))).status).toBe(200);

    as(u.sencoA);
    await dual.DELETE(new Request(`http://t/api?linkId=${db.dualRegistration.rows[0].id}`, { method: "DELETE" }), p("jamie"));
    as(u.sencoB);
    expect((await pupils.GET().then((r) => r.json())).pupils.map((x: { id: string }) => x.id)).toEqual(["bea"]);
  });
});

describe("hidden plan sections (A3)", () => {
  it("school admins hide C, D, J, K by default, classroom staff see only what concerns them, and the head can change any staff member's list", async () => {
    expect(await restrictedSectionsFor(u.adminA)).toEqual(["C", "D", "J", "K"]);
    // 360 feedback (video 3): a TA or teacher sees the parts of the plan about education by default.
    expect(await restrictedSectionsFor(u.taA)).toEqual(["C", "D", "G", "H", "J", "K"]);
    as(u.sencoA);
    expect((await sectionsRoute.PUT(req({ sections: ["C"] }, "PUT"), p("taA"))).status).toBe(403);
    as(u.adminA);
    expect((await sectionsRoute.PUT(req({ sections: ["Z"] }, "PUT"), p("taA"))).status).toBe(400);
    expect((await sectionsRoute.PUT(req({ sections: ["d", "C"] }, "PUT"), p("taA"))).status).toBe(200);
    expect(await restrictedSectionsFor(u.taA)).toEqual(["C", "D"]);
    as(u.taA);
    db.pupilAssignment.rows.push({ id: "x", pupilId: "jamie", userId: "taA", active: true });
    expect((await (await original.GET(new Request("http://t/api"), p("planJamie"))).json()).error).toBe("SECTION_RESTRICTED");
  });
});
