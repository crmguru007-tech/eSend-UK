// Finishing our side: R7 paper requests, the one-PDF evidence pack, secure email of the pack (to a stand-in
// relay), S3 timescale sign-off, and in a real browser the first-use tour and draft keeping.
// Usage: DEMO_MFA_FILE=demo-mfa.json node scripts/smoke-release5.mjs http://localhost:3100
// The app must run with MAIL_SECURE_PROVIDER=http MAIL_SECURE_HTTP_URL=http://127.0.0.1:4466/send MAIL_SECURE_ALLOW_LOCAL=1.
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import { PDFDocument, PDFName, StandardFonts } from "pdf-lib";
import { createRequire } from "node:module";
// Playwright is installed with the browser on the test machine, not as an app dependency.
const { chromium } = createRequire(import.meta.url)("playwright");
const BASE = process.argv[2] || "http://localhost:3100";
const PW = "Password123!";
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
  let r = await post({ email, password: PW });
  const j = await r.json();
  if (j.error === "MFA_REQUIRED" && MFA[email]) r = await post({ email, password: PW, mfaCode: totp(MFA[email]) });
  const cookie = (r.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  if (!r.ok || !cookie) throw new Error(`login ${email}: ${r.status}`);
  return cookie;
}
function client(cookie) {
  const call = async (method, path, body, raw) => {
    const r = await fetch(`${BASE}${path}`, { method, headers: { Cookie: cookie, Origin: BASE, ...(body && !raw ? { "Content-Type": "application/json" } : {}) }, body: body ? (raw ? body : JSON.stringify(body)) : undefined });
    const buf = Buffer.from(await r.arrayBuffer());
    let json = null;
    try { json = JSON.parse(buf.toString("utf8")); } catch {}
    return { status: r.status, json, buf, headers: r.headers };
  };
  return { cookie, get: (p) => call("GET", p), post: (p, b) => call("POST", p, b), put: (p, b) => call("PUT", p, b), form: (p, fd) => call("POST", p, fd, true) };
}
async function pdf(text) {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  d.addPage().drawText(text, { x: 50, y: 700, font: f, size: 12 });
  return Buffer.from(await d.save());
}

