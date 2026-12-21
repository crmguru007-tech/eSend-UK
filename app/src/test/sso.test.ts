import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { createFakePrisma } from "./fake-prisma";
import { seedTwoSchools } from "./tenant-fixture";

/** W1: single sign-on against a mock OpenID Connect provider. */
const db = createFakePrisma();
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: vi.fn(), delete: vi.fn() }),
  headers: async () => new Headers(),
}));

const sso = await import("@/lib/sso");
const { generateTotpSecret, totp } = await import("@/lib/totp");
const loginRoute = await import("@/app/api/auth/login/route");
const deprovisionRoute = await import("@/app/api/auth/sso/deprovision/route");
const callbackRoute = await import("@/app/api/auth/sso/[id]/callback/route");

const ISSUER = "https://idp.test/tenant-1/v2.0";
const CLIENT = "client-abc";
let priv: CryptoKey;
let jwk: JWK;
let u: ReturnType<typeof seedTwoSchools>;
let claims: Record<string, unknown>;
let tokenStatus = 200;
let lastTokenBody: URLSearchParams | null = null;

beforeAll(async () => {
  const kp = await generateKeyPair("RS256");
  priv = kp.privateKey;
  jwk = { ...(await exportJWK(kp.publicKey)), kid: "k1", alg: "RS256", use: "sig" };
});

async function idToken(extra: Record<string, unknown>, opts: { iss?: string; aud?: string; key?: CryptoKey } = {}) {
  return new SignJWT({ ...extra })
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer(opts.iss ?? ISSUER)
    .setAudience(opts.aud ?? CLIENT)
    .setSubject("sub-1")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(opts.key ?? priv);
}

let tokenOverride: (() => Promise<string>) | null = null;

beforeEach(() => {
  u = seedTwoSchools(db);
  // Real accounts are stored with lower-case emails (see login and invites).
  for (const r of db.user.rows) r.email = String(r.email).toLowerCase();
  db.session.rows.length = 0;
  sso.clearSsoCache();
  tokenStatus = 200;
  tokenOverride = null;
  lastTokenBody = null;
  claims = { email: "SencoA@test", tid: "tenant-1" };
  process.env.APP_URL = "https://esend.test";
  process.env.SSO_PROVIDERS = JSON.stringify([
    {
      id: "entra-a",
      label: "Sign in with Microsoft",
      issuer: ISSUER,
      clientId: CLIENT,
      clientSecretEnv: "SSO_TEST_SECRET",
      organisationIds: ["schoolA"],
      allowedTenantId: "tenant-1",
      trustIdpMfa: true,
    },
    { id: "bad", label: "x", issuer: "http://insecure.test", clientId: "c", organisationIds: [] },
  ]);
  process.env.SSO_TEST_SECRET = "s3cret";
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === `${ISSUER}/.well-known/openid-configuration`) {
        return Response.json({
          issuer: ISSUER,
          authorization_endpoint: "https://idp.test/authorize",
          token_endpoint: "https://idp.test/token",
          jwks_uri: "https://idp.test/keys",
        });
      }
      if (url === "https://idp.test/keys") return Response.json({ keys: [jwk] });
      if (url === "https://idp.test/token") {
        lastTokenBody = new URLSearchParams(String(init?.body));
        if (tokenStatus !== 200) return new Response("no", { status: tokenStatus });
        const st = await db.ssoState.findFirst({ where: { kind: "STATE" }, orderBy: { createdAt: "desc" } });
        const t = tokenOverride ? await tokenOverride() : await idToken({ nonce: st?.nonce, ...claims });
        return Response.json({ id_token: t });
      }
      return new Response("not found", { status: 404 });
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.SSO_PROVIDERS;
  delete process.env.SSO_DEPROVISION_TOKENS;
});

async function start(next?: string) {
  const out = await sso.startSso("entra-a", next);
  if ("error" in out) throw new Error(out.error);
  const url = new URL(out.url);
  return { url, state: url.searchParams.get("state") as string };
}

