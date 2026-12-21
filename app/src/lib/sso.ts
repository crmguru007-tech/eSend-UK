/**
 * W1: single sign-on with an organisation's own identity provider (Microsoft Entra ID, Google Workspace or any
 * OpenID Connect provider), using the authorisation code flow with PKCE, state and nonce.
 *
 * Where the real credentials plug in (nothing here is hard-coded):
 *   SSO_PROVIDERS            JSON list, one entry per identity provider:
 *                            { "id": "entra-la1", "label": "Sign in with Microsoft", "issuer": "https://login.microsoftonline.com/<tenant>/v2.0",
 *                              "clientId": "<app id>", "clientSecretEnv": "SSO_ENTRA_LA1_SECRET", "organisationIds": ["<org id>", ...],
 *                              "allowedTenantId": "<tenant>", "trustIdpMfa": true }
 *   <clientSecretEnv>        the client secret, in its own variable so it never sits in the JSON.
 *   SSO_DEPROVISION_TOKENS   JSON map { "<organisation id>": "<long random token>" } for the leaver feed.
 *   APP_URL                  the public address; the redirect URI registered with the provider is
 *                            APP_URL + /api/auth/sso/<id>/callback.
 *
 * Rules (UK GDPR Article 32, NCSC cloud security principle 10 "identity and authentication"):
 *  - Nobody is created by signing in. The email the provider asserts must already belong to an active eSEND
 *    account at one of the organisations the provider is configured for. Families and pupils never use SSO.
 *  - Revoked, expired and suspended accounts are refused exactly as for a password sign-in.
 *  - eSEND's own authenticator code is still asked for unless the provider is marked trustIdpMfa and the token
 *    says MFA was done there (amr contains "mfa").
 *  - Leavers: the organisation's HR or identity system can post to /api/auth/sso/deprovision so the account
 *    stops working the same day (Q10).
 */
import { createLocalJWKSet, jwtVerify, type JWTPayload } from "jose";
import { createHash, randomBytes } from "crypto";
import type { User } from "@prisma/client";
import { prisma } from "./db";
import { hashToken, safeEqual } from "./crypto";
import { writeAudit } from "./audit";
import { checkMfa, startSession } from "./auth";

export type SsoProvider = {
  id: string;
  label: string;
  issuer: string;
  clientId: string;
  clientSecretEnv?: string;
  organisationIds: string[];
  allowedTenantId?: string;
  trustIdpMfa?: boolean;
  scopes?: string;
};

export const STATE_TTL_MS = 10 * 60 * 1000;
export const TICKET_TTL_MS = 5 * 60 * 1000;
const FAMILY_ROLES = new Set(["PARENT", "PUPIL"]);

function appUrl() {
  return (process.env.APP_URL || "http://localhost:3000").replace(/\/+$/, "");
}

export function redirectUri(providerId: string) {
  return `${appUrl()}/api/auth/sso/${encodeURIComponent(providerId)}/callback`;
}

/** Reads and checks SSO_PROVIDERS. A bad entry is left out rather than half-working. */
export function ssoProviders(): SsoProvider[] {
  const raw = process.env.SSO_PROVIDERS;
  if (!raw) return [];
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  // Plain http only for a mock provider on this machine (SSO_ALLOW_HTTP_ISSUER=1), never a remote one.
  const allowHttp = process.env.SSO_ALLOW_HTTP_ISSUER === "1";
  const loopback = (u: string) => /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(u);
  return list.filter((p): p is SsoProvider => {
    if (!p || typeof p !== "object") return false;
    const x = p as Record<string, unknown>;
    if (typeof x.id !== "string" || !/^[a-z0-9-]{1,40}$/.test(x.id)) return false;
    if (typeof x.label !== "string" || typeof x.clientId !== "string" || typeof x.issuer !== "string") return false;
    if (!Array.isArray(x.organisationIds) || !x.organisationIds.every((o) => typeof o === "string")) return false;
    if (!x.issuer.startsWith("https://") && !(allowHttp && loopback(x.issuer))) return false;
    return true;
  });
}

