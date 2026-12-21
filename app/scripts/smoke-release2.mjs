// Release 2 checks (O4 questionnaires, Q3 address, V11 Decide, X1/X5 council modes, epic T requests) against a running app on a real Postgres with the demo seed.
// Usage: DEMO_MFA_FILE=demo-mfa.json node scripts/smoke-release2.mjs http://localhost:3100. Adds records; use a throwaway database.
// Needs NODE_ENV=production server started with CRON_SECRET=smoke-cron-secret.
// MFA codes come from the secrets the seed wrote: seed with DEMO_MFA_OUT=<file> and run this with the same DEMO_MFA_FILE=<file>.
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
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
  let j = await r.json();
  if (j.error === "MFA_REQUIRED" && MFA[email]) {
    r = await post({ email, password: PW, mfaCode: totp(MFA[email]) });
    j = await r.json();
  }
  const cookie = (r.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  if (!r.ok || !cookie) throw new Error(`login ${email}: ${r.status} ${JSON.stringify(j)}`);
  return cookie;
}

function client(cookie) {
  const call = async (method, path, body, raw) => {
    const r = await fetch(`${BASE}${path}`, {
      method,
      headers: { Cookie: cookie, ...(body && !raw ? { "Content-Type": "application/json" } : {}), Origin: BASE },
      body: body ? (raw ? body : JSON.stringify(body)) : undefined,
      redirect: "manual",
    });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch {}
    return { status: r.status, json, text };
  };
  return { get: (p) => call("GET", p), post: (p, b) => call("POST", p, b), put: (p, b) => call("PUT", p, b), patch: (p, b) => call("PATCH", p, b), form: (p, fd) => call("POST", p, fd, true) };
}

const ok2 = (r) => r.status >= 200 && r.status < 300;

