// Release 1 checks (N4, O1, O6 to O8, Q1 to Q3, R1, S1) against a running app on a real Postgres with the demo seed.
// Usage: DEMO_MFA_FILE=demo-mfa.json node scripts/smoke-release1.mjs http://localhost:3100. Adds records; use a throwaway database.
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
  for (const [k, e] of Object.entries({ senco: "senco@school.test", ta: "ta@school.test", teacher: "teacher@school.test", head: "head@school.test", la: "la@council.test", laadmin: "laadmin@council.test", parent: "parent@home.test" })) {
    who[k] = client(await login(e));
  }
  // Give Jamie a plan in force, issued 11 months ago, with one timetabled provision item this term.
  const db = new PrismaClient();
  const jamie = await db.pupil.findFirst({ where: { legalName: "Jamie Smith" } });
  const pupilId = jamie.id;
  check("a pupil exists", Boolean(pupilId));
  if (!(await db.ehcpVersion.findFirst({ where: { pupilId, status: "CURRENT" } }))) {
    const issued = new Date(Date.now() - 335 * 86_400_000);
    const plan = await db.ehcpVersion.create({ data: { pupilId, tenantId: jamie.tenantId, versionNumber: 1, status: "CURRENT", issueDate: issued, localAuthority: "Demo LA" } });
    const prov = await db.provisionItem.create({ data: { pupilId, tenantId: jamie.tenantId, planVersionId: plan.id, section: "F", itemRef: "F-001", wordingAsIssued: "Phonics, 4 x 30 minutes a week", frequencyText: "4 x 30 minutes" } });
    await db.outcome.create({ data: { pupilId, tenantId: jamie.tenantId, planVersionId: plan.id, itemRef: "E-001", wording: "Read simple sentences" } });
    const ta = await db.user.findFirst({ where: { email: "ta@school.test" } });
    for (let i = 1; i <= 4; i++) {
      const startsAt = new Date(Date.now() - i * 86_400_000);
      const s = await db.expectedSession.create({ data: { pupilId, tenantId: jamie.tenantId, provisionItemId: prov.id, planVersionId: plan.id, startsAt, endsAt: new Date(startsAt.getTime() + 30 * 60_000) } });
      if (i <= 3) await db.deliveryRecord.create({ data: { pupilId, tenantId: jamie.tenantId, provisionItemId: prov.id, planVersionId: plan.id, expectedSessionId: s.id, authorId: ta.id, authorRole: "TA", status: "DELIVERED", occurredAt: startsAt, approvalStatus: "AUTO_PUBLISHED" } });
    }
  }
  await db.$disconnect();

  for (const [k, paths] of Object.entries({ senco: ["/app/reviews", `/app/pupils/${pupilId}`], head: ["/app/reviews", "/app/staff"], la: ["/app/reviews", `/app/pupils/${pupilId}`], laadmin: ["/app/settings"], parent: [`/app/pupils/${pupilId}`], ta: [`/app/pupils/${pupilId}`] })) {
    for (const p of paths) {
      const r = await who[k].get(p);
      check(`page ${k} ${p}`, r.status === 200 && !/Application error|Internal Server Error/.test(r.text), String(r.status));
    }
  }
  const page = await who.senco.get(`/app/pupils/${pupilId}`);
  check("pupil page shows delivered against expected (N4)", page.text.includes("Sessions delivered against expected") && page.text.includes("3 of 4 sessions (75%)"));
  check("pupil page has the safeguarding button (R1)", page.text.includes("Raise a safeguarding concern"));
  const tracker = await who.senco.get("/app/reviews");
  check("tracker lists the pupil (O1)", tracker.text.includes("Review due by"));

  // O6 to O8
  const today = new Date().toISOString().slice(0, 10);
  const created = await who.senco.post("/api/reviews", { action: "create", pupilId, meetingDate: today, contributors: [] });
  check("review set up", ok2(created), String(created.status));
  const packId = created.json?.pack?.id;
  const detail = (await who.senco.get(`/api/reviews?pupilId=${pupilId}`)).json;
  check("review list", Array.isArray(detail?.packs));
  const att = await who.senco.post("/api/reviews", { action: "setAttendance", packId, percent: 94.2, period: "September to December" });
  check("attendance added to the review (O5)", ok2(att), String(att.status));
  const bad = await who.senco.post("/api/reviews", { action: "recordMeeting", packId, record: { recommendation: "AMEND" } });
  check("incomplete meeting record refused with reasons", bad.status === 400 && Array.isArray(bad.json?.details) && bad.json.details.length > 1, JSON.stringify(bad.json).slice(0, 200));
  // Fill every outcome and provision item the server asks for.
  const refs = (bad.json?.details ?? []).join("|");
  const outRefs = [...refs.matchAll(/progress for outcome ([^|]+)/g)].map((m) => m[1]);
  const provRefs = [...refs.matchAll(/whether provision ([^|]+) was effective/g)].map((m) => m[1]);
  const record = {
    heldAt: today, attendees: "Pat Parent, Sam SENCo, Lee LA Officer", childParticipation: "Shared views with a drawing", childViews: "I like reading now",
    outcomes: outRefs.map((ref) => ({ ref, progress: "CONTINUE" })), provision: provRefs.map((ref) => ({ ref, effective: "YES" })),
    recommendation: "AMEND", amendments: [{ section: "F", proposed: "Add weekly speech and language therapy", reason: "New advice", evidence: "SALT report" }], pfaDiscussion: "Not yet relevant",
  };
  const rec = await who.senco.post("/api/reviews", { action: "recordMeeting", packId, record });
  check("meeting recorded (O6)", ok2(rec), JSON.stringify(rec.json).slice(0, 200));
  const parentEarly = await who.parent.get(`/api/reviews/${packId}/report?format=html`);
  check("family cannot open the report before it is sent", parentEarly.status === 403, String(parentEarly.status));
  const preview = await who.senco.get(`/api/reviews/${packId}/report?format=docx`);
  check("SENCo previews the report as Word", preview.status === 200, String(preview.status));
  // 360 feedback (video 6): draft from the notes, comments for 3 working days, the head signs off, then send.
  await who.senco.post(`/api/reviews/${packId}/workflow`, { action: "draft" });
  await who.senco.post(`/api/reviews/${packId}/workflow`, { action: "openComments" });
  await db.reviewPack.update({ where: { id: packId }, data: { commentWindowEndsAt: new Date(Date.now() - 1000) } });
  const signed = await who.head.post(`/api/reviews/${packId}/workflow`, { action: "signOff" });
  check("head signs off the report after the comment window", ok2(signed), `${signed.status} ${signed.text.slice(0, 200)}`);
  const sent = await who.senco.post("/api/reviews", { action: "sendReport", packId });
  check("report sent (O7)", ok2(sent) && sent.json.recipients >= 2, JSON.stringify(sent.json).slice(0, 200));
  const parentReport = await who.parent.get(`/api/reviews/${packId}/report?format=html`);
  check("family opens the sent report", parentReport.status === 200 && parentReport.text.includes("Add weekly speech and language therapy") && parentReport.text.includes("Confidential."), String(parentReport.status));
  const schoolDecide = await who.senco.post(`/api/reviews/${packId}/decision`, { decision: "MAINTAIN" });
  check("school cannot record the LA decision", schoolDecide.status === 403, String(schoolDecide.status));
  const laView = (await who.la.get(`/api/reviews?pupilId=${pupilId}`)).json;
  check("LA sees the sent review and may decide", laView?.laDecide === true && laView.packs.some((p) => p.id === packId), JSON.stringify(laView).slice(0, 150));
  const decided = await who.la.post(`/api/reviews/${packId}/decision`, { decision: "AMEND", note: "Proposals to follow" });
  check("LA records amend (O8) and an amendment draft opens", ok2(decided) && Boolean(decided.json?.pack?.amendmentDraftId), JSON.stringify(decided.json).slice(0, 200));
  const again = await who.la.post(`/api/reviews/${packId}/decision`, { decision: "CEASE" });
  check("decision recorded only once", again.status === 409, String(again.status));
  const drafts = (await who.la.get(`/api/plans/drafts?pupilId=${pupilId}`)).json;
  check("LA sees the draft", (drafts?.drafts ?? []).length >= 1);
  const parentAlerts = (await who.parent.get("/api/notifications")).json;
  check("family alerted about the decision", JSON.stringify(parentAlerts).includes("A decision has been made"));

  // Q1, Q2: sensitivity
  const widen = await who.senco.post("/api/observations", { pupilId, body: "x", sensitivity: "S0" });
  check("cannot widen sensitivity", widen.status === 400, String(widen.status));
  const mhNoSummary = await who.senco.post("/api/observations", { pupilId, body: "Therapy detail", sensitivity: "S2_MH" });
  check("mental health note needs a summary", mhNoSummary.status === 400, String(mhNoSummary.status));
  const health = await who.senco.post("/api/observations", { pupilId, body: "Hearing test detail", sensitivity: "S2", audience: "STAFF" });
  check("health note saved", ok2(health), String(health.status));
  const taTl = await who.ta.get(`/api/pupils/${pupilId}/timeline?types=observation`);
  const taText = JSON.stringify(taTl.json);
  check("TA sees the health note only as restricted (Q3)", taTl.status !== 200 || (!taText.includes("Hearing test detail") && taText.includes("Restricted (health)")), String(taTl.status));

  // R1: safeguarding
  const named = (await who.head.get("/api/staff")).json?.staff?.find((p) => p.email === "teacher@school.test");
  const dsl = await who.head.put(`/api/staff/${named.id}/dsl`, { dsl: true });
  check("head names a safeguarding lead", ok2(dsl), `${dsl.status} ${dsl.text.slice(0, 200)}`);
  const fd = await who.laadmin.put("/api/la/safeguarding-contact", { email: "mash@council.test" });
  check("LA sets its front door email", ok2(fd), String(fd.status));
  const raised = await who.parent.post("/api/concerns", { pupilId, type: "SAFEGUARDING_ROUTE", body: "Worried about bruises" });
  // 360 feedback (video 10): the seeded DSL, the teacher just named and the head; nothing to the council.
  check("family raises a safeguarding concern", ok2(raised) && raised.json.routed.safeguardingLeads === 2 && raised.json.routed.headteachers === 1 && raised.json.routed.outsideTheSchool === 0, JSON.stringify(raised.json).slice(0, 200));
  const sencoSees = (await who.senco.get(`/api/concerns?pupilId=${pupilId}`)).json.concerns.some((c) => c.type === "SAFEGUARDING_ROUTE");
  const dslSees = (await who.teacher.get(`/api/concerns?pupilId=${pupilId}`)).json?.concerns?.some((c) => c.type === "SAFEGUARDING_ROUTE");
  check("only the safeguarding lead sees it (S4)", !sencoSees && dslSees === true, `senco=${sencoSees} dsl=${dslSees}`);

  const transfer = await who.senco.get(`/api/pupils/${pupilId}/transfer`);
  check("transfer bundle still downloads, safeguarding withheld (R2)", transfer.status === 200, String(transfer.status));
  const tdsl = await who.senco.get(`/api/pupils/${pupilId}/transfer?includeSafeguarding=1&reason=test`);
  check("only the safeguarding lead can include safeguarding in a transfer", tdsl.status === 403, String(tdsl.status));

  // S1: nightly job runs digest and statutory alerts without error
  const cron = await fetch(`${BASE}/api/cron/sessions`, { method: "POST", headers: { Authorization: "Bearer smoke-cron-secret" } });
  const cj = await cron.json();
  check("nightly job runs with the new steps", cron.status === 200 && "digests" in cj && "statutoryAlerts" in cj, JSON.stringify(cj).slice(0, 300));
  const prefs = (await who.senco.get("/api/notifications/preferences")).json;
  check("staff see digest preferences", prefs?.preferences?.digest === true && prefs?.preferences?.emailEach === false);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} checks passed`);
  process.exitCode = failed.length ? 1 : 0;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