export function ssoProvider(id: string) {
  return ssoProviders().find((p) => p.id === id) ?? null;
}

/** What the login page may show: no issuers, client ids or organisations. */
export function publicProviders() {
  return ssoProviders().map((p) => ({ id: p.id, label: p.label }));
}

type Discovery = { authorization_endpoint: string; token_endpoint: string; jwks_uri: string; issuer: string };
const discoveryCache = new Map<string, { at: number; doc: Discovery }>();

async function discover(p: SsoProvider): Promise<Discovery> {
  const hit = discoveryCache.get(p.issuer);
  if (hit && Date.now() - hit.at < 60 * 60 * 1000) return hit.doc;
  const res = await fetch(`${p.issuer.replace(/\/+$/, "")}/.well-known/openid-configuration`);
  if (!res.ok) throw new Error("SSO_DISCOVERY_FAILED");
  const doc = (await res.json()) as Discovery;
  if (doc.issuer !== p.issuer) throw new Error("SSO_ISSUER_MISMATCH");
  discoveryCache.set(p.issuer, { at: Date.now(), doc });
  return doc;
}

export function clearSsoCache() {
  discoveryCache.clear();
}

function b64url(buf: Buffer) {
  return buf.toString("base64url");
}

/** Only a path inside eSEND, never another site. */
export function safeNext(next: unknown) {
  return typeof next === "string" && next.startsWith("/") && !next.startsWith("//") && !next.includes("\\") ? next : "/app";
}

/** Step 1: the address to send the browser to at the identity provider. */
export async function startSso(providerId: string, next?: string) {
  const p = ssoProvider(providerId);
  if (!p) return { error: "SSO_UNKNOWN_PROVIDER" as const };
  const d = await discover(p);
  const state = b64url(randomBytes(32));
  const nonce = b64url(randomBytes(32));
  const codeVerifier = b64url(randomBytes(32));
  const challenge = b64url(createHash("sha256").update(codeVerifier).digest());
  await prisma.ssoState.create({
    data: {
      kind: "STATE",
      stateHash: hashToken(state),
      providerId: p.id,
      nonce,
      codeVerifier,
      next: safeNext(next),
      expiresAt: new Date(Date.now() + STATE_TTL_MS),
      createdAt: new Date(),
    },
  });
  const url = new URL(d.authorization_endpoint);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", p.clientId);
  url.searchParams.set("redirect_uri", redirectUri(p.id));
  url.searchParams.set("scope", p.scopes || "openid email profile");
  url.searchParams.set("state", state);
  url.searchParams.set("nonce", nonce);
  url.searchParams.set("code_challenge", challenge);
  url.searchParams.set("code_challenge_method", "S256");
  return { url: url.toString() };
}

/** Uses a state or ticket row once. Returns it, or null if unknown, used or out of date. */
async function spend(kind: string, value: string, providerId?: string) {
  const row = await prisma.ssoState.findUnique({ where: { stateHash: hashToken(value) } });
  if (!row || row.kind !== kind || row.usedAt || row.expiresAt < new Date()) return null;
  if (providerId && row.providerId !== providerId) return null;
  const claimed = await prisma.ssoState.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
  return claimed.count === 1 ? row : null;
}

export type SsoError =
  | "SSO_UNKNOWN_PROVIDER"
  | "SSO_STATE_INVALID"
  | "SSO_PROVIDER_ERROR"
  | "SSO_TOKEN_INVALID"
  | "SSO_TENANT_NOT_ALLOWED"
  | "SSO_NO_ACCOUNT"
  | "ACCESS_REVOKED"
  | "ACCESS_EXPIRED"
  | "ACCOUNT_SUSPENDED"
  | "MFA_NOT_SET_UP";

export type SsoFinish =
  | { error: SsoError }
  | { kind: "session"; token: string; expiresAt: Date; next: string; user: User }
  | { kind: "mfa"; ticket: string; next: string };

