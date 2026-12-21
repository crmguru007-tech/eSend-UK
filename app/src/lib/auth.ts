import { cookies, headers } from "next/headers";
import { prisma } from "./db";
import { randomBytes } from "crypto";
import { hashToken, newSessionToken, verifyPassword, hashPassword } from "./crypto";
import { writeAudit } from "./audit";
import { isValidTotpSecret, verifyTotp } from "./totp";
import type { Role, User } from "@prisma/client";

export const COOKIE = "esend_session";
/** Q11: the longest a sign-in lasts, however active the person is. */
export const IDLE_MS = 1000 * 60 * 60 * 10;
/**
 * Q11 (SEC-01): signed out after 15 minutes without activity for staff and 30 for families. UK GDPR
 * Article 32 asks for security appropriate to the risk; SEND records are special category data about children.
 */
export const STAFF_IDLE_MS = 1000 * 60 * Number(process.env.STAFF_IDLE_MINUTES || 15);
export const FAMILY_IDLE_MS = 1000 * 60 * Number(process.env.FAMILY_IDLE_MINUTES || 30);
/** Q11 (SEC-02): exporting, amending, issuing or changing permissions needs proof of identity in the last 15 minutes. */
export const REAUTH_WINDOW_MS = 1000 * 60 * 15;
export const BACKGROUND_HEADER = "x-esend-background";
export function idleLimitMs(role: Role) {
  return role === "PARENT" || role === "PUPIL" ? FAMILY_IDLE_MS : STAFF_IDLE_MS;
}

export type SessionUser = {
  id: string;
  email: string;
  name: string;
  role: Role;
  organisationId: string | null;
  identityPool: string;
  mfaEnabled: boolean;
  /** Q11: when this sign-in last proved who the person is. */
  authAt?: Date;
};

export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MS = 1000 * 60 * 15;

/**
 * Login errors. Before the password is proven, every failure is INVALID_CREDENTIALS, so the answer never
 * shows whether an email has an account, is locked, or is still waiting for its invite to be used.
 * The other errors only follow a correct password.
 */
export type LoginResult =
  | { error: "INVALID_CREDENTIALS" | "ACCESS_REVOKED" | "ACCESS_EXPIRED" | "ACCOUNT_SUSPENDED" | "MFA_REQUIRED" | "MFA_INVALID" | "MFA_NOT_SET_UP" }
  | { error?: undefined; token: string; user: SessionUser; expiresAt: Date };

/** Whether this account must set up MFA, which only its invite or set-up link can do. */
export function needsMfaEnrolment(user: Pick<User, "mfaEnabled" | "mfaSecret">) {
  return user.mfaEnabled && !isValidTotpSecret(user.mfaSecret);
}

// A hash of a random password: unknown emails are checked against it so they take as long as real ones.
let dummyHash: Promise<string> | null = null;
function timingDummyHash() {
  dummyHash ??= hashPassword(randomBytes(32).toString("hex"));
  return dummyHash;
}

async function recordLoginFailure(user: User, ip?: string, reason?: string) {
  const count = user.failedLoginCount + 1;
  const lock = count >= MAX_FAILED_LOGINS;
  await prisma.user.update({
    where: { id: user.id },
    data: {
      failedLoginCount: lock ? 0 : count,
      lockedUntil: lock ? new Date(Date.now() + LOCKOUT_MS) : user.lockedUntil,
    },
  });
  await writeAudit({
    tenantId: user.organisationId,
    actorId: user.id,
    actorRole: user.role,
    action: lock ? "AUTH_LOCKOUT" : "AUTH_LOGIN_FAILED",
    entityType: "User",
    entityId: user.id,
    after: { reason },
    ip,
  });
}

