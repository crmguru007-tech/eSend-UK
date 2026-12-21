import { readFileSync } from "node:fs";
import { join } from "node:path";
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

const { requirePupilAccess } = await import("@/lib/authz");
const gov = await import("@/lib/governance");
const retention = await import("@/lib/retention");
const route = await import("@/app/api/dpo/retention/route");
const policies = await import("@/lib/company-policies");
const page = (p: string) => readFileSync(join(__dirname, "../app", p), "utf8");

let u: ReturnType<typeof seedTwoSchools>;
const refusals = () => db.auditEvent.rows.filter((a) => a.action === "PUPIL_ACCESS_REFUSED");

beforeEach(() => {
  u = seedTwoSchools(db);
  currentUser = null;
  for (const m of [db.auditEvent, db.notification, db.disposalRequest, db.deletionCertificate, db.retentionPolicy, db.concern, db.sarRequest, db.attachment]) m.rows.length = 0;
});

describe("checklist 4: refused attempts are logged", () => {
  it("logs a refused attempt to open another school's child, once per window, with the same answer to the person", async () => {
    await expect(requirePupilAccess(u.sencoB, "jamie", "read")).rejects.toMatchObject({ code: "FORBIDDEN", status: 403 });
    await expect(requirePupilAccess(u.sencoB, "jamie", "record")).rejects.toMatchObject({ status: 403 });
    expect(refusals()).toHaveLength(1);
    expect(refusals()[0]).toMatchObject({ tenantId: "schoolA", actorId: "sencoB", entityId: "jamie" });
  });

  it("does not log a child that does not exist, or access that was allowed", async () => {
    await expect(requirePupilAccess(u.sencoB, "nobody", "read")).rejects.toMatchObject({ status: 404 });
    await requirePupilAccess(u.sencoA, "jamie", "read");
    expect(refusals()).toHaveLength(0);
  });

  it("alerts the DPO to someone trying many records they cannot open", async () => {
    for (let i = 0; i < gov.ANOMALY.refusedRecordsPerDay; i++)
      db.auditEvent.rows.push({ id: `r${i}`, action: "PUPIL_ACCESS_REFUSED", actorId: "taA", actorRole: "TA", entityId: `p${i}`, entityType: "Pupil", createdAt: new Date() });
    expect(await gov.anomalyAlerts()).toBe(1);
    expect(db.notification.rows.some((n) => n.userId === "dpoA")).toBe(true);
  });
});

describe("checklist 2: deletion reaches backups", () => {
  it("the certificate says when backup copies are gone, and a restore carries the deletion out again", async () => {
    db.user.rows.push({ id: "headA", role: "HEADTEACHER", organisationId: "schoolA", name: "Head", email: "h@a" });
    const jamie = db.pupil.rows.find((p) => p.id === "jamie")!;
    Object.assign(jamie, { status: "LEFT", dateOfBirth: new Date("1990-01-01") });
    const backup = { ...jamie };
    const backupTakenAt = new Date(Date.now() - 60_000);
    const post = (body: unknown) => route.POST(new Request("http://t/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
    currentUser = u.dpoA;
    const { request } = await (await post({ action: "propose", scope: "PUPIL_RECORD", pupilId: "jamie", reason: "Period ended" })).json();
    currentUser = { ...u.sencoA, id: "headA", role: "HEADTEACHER" } as SessionUser;
    const { certificate } = await (await post({ action: "approve", id: request.id })).json();
    expect(certificate.detailsJson.backups).toMatch(/backups are kept for 35 days/);
    expect(db.pupil.rows.some((p) => p.id === "jamie")).toBe(false);

    db.pupil.rows.push(backup); // the restore brings the old row back
    const done = await retention.replayDeletionsAfterRestore(backupTakenAt);
    expect(done).toHaveLength(1);
    expect(db.pupil.rows.some((p) => p.id === "jamie")).toBe(false);
    expect(db.auditEvent.rows.some((a) => a.action === "DELETION_REPLAYED_AFTER_RESTORE")).toBe(true);
    expect(await retention.replayDeletionsAfterRestore(new Date())).toHaveLength(0);
  });
});

describe("checklist 1, 2, 3 and 9: public policies page", () => {
  it("shows company details from settings and says what is still to be confirmed", () => {
    process.env.COMPANY_NUMBER = "12345678";
    const c = policies.companyDetails();
    delete process.env.COMPANY_NUMBER;
    expect(c.number).toBe("12345678");
    expect(c.registeredOffice).toBe("To be confirmed");
    expect(policies.isConfirmed(c.registeredOffice)).toBe(false);
  });

  it("covers roles, cookies, suppliers, Article 28 terms, AI, service and security, and is linked from sign-in", () => {
    expect(policies.ROLES.some((r) => r.eSend === "Controller")).toBe(true);
    expect(policies.STORAGE.map((s) => s.name)).toEqual(expect.arrayContaining(["esend_session", "esend_secure"]));
    expect(policies.SUBPROCESSORS.find((s) => s.what === "Artificial intelligence")?.supplier).toBe("Not used");
    expect(policies.PROCESSING_TERMS.join(" ")).toMatch(/prior written approval/);
    expect(policies.AI_STATEMENT[0]).toMatch(/does not use artificial intelligence/);
    expect(policies.SECURITY.join(" ")).toMatch(/refused attempt/);
    const html = page("policies/page.tsx");
    for (const id of ["company", "roles", "cookies", "suppliers", "terms", "ai", "service", "security", "equality"]) expect(html).toContain(`id="${id}"`);
    expect(page("login/page.tsx")).toContain('href="/policies"');
  });

  it("the accessibility statement explains how to ask for a reasonable adjustment", () => {
    const html = page("accessibility/page.tsx");
    expect(html).toContain("Asking for a reasonable adjustment");
    expect(html).toContain("paper copies");
  });
});
