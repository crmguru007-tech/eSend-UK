// W10 Tribunal bundle checks against a running app on a real Postgres with the demo seed.
// Usage: DEMO_MFA_FILE=demo-mfa.json node scripts/smoke-tribunal.mjs http://localhost:3100 [out.pdf]
import { createHmac } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { PDFDocument, PDFName } from "pdf-lib";
const BASE = process.argv[2] || "http://localhost:3100";
const OUT = process.argv[3];
const MFA = process.env.DEMO_MFA_FILE ? JSON.parse(readFileSync(process.env.DEMO_MFA_FILE, "utf8")) : {};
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
  const j = await r.json();
  if (j.error === "MFA_REQUIRED" && MFA[email]) r = await post({ email, password: "Password123!", mfaCode: totp(MFA[email]) });
  const cookie = (r.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  if (!r.ok || !cookie) throw new Error(`login ${email}: ${r.status}`);
  return cookie;
}
const bundle = (cookie, id, body) => fetch(`${BASE}/api/pupils/${id}/tribunal-bundle`, { method: "POST", headers: { Cookie: cookie, Origin: BASE, "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function main() {
  const db = new PrismaClient();
  const jamie = await db.pupil.findFirst({ where: { legalName: { contains: "Jamie" } } });
  const la = await login("la@council.test");
  const senco = await login("senco@school.test");

  check("A SENCo cannot build the bundle (the LA prepares it)", (await bundle(senco, jamie.id, { preview: true })).status === 403);
  const pr = await bundle(la, jamie.id, { preview: true, appealNumber: "SE999/26/00001", hearingDate: "2027-03-01" });
  const m = await pr.json();
  check("LA officer gets a preview with an index", pr.status === 200 && m.documents?.length > 0, `${m.documents?.length} documents, ${m.totalPages} pages`);
  check("The plan is in Part Two", m.documents?.some((d) => d.part === 2 && d.title.startsWith("EHC plan")));
  check("Pages run straight through after the index", m.documents?.every((d, i, a) => i === 0 || d.firstPage === a[i - 1].firstPage + a[i - 1].pages));
  check("File name follows the Practice Direction", m.filename === `SE999 26 00001 ${jamie.legalName} FINAL BUNDLE 2027-03-01.pdf`, m.filename);
  const dl = await bundle(la, jamie.id, { appealNumber: "SE999/26/00001", hearingDate: "2027-03-01" });
  const bytes = Buffer.from(await dl.arrayBuffer());
  check("Download is a PDF", dl.status === 200 && dl.headers.get("content-type") === "application/pdf" && bytes.subarray(0, 5).toString() === "%PDF-", String(dl.status));
  const doc = await PDFDocument.load(bytes);
  check("The PDF has the previewed page count, bookmarks and no password", doc.getPageCount() === m.totalPages && !!doc.catalog.get(PDFName.of("Outlines")) && !doc.isEncrypted, `${doc.getPageCount()} pages`);
  if (OUT) writeFileSync(OUT, bytes);
  const audit = await db.auditEvent.count({ where: { action: "TRIBUNAL_BUNDLE_BUILT", entityId: jamie.id } });
  check("Building it is audited", audit === 1, String(audit));
  await db.$disconnect();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
