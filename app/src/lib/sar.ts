import { addMonths } from "date-fns";
import type { Prisma, Role } from "@prisma/client";
import { prisma } from "./db";
import { compileSar } from "./trust";
import { CONFIDENTIAL_FOOTER } from "./review-export";
import { isParentPool } from "./rbac";
import { PROFESSIONAL_ROLES } from "./authz";

export type SarItemType = "observation" | "comment" | "report" | "delivery" | "concern" | "voice";
export type SarItem = { type: SarItemType; id: string; at: Date; authorRole: Role | null; body: string; suggest: string[] };
export type Redaction = { type: SarItemType; id: string; reason: string };

/** One calendar month to respond, shown as a planning date (K3). */
export const sarDueDate = (receivedAt: Date) => addMonths(receivedAt, 1);

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The draft disclosure with suggestions for what may need withholding: content written by people outside
 * the school, names of other pupils, entries flagged sensitive, and safeguarding concerns. The DPO decides.
 */
export async function sarDraft(pupilId: string) {
  const base = await compileSar(pupilId);
  const pupil = await prisma.pupil.findUniqueOrThrow({ where: { id: pupilId } });
  const [concerns, voices, others] = await Promise.all([
    prisma.concern.findMany({ where: { pupilId } }),
    prisma.pupilVoice.findMany({ where: { pupilId } }),
    prisma.pupil.findMany({ where: { tenantId: pupil.tenantId } }),
  ]);
  const names = others
    .filter((o) => o.id !== pupilId)
    .flatMap((o) => [o.legalName, o.preferredName ?? ""])
    .flatMap((n) => [n, n.split(/\s+/)[0]])
    .filter((n) => n && n.length >= 3);
  const nameRe = names.length ? new RegExp(`\\b(${[...new Set(names)].map(escape).join("|")})\\b`, "i") : null;
  const outsider = (role: Role | null) => !!role && (isParentPool(role) || PROFESSIONAL_ROLES.includes(role));

  const items: SarItem[] = [];
  const add = (type: SarItemType, id: string, at: Date, authorRole: Role | null, body: string | null, extra: string[] = []) => {
    if (!body) return;
    const suggest = [...extra];
    if (outsider(authorRole)) suggest.push("Written by someone outside the school");
    const m = nameRe?.exec(body);
    if (m) suggest.push(`Mentions another pupil ("${m[1]}")`);
    items.push({ type, id, at, authorRole, body, suggest });
  };
  for (const o of base.observations) add("observation", o.id, o.createdAt, o.authorRole, o.body, o.sensitiveReviewNeeded ? ["Marked sensitive by the author"] : []);
  for (const c of base.comments) add("comment", c.id, c.createdAt, c.authorRole, c.body);
  for (const r of base.reports) add("report", r.id, r.createdAt, r.authorRole, r.body);
  for (const d of base.deliveries) add("delivery", d.id, d.createdAt, d.authorRole, d.note);
  for (const c of concerns) add("concern", c.id, c.createdAt, null, c.body, c.type === "SAFEGUARDING_ROUTE" ? ["Safeguarding: consider whether disclosure could cause serious harm"] : []);
  for (const v of voices) add("voice", v.id, v.createdAt, v.recordedByRole, v.body);
  items.sort((a, b) => a.at.getTime() - b.at.getTime());
  return { pupil: base.pupil, plans: base.plans.map((p) => ({ version: p.versionNumber, status: p.status, issueDate: p.issueDate })), items };
}

export function cleanRedactions(v: unknown, items: SarItem[]): Redaction[] | null {
  if (!Array.isArray(v)) return null;
  const out: Redaction[] = [];
  for (const r of v as Record<string, unknown>[]) {
    const item = items.find((i) => i.type === r?.type && i.id === r?.id);
    const reason = typeof r?.reason === "string" ? r.reason.trim().slice(0, 300) : "";
    if (!item || !reason) return null;
    out.push({ type: item.type, id: item.id, reason });
  }
  return out;
}

/** The pack to send: withheld entries keep their date and kind but not their text. */
export function releasePack(draft: Awaited<ReturnType<typeof sarDraft>>, redactions: Redaction[]) {
  return {
    pupil: draft.pupil,
    plans: draft.plans,
    records: draft.items.map((i) => {
      const r = redactions.find((x) => x.type === i.type && x.id === i.id);
      return { type: i.type, date: i.at, text: r ? `[Withheld: ${r.reason}]` : i.body };
    }),
    withheld: redactions.length,
    generatedAt: new Date().toISOString(),
    confidentiality: CONFIDENTIAL_FOOTER,
  };
}

export const asJson = (v: unknown) => v as Prisma.InputJsonValue;
