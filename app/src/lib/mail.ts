import { Prisma } from "@prisma/client";
import nodemailer from "nodemailer";
import { prisma } from "./db";
import { appBaseUrl } from "./invites";

/**
 * Provider-neutral email (L1, I2, B4, invites). Code everywhere calls `queueEmail`; a job calls
 * `deliverQueued`, which hands each message to the adapter chosen by MAIL_PROVIDER:
 *   - unset or "none": messages stay queued (nothing leaves the app; links are still shown on screen)
 *   - "log": development only, prints the message to the server log and marks it sent
 *   - "http": POSTs { to, subject, text } as JSON to MAIL_HTTP_URL with `Authorization: Bearer MAIL_HTTP_TOKEN`
 *   - "smtp": sends through SMTP_HOST / SMTP_PORT (587 STARTTLS or 465 TLS) with SMTP_USER / SMTP_PASSWORD,
 *     from MAIL_FROM (for example `eSEND <noreply@example.org>`). Works with Brevo, Microsoft 365, Google, etc.
 * A real provider (GOV.UK Notify, Microsoft 365, SendGrid...) is one more adapter once Q2 is answered.
 */

/** Fixed wording. No names, no pupil details: the link is the only content (L1). */
export const TEMPLATES = {
  invite: { subject: "You have been invited to eSEND", text: "You have been given an eSEND account. Use this link to set your password. It works once and expires in 7 days." },
  reset: { subject: "Set a new eSEND password", text: "Use this link to set a new eSEND password. It works once and expires in 7 days." },
  alert: { subject: "You have something new in eSEND", text: "There is something new for you in eSEND. Sign in to see it." },
  reviewRequest: { subject: "Your contribution is requested for a review", text: "You have been asked to contribute to an annual review in eSEND. Sign in to see the request and its deadline." },
  reviewReminder: { subject: "Reminder: a review contribution is due", text: "A contribution you were asked for is due soon. Sign in to eSEND to send it." },
  safeguardingAlert: { subject: "Urgent: a safeguarding concern needs your attention", text: "A safeguarding concern has been raised in eSEND and routed to you. Sign in to see it." },
  safeguardingFrontDoor: {
    subject: "Safeguarding concern raised through eSEND",
    text: "A safeguarding concern about a child has been raised through eSEND at a school in your area. For details, contact the school's designated safeguarding lead. This message holds no personal details by design.",
  },
  weeklyDigest: { subject: "Your eSEND week", text: "Here is what is waiting for you in eSEND." },
  secureLink: {
    subject: "You have been asked for information in eSEND",
    text: "You have been asked to provide a document or advice about a child through eSEND. Open the link below. To protect the child's information we will email you a one-time code when you open it. The link works for 14 days.",
  },
  secureCode: { subject: "Your eSEND one-time code", text: "Your one-time code is below. It works for 10 minutes. If you did not ask for it, ignore this email." },
  ladoReferral: {
    subject: "Concern about an adult working with a child, raised through eSEND",
    text: "A concern about an adult who works with a child has been raised through eSEND at a school in your area. Please contact the school's headteacher or designated safeguarding lead. This message holds no personal details by design.",
  },
  virtualSchool: {
    subject: "A looked-after or previously looked-after child with SEN has been recorded in eSEND",
    text: "A school in your area has recorded that a child with special educational needs is looked after or previously looked after. Please contact the school's SENCo. This message holds no personal details by design.",
  },

} as const;
export type Template = keyof typeof TEMPLATES;

export type OutgoingEmail = { to: string; subject: string; text: string };
export type MailAdapter = { name: string; send(msg: OutgoingEmail): Promise<void> } | null;

/** Do not send the same kind of alert to the same person more than once an hour. */
const ALERT_COOL_OFF_MS = 60 * 60 * 1000;

export function fullLink(link: string) {
  return /^https?:\/\//.test(link) ? link : `${appBaseUrl()}${link.startsWith("/") ? "" : "/"}${link}`;
}

/**
 * S2 and S6: emails that always go straight away, whatever the person's channel or quiet hours: anything
 * they asked for themselves (invite, reset, codes, secure links), safeguarding, and statutory notices.
 */
export const ALWAYS_SEND = new Set<Template>(["invite", "reset", "secureCode", "secureLink", "safeguardingAlert", "safeguardingFrontDoor", "ladoReferral", "virtualSchool", "reviewRequest"]);

/** The hour now in UK time (0 to 23). */
export function ukHour(now: Date) {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23" }).format(now));
}