async function refuse(error: SsoError, p: SsoProvider | null, detail: Record<string, unknown>, ip?: string, user?: User | null): Promise<SsoFinish> {
  await writeAudit({
    tenantId: user?.organisationId ?? null,
    actorId: user?.id ?? null,
    actorRole: user?.role ?? null,
    action: "AUTH_SSO_REFUSED",
    entityType: "User",
    entityId: user?.id ?? null,
    after: { error, provider: p?.id, ...detail },
    ip,
  });
  return { error };
}

/** Step 2: the provider sent the browser back with a code. */
export async function finishSso(input: { providerId: string; code?: string | null; state?: string | null; ip?: string }): Promise<SsoFinish> {
  const p = ssoProvider(input.providerId);
  if (!p) return { error: "SSO_UNKNOWN_PROVIDER" };
  if (!input.state || !input.code) return refuse("SSO_STATE_INVALID", p, {}, input.ip);
  const st = await spend("STATE", input.state, p.id);
  if (!st || !st.codeVerifier || !st.nonce) return refuse("SSO_STATE_INVALID", p, {}, input.ip);

  const d = await discover(p);
  const secret = p.clientSecretEnv ? process.env[p.clientSecretEnv] : undefined;
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: redirectUri(p.id),
    client_id: p.clientId,
    code_verifier: st.codeVerifier,
  });
  if (secret) body.set("client_secret", secret);
  const tokenRes = await fetch(d.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: body.toString(),
  });
  if (!tokenRes.ok) return refuse("SSO_PROVIDER_ERROR", p, { status: tokenRes.status }, input.ip);
  const tokens = (await tokenRes.json()) as { id_token?: string };
  if (!tokens.id_token) return refuse("SSO_TOKEN_INVALID", p, { reason: "no_id_token" }, input.ip);

  let claims: JWTPayload & Record<string, unknown>;
  try {
    const jwksRes = await fetch(d.jwks_uri);
    if (!jwksRes.ok) throw new Error("jwks");
    const jwks = createLocalJWKSet(await jwksRes.json());
    const out = await jwtVerify(tokens.id_token, jwks, {
      issuer: p.issuer,
      audience: p.clientId,
      algorithms: ["RS256", "PS256", "ES256"],
      clockTolerance: 60,
    });
    claims = out.payload as typeof claims;
  } catch (e) {
    return refuse("SSO_TOKEN_INVALID", p, { reason: (e as Error).name || "verify" }, input.ip);
  }
  if (claims.nonce !== st.nonce) return refuse("SSO_TOKEN_INVALID", p, { reason: "nonce" }, input.ip);
  if (p.allowedTenantId && claims.tid !== p.allowedTenantId) {
    return refuse("SSO_TENANT_NOT_ALLOWED", p, { tid: claims.tid }, input.ip);
  }
  // Google marks unverified addresses; refuse them. Entra work accounts are verified by the tenant itself.
  if (claims.email_verified === false) return refuse("SSO_NO_ACCOUNT", p, { reason: "email_unverified" }, input.ip);
  const asserted = [claims.email, claims.preferred_username, claims.upn].find((v) => typeof v === "string" && v.includes("@")) as
    | string
    | undefined;
  if (!asserted) return refuse("SSO_NO_ACCOUNT", p, { reason: "no_email" }, input.ip);

  const user = await prisma.user.findUnique({ where: { email: asserted.trim().toLowerCase() } });
  if (!user || FAMILY_ROLES.has(user.role) || !user.organisationId || !p.organisationIds.includes(user.organisationId)) {
    return refuse("SSO_NO_ACCOUNT", p, { reason: user ? "organisation_or_role" : "unknown_email" }, input.ip, user);
  }
  if (user.accessRevokedAt) return refuse("ACCESS_REVOKED", p, {}, input.ip, user);
  if (user.accessExpiresAt && user.accessExpiresAt < new Date()) return refuse("ACCESS_EXPIRED", p, {}, input.ip, user);
  if (user.suspendedAt) return refuse("ACCOUNT_SUSPENDED", p, {}, input.ip, user);

  const amr = Array.isArray(claims.amr) ? (claims.amr as unknown[]) : [];
  const idpDidMfa = p.trustIdpMfa === true && amr.includes("mfa");
  if (user.mfaEnabled && !idpDidMfa) {
    const ticket = b64url(randomBytes(32));
    await prisma.ssoState.create({
      data: {
        kind: "MFA_TICKET",
        stateHash: hashToken(ticket),
        providerId: p.id,
        userId: user.id,
        next: st.next,
        expiresAt: new Date(Date.now() + TICKET_TTL_MS),
        createdAt: new Date(),
      },
    });
    return { kind: "mfa", ticket, next: safeNext(st.next) };
  }
  const s = await startSession(user, { ip: input.ip, method: idpDidMfa ? "sso+idp_mfa" : "sso", provider: p.id });
  return { kind: "session", token: s.token, expiresAt: s.expiresAt, next: safeNext(st.next), user };
}