async function main() {
  const who = {};
  for (const [k, e] of Object.entries({ senco: "senco@school.test", ta: "ta@school.test", head: "head@school.test", la: "la@council.test", laadmin: "laadmin@council.test", parent: "parent@home.test", parent2: "parent2@home.test", sys: "sysadmin@esend.test" })) {
    who[k] = client(await login(e));
  }
  const db = new PrismaClient();
  const jamie = await db.pupil.findFirst({ where: { legalName: "Jamie Smith" } });
  const aisha = await db.pupil.findFirst({ where: { legalName: "Aisha Khan" } });
  const la = await db.organisation.findFirst({ where: { type: "LA" } });

  // O4: questionnaires go out with a new review; the parent answers theirs.
  const rev = await who.senco.post("/api/reviews", { action: "create", pupilId: jamie.id, meetingDate: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10), contributors: [] });
  check("review set up", ok2(rev), String(rev.status));
  const pq = await who.parent.get(`/api/reviews/questionnaires?pupilId=${jamie.id}`);
  // Earlier runs may have set up other reviews; take this review's questionnaire.
  const mine = (pq.json?.questionnaires ?? []).filter((q) => q.reviewPackId === rev.json?.pack?.id);
  check("parent sees only their own questionnaire (O4)", mine.length === 1 && (pq.json?.questionnaires ?? []).every((q) => q.version === "PARENT"), JSON.stringify(pq.json?.questionnaires?.map((q) => q.version)));
  const ans = await who.parent.post("/api/reviews/questionnaires", { id: mine[0]?.id, answers: { progress: 4, goingWell: "Reading at home" } });
  check("parent returns the questionnaire", ok2(ans), String(ans.status));
  const sq = await who.senco.get(`/api/reviews/questionnaires?pupilId=${jamie.id}`);
  const child = (sq.json?.questionnaires ?? []).find((q) => q.version === "CHILD");
  const noHelp = await who.senco.post("/api/reviews/questionnaires", { id: child?.id, answers: { school: 4 } });
  check("child version needs who helped", noHelp.status === 400, String(noHelp.status));
  const withHelp = await who.senco.post("/api/reviews/questionnaires", { id: child?.id, answers: { school: 4, tell: "I like maths" }, helpedBy: "TA read aloud", childAgrees: true });
  check("SENCo completes the child version with the child", ok2(withHelp), String(withHelp.status));

  // Q3: restricted address.
  const setAddr = await who.senco.put(`/api/pupils/${jamie.id}/address`, { address: "Refuge, 2 Hidden Rd", restricted: true });
  check("SENCo restricts the address", ok2(setAddr), String(setAddr.status));
  const taAddr = await who.ta.get(`/api/pupils/${jamie.id}/address`);
  check("TA sees 'Restricted address' (Q3)", taAddr.json?.text === "Restricted address" && taAddr.json?.masked === true, JSON.stringify(taAddr.json));
  const taList = await who.ta.get("/api/pupils");
  check("pupil list hides it from the TA", ok2(taList) && !taList.text.includes("Hidden Rd"), String(taList.status));
  const laAddr = await who.la.get(`/api/pupils/${jamie.id}/address`);
  check("LA sees it masked too", laAddr.json?.masked === true, JSON.stringify(laAddr.json));
  const audit = await db.auditEvent.findFirst({ where: { action: "ADDRESS_RESTRICTED" } });
  check("audit records the change without the address", Boolean(audit) && !JSON.stringify(audit).includes("Hidden Rd"));

  // V11: Decide permission, separate from Amend.
  const laUser = await db.user.findFirst({ where: { email: "la@council.test" } });
  const off = await who.laadmin.put("/api/la/amenders", { userId: laUser.id, allowed: false, permission: "decide" });
  const after = await db.user.findUnique({ where: { id: laUser.id } });
  check("LA admin withdraws Decide but not Amend", ok2(off) && after.planDecideAllowed === false && after.planAmendAllowed !== false, String(off.status));
  await who.laadmin.put("/api/la/amenders", { userId: laUser.id, allowed: true, permission: "decide" });

  // T2: graduated approach for Aisha (no plan).
  const c1 = await who.senco.post("/api/graduated", { action: "save", pupilId: aisha.id, startDate: "2026-04-20", reviewDate: "2026-07-10", needsSummary: "Speech sounds", provision: [{ what: "Speech group", who: "TA", frequency: "3 x 20 min", groupSize: "3", weeks: "10" }], reviewNotes: "Some progress", nextStep: "ADJUST", reviewed: true });
  const c2 = await who.senco.post("/api/graduated", { action: "save", pupilId: aisha.id, startDate: "2026-09-07", reviewDate: "2026-11-27", needsSummary: "Speech and attention", reviewNotes: "Gap widening", nextStep: "REQUEST_ASSESSMENT", reviewed: true });
  check("two reviewed graduated approach cycles (T2)", ok2(c1) && ok2(c2) && c2.json?.cycle?.cycleNumber === 2, `${c1.status} ${c2.status}`);
  const tac = await who.ta.post("/api/graduated", { action: "save", pupilId: aisha.id, startDate: "2026-09-07" });
  check("a TA cannot write a cycle", tac.status === 403 || tac.status === 404, String(tac.status));

  // T7 to T17: the parent's request to an LA on eSEND.
  const routes = await who.parent2.get(`/api/requests?pupilId=${aisha.id}`);
  check("parent can start a parent request (T7)", routes.json?.routes?.includes("R1"), JSON.stringify(routes.json?.routes));
  const created = await who.parent2.post("/api/requests", { action: "create", pupilId: aisha.id, route: "R1" });
  const rid = created.json?.request?.id;
  check("draft started, case opened (T1)", ok2(created) && Boolean(rid), String(created.status));
  const dup = await who.parent2.post("/api/requests", { action: "create", pupilId: aisha.id, route: "R1" });
  check("second request links to the open one (T18)", dup.status === 409 && dup.json?.existingId === rid, JSON.stringify(dup.json));
  const saved = await who.parent2.post("/api/requests", { action: "save", id: rid, sections: { needs: "Speech and attention", why: "Two cycles of support, gap widening" } });
  check("draft saves", ok2(saved), String(saved.status));
  await who.parent2.put(`/api/pupils/${aisha.id}/views`, { answers: { worries: "She is falling behind" } });
  await who.parent2.post(`/api/pupils/${aisha.id}/consent`, { purpose: "ASSESSMENT_REQUEST", granted: true });
  const ready = await who.parent2.get(`/api/requests?pupilId=${aisha.id}`);
  const items = ready.json?.requests?.[0]?.readiness ?? [];
  const st = (k) => items.find((i) => i.key === k)?.status;
  check("readiness sees request, consent, views and two reviewed cycles (T11)", st("request") === "PRESENT" && st("consent") === "PRESENT" && st("parentViews") === "PRESENT" && st("apdr") === "PRESENT", JSON.stringify(items.filter((i) => i.auto).map((i) => [i.key, i.status])));
  const laDraft = await who.la.get(`/api/requests?pupilId=${aisha.id}`);
  check("LA cannot see a draft", ok2(laDraft) && (laDraft.json?.requests ?? []).length === 0, JSON.stringify(laDraft.json?.requests?.length));
  const html = await who.parent2.get(`/api/requests/${rid}/pack?format=html`);
  check("request pack has the s36 covering letter and both cycles (T13)", ok2(html) && html.text.includes("section 36 of the Children and Families Act 2014") && html.text.includes("Cycle 2"), String(html.status));
  const docx = await fetch(`${BASE}/api/requests/${rid}/pack?format=docx`, { headers: { Cookie: (await login("parent2@home.test")) } });
  check("pack downloads as Word", docx.ok && (docx.headers.get("content-type") || "").includes("wordprocessingml"), String(docx.status));
  const manifest = await who.parent2.get(`/api/requests/${rid}/pack?format=manifest`);
  check("pack has a machine-readable manifest", manifest.json?.schema === "esend.assessment-request/0.1" && /^[0-9a-f]{64}$/.test(manifest.json?.letterSha256 || ""), JSON.stringify(manifest.json?.schema));
  const noConfirm = await who.parent2.post("/api/requests", { action: "submit", id: rid });
  check("sending needs confirmation (SUB-10)", noConfirm.status === 400, String(noConfirm.status));
  const sent = await who.parent2.post("/api/requests", { action: "submit", id: rid, confirm: true });
  check("request sent through eSEND to a native LA (T14)", ok2(sent) && sent.json?.request?.status === "SUBMITTED" && sent.json?.request?.channel === "ESEND", JSON.stringify(sent.json?.request?.status));
  const laSees = await who.la.get(`/api/requests?pupilId=${aisha.id}`);
  check("LA now sees it with the tracker", laSees.json?.requests?.[0]?.tracker?.stage === "Request sent", JSON.stringify(laSees.json?.requests?.[0]?.tracker?.stage));
  const ev = await db.councilEvent.findFirst({ where: { pupilId: aisha.id, kind: "REQUEST_RECEIVED" } });
  check("logged as a council event (X1)", ev?.implementation === "NATIVE");
  const fam = await who.parent2.get(`/api/requests?pupilId=${aisha.id}`);
  const tr = fam.json?.requests?.[0]?.tracker;
  check("family tracker shows the 6-week decision date (T17)", Boolean(tr?.next?.due) && tr?.who === "The council", JSON.stringify(tr?.next));
  const schoolSees = await who.senco.get(`/api/requests?pupilId=${aisha.id}`);
  check("school sees the family's sent request", (schoolSees.json?.requests ?? []).length === 1);

  // X5: platform admin moves the LA to off-platform; council screens switch off.
  const modeSet = await who.sys.put("/api/admin/council-mode", { laId: la.id, mode: "OFF_PLATFORM" });
  check("platform admin sets the LA to off-platform (X5)", ok2(modeSet), String(modeSet.status));
  const laNoSee = await who.la.get(`/api/requests?pupilId=${aisha.id}`);
  check("LA screens off once off-platform", (laNoSee.json?.requests ?? []).length === 0);
  const amend = await who.la.post("/api/plans/amend", { pupilId: jamie.id, reason: "x", effectiveDate: "2027-01-01", changes: [] });
  check("LA amendment refused when off-platform", amend.status === 409, String(amend.status));
  const notAdmin = await who.laadmin.put("/api/admin/council-mode", { laId: la.id, mode: "NATIVE" });
  check("only the platform admin can change it", notAdmin.status === 403, String(notAdmin.status));
  await who.sys.put("/api/admin/council-mode", { laId: la.id, mode: "NATIVE" });

  const cron = await fetch(`${BASE}/api/cron/sessions`, { method: "POST", headers: { Authorization: "Bearer smoke-cron-secret" } });
  const cj = await cron.json();
  check("nightly job runs request prompts (T15)", cron.ok && cj.requestPrompts && cj.errors.length === 0, JSON.stringify(cj.requestPrompts));

  await db.$disconnect();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
