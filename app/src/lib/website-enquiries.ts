import { createHmac } from "node:crypto";

/**
 * eSEND 360 website: rules for the public enquiry form. Pure functions, so they can be tested without a
 * database. The route in api/public/enquiries applies them; platform administrators read the results in
 * System > Website enquiries.
 */

import { INTERESTS, ORG_TYPES, STATUSES, type EnquiryStatus } from "./website-enquiries-labels";

export { INTERESTS, ORG_TYPES, STATUSES, type EnquiryStatus };

export const LIMITS = { name: 120, email: 200, phone: 40, organisation: 200, jobTitle: 120, message: 3000 } as const;
/** A real person takes longer than this to fill the form; faster posts are treated as bots. */
export const MIN_FILL_MS = 3000;
/** Per sender (by hashed IP) per hour, and for the whole site per day. */
export const PER_SENDER_PER_HOUR = 5;
export const SITE_PER_DAY = 300;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE = /^[0-9+()\-\s]{6,40}$/;

export type EnquiryInput = {
  name: string;
  email: string;
  phone: string | null;
  organisation: string;
  orgType: keyof typeof ORG_TYPES;
  jobTitle: string | null;
  interest: keyof typeof INTERESTS;
  message: string;
  pupilCount: number | null;
  privacyAgreed: true;
  marketingOptIn: boolean;
  sourceUrl: string | null;
};

export type ParseResult = { ok: true; value: EnquiryInput } | { ok: false; bot?: true; errors: Record<string, string> };

function text(v: unknown, max: number): string | null {
  if (typeof v !== "string") return null;
  // Collapse control characters so nothing odd reaches the admin screen or a CSV export.
  const t = v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
  return t && t.length <= max ? t : null;
}

function truthy(v: unknown) {
  return v === true || v === "true" || v === "on" || v === "1" || v === "yes";
}

/**
 * Validate a submission. `website` is a honeypot field that people never see; `startedAt` is the time the
 * page loaded (ms since epoch), set by the site's script. Either one marks a bot, which gets a quiet success
 * so it does not learn to try again, and nothing is stored.
 */
export function parseEnquiry(body: Record<string, unknown>, now = Date.now()): ParseResult {
  if (typeof body.website === "string" && body.website.trim() !== "") return { ok: false, bot: true, errors: {} };
  const started = Number(body.startedAt);
  if (Number.isFinite(started) && started > 0 && now - started < MIN_FILL_MS) return { ok: false, bot: true, errors: {} };

  const errors: Record<string, string> = {};
  const name = text(body.name, LIMITS.name);
  if (!name) errors.name = "Please tell us your name.";
  const email = text(body.email, LIMITS.email)?.toLowerCase() ?? null;
  if (!email || !EMAIL.test(email)) errors.email = "Please give an email address we can reply to.";
  const phoneRaw = typeof body.phone === "string" ? body.phone.trim() : "";
  const phone = phoneRaw ? text(phoneRaw, LIMITS.phone) : null;
  if (phoneRaw && (!phone || !PHONE.test(phone))) errors.phone = "That phone number doesn't look right.";
  const organisation = text(body.organisation, LIMITS.organisation);
  if (!organisation) errors.organisation = "Please tell us your school, council or organisation.";
  const orgType = String(body.orgType ?? "") as keyof typeof ORG_TYPES;
  if (!(orgType in ORG_TYPES)) errors.orgType = "Please choose what kind of organisation you are.";
  const jobTitle = typeof body.jobTitle === "string" && body.jobTitle.trim() ? text(body.jobTitle, LIMITS.jobTitle) : null;
  if (typeof body.jobTitle === "string" && body.jobTitle.trim() && !jobTitle) errors.jobTitle = "That role is too long.";
  const interest = String(body.interest ?? "GENERAL") as keyof typeof INTERESTS;
  if (!(interest in INTERESTS)) errors.interest = "Please choose what you'd like from us.";
  const message = text(body.message, LIMITS.message);
  if (!message) errors.message = `Please add a short message (up to ${LIMITS.message} characters).`;
  let pupilCount: number | null = null;
  if (body.pupilCount !== undefined && body.pupilCount !== null && String(body.pupilCount).trim() !== "") {
    const n = Number(body.pupilCount);
    if (!Number.isInteger(n) || n < 0 || n > 100000) errors.pupilCount = "Please give a whole number.";
    else pupilCount = n;
  }
  if (!truthy(body.privacyAgreed)) errors.privacyAgreed = "Please confirm you have read how we use your details.";
  const sourceUrl = typeof body.sourceUrl === "string" && /^https?:\/\//.test(body.sourceUrl) ? body.sourceUrl.slice(0, 500) : null;

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      name: name!,
      email: email!,
      phone,
      organisation: organisation!,
      orgType,
      jobTitle,
      interest,
      message: message!,
      pupilCount,
      privacyAgreed: true,
      marketingOptIn: truthy(body.marketingOptIn),
      sourceUrl,
    },
  };
}

/** Origins allowed to post the form from another site, from WEBSITE_ORIGINS (comma separated). */
export function allowedOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.WEBSITE_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim().replace(/\/+$/, ""))
    .filter((s) => /^https?:\/\/[^/\s]+$/.test(s));
}

export function originAllowed(origin: string | null, env: NodeJS.ProcessEnv = process.env): boolean {
  if (!origin) return false;
  return allowedOrigins(env).includes(origin.replace(/\/+$/, ""));
}

/** The sender's IP, hashed with a server secret so the raw address is never stored. */
export function hashIp(forwardedFor: string | null, env: NodeJS.ProcessEnv = process.env): string | null {
  const ip = forwardedFor?.split(",")[0]?.trim();
  if (!ip) return null;
  const secret = env.ENQUIRY_IP_SECRET || env.SESSION_SECRET || env.DATABASE_URL || "esend-360";
  return createHmac("sha256", secret).update(ip).digest("hex").slice(0, 32);
}

export function isStatus(v: unknown): v is EnquiryStatus {
  return typeof v === "string" && (STATUSES as readonly string[]).includes(v);
}

/** One CSV row, with formula-looking cells neutralised so a spreadsheet never runs them. */
export function csvCell(v: unknown): string {
  let s = v === null || v === undefined ? "" : v instanceof Date ? v.toISOString() : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** An enquiry as the admin screen sees it: the hashed IP stays on the server. */
export function withoutIpHash<T extends { ipHash?: string | null }>(e: T): Omit<T, "ipHash"> {
  const copy: Partial<T> = { ...e };
  delete copy.ipHash;
  return copy as Omit<T, "ipHash">;
}