async function main() {
  const relay = [];
  const server = createServer((req, res) => {
    let b = "";
    req.on("data", (c) => (b += c));
    req.on("end", () => {
      relay.push({ auth: req.headers.authorization, body: JSON.parse(b) });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ messageId: `relay-${relay.length}` }));
    });
  }).listen(4466, "127.0.0.1");

  const db = new PrismaClient();
  const senco = await db.user.findUnique({ where: { email: "senco@school.test" } });
  const school = await db.organisation.findUnique({ where: { id: senco.organisationId } });
  const mk = (name) => db.pupil.create({ data: { tenantId: school.id, legalName: name, dateOfBirth: new Date("2017-02-02"), yearGroup: "Year 4" } });
  const p1 = await mk("Paper Request Child");
  const p2 = await mk("Secure Email Child");
  const who = { senco: client(await login("senco@school.test")), la: client(await login("la@council.test")), head: client(await login("head@school.test")), laadmin: client(await login("laadmin@council.test")) };

  // R7
  const received = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const fd = () => {
    const f = new FormData();
    Object.entries({ pupilId: p1.id, route: "R1", requesterName: "A Parent", receivedOn: received }).forEach(([k, v]) => f.append(k, v));
    return f;
  };
  const noScan = await who.la.form("/api/requests/paper", fd());
  check("R7: a paper request needs the scan", noScan.status === 400, String(noScan.status));
  const f2 = fd();
  f2.append("file", new Blob([await pdf("Dear council, please assess")], { type: "application/pdf" }), "scan.pdf");
  check("R7: a SENCo cannot enter a paper request", (await who.senco.form("/api/requests/paper", f2)).status === 403);
  const f3 = fd();
  f3.append("file", new Blob([await pdf("Dear council, please assess")], { type: "application/pdf" }), "scan.pdf");
  const paper = await who.la.form("/api/requests/paper", f3);
  check("R7: the council records it", paper.status === 200 && paper.json?.request?.intake === "PAPER", String(paper.status));
  const dueDays = Math.round((new Date(paper.json?.request?.decisionDueBy) - new Date(received)) / 86_400_000);
  check("R7: the 6-week date runs from the day it arrived", dueDays >= 42 && dueDays <= 46, `${dueDays} days`);

  // T13 and T14
  const la = await db.organisation.findFirst({ where: { type: "LA" } });
  const modeKey = { organisationId_key: { organisationId: la.id, key: "COUNCIL_MODE" } };
  const originalMode = await db.orgSetting.findUnique({ where: modeKey });
  const originalEmail = (await db.laDirectoryEntry.findFirst({ where: { organisationId: la.id } }))?.intakeEmail ?? null;
  await db.orgSetting.upsert({ where: { organisationId_key: { organisationId: la.id, key: "COUNCIL_MODE" } }, create: { organisationId: la.id, key: "COUNCIL_MODE", value: "OFF_PLATFORM" }, update: { value: "OFF_PLATFORM" } });
  await db.laDirectoryEntry.updateMany({ where: { organisationId: la.id }, data: { intakeEmail: "sen.requests@anytown.gov.uk" } });
  const draft = await who.senco.post("/api/requests", { action: "create", pupilId: p2.id, route: "R4" });
  const rid = draft.json?.request?.id;
  check("A SENCo starts a school request", draft.status === 200 && !!rid, String(draft.status));
  await who.senco.post("/api/requests", { action: "save", id: rid, sections: { needs: "Reading and attention", why: "Support has not been enough" } });
  const pk = await who.senco.get(`/api/requests/${rid}/pack?format=pdf`);
  const doc = pk.status === 200 ? await PDFDocument.load(pk.buf) : null;
  check("T13: the pack downloads as one bookmarked PDF", !!doc && !!doc.catalog.get(PDFName.of("Outlines")) && doc.getPageCount() === Number(pk.headers.get("x-esend-pages")), `${doc?.getPageCount()} pages`);
  check("T13: with no uploaded files it is PDF/A-2b", pk.headers.get("x-esend-pdfa") === "2b", pk.headers.get("x-esend-pdfa"));
  const list = await who.senco.get(`/api/requests?pupilId=${p2.id}`);
  check("T14: secure email is offered to the published gov.uk address", list.json?.requests?.[0]?.secureEmail?.to === "sen.requests@anytown.gov.uk", JSON.stringify(list.json?.requests?.[0]?.secureEmail));
  const early = await who.senco.post("/api/requests", { action: "sendSecure", id: rid, confirm: true });
  check("360 (video 11): not sent until collated and agreed with the parent", early.json?.error === "NOT_READY_TO_SEND", JSON.stringify(early.json).slice(0, 160));
  await who.senco.post("/api/requests", { action: "save", id: rid, familyInformed: true, familyInformedAt: new Date().toISOString().slice(0, 10), familyView: "AGREES", evidence: Object.fromEntries(["request", "consent", "childViews", "parentViews", "ypViews", "apdr", "files", "provisionMap", "attainment", "earlyYears", "post16", "behaviour", "healthcarePlan", "earlyHelp", "ep", "salt", "ot", "paediatric", "camhs", "chronology", "homeEvidence"].map((k) => [k, { status: "HELD_ELSEWHERE" }])), preSubmit: { metParent: true, whyNotOrdinary: true, docsDated: true, adviceFollowed: true } });
  const send = await who.senco.post("/api/requests", { action: "sendSecure", id: rid, confirm: true });
  const att = relay[0]?.body?.attachments?.[0];
  check("T14: eSEND sends it with TLS required and the PDF attached", send.status === 200 && relay.length === 1 && relay[0].body.requireTls === true && Buffer.from(att?.contentBase64 ?? "", "base64").subarray(0, 5).toString() === "%PDF-", String(send.status));
  check("T14: the request is sent, with the relay's reference as proof", send.json?.request?.status === "SUBMITTED" && send.json?.request?.reference === "relay-1" && /SHA-256/.test(send.json?.request?.deliveryNote ?? ""));
  if (originalMode) await db.orgSetting.update({ where: modeKey, data: { value: originalMode.value } });
  else await db.orgSetting.delete({ where: modeKey });
  await db.laDirectoryEntry.updateMany({ where: { organisationId: la.id }, data: { intakeEmail: originalEmail } });

  // S3
  const noReason = await who.head.put("/api/settings", { concernAckDays: 3 });
  check("S3: changing a timescale needs a reason", noReason.status === 400 && noReason.json?.error === "REASON_REQUIRED");
  const illegal = await who.head.put("/api/settings", { reviewLaDecisionWeeksAfter: 6, reason: "Short staffed" });
  check("S3: a setting beyond the law's limit is refused", illegal.status === 400 && JSON.stringify(illegal.json).includes("20(10)"));
  const prop = await who.head.put("/api/settings", { concernAckDays: 3, reason: "Governors agreed" });
  check("S3: the head's change waits for sign-off", prop.status === 200 && prop.json?.proposal?.status === "PROPOSED");
  const before = await who.head.get("/api/settings");
  check("S3: nothing changes until it is signed off", before.json?.values?.concernAckDays !== 3);
  const ok = await who.laadmin.post("/api/settings/changes", { id: prop.json?.proposal?.id, action: "approve", note: "Checked" });
  const after = await who.head.get("/api/settings");
  check("S3: the council admin signs it off and it takes effect", ok.status === 200 && after.json?.values?.concernAckDays === 3, String(ok.status));

  // W14 and W6 in a real browser
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext();
    const [name, value] = who.head.cookie.split("=");
    await ctx.addCookies([{ name, value, url: BASE }]);
    const page = await ctx.newPage();
    await page.goto(`${BASE}/app`);
    const tour = page.getByRole("dialog", { name: "Welcome to eSEND" });
    check("W14: the tour shows on the first visit", await tour.isVisible().catch(() => false));
    await page.getByRole("button", { name: "Skip the tour" }).click();
    await page.reload();
    check("W14: once skipped it does not come back", !(await page.getByRole("dialog", { name: "Welcome to eSEND" }).isVisible().catch(() => false)));
    await page.goto(`${BASE}/app/pupils/${p2.id}`);
    await page.waitForLoadState("networkidle");
    const box = page.locator("main textarea:not([data-no-draft])").first();
    if (await box.count()) {
      await box.fill("Half-written note that must survive a reload");
      await page.waitForTimeout(6000);
      await page.reload();
      await page.waitForLoadState("networkidle");
      // The box may sit behind a button: compare session storage, which is what the restore reads.
      const kept = await page.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith("esend-draft:auto:")).map((k) => sessionStorage.getItem(k)).join("|"));
      check("W6: what was typed is kept in the tab across a reload", kept.includes("Half-written note"), kept.slice(0, 80));
      const again = page.locator("main textarea:not([data-no-draft])").first();
      check("W6: and put back into the empty box", (await again.count()) > 0 && (await again.inputValue()) === "Half-written note that must survive a reload");
    } else check("W6: a text box is on the child's page", false, "no textarea found");
  } finally {
    await browser.close();
  }

  server.close();
  await db.$disconnect();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