/** S6: if `now` falls in quiet hours [from, to) (UK time, may wrap past midnight), when they end; otherwise null. */
export function quietUntil(now: Date, from: number | null | undefined, to: number | null | undefined) {
  if (from == null || to == null || from === to) return null;
  const h = ukHour(now);
  const inQuiet = from < to ? h >= from && h < to : h >= from || h < to;
  if (!inQuiet) return null;
  const hours = (to - h + 24) % 24 || 24;
  const end = new Date(now.getTime() + hours * 3_600_000);
  end.setUTCMinutes(0, 0, 0);
  return end;
}

export async function queueEmail(params: { toEmail: string; toUserId?: string | null; template: Template; link: string; values?: Record<string, string | number>; urgent?: boolean; now?: Date }) {
  const toEmail = params.toEmail.trim().toLowerCase();
  if (!toEmail.includes("@")) return null;
  let notBefore: Date | null = null;
  if (params.toUserId && !params.urgent && !ALWAYS_SEND.has(params.template)) {
    const who = await prisma.user.findUnique({ where: { id: params.toUserId }, select: { notifyChannel: true, quietFromHour: true, quietToHour: true } });
    // S2: someone who chose in-app only gets no routine emails.
    if (who?.notifyChannel === "IN_APP") return null;
    notBefore = quietUntil(params.now ?? new Date(), who?.quietFromHour, who?.quietToHour);
  }
  if (params.toUserId && (params.template === "alert" || params.template === "reviewReminder")) {
    const recent = await prisma.emailOutbox.findFirst({
      where: { toUserId: params.toUserId, template: params.template, createdAt: { gte: new Date(Date.now() - ALERT_COOL_OFF_MS) } },
    });
    if (recent) return null;
  }
  return prisma.emailOutbox.create({
    data: { toEmail, toUserId: params.toUserId ?? null, template: params.template, link: fullLink(params.link), status: "QUEUED", attempts: 0, notBefore, createdAt: new Date(), ...(params.values ? { valuesJson: params.values } : {}) },
  });
}

/** Queue for users by id, honouring their "email me" preference (default on) and skipping revoked accounts. */
export async function queueEmailForUsers(userIds: string[], template: Template, link: string, opts: { force?: boolean; urgent?: boolean } = {}) {
  if (!userIds.length) return 0;
  const [users, prefs] = await Promise.all([
    prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, email: true, accessRevokedAt: true } }),
    prisma.notificationPreference.findMany({ where: { userId: { in: userIds } } }),
  ]);
  const off = new Set(prefs.filter((p) => (p.json as Record<string, unknown> | null)?.email === false).map((p) => p.userId));
  let n = 0;
  for (const u of users) {
    if (u.accessRevokedAt || (off.has(u.id) && !opts.force)) continue;
    if (await queueEmail({ toEmail: u.email, toUserId: u.id, template, link, urgent: opts.urgent || opts.force })) n++;
  }
  return n;
}