export async function login(
  email: string,
  password: string,
  opts?: { mfaCode?: string; ip?: string }
): Promise<LoginResult> {
  if (typeof email !== "string" || typeof password !== "string") {
    return { error: "INVALID_CREDENTIALS" };
  }
  const user = await prisma.user.findUnique({ where: { email: email.trim().toLowerCase() } });
  if (!user) {
    await verifyPassword(password, await timingDummyHash());
    return { error: "INVALID_CREDENTIALS" };
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    // Same answer and the same work as a wrong password, and no password check, so a lockout is not an oracle.
    await verifyPassword(password, await timingDummyHash());
    return { error: "INVALID_CREDENTIALS" };
  }
  // Invited accounts that have not used their link carry a random hash nobody knows, so this fails for them too.
  const ok = (await verifyPassword(password, user.passwordHash)) && !user.passwordSetRequired;
  if (!ok) {
    await recordLoginFailure(user, opts?.ip, user.passwordSetRequired ? "password_not_set" : "password");
    return { error: "INVALID_CREDENTIALS" };
  }
  if (user.accessRevokedAt) return { error: "ACCESS_REVOKED" };
  if (user.accessExpiresAt && user.accessExpiresAt < new Date()) return { error: "ACCESS_EXPIRED" };
  // Q10: unused for 90 days; an administrator reactivates it.
  if (user.suspendedAt) return { error: "ACCOUNT_SUSPENDED" };

  if (user.mfaEnabled) {
    const mfa = await checkMfa(user, opts?.mfaCode, opts?.ip);
    if (mfa) return { error: mfa };
  }

  if (user.failedLoginCount || user.lockedUntil) {
    await prisma.user.update({
      where: { id: user.id },
      data: { failedLoginCount: 0, lockedUntil: null },
    });
  }

  return startSession(user, { ip: opts?.ip, method: "password" });
}

/**
 * Checks the eSEND authenticator code. Returns the error, or null when the code is right and has been spent.
 * MFA is set up only through the account's one-time invite or set-up link, never by whoever knows the
 * password first (see consumePasswordSetToken).
 */
export async function checkMfa(
  user: User,
  mfaCode: string | undefined,
  ip?: string
): Promise<"MFA_NOT_SET_UP" | "MFA_REQUIRED" | "MFA_INVALID" | null> {
  if (needsMfaEnrolment(user)) return "MFA_NOT_SET_UP";
  const secret = user.mfaSecret as string;
  const code = (mfaCode || "").replace(/\s+/g, "");
  if (!code) return "MFA_REQUIRED";
  const step = verifyTotp(secret, code, { afterStep: user.mfaLastUsedStep });
  if (step === null) {
    await recordLoginFailure(user, ip, "mfa");
    return "MFA_INVALID";
  }
  // Conditional write so two parallel requests cannot both spend the same code.
  const claimed = await prisma.user.updateMany({
    where: { id: user.id, OR: [{ mfaLastUsedStep: null }, { mfaLastUsedStep: { lt: step } }] },
    data: { mfaLastUsedStep: step },
  });
  return claimed.count === 1 ? null : "MFA_INVALID";
}

/** Opens a session once the person has proved who they are, by password and MFA or by single sign-on (W1). */
export async function startSession(user: User, opts: { ip?: string; method: string; provider?: string }) {
  const token = newSessionToken();
  const expiresAt = new Date(Date.now() + IDLE_MS);
  await prisma.session.create({
    data: { userId: user.id, tokenHash: hashToken(token), expiresAt, reauthAt: new Date() },
  });
  await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await writeAudit({
    tenantId: user.organisationId,
    actorId: user.id,
    actorRole: user.role,
    action: "AUTH_LOGIN",
    entityType: "User",
    entityId: user.id,
    after: opts.method === "password" ? undefined : { method: opts.method, provider: opts.provider },
    ip: opts.ip,
  });
  return { token, user: toSessionUser(user), expiresAt };
}

export async function revokeAllSessions(
  userId: string,
  actorId: string,
  actorRole: Role,
  tenantId?: string | null
) {
  await prisma.session.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  await prisma.user.update({
    where: { id: userId },
    data: { accessRevokedAt: new Date() },
  });
  await writeAudit({
    tenantId,
    actorId,
    actorRole,
    action: "ACCESS_REVOKE_IMMEDIATE",
    entityType: "User",
    entityId: userId,
  });
}

export async function logoutCurrentSession() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (!token) return;
  await prisma.session.updateMany({
    where: { tokenHash: hashToken(token), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/** Returns user and optionally a renewed cookie expiry for sliding sessions. */
export async function getSessionUserPayload(opts?: {
  slide?: boolean;
}): Promise<{ user: SessionUser; renewExpiresAt?: Date } | null> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (!token) return null;
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { user: true },
  });
  if (!session || session.revokedAt || session.expiresAt < new Date()) return null;
  if (session.user.accessRevokedAt) return null;
  if (session.user.suspendedAt) return null;
  if (session.user.accessExpiresAt && session.user.accessExpiresAt < new Date()) return null;

  const now = Date.now();
  // Q11: idle sign-out. A background check (the alert count) neither keeps the session alive nor ends it.
  if (now - session.lastSeenAt.getTime() > idleLimitMs(session.user.role)) {
    await prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
    return null;
  }
  let background = false;
  try {
    background = (await headers()).get(BACKGROUND_HEADER) === "1";
  } catch {
    background = false;
  }
  const renewExpiresAt: Date | undefined = undefined;
  if (opts?.slide !== false && !background) {
    await prisma.session.update({ where: { id: session.id }, data: { lastSeenAt: new Date() } });
  }

  return { user: { ...toSessionUser(session.user), authAt: session.reauthAt ?? session.createdAt }, renewExpiresAt };
}

