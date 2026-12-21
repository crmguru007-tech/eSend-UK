/**
 * T14: eSEND sends the request pack itself, by secure email, to the council's published intake address.
 *
 * Routine emails carry only a link (L1). This is the one exception: a statutory request with its evidence,
 * going to the SEND team's own mailbox. So it has its own, stricter adapter:
 *   MAIL_SECURE_PROVIDER   "http" to turn it on (unset: the option is not offered).
 *   MAIL_SECURE_HTTP_URL   https endpoint of a relay that enforces TLS to the receiving server (for example
 *                          GOV.UK Notify is not suitable for attachments of this size; Microsoft 365 with a
 *                          TLS-enforced connector, Egress or a council's own gateway are). It receives
 *                          { to, subject, text, attachments: [{ filename, contentType, contentBase64 }], requireTls: true }
 *                          and answers { messageId }.
 *   MAIL_SECURE_HTTP_TOKEN bearer token for it.
 *   MAIL_SECURE_DOMAINS    comma list of domains that may receive it (default "gov.uk,nhs.net").
 * The address is never typed: it is the intake email in the LA directory entry the requester confirmed (T12).
 * Basis: UK GDPR Article 32; NCSC "Securing government email" (TLS enforced between public sector domains).
 */
import { createHash } from "crypto";
import type { Pupil } from "@prisma/client";
import { prisma } from "./db";
import type { SessionUser } from "./auth";
import { writeAudit } from "./audit";
import { RequestError, canEdit, directoryEntryFor, packContent, requireSchoolReady, submitRequest } from "./requests";
import { buildEvidencePack } from "./evidence-pack";
import { displayName } from "./pupils";
import { isParentPool } from "./rbac";
import { requireFamilyWrite } from "./authz";
import { councilModeForPupil } from "./council";

export const MAX_SECURE_BYTES = 20 * 1024 * 1024;

export type SecureMessage = { to: string; subject: string; text: string; attachments: { filename: string; contentType: string; contentBase64: string }[]; requireTls: true };
export type SecureAdapter = { name: string; send(m: SecureMessage): Promise<{ messageId: string }> } | null;

export function secureAdapterFromEnv(env: NodeJS.ProcessEnv = process.env): SecureAdapter {
  if ((env.MAIL_SECURE_PROVIDER || "").toLowerCase() !== "http") return null;
  const url = env.MAIL_SECURE_HTTP_URL || "";
  // Plain http only to a stand-in relay on this machine, for tests (MAIL_SECURE_ALLOW_LOCAL=1).
  const local = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url) && (env.NODE_ENV !== "production" || env.MAIL_SECURE_ALLOW_LOCAL === "1");
  if (!url.startsWith("https://") && !local) return null;
  return {
    name: "http",
    async send(m) {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.MAIL_SECURE_HTTP_TOKEN ?? ""}` }, body: JSON.stringify(m) });
      if (!res.ok) throw new Error(`SECURE_MAIL_HTTP_${res.status}`);
      const j = (await res.json().catch(() => ({}))) as { messageId?: string };
      if (!j.messageId) throw new Error("SECURE_MAIL_NO_RECEIPT");
      return { messageId: String(j.messageId).slice(0, 200) };
    },
  };
}

export function secureDomainAllowed(email: string, env: NodeJS.ProcessEnv = process.env) {
  const domain = email.split("@")[1]?.toLowerCase() ?? "";
  const allowed = (env.MAIL_SECURE_DOMAINS || "gov.uk,nhs.net").split(",").map((d) => d.trim().toLowerCase()).filter(Boolean);
  return allowed.some((d) => domain === d || domain.endsWith(`.${d}`));
}

/** Where a request would go by secure email, or why it cannot. */
export async function secureRouteFor(r: { laDirectoryId: string | null; laMode?: string | null }, adapter: SecureAdapter = secureAdapterFromEnv()) {
  if (!adapter) return { available: false as const, reason: "NOT_CONFIGURED" };
  const entry = await directoryEntryFor(r);
  if (!entry?.intakeEmail) return { available: false as const, reason: "NO_INTAKE_EMAIL" };
  if (!secureDomainAllowed(entry.intakeEmail)) return { available: false as const, reason: "DOMAIN_NOT_SECURE" };
  return { available: true as const, to: entry.intakeEmail, laName: entry.name };
}

type Req = NonNullable<Awaited<ReturnType<typeof prisma.assessmentRequest.findUnique>>>;

export async function sendRequestSecurely(user: SessionUser, pupil: Pupil, r: Req, b: { confirm?: unknown }, adapter: SecureAdapter = secureAdapterFromEnv()) {
  if (!canEdit(user, r)) throw new RequestError("FORBIDDEN", 403);
  if (b.confirm !== true) throw new RequestError("CONFIRM_REQUIRED", 400);
  if (r.status !== "DRAFT") throw new RequestError("ALREADY_SENT", 409);
  if (r.route === "R6") throw new RequestError("NOT_FOR_REFERRALS", 400);
  if (isParentPool(user.role)) await requireFamilyWrite(user, pupil.id);
  await requireSchoolReady(pupil, r);
  // A council on eSEND receives it directly (T14); email would only duplicate it.
  if ((await councilModeForPupil(pupil.id)).mode === "NATIVE") throw new RequestError("LA_ON_ESEND", 409);
  const route = await secureRouteFor(r, adapter);
  if (!route.available) throw new RequestError(`SECURE_EMAIL_${route.reason}`, 409);
  const includeFinance = !isParentPool(user.role);
  const { blocks, title, files } = await packContent(pupil, r, { includeFinance });
  const requester = (await prisma.user.findUnique({ where: { id: r.requesterUserId } }))?.name ?? "";
  const pdf = await buildEvidencePack({ title, childName: displayName(pupil), requesterLabel: requester, blocks, files });
  if (pdf.bytes.length > MAX_SECURE_BYTES) throw new RequestError("PACK_TOO_LARGE_FOR_EMAIL", 413);
  const sha256 = createHash("sha256").update(pdf.bytes).digest("hex");
  const message: SecureMessage = {
    to: route.to,
    subject: `${title} (eSEND reference ${r.id})`,
    text: `Please find attached a request for an education, health and care needs assessment for ${displayName(pupil)}, with its evidence, as one PDF (${pdf.totalPages} pages).\n\nSHA-256 of the attachment: ${sha256}\n\nSent by eSEND on behalf of ${requester}. Please acknowledge receipt to the requester.`,
    attachments: [{ filename: pdf.filename, contentType: "application/pdf", contentBase64: Buffer.from(pdf.bytes).toString("base64") }],
    requireTls: true,
  };
  let messageId: string;
  try {
    ({ messageId } = await adapter!.send(message));
  } catch (e) {
    await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "SECURE_EMAIL_FAILED", entityType: "AssessmentRequest", entityId: r.id, after: { to: route.to, error: (e as Error).message.slice(0, 100) } });
    throw new RequestError("SECURE_EMAIL_FAILED", 502);
  }
  await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "SECURE_EMAIL_SENT", entityType: "AssessmentRequest", entityId: r.id, after: { to: route.to, messageId, sha256, bytes: pdf.bytes.length, pages: pdf.totalPages } });
  return submitRequest(user, pupil, r, {
    confirm: true,
    channel: "SECURE_EMAIL",
    recipient: `${route.laName} <${route.to}>`,
    reference: messageId,
    deliveryNote: `Sent by eSEND secure email; PDF SHA-256 ${sha256}`,
  });
}
