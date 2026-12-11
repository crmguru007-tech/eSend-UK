import { randomBytes, randomInt } from "crypto";
import { prisma } from "./db";
import { sha256, safeEqual, newSessionToken } from "./crypto";
import { queueEmail } from "./mail";

/**
 * T22 and U2: a link for one person and one task, for people without an eSEND account. It expires (14 days
 * by default) and opens only with a one-time code emailed to the same address. After the code, a short
 * session cookie (30 minutes) lets them do the task; the link itself never reveals the child.
 */
export const LINK_DAYS = 14;
export const CODE_MINUTES = 10;
export const SESSION_MINUTES = 30;
export const MAX_CODE_ATTEMPTS = 5;
export const COOKIE = "esend_secure";

export class SecureLinkError extends Error {
  constructor(public code: string, public status = 400) {
    super(code);
  }
}

export async function createSecureLink(p: { purpose: "DOCUMENT" | "ADVICE"; targetId: string; pupilId: string; tenantId: string; email: string; name: string; createdById: string; days?: number }) {
  const email = p.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new SecureLinkError("INVALID_EMAIL");
  const token = randomBytes(32).toString("base64url");
  const link = await prisma.secureLink.create({
    data: {
      purpose: p.purpose,
      targetId: p.targetId,
      pupilId: p.pupilId,
      tenantId: p.tenantId,
      email,
      name: p.name,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + (p.days ?? LINK_DAYS) * 86_400_000),
      createdById: p.createdById,
    },
  });
  await queueEmail({ toEmail: email, template: "secureLink", link: `/secure?token=${encodeURIComponent(token)}` });
  return { link, token };
}

/** The link for a token, if it can still be used. */
export async function openLink(token: string) {
  if (!token || token.length > 100) throw new SecureLinkError("INVALID_OR_EXPIRED", 404);
  const link = await prisma.secureLink.findUnique({ where: { tokenHash: sha256(token) } });
  if (!link || link.revokedAt || link.usedAt || link.expiresAt < new Date()) throw new SecureLinkError("INVALID_OR_EXPIRED", 404);
  return link;
}

/** Email a fresh one-time code. At most one a minute. */
export async function sendCode(token: string) {
  const link = await openLink(token);
  if (link.otpExpiresAt && link.otpExpiresAt.getTime() - CODE_MINUTES * 60_000 > Date.now() - 60_000) throw new SecureLinkError("WAIT_A_MINUTE", 429);
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await prisma.secureLink.update({ where: { id: link.id }, data: { otpHash: sha256(`${link.id}:${code}`), otpExpiresAt: new Date(Date.now() + CODE_MINUTES * 60_000), otpAttempts: 0, verifiedUntil: null } });
  await queueEmail({ toEmail: link.email, template: "secureCode", link: "/secure", values: { code } });
  return { sentTo: link.email.replace(/^(.).*(@.*)$/, "$1***$2") };
}

/** Check the code; on success return a session secret for the cookie (stored only as a hash). */
export async function verifyCode(token: string, code: string) {
  const link = await openLink(token);
  if (!link.otpHash || !link.otpExpiresAt || link.otpExpiresAt < new Date()) throw new SecureLinkError("CODE_EXPIRED", 400);
  if (link.otpAttempts >= MAX_CODE_ATTEMPTS) throw new SecureLinkError("TOO_MANY_ATTEMPTS", 429);
  await prisma.secureLink.update({ where: { id: link.id }, data: { otpAttempts: link.otpAttempts + 1 } });
  if (!safeEqual(sha256(`${link.id}:${String(code).trim()}`), link.otpHash)) throw new SecureLinkError("WRONG_CODE", 400);
  const secret = newSessionToken();
  // The code is spent; otpHash now holds the session secret's hash.
  await prisma.secureLink.update({ where: { id: link.id }, data: { otpHash: sha256(`session:${secret}`), otpExpiresAt: null, verifiedUntil: new Date(Date.now() + SESSION_MINUTES * 60_000) } });
  return { secret, link };
}

/** The link, only if this browser passed the code recently. */
export async function requireVerified(token: string, secret: string | undefined | null) {
  const link = await openLink(token);
  if (!secret || !link.otpHash || !link.verifiedUntil || link.verifiedUntil < new Date() || !safeEqual(sha256(`session:${secret}`), link.otpHash)) throw new SecureLinkError("CODE_REQUIRED", 401);
  return link;
}

export async function markUsed(linkId: string) {
  await prisma.secureLink.update({ where: { id: linkId }, data: { usedAt: new Date(), otpHash: null, verifiedUntil: null } });
}
