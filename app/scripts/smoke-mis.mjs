// W2 MIS link checks against a running app on a real Postgres with the demo seed, using test data.
// The app must be started with MIS_ALLOW_MOCK=1 and MIS_MOCK_FILE=/tmp/mis-smoke.json (this script writes that file).
// Usage: DEMO_MFA_FILE=demo-mfa.json node scripts/smoke-mis.mjs http://localhost:3100
import { createHmac } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
const BASE = process.argv[2] || "http://localhost:3100";
const MFA = process.env.DEMO_MFA_FILE ? JSON.parse(readFileSync(process.env.DEMO_MFA_FILE, "utf8")) : {};
const FILE = process.env.MIS_MOCK_FILE || "/tmp/mis-smoke.json";

function b32(s) {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of s.replace(/=+$/, "").toUpperCase()) bits += A.indexOf(c).toString(2).padStart(5, "0");
  const out = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}
function totp(secret, step = Math.floor(Date.now() / 30000)) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(step));
  const h = createHmac("sha1", b32(secret)).update(buf).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, "0");
}
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " :: " + detail : ""}`);
}
async function login(email) {
  const post = (body) => fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  let r = await post({ email, password: "Password123!" });
  let j = await r.json();
  if (j.error === "MFA_REQUIRED" && MFA[email]) r = await post({ email, password: "Password123!", mfaCode: totp(MFA[email]) });
  const cookie = (r.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  if (!r.ok || !cookie) throw new Error(`login ${email}: ${r.status}`);
  return cookie;
}
const call = (cookie) => async (method, path, body) => {
  const r = await fetch(`${BASE}${path}`, { method, headers: { Cookie: cookie, Origin: BASE, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, json: await r.json().catch(() => null) };
};

async function main() {
  const db = new PrismaClient();
  const head = await db.user.findUnique({ where: { email: "head@school.test" } });
  const pupils = await db.pupil.findMany({ where: { tenantId: head.organisationId, status: "ACTIVE" } });
  const withUpn = pupils.filter((p) => p.upn);
  const first = withUpn[0];
  writeFileSync(FILE, JSON.stringify({
    DEMO: {
      pupils: [
        ...withUpn.map((p, i) => ({ upn: p.upn, legalName: p.legalName, dateOfBirth: p.dateOfBirth.toISOString().slice(0, 10), yearGroup: i === 0 ? "Year 11" : p.yearGroup })),
        { upn: "SMOKE0000001", legalName: "Smoke New Child", senStatus: "K" },
      ],
      attendance: [{ upn: first.upn, possibleSessions: 100, presentSessions: 87, unauthorisedSessions: 4 }],
    },
  }));
  const h = call(await login("head@school.test"));
  const ta = call(await login("ta@school.test"));

  check("A TA cannot run the MIS link", (await ta("POST", "/api/mis")).status === 403);
  const before = await h("POST", "/api/mis");
  check("Before set-up the run fails with a clear reason", before.status === 502 && before.json?.error === "MIS_NOT_CONFIGURED", JSON.stringify(before.json));
  const cfg = await h("PUT", "/api/mis", { provider: "mock", ref: "DEMO" });
  check("The head sets up the link", cfg.status === 200 && cfg.json?.config?.ref === "DEMO", String(cfg.status));
  const run = await h("POST", "/api/mis");
  check("The run works and matches the school's pupils by UPN", run.status === 200 && run.json?.summary?.matched === withUpn.length, JSON.stringify(run.json?.summary));
  check("It lists the SEN-register child who is not on eSEND", run.json?.detail?.senRegisterNotOnESend?.some((p) => p.upn === "SMOKE0000001"));
  const p1 = await db.pupil.findUnique({ where: { id: first.id } });
  check("The year group came from the MIS", p1.yearGroup === "Year 11", p1.yearGroup);
  const att = await h("GET", `/api/pupils/${first.id}/attainment`);
  check("Attendance shows 87% from the MIS", att.json?.summary?.attendancePercent === 87 && att.json?.summary?.attendanceSource === "MIS", JSON.stringify(att.json?.summary?.attendancePercent));
  check("No pupil was created", (await db.pupil.count({ where: { legalName: "Smoke New Child" } })) === 0);
  const status = await h("GET", "/api/mis");
  check("The run is listed with no pupil names stored", status.json?.runs?.[0]?.status === "OK" && !JSON.stringify(status.json.runs).includes("Smoke New Child"));
  const audit = await db.auditEvent.count({ where: { action: { in: ["MIS_SYNC", "MIS_CONFIGURED"] } } });
  check("Set-up and run are audited", audit >= 2, String(audit));
  await db.$disconnect();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