export function adapterFromEnv(env: NodeJS.ProcessEnv = process.env): MailAdapter {
  const provider = (env.MAIL_PROVIDER || "none").toLowerCase();
  if (provider === "log") {
    if (env.NODE_ENV === "production") throw new Error("MAIL_PROVIDER=log is for development only");
    return { name: "log", send: async (m) => console.info(`[mail] to=${m.to} subject="${m.subject}"\n${m.text}`) };
  }
  if (provider === "http") {
    const url = env.MAIL_HTTP_URL;
    if (!url || !url.startsWith("https://")) throw new Error("MAIL_HTTP_URL must be an https URL");
    return {
      name: "http",
      send: async (m) => {
        const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.MAIL_HTTP_TOKEN ?? ""}` }, body: JSON.stringify(m) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
      },
    };
  }
  if (provider === "smtp") {
    const host = env.SMTP_HOST;
    const from = env.MAIL_FROM;
    if (!host) throw new Error("SMTP_HOST is not set");
    if (!from) throw new Error("MAIL_FROM is not set");
    const port = Number(env.SMTP_PORT || 587);
    const transport = nodemailer.createTransport({
      host,
      port,
      secure: port === 465,
      requireTLS: port !== 465 && env.SMTP_REQUIRE_TLS !== "false",
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASSWORD ?? "" } : undefined,
    });
    return {
      name: "smtp",
      send: async (m) => {
        await transport.sendMail({ from, to: m.to, subject: m.subject, text: m.text });
      },
    };
  }
  return null;
}

const MAX_ATTEMPTS = 5;

/**
 * The body of a message. Only the weekly digest has values: a first name and counts (S1, SEC-10).
 * Any other value is ignored, so a template can never carry pupil details.
 */
export function emailText(template: Template, values: unknown): string {
  const t = TEMPLATES[template];
  if (template === "secureCode") {
    const code = values && typeof values === "object" ? String((values as Record<string, unknown>).code ?? "").replace(/\D/g, "").slice(0, 6) : "";
    return code ? `${t.text}\n\n${code}` : t.text;
  }
  if (template !== "weeklyDigest" || !values || typeof values !== "object") return t.text;
  const v = values as Record<string, unknown>;
  const first = typeof v.firstName === "string" ? v.firstName.replace(/[^\p{L}\p{M}' -]/gu, "").slice(0, 40) : "";
  const lines = DIGEST_LINES.map(([key, label]) => [label, Number(v[key]) || 0] as const)
    .filter(([, n]) => n > 0)
    .map(([label, n]) => `- ${label}: ${n}`);
  return `${first ? `Hello ${first},\n\n` : ""}${t.text}\n\n${lines.length ? lines.join("\n") : "Nothing is outstanding this week."}`;
}

/** Digest counts, in the order they are listed. Keys match lib/digest.ts. */
export const DIGEST_LINES = [
  ["safeguarding", "Safeguarding concerns open"],
  ["approvals", "Records waiting for approval"],
  ["unrecorded", "Your sessions with no record (last 7 days)"],
  ["actionsOverdue", "Your actions past their due date"],
  ["actionsOpen", "Your other open actions"],
  ["contributions", "Review contributions you have been asked for"],
  ["reviewsDue", "Reviews due in the next 12 weeks with no meeting set"],
  ["reportsDue", "Review reports to send"],
  ["decisionsDue", "Reviews waiting for an LA decision"],
  ["concerns", "Concerns waiting for a response"],
] as const;

/** Send what is queued. Returns counts. Links are wiped from sent rows. */
export async function deliverQueued(adapter: MailAdapter = adapterFromEnv(), limit = 200) {
  if (!adapter) return { sent: 0, failed: 0, waiting: await prisma.emailOutbox.count({ where: { status: "QUEUED" } }) };
  const now = new Date();
  // S6: messages held for quiet hours wait until they end.
  const batch = await prisma.emailOutbox.findMany({ where: { status: "QUEUED", OR: [{ notBefore: null }, { notBefore: { lte: now } }] }, orderBy: { createdAt: "asc" }, take: limit });
  let sent = 0;
  let failed = 0;
  for (const m of batch) {
    const t = TEMPLATES[m.template as Template];
    if (!t) {
      await prisma.emailOutbox.update({ where: { id: m.id }, data: { status: "FAILED", lastError: "UNKNOWN_TEMPLATE", link: null, valuesJson: Prisma.DbNull } });
      failed++;
      continue;
    }
    try {
      await adapter.send({ to: m.toEmail, subject: t.subject, text: `${emailText(m.template as Template, (m as { valuesJson?: unknown }).valuesJson)}\n\n${m.link ?? appBaseUrl()}\n\nIf you were not expecting this, you can ignore it.` });
      await prisma.emailOutbox.update({ where: { id: m.id }, data: { status: "SENT", sentAt: new Date(), attempts: m.attempts + 1, link: null, valuesJson: Prisma.DbNull } });
      sent++;
    } catch (e) {
      const attempts = m.attempts + 1;
      await prisma.emailOutbox.update({
        where: { id: m.id },
        data: { attempts, lastError: String((e as Error).message).slice(0, 200), status: attempts >= MAX_ATTEMPTS ? "FAILED" : "QUEUED", link: attempts >= MAX_ATTEMPTS ? null : m.link, ...(attempts >= MAX_ATTEMPTS ? { valuesJson: Prisma.DbNull } : {}) },
      });
      failed++;
    }
  }
  return { sent, failed, waiting: await prisma.emailOutbox.count({ where: { status: "QUEUED" } }) };
}

/** I2/I4: nightly reminder to contributors whose request is due within `days` days and not yet sent. */
export async function queueReviewReminders(now = new Date(), days = 3) {
  const soon = new Date(now.getTime() + days * 86_400_000);
  const due = await prisma.reviewContribution.findMany({ where: { status: "OUTSTANDING", dueDate: { gte: now, lte: soon } } });
  const ids = [...new Set(due.map((c) => c.contributorUserId).filter((x): x is string => Boolean(x)))];
  return queueEmailForUsers(ids, "reviewReminder", "/app/alerts");
}
