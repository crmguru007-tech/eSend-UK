// W1 single sign-on checks against a running app and scripts/mock-oidc.mjs, on a real Postgres with the demo seed.
// The app must be started with SSO_ALLOW_HTTP_ISSUER=1, SSO_PROVIDERS pointing at the mock (organisationIds = the
// demo school's id) and SSO_DEPROVISION_TOKENS='{"<school id>":"<40+ char token>"}' with the same token in SMOKE_DEPROVISION_TOKEN.
// Usage: node scripts/smoke-sso.mjs http://localhost:3100
const BASE = process.argv[2] || "http://localhost:3100";
const MOCK = process.env.MOCK_OIDC || "http://127.0.0.1:4455";
const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail ? " :: " + detail : ""}`);
}
const as = (who) => fetch(`${MOCK}/_as`, { method: "POST", body: JSON.stringify(who) });

/** Runs the browser's part: start, provider, callback. Returns the callback's response. */
async function signIn(next = "") {
  const start = await fetch(`${BASE}/api/auth/sso/mock/start${next ? `?next=${encodeURIComponent(next)}` : ""}`, { redirect: "manual" });
  const idp = await fetch(start.headers.get("location"), { redirect: "manual" });
  const cb = await fetch(idp.headers.get("location"), { redirect: "manual" });
  return { start, cb, cookie: (cb.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; "), callbackUrl: idp.headers.get("location") };
}

async function main() {
  const prov = await (await fetch(`${BASE}/api/auth/sso/providers`)).json();
  check("Login page lists the configured provider by label only", prov.providers?.length === 1 && prov.providers[0].label === "Sign in with Mock" && !JSON.stringify(prov).includes("127.0.0.1"), JSON.stringify(prov));

  await as({ email: "senco@school.test", amr: ["pwd", "mfa"] });
  const a = await signIn("/app/caseload");
  const loc = new URL(a.start.headers.get("location"));
  check("Start sends the browser to the provider with PKCE", a.start.status === 303 && loc.searchParams.get("code_challenge_method") === "S256");
  check("SENCo signs in through the provider and lands where they were going", a.cb.status === 303 && a.cb.headers.get("location")?.endsWith("/app/caseload") && a.cookie.includes("esend_session="), a.cb.headers.get("location"));
  const me = await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: a.cookie } });
  const mej = await me.json().catch(() => ({}));
  check("The session belongs to the SENCo", me.ok && JSON.stringify(mej).includes("senco@school.test"), String(me.status));

  const replay = await fetch(a.callbackUrl, { redirect: "manual" });
  check("The same callback cannot be used twice", replay.headers.get("location")?.includes("ssoError=SSO_STATE_INVALID"), replay.headers.get("location"));

  await as({ email: "nobody@school.test", amr: ["mfa"] });
  const b = await signIn();
  check("An email with no eSEND account is refused, nothing is created", b.cb.headers.get("location")?.includes("ssoError=SSO_NO_ACCOUNT") && !b.cookie);

  await as({ email: "parent@home.test", amr: ["mfa"] });
  const c = await signIn();
  check("A parent cannot use organisation sign-in", c.cb.headers.get("location")?.includes("ssoError=SSO_NO_ACCOUNT"));

  await as({ email: "la@council.test", amr: ["mfa"] });
  const d = await signIn();
  check("Staff of an organisation the provider is not set up for are refused", d.cb.headers.get("location")?.includes("ssoError=SSO_NO_ACCOUNT"));

  await as({ email: "ta@school.test", amr: ["pwd"] });
  const e = await signIn();
  const eloc = e.cb.headers.get("location") || "";
  check("Without MFA at the provider, eSEND asks for its own code", eloc.includes("sso=mfa") && eloc.includes("#ssoTicket=") && !e.cookie, eloc.slice(0, 60));
  const ticket = eloc.split("#ssoTicket=")[1];
  const noCode = await fetch(`${BASE}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ssoTicket: ticket }) });
  check("The ticket alone does not sign in", (await noCode.json()).error === "MFA_REQUIRED");

  const token = process.env.SMOKE_DEPROVISION_TOKEN || "";
  const dep = (auth, body) => fetch(`${BASE}/api/auth/sso/deprovision`, { method: "POST", headers: { Authorization: auth, "Content-Type": "application/json" }, body: JSON.stringify(body) });
  check("Leaver feed refuses a wrong token", (await dep("Bearer nope", { email: "senco@school.test", active: false })).status === 401);
  check("Leaver feed accepts the school's token", (await dep(`Bearer ${token}`, { email: "senco@school.test", active: false })).status === 202);
  const after = await fetch(`${BASE}/api/auth/me`, { headers: { Cookie: a.cookie } });
  check("The leaver's open session stops at once", after.status === 401, String(after.status));
  await as({ email: "senco@school.test", amr: ["mfa"] });
  const f = await signIn();
  check("The leaver cannot sign in through the provider again", f.cb.headers.get("location")?.includes("ssoError=ACCESS_REVOKED"), f.cb.headers.get("location"));

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