/** Step 3 (only when eSEND's own code is still needed): the ticket from step 2 plus the authenticator code. */
export async function completeSsoMfa(ticket: string, mfaCode: string | undefined, ip?: string) {
  const row = await prisma.ssoState.findUnique({ where: { stateHash: hashToken(ticket) } });
  if (!row || row.kind !== "MFA_TICKET" || row.usedAt || row.expiresAt < new Date() || !row.userId) {
    return { error: "SSO_STATE_INVALID" as const };
  }
  const user = await prisma.user.findUnique({ where: { id: row.userId } });
  if (!user || user.accessRevokedAt || user.suspendedAt || (user.accessExpiresAt && user.accessExpiresAt < new Date())) {
    return { error: "SSO_STATE_INVALID" as const };
  }
  // A missing code keeps the ticket for the next try; a wrong one counts towards the lockout like any other.
  const mfa = await checkMfa(user, mfaCode, ip);
  if (mfa) return { error: mfa };
  if (!(await spend("MFA_TICKET", ticket))) return { error: "SSO_STATE_INVALID" as const };
  const s = await startSession(user, { ip, method: "sso+esend_mfa", provider: row.providerId });
  return { ...s, next: safeNext(row.next) };
}

/** Leaver feed: the organisation tells eSEND someone has left, and their access stops now. */
export async function deprovision(bearer: string | null, body: { email?: unknown; active?: unknown }, ip?: string) {
  let tokens: Record<string, string> = {};
  try {
    tokens = JSON.parse(process.env.SSO_DEPROVISION_TOKENS || "{}");
  } catch {
    tokens = {};
  }
  const given = (bearer || "").replace(/^Bearer\s+/i, "");
  const orgId = given ? Object.keys(tokens).find((k) => typeof tokens[k] === "string" && tokens[k].length >= 32 && safeEqual(tokens[k], given)) : undefined;
  if (!orgId) return { status: 401, error: "UNAUTHORISED" };
  if (typeof body.email !== "string" || body.active !== false) return { status: 400, error: "EMAIL_AND_ACTIVE_FALSE_REQUIRED" };
  const user = await prisma.user.findUnique({ where: { email: body.email.trim().toLowerCase() } });
  // Same answer whether or not the person exists or belongs elsewhere, so the feed cannot probe other organisations.
  if (!user || user.organisationId !== orgId) return { status: 202, ok: true };
  if (!user.accessRevokedAt) {
    const now = new Date();
    await prisma.session.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: now } });
    await prisma.user.update({ where: { id: user.id }, data: { accessRevokedAt: now } });
    await writeAudit({
      tenantId: orgId,
      actorId: null,
      action: "AUTH_SSO_DEPROVISION",
      entityType: "User",
      entityId: user.id,
      after: { source: "leaver_feed" },
      ip,
    });
  }
  return { status: 202, ok: true };
}