/** Convenience for server components that only need the user. */
export async function requireUser(): Promise<SessionUser> {
  const s = await getSessionUserPayload({ slide: true });
  if (!s) throw new Error("UNAUTHENTICATED");
  return s.user;
}

export function sessionCookieOptions(token: string, expiresAt: Date) {
  // Secure only when explicitly enabled (real HTTPS). Local Docker on http://localhost
  // must keep Secure=false or non-browser clients drop the session cookie.
  const secure =
    process.env.COOKIE_SECURE === "true" ||
    process.env.COOKIE_SECURE === "1" ||
    process.env.FORCE_HTTPS === "true";
  return {
    name: COOKIE,
    value: token,
    httpOnly: true,
    sameSite: "lax" as const,
    secure,
    path: "/",
    expires: expiresAt,
  };
}

export function clearSessionCookie() {
  return {
    name: COOKIE,
    value: "",
    httpOnly: true,
    path: "/",
    expires: new Date(0),
  };
}

function toSessionUser(user: User): SessionUser {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    organisationId: user.organisationId,
    identityPool: user.identityPool,
    mfaEnabled: user.mfaEnabled,
  };
}

export { hashPassword };


/** Page/API helper — returns user and slides session when active. */
export async function getSessionUser(): Promise<SessionUser | null> {
  const s = await getSessionUserPayload({ slide: true });
  return s?.user ?? null;
}

export async function getSessionWithRenewal() {
  return getSessionUserPayload({ slide: true });
}

/** Q11: refuse a sensitive step unless the person proved who they are in the last 15 minutes. */
export function hasRecentAuth(user: SessionUser, now = Date.now()) {
  return !user.authAt || now - new Date(user.authAt).getTime() <= REAUTH_WINDOW_MS;
}

/**
 * Q11: re-authenticate the current sign-in with the password (and an authenticator code when MFA is on).
 * Failures count towards the lockout like a sign-in.
 */
export async function reauthenticate(userId: string, password: string, mfaCode?: string, ip?: string) {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (!token) return { error: "UNAUTHENTICATED" as const };
  const session = await prisma.session.findUnique({ where: { tokenHash: hashToken(token) }, include: { user: true } });
  if (!session || session.userId !== userId || session.revokedAt) return { error: "UNAUTHENTICATED" as const };
  const user = session.user;
  if (user.lockedUntil && user.lockedUntil > new Date()) return { error: "INVALID_CREDENTIALS" as const };
  if (typeof password !== "string" || !(await verifyPassword(password, user.passwordHash))) {
    await recordLoginFailure(user, ip, "reauth_password");
    return { error: "INVALID_CREDENTIALS" as const };
  }
  if (user.mfaEnabled && user.mfaSecret) {
    const step = verifyTotp(user.mfaSecret, String(mfaCode || "").replace(/\s+/g, ""), { afterStep: user.mfaLastUsedStep });
    if (step === null) {
      await recordLoginFailure(user, ip, "reauth_mfa");
      return { error: "MFA_INVALID" as const };
    }
    const claimed = await prisma.user.updateMany({
      where: { id: user.id, OR: [{ mfaLastUsedStep: null }, { mfaLastUsedStep: { lt: step } }] },
      data: { mfaLastUsedStep: step },
    });
    if (claimed.count !== 1) return { error: "MFA_INVALID" as const };
  }
  await prisma.session.update({ where: { id: session.id }, data: { reauthAt: new Date(), lastSeenAt: new Date() } });
  await writeAudit({ tenantId: user.organisationId, actorId: user.id, actorRole: user.role, action: "AUTH_REAUTHENTICATED", entityType: "User", entityId: user.id, ip });
  return { ok: true as const };
}
