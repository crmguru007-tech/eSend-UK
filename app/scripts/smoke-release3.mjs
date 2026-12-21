// Release 3 checks (rest of epic T, epic U advice, epic P council pieces) against a running app on a real Postgres with the demo seed.
// Usage: DEMO_MFA_FILE=demo-mfa.json node scripts/smoke-release3.mjs http://localhost:3100. Adds records; use a throwaway database.
// Uploads need a scanner: start the server with SCANNER=clamav pointing at clamd (or a test stand-in).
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

const day = (n) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
const pdf = () => new Blob([Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n")], { type: "application/pdf" });

async function secureSession(db, link, recipient) {
  // The link and the code are read from the outbox, as no mail leaves this test server.
  const mail = (await db.emailOutbox.findMany({ where: { toEmail: recipient, template: "secureLink" }, orderBy: { createdAt: "desc" } }))[0];
  const token = decodeURIComponent(new URL(mail.link).searchParams.get("token"));
  const raw = (method, path, body, cookie, form) =>
    fetch(`${BASE}${path}`, { method, headers: { Origin: BASE, ...(cookie ? { Cookie: cookie } : {}), ...(body && !form ? { "Content-Type": "application/json" } : {}) }, body: body ? (form ? body : JSON.stringify(body)) : undefined });
  const before = await (await raw("GET", `/api/secure?token=${encodeURIComponent(token)}`)).json();
  check(`${link}: link opens without showing the task before the code`, before.verified === false && before.task === null);
  const sent = await raw("POST", "/api/secure", { token, action: "code" });
  check(`${link}: code emailed`, sent.ok, String(sent.status));
  const codeMail = (await db.emailOutbox.findMany({ where: { toEmail: recipient, template: "secureCode" }, orderBy: { createdAt: "desc" } }))[0];
  const code = String(codeMail.valuesJson.code);
  const wrong = await raw("POST", "/api/secure", { token, action: "verify", code: code === "000000" ? "111111" : "000000" });
  check(`${link}: wrong code refused`, wrong.status === 400);
  const ok = await raw("POST", "/api/secure", { token, action: "verify", code });
  const cookie = (ok.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  check(`${link}: right code sets a session cookie`, ok.ok && cookie.startsWith("esend_secure_"), String(ok.status));
  const after = await (await raw("GET", `/api/secure?token=${encodeURIComponent(token)}`, null, cookie)).json();
  return { token, cookie, task: after.task, raw };
}

async function main() {
  const who = {};
  for (const [k, e] of Object.entries({ senco: "senco@school.test", head: "head@school.test", la: "la@council.test", laadmin: "laadmin@council.test", parent: "parent@home.test", dpo: "dpo@school.test", sys: "sysadmin@esend.test" })) {
    who[k] = client(await login(e));
  }
  const db = new PrismaClient();
  const jamie = await db.pupil.findFirst({ where: { legalName: "Jamie Smith" } });
  const aisha = await db.pupil.findFirst({ where: { legalName: "Aisha Khan" } });
  const la = await db.organisation.findFirst({ where: { type: "LA" } });

  // T21: typed evidence; a third-party report stays with the uploader and the LA until reviewed.
  const fd = new FormData();
  fd.append("kind", "EVIDENCE");
  fd.append("pupilId", jamie.id);
  fd.append("docType", "EP_REPORT");
  fd.append("authorName", "Dr Example");
  fd.append("reportDate", day(-500));
  fd.append("thirdParty", "true");
  fd.append("file", pdf(), "ep-report.pdf");
  const up = await who.senco.form("/api/attachments", fd);
  check("school uploads a typed report (T21)", ok2(up) && up.json?.attachment?.possiblyOutOfDate === true, `${up.status} ${up.text.slice(0, 120)}`);
  const famList = await who.parent.get(`/api/attachments?pupilId=${jamie.id}&kind=EVIDENCE`);
  check("family does not see a third-party report before review", ok2(famList) && famList.json.attachments.length === 0, String(famList.json?.attachments?.length));
  const rv = await who.la.patch(`/api/attachments/${up.json?.attachment?.id}`, { action: "reviewThirdParty" });
  check("LA marks the third-party report reviewed", ok2(rv), String(rv.status));
  const famList2 = await who.parent.get(`/api/attachments?pupilId=${jamie.id}&kind=EVIDENCE`);
  check("family sees it after review", famList2.json?.attachments?.[0]?.docType === "EP_REPORT");

  // T3 and T4: costed provision map and attainment.
  const cyc = await who.senco.post("/api/graduated", { action: "save", pupilId: jamie.id, startDate: day(-90), needsSummary: "Speech", provision: [{ what: "Speech group", role: "TA", sessionsPerWeek: "3", minutes: "30", weeks: "12", groupSize: "3" }] });
  check("graduated cycle saved with costing fields", ok2(cyc), `${cyc.status} ${cyc.text.slice(0, 120)}`);
  const map = await who.senco.get(`/api/graduated/map?pupilId=${jamie.id}`);
  check("provision map costed from school rates (T3)", map.json?.totalCost === 108 && map.json?.costed === true, JSON.stringify(map.json && { t: map.json.totalCost, h: map.json.totalHours }));
  const mapFam = await who.parent.get(`/api/graduated/map?pupilId=${jamie.id}`);
  check("family cannot see finance figures", mapFam.status === 403, String(mapFam.status));
  const att = await who.senco.put(`/api/pupils/${jamie.id}/attainment`, { subjects: [{ subject: "Reading", points: [{ date: day(-200), value: "2" }, { date: day(-100), value: "2" }, { date: day(-10), value: "3" }] }], attendancePercent: 92.5, suspensions: 0 });
  check("attainment saved (T4)", ok2(att), `${att.status} ${att.text.slice(0, 120)}`);
  const attFam = await who.parent.get(`/api/pupils/${jamie.id}/attainment`);
  check("family reads attainment", attFam.json?.summary?.attendancePercent === 92.5);

  // T8: council directory kept by the platform admin.
  const dirNo = await who.senco.put("/api/admin/la-directory", { name: "X", intakeChannel: "POST" });
  const dirOk = await who.sys.put("/api/admin/la-directory", { name: "Neighbour Council", intakeChannel: "PORTAL", portalUrl: "https://neighbour.example/send", postcodes: ["NB1"], verified: true });
  check("only the platform admin edits the council directory (T8)", dirNo.status === 403 && ok2(dirOk), `${dirNo.status} ${dirOk.status}`);

  // T22: ask for a document by secure link; the recipient uses a code and uploads.
  const ask = await who.senco.post("/api/document-requests", { action: "ask", pupilId: jamie.id, recipientName: "Sally SALT", recipientEmail: "salt@nhs.example", docType: "SALT_REPORT", message: "Latest report please" });
  check("school asks for a document by secure link (T22)", ok2(ask), `${ask.status} ${ask.text.slice(0, 120)}`);
  const s1 = await secureSession(db, "document link", "salt@nhs.example");
  check("document link shows the task after the code", s1.task?.kind === "DOCUMENT" && s1.task?.message === "Latest report please", JSON.stringify(s1.task));
  const dfd = new FormData();
  dfd.append("token", s1.token);
  dfd.append("file", pdf(), "salt.pdf");
  const dup = await s1.raw("POST", "/api/secure", dfd, s1.cookie, true);
  check("recipient uploads through the link", dup.ok, String(dup.status));
  const spent = await s1.raw("GET", `/api/secure?token=${encodeURIComponent(s1.token)}`);
  check("the link is spent after upload", spent.status === 404, String(spent.status));
  const dr = await who.senco.get(`/api/document-requests?pupilId=${jamie.id}`);
  check("school sees the document received", dr.json?.requests?.[0]?.status === "RECEIVED");

  // Epic U: advice. Statutory set with no services lists what is missing; then the LA admin adds services.
  const st1 = await who.la.post("/api/advice", { action: "statutory", pupilId: jamie.id });
  check("statutory advice: educational advice goes to the head, missing services listed (U7)", ok2(st1) && st1.json.created.length === 1 && st1.json.missing.includes("PSYCHOLOGICAL"), JSON.stringify(st1.json));
  const svc = await who.laadmin.put("/api/services", { name: "Anytown EP Service", serviceType: "EP", leadName: "Lead EP", leadEmail: "ep.lead@anytown.example" });
  const svcNo = await who.la.put("/api/services", { name: "X", serviceType: "EP", leadName: "L", leadEmail: "l@x.example" });
  check("LA admin keeps the service directory (U8)", ok2(svc) && svcNo.status === 403, `${svc.status} ${svcNo.status}`);
  const st2 = await who.la.post("/api/advice", { action: "statutory", pupilId: jamie.id });
  check("statutory advice now asks the EP service", ok2(st2) && st2.json.created.length === 1, JSON.stringify(st2.json));
  const headView = await who.head.get(`/api/advice?pupilId=${jamie.id}`);
  const eduAdvice = (headView.json?.advice ?? []).find((a) => a.mine);
  check("head sees the educational advice task", Boolean(eduAdvice), String(headView.status));
  const secs = Object.fromEntries((eduAdvice?.sections ?? []).map((s) => [s.id, "Written by the head"]));
  const sub = await who.head.post("/api/advice", { action: "submit", id: eduAdvice?.id, sections: secs, outcomes: [{ text: "Join in group work", tags: ["EDUCATION"] }] });
  check("head submits educational advice, locked as version 1 (U3)", ok2(sub) && sub.json?.version?.version === 1, `${sub.status} ${sub.text.slice(0, 120)}`);
  const again = await who.head.post("/api/advice", { action: "submit", id: eduAdvice?.id, sections: secs });
  check("submitted advice is locked", again.status === 409, String(again.status));
  const famAdvice = await who.parent.get(`/api/advice?pupilId=${jamie.id}`);
  check("family sees submitted advice", (famAdvice.json?.advice ?? []).some((a) => a.versions.length === 1), String(famAdvice.json?.advice?.length));
  const s2 = await secureSession(db, "advice link", "ep.lead@anytown.example");
  check("EP adviser without an account sees the advice task", s2.task?.kind === "ADVICE" && s2.task?.adviceType === "PSYCHOLOGICAL");
  const epSecs = Object.fromEntries((s2.task?.sections ?? []).map((s) => [s.id, "EP advice"]));
  const epSub = await s2.raw("POST", "/api/secure", { token: s2.token, action: "advice", sections: epSecs }, s2.cookie);
  check("EP submits advice by link (U2)", epSub.ok, String(epSub.status));
  const epId = (await db.adviceRequest.findFirst({ where: { pupilId: jamie.id, adviceType: "PSYCHOLOGICAL" } })).id;
  const ch = await who.la.post("/api/advice", { action: "changes", id: epId, note: "Please add outcomes" });
  check("LA asks for changes to advice", ok2(ch), String(ch.status));

  // Chronology and case links.
  const chr = await who.senco.post(`/api/pupils/${jamie.id}/chronology`, { date: day(-400), event: "Started at the school", agency: "School" });
  const chrGet = await who.parent.get(`/api/pupils/${jamie.id}/chronology`);
  check("chronology built from events and hand entries", ok2(chr) && (chrGet.json?.entries ?? []).length >= 3, String(chrGet.json?.entries?.length));
  const parentUser = await db.user.findFirst({ where: { email: "parent@home.test" } });
  const badLink = await who.senco.post("/api/case-links", { action: "grant", pupilId: jamie.id, userId: parentUser.id, scope: "READ", basis: "x", endsAt: day(30) });
  check("case links are for outside professionals only (U13)", badLink.status === 400, String(badLink.status));

  // T16 and T19: off eSEND, the school records the council's letters; a refusal leads to a linked re-request.
  await who.sys.put("/api/admin/council-mode", { laId: la.id, mode: "OFF_PLATFORM" });
  const r4 = await who.senco.post("/api/requests", { action: "create", pupilId: aisha.id, route: "R4" });
  const rid = r4.json?.request?.id;
  await who.senco.post("/api/requests", { action: "save", id: rid, sections: { needs: "Reading", why: "Slow progress" }, familyInformed: true, familyInformedAt: day(-3), familyView: "AGREES" });
  // 360 feedback (video 11): collated and agreed before it goes to the council.
  await who.senco.post("/api/requests", { action: "save", id: rid, familyInformed: true, familyInformedAt: new Date().toISOString().slice(0, 10), familyView: "AGREES", evidence: Object.fromEntries(["request", "consent", "childViews", "parentViews", "ypViews", "apdr", "files", "provisionMap", "attainment", "earlyYears", "post16", "behaviour", "healthcarePlan", "earlyHelp", "ep", "salt", "ot", "paediatric", "camhs", "chronology", "homeEvidence"].map((k) => [k, { status: "HELD_ELSEWHERE" }])), preSubmit: { metParent: true, whyNotOrdinary: true, docsDated: true, adviceFollowed: true } });
  const sent = await who.senco.post("/api/requests", { action: "submit", id: rid, confirm: true, channel: "SECURE_EMAIL", recipient: "SEN Team", sentAt: day(-2) });
  check("school records the request as sent off eSEND", ok2(sent), `${sent.status} ${sent.text.slice(0, 120)}`);
  const noDate = await who.senco.post("/api/requests/letters", { requestId: rid, kind: "ACKNOWLEDGEMENT" });
  check("letter needs the date on it (T16)", noDate.json?.error === "DATE_REQUIRED");
  const ack = await who.senco.post("/api/requests/letters", { requestId: rid, kind: "ACKNOWLEDGEMENT", letterDate: day(-1) });
  const refuse = await who.senco.post("/api/requests/letters", { requestId: rid, kind: "DECISION_NOT_ASSESS", letterDate: day(0) });
  const aCase = await db.sendCase.findUnique({ where: { pupilId: aisha.id } });
  check("letters move the case to not assessing", ok2(ack) && ok2(refuse) && aCase.status === "NOT_ASSESSING", `${ack.status} ${refuse.status} ${aCase.status}`);
  const rr = await who.senco.post("/api/requests", { action: "create", pupilId: aisha.id, route: "R4" });
  check("a fresh request links to the refused one and asks what is new (T19)", rr.json?.request?.previousRequestId === rid, JSON.stringify(rr.json?.request?.previousRequestId));
  await who.sys.put("/api/admin/council-mode", { laId: la.id, mode: "NATIVE" });

  // Epic P: proposals served with the 15-day window, then issued; legal hold.
  const v = await db.ehcpVersion.create({ data: { pupilId: jamie.id, tenantId: jamie.tenantId, versionNumber: 1, status: "CURRENT", issueDate: new Date(Date.now() - 300 * 86_400_000) } });
  await db.provisionItem.create({ data: { pupilId: jamie.id, tenantId: jamie.tenantId, planVersionId: v.id, section: "F", itemRef: "F-001", wordingAsIssued: "Speech therapy", frequencyText: "weekly" } });
  await db.outcome.create({ data: { pupilId: jamie.id, tenantId: jamie.tenantId, planVersionId: v.id, itemRef: "E-001", wording: "Speak in short sentences" } });
  const changes = [{ target: "provision", op: "change", itemRef: "F-001", field: "frequency", newValue: "twice weekly", reason: "SALT report recommends more", evidenceIds: [up.json?.attachment?.id] }];
  const dft = await who.la.post("/api/plans/drafts", { pupilId: jamie.id, changes });
  const draftId = dft.json?.draft?.id;
  check("LA drafts proposals with reasons and evidence (P1)", ok2(dft) && dft.json.draft.changesJson[0].previousValue === "weekly", `${dft.status} ${dft.text.slice(0, 160)}`);
  const famBefore = await who.parent.get(`/api/plans/proposals?pupilId=${jamie.id}`);
  check("draft hidden from the family until served", (famBefore.json?.proposals ?? []).length === 0);
  const serve = await who.la.post("/api/plans/proposals", { action: "serve", pupilId: jamie.id, draftId });
  check("proposals served (P2)", ok2(serve), `${serve.status} ${serve.text.slice(0, 120)}`);
  const famP = await who.parent.get(`/api/plans/proposals?pupilId=${jamie.id}`);
  const fp = famP.json?.proposals?.[0];
  const windowDays = fp ? Math.round((new Date(fp.responseDueBy) - new Date(fp.servedAt)) / 86_400_000) : -1;
  check("family sees the changes and a 15-day window (day served is day 1)", fp?.canRespond === true && windowDays >= 14 && fp.changes[0].reason === "SALT report recommends more", `${windowDays}`);
  const resp = await who.parent.post("/api/plans/proposals", { action: "respond", pupilId: jamie.id, draftId, kind: "MEETING", text: "Please can we meet" });
  check("family asks for a meeting", ok2(resp), String(resp.status));
  const early = await who.la.post("/api/plans/proposals", { action: "issue", pupilId: jamie.id, draftId, reason: "Annual review", effectiveDate: day(30) });
  check("issue refused inside the 15 days", early.status === 409 && early.json?.error === "RESPONSE_WINDOW_OPEN", String(early.status));
  await db.planAmendmentDraft.update({ where: { id: draftId }, data: { responseDueBy: new Date(Date.now() - 60_000) } });
  const issued = await who.la.post("/api/plans/proposals", { action: "issue", pupilId: jamie.id, draftId, reason: "Annual review", effectiveDate: day(30), healthBody: "Anytown ICB" });
  const cur = await db.ehcpVersion.findFirst({ where: { pupilId: jamie.id, status: "CURRENT" } });
  check("amended plan issued after the window, with the notice (P3)", ok2(issued) && cur.versionNumber === 2 && issued.json?.draft?.noticeJson?.recipients?.includes("Anytown ICB"), `${issued.status} ${issued.text.slice(0, 160)}`);
  const hp = await who.senco.post(`/api/pupils/${jamie.id}/legal-hold`, { action: "place", kind: "APPEAL", reason: "Appeal lodged", reference: "EH/1" });
  check("school places a legal hold on appeal (P7)", ok2(hp), String(hp.status));
  const lift1 = await who.senco.post(`/api/pupils/${jamie.id}/legal-hold`, { action: "lift", id: hp.json?.hold?.id, reason: "x" });
  const lift2 = await who.dpo.post(`/api/pupils/${jamie.id}/legal-hold`, { action: "lift", id: hp.json?.hold?.id });
  const lift3 = await who.dpo.post(`/api/pupils/${jamie.id}/legal-hold`, { action: "lift", id: hp.json?.hold?.id, reason: "Appeal withdrawn" });
  check("only the DPO lifts it, and only with a reason", lift1.status === 403 && lift2.status === 400 && ok2(lift3), `${lift1.status} ${lift2.status} ${lift3.status}`);

  const cron = await fetch(`${BASE}/api/cron/sessions`, { method: "POST", headers: { Authorization: "Bearer smoke-cron-secret" } });
  const cj = await cron.json();
  check("nightly job runs advice reminders, document expiry and amendment deadlines", cron.ok && cj.errors.length === 0 && "adviceReminders" in cj && "amendmentDeadlines" in cj, JSON.stringify({ e: cj.errors }));
  const sentMail = await fetch(`${BASE}/api/cron/sessions`, { method: "POST", headers: { Authorization: "Bearer smoke-cron-secret" } });
  check("cron runs again cleanly", sentMail.ok);

  await db.$disconnect();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} checks passed`);
  if (failed.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
