// Release 4 checks (epics N, O, R, S, U and W pieces) against a running app on a real Postgres with the demo seed.
// Usage: DEMO_MFA_FILE=demo-mfa.json node scripts/smoke-release4.mjs http://localhost:3100. Adds records; use a throwaway database.
// Needs a NODE_ENV=production server started with CRON_SECRET=smoke-cron-secret.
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

const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const pdf = () => new Blob([Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n")], { type: "application/pdf" });


async function main() {
  const db = new PrismaClient();
  const jamie = await db.pupil.findFirst({ where: { legalName: { contains: "Jamie" } } });
  const la = await db.organisation.findFirst({ where: { type: "LA" } });
  const emails = { senco: "senco@school.test", ta: "ta@school.test", head: "head@school.test", laadmin: "laadmin@council.test", la: "la@council.test", parent: "parent@home.test" };
  const who = {};
  for (const [k, e] of Object.entries(emails)) who[k] = client(await login(e));
  const anon = client("");

  // N2: Section F specificity check.
  const spec = await who.senco.get(`/api/pupils/${jamie.id}/specificity`);
  check("SENCo sees the Section F specificity check (N2)", ok2(spec), String(spec.status));

  // O3, O12: invitations and a neutral calendar file.
  const pack = await who.senco.post("/api/reviews", { action: "create", pupilId: jamie.id, meetingDate: day(30) });
  const packId = pack.json?.pack?.id;
  check("SENCo opens a review", ok2(pack), String(pack.status));
  const early = await who.senco.post(`/api/reviews/${packId}/statutory`, { action: "send" });
  check("invitations will not go while required people are missing (O3)", early.status === 409, `${early.status} ${early.text.slice(0, 120)}`);
  const pre = await who.senco.post(`/api/reviews/${packId}/statutory`, { action: "prefill" });
  check("required invitees pre-filled", ok2(pre), `${pre.status} ${pre.text.slice(0, 120)}`);
  const sent = await who.senco.post(`/api/reviews/${packId}/statutory`, { action: "send" });
  check("invitations sent more than two weeks ahead", ok2(sent) && sent.json?.late === false, `${sent.status} ${sent.text.slice(0, 160)}`);
  const ics = await who.senco.get(`/api/reviews/${packId}/statutory?format=ics`);
  check("calendar file has a neutral title and no name (O12)", ics.text.includes("SUMMARY:Review meeting") && !ics.text.includes(jamie.legalName), ics.text.slice(0, 80));
  const famAdd = await who.parent.post(`/api/reviews/${packId}/statutory`, { action: "add", category: "ADVISER", name: "Grandma" });
  check("family adds someone to invite", ok2(famAdd) && famAdd.json?.invitation?.category === "FAMILY_REQUESTED", `${famAdd.status} ${famAdd.text.slice(0, 120)}`);

  // R6: care status, set by the lead and hidden from a TA.
  const flags = await who.head.post(`/api/pupils/${jamie.id}/safeguarding-admin`, { action: "flags", flags: { lookedAfter: true } });
  check("head (the named safeguarding lead) records looked-after status (R6)", ok2(flags), `${flags.status} ${flags.text.slice(0, 120)}`);
  const taList = await who.ta.get("/api/pupils");
  const taJamie = (taList.json?.pupils ?? []).find((p) => p.id === jamie.id);
  check("a TA does not see the status", taJamie && !("lookedAfter" in taJamie), JSON.stringify(Object.keys(taJamie ?? {})).slice(0, 120));
  const taPanel = await who.ta.get(`/api/pupils/${jamie.id}/safeguarding-admin`);
  check("a TA cannot open the safeguarding records panel", taPanel.status === 403, String(taPanel.status));

  // R4: about an adult, flagged for a LADO referral by the DSL (360 feedback, video 10); about the head, never to the head.
  await who.laadmin.put("/api/la/safeguarding-contact", { kind: "lado", email: "lado@council.test" });
  const adult = await who.ta.post("/api/concerns", { pupilId: jamie.id, type: "SAFEGUARDING_ROUTE", body: "Smoke: concern about an adult", aboutAdult: true, aboutHeadteacher: true });
  check("concern about the head is raised", ok2(adult), `${adult.status} ${adult.text.slice(0, 120)}`);
  const lado = await db.emailOutbox.findFirst({ where: { toEmail: "lado@council.test", template: "ladoReferral" } });
  const adultRow = await db.concern.findUnique({ where: { id: adult.json?.concern?.id ?? "" } });
  check("the LADO is not emailed automatically; a referral is flagged for the DSL (R4, 360 video 10)", !lado && adultRow?.routingJson?.ladoReferralNeeded === true);
  const headList = await who.head.get(`/api/concerns?pupilId=${jamie.id}`);
  check("the head does not see a concern about the head", ok2(headList) && !(headList.json?.concerns ?? []).some((c) => c.id === adult.json?.concern?.id), String(headList.status));

  // R7, R8.
  const noBasis = await who.head.post(`/api/pupils/${jamie.id}/safeguarding-admin`, { action: "share", sharedWith: "Police", what: "Chronology", decision: "SHARED", reason: "s47", lawfulBasis: "" });
  const withBasis = await who.head.post(`/api/pupils/${jamie.id}/safeguarding-admin`, { action: "share", sharedWith: "Police", what: "Chronology", decision: "SHARED", reason: "s47", lawfulBasis: "S47_ENQUIRY" });
  check("sharing decision needs a lawful basis (R7)", noBasis.status === 400 && ok2(withBasis), `${noBasis.status} ${withBasis.status}`);
  const ta = await db.user.findFirst({ where: { email: emails.ta } });
  const sr1 = await who.senco.post("/api/staff/safer-recruitment", { userId: ta.id, confirmed: true });
  const sr2 = await who.head.post("/api/staff/safer-recruitment", { userId: ta.id, confirmed: true });
  check("only the head confirms safer recruitment checks (R8)", sr1.status === 403 && ok2(sr2), `${sr1.status} ${sr2.status}`);

  // S4, S2, S6, S5.
  const inset = await who.laadmin.post("/api/calendar/exceptions", { date: day(40), type: "INSET" });
  const term = await who.laadmin.post("/api/calendar/exceptions", { date: day(40), type: "TERM_HOLIDAY", label: "Half term" });
  check("council adds term dates but not school INSET days (S4)", inset.status === 400 && ok2(term), `${inset.status} ${term.status}`);
  const schoolCal = await who.senco.get("/api/calendar/exceptions");
  check("the school sees the council's term holiday", (schoolCal.json?.fromLa ?? []).length >= 1, String(schoolCal.json?.fromLa?.length));
  const sms = await who.parent.put("/api/notifications/delivery", { notifyChannel: "SMS" });
  const prefs = await who.parent.put("/api/notifications/delivery", { language: "pl", quietFromHour: 21, quietToHour: 7 });
  check("family sets language and quiet hours; SMS is not offered yet (S2, S6)", sms.status === 400 && ok2(prefs), `${sms.status} ${prefs.status}`);
  const log = await who.senco.get(`/api/pupils/${jamie.id}/communications`);
  const taLog = await who.ta.get(`/api/pupils/${jamie.id}/communications`);
  check("SENCo sees the communications log with language needs; a TA does not", ok2(log) && (log.json?.familyNeeds ?? []).some((f) => f.needsLanguageSupport) && taLog.status === 403, `${log.status} ${taLog.status}`);
  const reg = await who.senco.get("/app/compliance");
  check("timescales register opens (S5)", reg.status === 200 && reg.text.includes("regulation 20"), String(reg.status));

  // U6: the LA admin names a designated social care officer, who sees the area view.
  const laUser = await db.user.findFirst({ where: { email: emails.la } });
  const named = await who.laadmin.post("/api/area", { action: "officer", userId: laUser.id, area: "SOCIAL_CARE" });
  const view = await who.la.get("/api/area");
  check("designated social care officer named and sees the area view (U6)", ok2(named) && view.json?.view?.area === "SOCIAL_CARE", `${named.status} ${view.status}`);

  // W3, W7.
  const a11y = await anon.get("/accessibility");
  check("accessibility statement is public (W3)", a11y.status === 200);
  const outage = await who.laadmin.get("/api/la/contingency");
  check("council downloads the outage list with the confidentiality line (W7)", ok2(outage) && outage.text.startsWith("child,") && outage.text.includes("Confidential"), `${outage.status} ${outage.text.slice(0, 60)}`);
  const outageDenied = await who.senco.get("/api/la/contingency");
  check("a school cannot download it", outageDenied.status === 403, String(outageDenied.status));

  // W10, W14, U10.
  const asAt = await who.senco.get(`/api/pupils/${jamie.id}/as-at?date=${day(0)}`);
  check("SENCo sees the record as it stood on a date (W10)", ok2(asAt) && Array.isArray(asAt.json?.entries), `${asAt.status} ${asAt.text.slice(0, 100)}`);
  const asAtTa = await who.ta.get(`/api/pupils/${jamie.id}/as-at?date=${day(0)}`);
  check("a TA cannot", asAtTa.status === 403, String(asAtTa.status));
  const help = await who.parent.get("/app/help");
  check("help page shows the family guide (W14)", help.status === 200 && help.text.includes("See and update what you share"), String(help.status));
  const inc = await who.ta.post("/api/observations", { pupilId: jamie.id, body: "Smoke: incident", incident: true, audience: "SENCO_ONLY" });
  const incRow = inc.json?.observation?.id ? await db.observation.findUnique({ where: { id: inc.json.observation.id } }) : await db.observation.findFirst({ where: { body: "Smoke: incident" } });
  check("an incident is restricted to the safeguarding lead (U10)", ok2(inc) && incRow?.sensitivity === "S4", `${inc.status} ${incRow?.sensitivity}`);

  // Q: the nightly job runs with the new steps.
  const cron = await fetch(`${BASE}/api/cron/sessions`, { method: "POST", headers: { Authorization: "Bearer smoke-cron-secret" } });
  check("nightly job runs", cron.ok, String(cron.status));

  await db.$disconnect();
  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed} of ${results.length} checks passed`);
  if (passed !== results.length) process.exit(1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