describe("W1 single sign-on", () => {
  it("lists only well-formed https providers and shows labels only", () => {
    expect(sso.publicProviders()).toEqual([{ id: "entra-a", label: "Sign in with Microsoft" }]);
  });

  it("sends the browser to the provider with PKCE, state and nonce", async () => {
    const { url } = await start("/app/pupils");
    expect(url.origin + url.pathname).toBe("https://idp.test/authorize");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("redirect_uri")).toBe("https://esend.test/api/auth/sso/entra-a/callback");
    expect(url.searchParams.get("nonce")).toBeTruthy();
    const row = db.ssoState.rows[0];
    expect(row.stateHash).not.toBe(url.searchParams.get("state"));
    expect(row.next).toBe("/app/pupils");
  });

  it("signs in an existing member of the organisation when the provider did MFA", async () => {
    claims.amr = ["pwd", "mfa"];
    const { state } = await start();
    const out = await sso.finishSso({ providerId: "entra-a", code: "c1", state });
    expect("kind" in out && out.kind).toBe("session");
    expect(lastTokenBody?.get("code_verifier")).toBe(db.ssoState.rows[0].codeVerifier);
    expect(lastTokenBody?.get("client_secret")).toBe("s3cret");
    expect(db.session.rows).toHaveLength(1);
    const audit = db.auditEvent.rows.find((a) => a.action === "AUTH_LOGIN");
    expect(JSON.stringify(audit?.afterJson)).toContain("sso+idp_mfa");
  });

  it("refuses a state used twice", async () => {
    claims.amr = ["mfa"];
    const { state } = await start();
    await sso.finishSso({ providerId: "entra-a", code: "c1", state });
    const again = await sso.finishSso({ providerId: "entra-a", code: "c1", state });
    expect(again).toEqual({ error: "SSO_STATE_INVALID" });
  });

  it("refuses a wrong nonce, issuer, audience or signing key", async () => {
    for (const make of [
      () => idToken({ ...claims, nonce: "wrong" }),
      () => idToken({ ...claims, nonce: db.ssoState.rows.at(-1)?.nonce }, { iss: "https://evil.test" }),
      () => idToken({ ...claims, nonce: db.ssoState.rows.at(-1)?.nonce }, { aud: "other" }),
      async () => idToken({ ...claims, nonce: db.ssoState.rows.at(-1)?.nonce }, { key: (await generateKeyPair("RS256")).privateKey }),
    ]) {
      tokenOverride = make;
      const { state } = await start();
      const out = await sso.finishSso({ providerId: "entra-a", code: "c", state });
      expect(out).toEqual({ error: "SSO_TOKEN_INVALID" });
    }
    expect(db.session.rows).toHaveLength(0);
  });

  it("refuses another tenant, an unknown email, another organisation and families", async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ email: "sencoA@test", tid: "tenant-2" }, "SSO_TENANT_NOT_ALLOWED"],
      [{ email: "nobody@test", tid: "tenant-1" }, "SSO_NO_ACCOUNT"],
      [{ email: "sencoB@test", tid: "tenant-1" }, "SSO_NO_ACCOUNT"],
      [{ email: "parentA@test", tid: "tenant-1" }, "SSO_NO_ACCOUNT"],
      [{ email: "sencoA@test", tid: "tenant-1", email_verified: false }, "SSO_NO_ACCOUNT"],
    ];
    const before = db.user.rows.length;
    for (const [c, err] of cases) {
      claims = c;
      const { state } = await start();
      expect(await sso.finishSso({ providerId: "entra-a", code: "c", state })).toEqual({ error: err });
    }
    expect(db.session.rows).toHaveLength(0);
    expect(db.user.rows.length).toBe(before);
    expect(db.auditEvent.rows.filter((a) => a.action === "AUTH_SSO_REFUSED")).toHaveLength(5);
  });

  it("refuses revoked and suspended accounts", async () => {
    const senco = db.user.rows.find((r) => r.id === "sencoA")!;
    senco.suspendedAt = new Date();
    let { state } = await start();
    expect(await sso.finishSso({ providerId: "entra-a", code: "c", state })).toEqual({ error: "ACCOUNT_SUSPENDED" });
    senco.suspendedAt = null;
    senco.accessRevokedAt = new Date();
    ({ state } = await start());
    expect(await sso.finishSso({ providerId: "entra-a", code: "c", state })).toEqual({ error: "ACCESS_REVOKED" });
  });

  it("still asks for the eSEND code when the provider did not do MFA, and the ticket works once", async () => {
    const secret = generateTotpSecret();
    Object.assign(db.user.rows.find((r) => r.id === "sencoA")!, { mfaEnabled: true, mfaSecret: secret, mfaLastUsedStep: null, failedLoginCount: 0 });
    claims.amr = ["pwd"];
    const { state } = await start("/app/caseload");
    const out = await sso.finishSso({ providerId: "entra-a", code: "c", state });
    if (!("kind" in out) || out.kind !== "mfa") throw new Error("expected mfa");
    expect(db.session.rows).toHaveLength(0);

    const post = (body: unknown) =>
      loginRoute.POST(new Request("http://t/api/auth/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
    const noCode = await post({ ssoTicket: out.ticket });
    expect((await noCode.json()).error).toBe("MFA_REQUIRED");
    const bad = await post({ ssoTicket: out.ticket, mfaCode: "000000" === totp(secret) ? "111111" : "000000" });
    expect((await bad.json()).error).toBe("MFA_INVALID");
    const ok = await post({ ssoTicket: out.ticket, mfaCode: totp(secret) });
    expect(ok.status).toBe(200);
    expect((await ok.json()).next).toBe("/app/caseload");
    expect(ok.headers.get("set-cookie")).toContain("esend_session=");
    const reuse = await post({ ssoTicket: out.ticket, mfaCode: totp(secret) });
    expect((await reuse.json()).error).toBe("SSO_STATE_INVALID");
  });

  it("does not trust provider MFA unless the provider is marked to", async () => {
    const list = JSON.parse(process.env.SSO_PROVIDERS as string);
    list[0].trustIdpMfa = false;
    process.env.SSO_PROVIDERS = JSON.stringify(list);
    Object.assign(db.user.rows.find((r) => r.id === "sencoA")!, { mfaEnabled: true, mfaSecret: generateTotpSecret() });
    claims.amr = ["mfa"];
    const { state } = await start();
    const out = await sso.finishSso({ providerId: "entra-a", code: "c", state });
    expect("kind" in out && out.kind).toBe("mfa");
  });

  it("callback sets the cookie and only redirects inside eSEND", async () => {
    claims.amr = ["mfa"];
    const { state } = await start("//evil.test/x");
    const res = await callbackRoute.GET(new Request(`https://esend.test/api/auth/sso/entra-a/callback?code=c&state=${state}`), {
      params: Promise.resolve({ id: "entra-a" }),
    });
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("https://esend.test/app");
    expect(res.headers.get("set-cookie")).toContain("esend_session=");
    const err = await callbackRoute.GET(new Request(`https://esend.test/api/auth/sso/entra-a/callback?error=access_denied`), {
      params: Promise.resolve({ id: "entra-a" }),
    });
    expect(err.headers.get("location")).toContain("ssoError=SSO_PROVIDER_ERROR");
  });

  it("a provider error at the token step is refused", async () => {
    tokenStatus = 400;
    const { state } = await start();
    expect(await sso.finishSso({ providerId: "entra-a", code: "c", state })).toEqual({ error: "SSO_PROVIDER_ERROR" });
  });

  it("leaver feed: the organisation's token revokes its own staff only, and answers the same either way", async () => {
    const tokenA = "a".repeat(40);
    process.env.SSO_DEPROVISION_TOKENS = JSON.stringify({ schoolA: tokenA, schoolB: "b".repeat(40) });
    db.session.rows.push({ id: "s1", userId: "sencoA", tokenHash: "h1", expiresAt: new Date(Date.now() + 1e6), revokedAt: null, createdAt: new Date() });
    const call = (auth: string, body: unknown) =>
      deprovisionRoute.POST(new Request("http://t/api/auth/sso/deprovision", { method: "POST", headers: { Authorization: auth }, body: JSON.stringify(body) }));
    expect((await call("Bearer wrong", { email: "sencoA@test", active: false })).status).toBe(401);
    expect((await call(`Bearer ${tokenA}`, { email: "sencoA@test" })).status).toBe(400);
    expect((await call(`Bearer ${tokenA}`, { email: "sencoB@test", active: false })).status).toBe(202);
    expect(db.user.rows.find((r) => r.id === "sencoB")!.accessRevokedAt).toBeNull();
    expect((await call(`Bearer ${tokenA}`, { email: "SencoA@test", active: false })).status).toBe(202);
    expect(db.user.rows.find((r) => r.id === "sencoA")!.accessRevokedAt).toBeInstanceOf(Date);
    expect(db.session.rows[0].revokedAt).toBeInstanceOf(Date);
    expect(db.auditEvent.rows.some((a) => a.action === "AUTH_SSO_DEPROVISION" && a.entityId === "sencoA")).toBe(true);
  });
});
