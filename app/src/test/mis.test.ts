import { beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import type { SessionUser } from "@/lib/auth";
import { createFakePrisma } from "./fake-prisma";
import { seedTwoSchools } from "./tenant-fixture";

/** W2: the MIS link, against test data. */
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

const mis = await import("@/lib/mis");
const route = await import("@/app/api/mis/route");
const reviews = await import("@/app/api/reviews/route");

const dir = mkdtempSync(join(tmpdir(), "mis-"));
const file = join(dir, "mis.json");
const NOW = new Date("2026-12-11T12:00:00Z");
let u: ReturnType<typeof seedTwoSchools>;
const head = { id: "headA", email: "head@a.test", name: "Head A", role: "HEADTEACHER", organisationId: "schoolA", identityPool: "professional", mfaEnabled: false, authAt: new Date() } as SessionUser;

function setMis(data: unknown) {
  writeFileSync(file, JSON.stringify(data));
  process.env.MIS_MOCK_FILE = file;
}

beforeEach(() => {
  u = seedTwoSchools(db);
  Object.assign(db.pupil.rows.find((p) => p.id === "jamie")!, { upn: "A123456789012", dateOfBirth: new Date("2016-03-04"), yearGroup: "Year 4", senStatus: "EHCP" });
  db.pupil.rows.push({ id: "noupn", tenantId: "schoolA", legalName: "No Upn", status: "ACTIVE", dateOfBirth: new Date("2016-01-01") });
  db.pupil.rows.push({ id: "gone", tenantId: "schoolA", legalName: "Gone Away", status: "ACTIVE", upn: "Z999", dateOfBirth: new Date("2016-01-01") });
  db.orgSetting.rows.push({ id: "m1", organisationId: "schoolA", key: "mis.provider", value: "mock" }, { id: "m2", organisationId: "schoolA", key: "mis.ref", value: "A-REF" });
  setMis({
    "A-REF": {
      pupils: [
        { upn: "a123456789012", legalName: "Jamie  SMITH", dateOfBirth: "2016-03-05", yearGroup: "Year 5", senStatus: "K" },
        { upn: "B1", legalName: "New Child", senStatus: "E" },
        { upn: "B2", legalName: "Not Send", senStatus: "N" },
        { upn: "B3", legalName: "Left Child", senStatus: "K", leftOn: "2026-10-01" },
      ],
      attendance: [{ upn: "A123456789012", possibleSessions: 140, presentSessions: 126, unauthorisedSessions: 6 }],
    },
    "B-REF": { pupils: [{ upn: "X", legalName: "Bea Jones" }] },
  });
  currentUser = head;
});

describe("W2 MIS link", () => {
  it("academic year starts on 1 September", () => {
    expect(mis.academicYearStart(new Date("2026-12-11")).toISOString().slice(0, 10)).toBe("2026-09-01");
    expect(mis.academicYearStart(new Date("2027-03-01")).toISOString().slice(0, 10)).toBe("2026-09-01");
  });

  it("matches by UPN, updates year group and attendance, reports the rest without overwriting", async () => {
    const out = await mis.syncSchool("schoolA", { id: "headA", role: "HEADTEACHER" }, NOW);
    expect(out.status).toBe("OK");
    expect(out.summary).toMatchObject({ misPupils: 4, matched: 1, yearGroupsUpdated: 1, attendanceUpdated: 1, eSendWithoutUpn: 1, leftOrNotOnRoll: 1, senRegisterNotOnESend: 1 });
    const jamie = db.pupil.rows.find((p) => p.id === "jamie")!;
    expect(jamie.yearGroup).toBe("Year 5");
    expect(jamie.legalName).toBe("Jamie Smith");
    expect(out.detail!.differences.map((d) => d.field).sort()).toEqual(["dateOfBirth", "senStatus"]);
    expect(out.detail!.leftOrNotOnRoll[0].pupilId).toBe("gone");
    expect(out.detail!.senRegisterNotOnESend).toEqual([{ upn: "B1", name: "New Child", senStatus: "E" }]);
    const att = db.attainmentSummary.rows.find((r) => r.pupilId === "jamie")!;
    expect(att.attendancePercent).toBe(90);
    expect(att.attendanceSource).toBe("MIS");
    expect(att.unauthorisedAbsences).toBe(6);
    expect(att.attendancePeriod).toBe("1 Sept 2026 to 11 Dec 2026");
    // No pupils created; nothing about pupils kept in the stored run.
    expect(db.pupil.rows.some((p) => p.legalName === "New Child")).toBe(false);
    const run = db.misSyncRun.rows[0];
    expect(JSON.stringify(run.summaryJson)).not.toContain("New Child");
    expect(db.auditEvent.rows.some((a) => a.action === "MIS_SYNC")).toBe(true);
  });

  it("never touches another school's pupils", async () => {
    await mis.syncSchool("schoolA", { id: "headA" }, NOW);
    expect(db.pupil.rows.find((p) => p.id === "bea")!.yearGroup).toBeUndefined();
  });

  it("records a failure when not set up or the MIS cannot be read", async () => {
    expect((await mis.syncSchool("schoolB", { id: null }, NOW)).error).toBe("MIS_NOT_CONFIGURED");
    process.env.MIS_MOCK_FILE = join(dir, "missing.json");
    const out = await mis.syncSchool("schoolA", { id: null }, NOW);
    expect(out.status).toBe("FAILED");
    expect(db.misSyncRun.rows.filter((r) => r.status === "FAILED")).toHaveLength(2);
  });

  it("http provider uses the configured base and bearer token, https only", async () => {
    db.orgSetting.rows.find((r) => r.key === "mis.provider")!.value = "http";
    process.env.MIS_HTTP_BASE_URL = "http://mis.example";
    expect((await mis.syncSchool("schoolA", { id: null }, NOW)).error).toBe("MIS_NOT_CONFIGURED");
    process.env.MIS_HTTP_BASE_URL = "https://mis.example/v1";
    process.env.MIS_HTTP_TOKEN = "tok";
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      seen.push(`${url} ${(init.headers as Record<string, string>).Authorization}`);
      return Response.json(url.includes("/pupils") ? { pupils: [{ upn: "A123456789012", yearGroup: "Year 6" }] } : { attendance: [] });
    }));
    const out = await mis.syncSchool("schoolA", { id: null }, NOW);
    vi.unstubAllGlobals();
    expect(out.status).toBe("OK");
    expect(seen).toContain("https://mis.example/v1/schools/A-REF/pupils Bearer tok");
    expect(seen.some((s) => s.startsWith("https://mis.example/v1/schools/A-REF/attendance?from=2026-09-01&to=2026-12-11"))).toBe(true);
  });

  it("route: SENCo can run it, a TA cannot, only the head sets it up (with recent sign-in)", async () => {
    currentUser = u.taA;
    expect((await route.POST()).status).toBe(403);
    currentUser = u.sencoA;
    expect((await route.POST()).status).toBe(200);
    expect((await route.PUT(new Request("http://t", { method: "PUT", body: JSON.stringify({ provider: null }) }))).status).toBe(403);
    currentUser = { ...head, authAt: new Date(Date.now() - 60 * 60 * 1000) };
    expect((await route.PUT(new Request("http://t", { method: "PUT", body: JSON.stringify({ provider: null }) }))).status).toBe(401);
    currentUser = head;
    expect((await route.PUT(new Request("http://t", { method: "PUT", body: JSON.stringify({ provider: "ftp", ref: "x" }) }))).status).toBe(400);
    const off = await route.PUT(new Request("http://t", { method: "PUT", body: JSON.stringify({ provider: null }) }));
    expect((await off.json()).config).toEqual({ provider: null, ref: null });
    currentUser = u.la1;
    expect((await route.GET()).status).toBe(403);
  });

  it("review pack can take the MIS attendance figure", async () => {
    await mis.syncSchool("schoolA", { id: "headA" }, NOW);
    const pack = db.reviewPack.rows.find((p) => p.pupilId === "jamie")!;
    pack.status = "DRAFT";
    currentUser = u.sencoA;
    const res = await reviews.POST(
      new Request("http://t/api/reviews", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "setAttendance", packId: pack.id, fromMis: true }) })
    );
    expect(res.status).toBe(200);
    expect(pack.attendanceJson).toMatchObject({ percent: 90, period: "1 Sept 2026 to 11 Dec 2026" });
    expect(String((pack.attendanceJson as { source: string }).source)).toContain("School MIS");
  });
});
