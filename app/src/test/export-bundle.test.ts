import { unzipSync, strFromU8 } from "fflate";
import { createHash } from "node:crypto";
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
const transfer = await import("@/app/api/pupils/[id]/transfer/route");
const schoolExport = await import("@/app/api/school/export/route");
const retention = await import("@/app/api/dpo/retention/route");
const approvals = await import("@/app/api/dpo/export-approvals/route");
const ap = (body: unknown) => approvals.POST(new Request("http://t/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));

let u: ReturnType<typeof seedTwoSchools>;
const as = (user: SessionUser) => (currentUser = user);
const p = (id: string) => ({ params: Promise.resolve({ id }) });
const unzip = async (res: Response) => unzipSync(new Uint8Array(await res.arrayBuffer()));
const post = (body: unknown) => retention.POST(new Request("http://t/api", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
const headA = () => ({ ...u.sencoA, id: "headA", role: "HEADTEACHER" }) as SessionUser;

beforeEach(() => {
  u = seedTwoSchools(db);
  currentUser = null;
  for (const m of [db.disposalRequest, db.deletionCertificate, db.concern, db.sarRequest, db.attachment, db.auditEvent]) m.rows.length = 0;
  db.user.rows.push({ id: "headA", role: "HEADTEACHER", organisationId: "schoolA", name: "Head", email: "h@a" });
  db.ehcpVersion.rows.forEach((v) => delete v.originalFileKey);
  db.observation.rows.push({ id: "o1", pupilId: "jamie", tenantId: "schoolA", authorId: "taA", body: "=HYPERLINK(\"x\")" });
});

describe("pupil transfer and contract-end export (K10, K11)", () => {
  it("bundles every table with a checksummed manifest; formulas are defused in CSV", async () => {
    as(u.sencoA);
    const files = await unzip(await transfer.GET(new Request("http://t/api"), p("jamie")));
    const manifest = JSON.parse(strFromU8(files["manifest.json"]));
    expect(manifest.format).toBe("esend-record-bundle/1");
    expect(manifest.counts.observation).toBe(1);
    for (const [name, hash] of Object.entries(manifest.files)) expect(createHash("sha256").update(files[name]).digest("hex")).toBe(hash);
    expect(strFromU8(files["records/observation.csv"])).toContain("'=HYPERLINK");
    expect(JSON.parse(strFromU8(files["people.json"])).map((x: { id: string }) => x.id)).toContain("taA");
    as(u.taA);
    expect((await transfer.GET(new Request("http://t/api"), p("jamie"))).status).toBe(403);
    as(u.sencoB);
    expect((await transfer.GET(new Request("http://t/api"), p("jamie"))).status).toBe(403);
  });

  it("deletes everything at contract end only after the export and a second person's approval", async () => {
    as(headA());
    const { request } = await (await post({ action: "propose", scope: "CONTRACT_END", reason: "Contract ended" })).json();
    as(u.dpoA);
    expect((await post({ action: "approve", id: request.id })).status).toBe(409);
    as(headA());
    const exportUrl = new Request("http://t/api/school/export");
    // Q14: a bulk export needs a second person's approval.
    expect((await schoolExport.GET(exportUrl)).status).toBe(409);
    const { approval } = await (await ap({ action: "request", kind: "SCHOOL_EXPORT", reason: "End of contract" })).json();
    expect((await ap({ action: "decide", id: approval.id, approve: true })).status).toBe(403);
    as(u.dpoA);
    expect((await ap({ action: "decide", id: approval.id, approve: true })).status).toBe(200);
    as(headA());
    const files = await unzip(await schoolExport.GET(exportUrl));
    expect((await schoolExport.GET(exportUrl)).status).toBe(409);
    expect(Object.keys(files).some((f) => f.startsWith("pupils/jamie/"))).toBe(true);
    expect(Object.keys(files).some((f) => f.includes("bea"))).toBe(false);
    as(u.dpoA);
    const { certificate } = await (await post({ action: "approve", id: request.id })).json();
    expect(certificate.detailsJson.deleted.pupils).toBe(1);
    expect(db.pupil.rows.filter((x) => x.tenantId === "schoolA")).toHaveLength(0);
    expect(db.pupil.rows.some((x) => x.id === "bea")).toBe(true);
    expect(db.user.rows.filter((x) => x.organisationId === "schoolA").every((x) => x.accessRevokedAt)).toBe(true);
  });
});
