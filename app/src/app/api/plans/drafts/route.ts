import { NextResponse } from "next/server";
import { notifyPlanChange } from "@/lib/notify";
import type { Prisma } from "@prisma/client";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, mayAmendPlans, requirePupilAccess, withAuthz } from "@/lib/authz";
import { councilFor } from "@/lib/council";
import { PlanChangeError, resolveChanges } from "@/lib/plan-changes";
import { cleanText } from "@/lib/input";
import { annotateChanges } from "@/lib/amendment-proposals";
import { writeAudit } from "@/lib/audit";

/**
 * LA amendment drafts (J1). Only LA users with plan access to the pupil can see or change them; the
 * school and family see nothing until the draft is issued as a new version.
 */
async function guard(pupilId: unknown) {
  const user = await getSessionUser();
  if (!user) throw new AuthzError("UNAUTHENTICATED", 401);
  if (!(await mayAmendPlans(user))) throw new AuthzError("PLAN_AMEND_FORBIDDEN", 403);
  const pupil = await requirePupilAccess(user, String(pupilId || ""), "plan");
  return { user, pupil };
}

export async function GET(req: Request) {
  return withAuthz(async () => {
    const { pupil } = await guard(new URL(req.url).searchParams.get("pupilId"));
    const drafts = await prisma.planAmendmentDraft.findMany({ where: { pupilId: pupil.id, status: "DRAFT" } });
    return NextResponse.json({ drafts });
  });
}

/** { pupilId, draftId?, changes, reason?, effectiveDate?, authorityRef?, issue?: true } */
export async function POST(req: Request) {
  return withAuthz(async () => {
    const body = await req.json().catch(() => ({}));
    const { user, pupil } = await guard(body.pupilId);
    const current = await prisma.ehcpVersion.findFirst({ where: { pupilId: pupil.id, status: "CURRENT" } });
    if (!current) throw new AuthzError("NO_CURRENT_PLAN", 400);
    let draft = body.draftId ? await prisma.planAmendmentDraft.findUnique({ where: { id: String(body.draftId) } }) : null;
    if (body.draftId && (!draft || draft.pupilId !== pupil.id || draft.status !== "DRAFT")) throw new AuthzError("NOT_FOUND", 404);
    try {
      if (draft && draft.basedOnVersionId !== current.id) throw new PlanChangeError("PLAN_CHANGED_SINCE_DRAFT");
      // The editor sends changes without reasons; keep each change's reason and evidence from the saved draft.
      const previous = ((draft?.changesJson as Record<string, unknown>[] | null) ?? []).filter((c) => c && typeof c === "object");
      const key = (c: Record<string, unknown>) => [c.target, c.op, c.itemRef ?? "", c.field ?? "", c.op === "add" ? c.newValue : ""].join("|");
      const raw = Array.isArray(body.changes)
        ? (body.changes as Record<string, unknown>[]).map((c) => {
            const old = c && typeof c === "object" && c.reason === undefined ? previous.find((p) => key(p) === key(c)) : null;
            return old ? { ...c, reason: old.reason, evidenceIds: old.evidenceIds } : c;
          })
        : draft?.changesJson;
      // P1: each change keeps what it replaces, its reason and its evidence.
      const changes = await annotateChanges(pupil.id, await resolveChanges(current.id, raw), raw);
      const effective = body.effectiveDate ? new Date(body.effectiveDate) : null;
      const data = {
        changesJson: changes.map((c) => ({ target: c.target, op: c.op, itemRef: c.itemRef, field: c.field, newValue: c.newValue, section: c.section, frequency: c.frequency, provider: c.provider, previousValue: c.previousValue, reason: c.reason, evidenceIds: c.evidenceIds })) as unknown as Prisma.InputJsonValue,
        reason: cleanText(body.reason, 2000) || draft?.reason || null,
        effectiveDate: effective && !Number.isNaN(effective.getTime()) ? effective : draft?.effectiveDate ?? null,
        authorityRef: cleanText(body.authorityRef, 200) || draft?.authorityRef || null,
        updatedById: user.id,
      };
      draft = draft
        ? await prisma.planAmendmentDraft.update({ where: { id: draft.id }, data })
        : await prisma.planAmendmentDraft.create({ data: { ...data, status: "DRAFT", pupilId: pupil.id, tenantId: pupil.tenantId, basedOnVersionId: current.id, createdById: user.id } });

      if (body.issue !== true) return NextResponse.json({ draft });
      if (!draft.reason) throw new PlanChangeError("REASON_REQUIRED");
      if (!draft.effectiveDate) throw new PlanChangeError("EFFECTIVE_DATE_REQUIRED");
      const version = await (await councilFor(pupil.id)).issueAmendment({
        pupilId: pupil.id,
        actorId: user.id,
        actorRole: user.role,
        reason: draft.reason,
        effectiveDate: draft.effectiveDate,
        authorityRef: draft.authorityRef ?? undefined,
        changes: draft.changesJson,
      }, pupil.tenantId);
      await prisma.planAmendmentDraft.update({ where: { id: draft.id }, data: { status: "ISSUED", issuedVersionId: version.id } });
      await notifyPlanChange(pupil.id);
      return NextResponse.json({ draft: { ...draft, status: "ISSUED" }, version });
    } catch (e) {
      if (e instanceof AuthzError) throw e;
      if (e instanceof PlanChangeError) return NextResponse.json({ error: e.code }, { status: 400 });
      const err = e as Error & { code?: string };
      if (err.code === "REASON_REQUIRED") return NextResponse.json({ error: err.code }, { status: 400 });
      throw e;
    }
  });
}

/** Discard a draft. ?id=&pupilId= */
export async function DELETE(req: Request) {
  return withAuthz(async () => {
    const url = new URL(req.url);
    const { user, pupil } = await guard(url.searchParams.get("pupilId"));
    const draft = await prisma.planAmendmentDraft.findUnique({ where: { id: url.searchParams.get("id") || "" } });
    if (!draft || draft.pupilId !== pupil.id || draft.status !== "DRAFT") throw new AuthzError("NOT_FOUND", 404);
    await prisma.planAmendmentDraft.update({ where: { id: draft.id }, data: { status: "DISCARDED", updatedById: user.id } });
    await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "PLAN_DRAFT_DISCARDED", entityType: "PlanAmendmentDraft", entityId: draft.id });
    return NextResponse.json({ ok: true });
  });
}
