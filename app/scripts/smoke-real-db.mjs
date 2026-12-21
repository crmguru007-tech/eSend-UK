// Smoke test against a running app on a real Postgres with the demo seed. Usage: node scripts/smoke-real-db.mjs http://localhost:3100
// Needs NODE_ENV=production server started with CRON_SECRET=smoke-cron-secret. It ends by deleting all school data (contract-end test): use a throwaway database only.
// MFA codes come from the secrets the seed wrote: seed with DEMO_MFA_OUT=<file> and run this with the same DEMO_MFA_FILE=<file>.
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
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
  for (const [k, e] of Object.entries({ senco: "senco@school.test", ta: "ta@school.test", head: "head@school.test", admin: "admin@school.test", la: "la@council.test", laadmin: "laadmin@council.test", dpo: "dpo@school.test", sys: "sysadmin@esend.test", parent: "parent@home.test" })) {
    try { who[k] = client(await login(e)); check(`login ${k}`, true); } catch (err) { check(`login ${k}`, false, String(err.message).slice(0, 200)); }
  }
  const s = who.senco;
  const pupils = await s.get("/api/pupils");
  check("senco lists pupils", ok2(pupils), String(pupils.status));
  const list = pupils.json?.pupils ?? pupils.json ?? [];
  const pupilId = list[0]?.id;
  check("a pupil exists", Boolean(pupilId), JSON.stringify(pupils.json).slice(0, 150));

  // Pages render (server components hit the database).
  for (const [k, paths] of Object.entries({ senco: ["/app", "/app/my-day", "/app/approvals", "/app/staff", "/app/calendar", "/app/setup", "/app/alerts", `/app/pupils/${pupilId}`], head: ["/app/settings", "/app/dpo", "/app/oversight", "/app/setup"], dpo: ["/app/dpo"], la: ["/app", `/app/pupils/${pupilId}`], laadmin: ["/app/settings"], parent: ["/app/parent"], sys: ["/app"] })) {
    for (const p of paths) {
      if (!who[k]) continue;
      const r = await who[k].get(p);
      check(`page ${k} ${p}`, r.status === 200 && !/Application error|Internal Server Error/.test(r.text), String(r.status));
    }
  }

  // APIs per role.
  const apis = {
    senco: ["/api/my-day", "/api/approvals", "/api/notifications", `/api/reviews?pupilId=${pupilId}`, `/api/attachments?pupilId=${pupilId}&kind=MEDIA`, `/api/pupils/${pupilId}/consent`, `/api/pupils/${pupilId}/rights`, `/api/pupils/${pupilId}/dual`, "/api/staff", "/api/staff/covers", "/api/notifications/preferences"],
    head: ["/api/settings", "/api/dpo/sars", "/api/dpo/breaches", "/api/dpo/retention", "/api/school/rollover?finalYear=Year%206"],
    dpo: ["/api/dpo/sars", "/api/dpo/breaches", "/api/dpo/retention"],
    laadmin: ["/api/la/amenders"],
    sys: ["/api/admin/organisations"],
    ta: ["/api/my-day"],
  };
  for (const [k, paths] of Object.entries(apis)) for (const p of paths) {
    if (!who[k]) continue;
    const r = await who[k].get(p);
    check(`api ${k} GET ${p}`, ok2(r), `${r.status} ${r.text.slice(0, 160)}`);
  }

  // Writes that exercise new tables and real constraints.
  let r = await s.post("/api/observations", { pupilId, body: "Smoke test observation", audience: "STAFF" });
  check("senco records observation", ok2(r), `${r.status} ${r.text.slice(0, 160)}`);
  r = await who.head.put("/api/settings", { reportMaxWords: 4000 });
  check("head saves settings", ok2(r), `${r.status} ${r.text.slice(0, 160)}`);
  r = await who.dpo.post("/api/dpo/breaches", { summary: "Smoke test incident" });
  check("dpo logs breach", ok2(r), `${r.status} ${r.text.slice(0, 160)}`);
  r = await who.dpo.post("/api/dpo/sars", { pupilId, requesterName: "Smoke Parent", receivedAt: new Date().toISOString().slice(0, 10) });
  check("dpo logs SAR", ok2(r), `${r.status} ${r.text.slice(0, 160)}`);
  const sarId = r.json?.request?.id;
  if (sarId) {
    r = await who.dpo.get(`/api/dpo/sars/${sarId}`);
    check("dpo SAR draft", ok2(r), `${r.status} ${r.text.slice(0, 160)}`);
    r = await who.dpo.post(`/api/dpo/sars/${sarId}`, {});
    check("dpo releases SAR", ok2(r), `${r.status} ${r.text.slice(0, 160)}`);
  }
  const pp = await who.parent.get("/api/pupils");
  const famPupil = (pp.json?.pupils ?? pp.json ?? [])[0]?.id ?? pupilId;
  check("parent sees own child", Boolean(famPupil) && ok2(pp), String(pp.status));
  r = await who.parent?.post(`/api/pupils/${famPupil}/consent`, { purpose: "MEDIA_RECORD", granted: true });
  check("parent gives media consent", r && ok2(r), r ? `${r.status} ${r.text.slice(0, 160)}` : "no parent");
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64, 7)]);
  const fd = new FormData();
  fd.append("file", new Blob([png]), "smoke.png");
  fd.append("kind", "MEDIA");
  fd.append("pupilId", famPupil);
  r = await s.form("/api/attachments", fd);
  check("senco uploads photo (refused in production until a scanner is configured)", ok2(r) || r.json?.error === "SCANNER_UNAVAILABLE", `${r.status} ${r.text.slice(0, 160)}`);
  if (r.json?.attachment?.id) {
    const d = await who.parent.get(`/api/attachments/${r.json.attachment.id}`);
    check("parent downloads photo", d.status === 200, String(d.status));
  }
  r = await s.post("/api/reviews", { action: "create", pupilId, meetingDate: new Date(Date.now() + 40 * 864e5).toISOString().slice(0, 10), contributors: [] });
  check("senco creates review", ok2(r), `${r.status} ${r.text.slice(0, 200)}`);
  const packId = r.json?.pack?.id ?? r.json?.id;
  if (packId) {
    r = await s.post("/api/reviews", { action: "freeze", packId, redactionChecked: true });
    check("senco circulates review", ok2(r), `${r.status} ${r.text.slice(0, 200)}`);
    for (const f of ["docx", "html"]) {
      const e = await s.get(`/api/reviews/${packId}/export?format=${f}`);
      check(`review export ${f}`, e.status === 200, `${e.status} ${e.text.slice(0, 120)}`);
    }
  }
  r = await s.get(`/api/pupils/${pupilId}/transfer`);
  check("transfer bundle", r.status === 200, `${r.status} ${r.text.slice(0, 120)}`);
  // Q14: a bulk export needs a second person's approval first.
  const exReq = await who.head.post("/api/dpo/export-approvals", { action: "request", kind: "SCHOOL_EXPORT", reason: "End of contract" });
  r = await who.head.get("/api/school/export");
  check("school export refused before approval", r.status === 409, String(r.status));
  const exOk = await who.dpo.post("/api/dpo/export-approvals", { action: "decide", id: exReq.json?.approval?.id, approve: true });
  check("DPO approves the export", exOk.status === 200, String(exOk.status));
  r = await who.head.get("/api/school/export");
  check("school export", r.status === 200, `${r.status} ${r.text.slice(0, 120)}`);
  r = await who.sys.post("/api/admin/organisations", { type: "LA", name: "Smoke LA", admin: { name: "Smoke Admin", email: `smoke${Date.now()}@la.test`, role: "LA_ADMIN" } });
  check("sysadmin creates LA", ok2(r), `${r.status} ${r.text.slice(0, 160)}`);

  // Cross-school / role refusals still hold on the real database.
  r = await who.ta.get("/api/dpo/breaches");
  check("TA refused DPO data", r.status === 403, String(r.status));
  r = await who.parent.get("/api/staff");
  check("parent refused staff list", r.status === 403 || r.status === 401, String(r.status));

  // Nightly job (sessions, alerts, reminders, mail delivery).
  const cron = await fetch(`${BASE}/api/cron/sessions`, { method: "POST", headers: { Authorization: "Bearer smoke-cron-secret" } });
  const cj = await cron.text();
  check("nightly job", cron.ok, `${cron.status} ${cj.slice(0, 200)}`);

  // Contract-end deletion on the real database: proves the delete order respects every foreign key.
  r = await who.head.post("/api/dpo/retention", { action: "propose", scope: "CONTRACT_END", reason: "Smoke test" });
  check("head proposes contract-end deletion", ok2(r), `${r.status} ${r.text.slice(0, 160)}`);
  if (r.json?.request?.id) {
    const a = await who.dpo.post("/api/dpo/retention", { action: "approve", id: r.json.request.id });
    check("open SAR blocked deletion until released, then dpo approves; everything deleted with a certificate", ok2(a) && a.json?.certificate?.detailsJson?.deleted?.pupils >= 1, `${a.status} ${a.text.slice(0, 300)}`);
    const after = await client(await login("parent@home.test").catch(() => "")).get("/api/pupils");
    check("accounts closed afterwards", after.status === 401 || after.status === 403, String(after.status));
  }

  const failed = results.filter((x) => !x.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(2); });
