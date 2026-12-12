import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { buildTimeline } from "@/lib/timeline";
import { writeAudit } from "@/lib/audit";

const LIVE = ["CURRENT", "SUPERSEDED", "AMENDED", "CEASED"];

/**
 * W10 (part): the record as it stood on a date: the plan version in force, its provision and outcomes,
 * and the entries made by then (flagged when changed or withdrawn since). ?date=YYYY-MM-DD
 * For school leaders, the DPO and the council (Tribunal and complaint work).
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, id, "full");
    const lead = ["SENCO", "HEADTEACHER", "DPO"].includes(user.role) && user.organisationId === pupil.tenantId;
    if (!lead && !["LA_USER", "LA_ADMIN"].includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
    const raw = new URL(req.url).searchParams.get("date") || "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) throw new AuthzError("INVALID_DATE", 400);
    const at = new Date(`${raw}T23:59:59Z`);
    const versions = await prisma.ehcpVersion.findMany({ where: { pupilId: pupil.id } });
    const inForce = versions
      .filter((v) => LIVE.includes(v.status) && (v.effectiveDate ?? v.issueDate ?? v.createdAt) <= at)
      .sort((a, b) => (b.effectiveDate ?? b.issueDate ?? b.createdAt).getTime() - (a.effectiveDate ?? a.issueDate ?? a.createdAt).getTime())[0];
    const [provision, outcomes] = inForce
      ? await Promise.all([prisma.provisionItem.findMany({ where: { planVersionId: inForce.id } }), prisma.outcome.findMany({ where: { planVersionId: inForce.id } })])
      : [[], []];
    const entries = await buildTimeline(user, pupil.id, { to: at });
    // An entry edited after the date is shown as it was then: the first snapshot taken after the date
    // holds the wording before that edit.
    const ids = entries.map((e) => e.id);
    const edits = ids.length ? await prisma.recordHistory.findMany({ where: { OR: [{ deliveryRecordId: { in: ids } }, { observationId: { in: ids } }] } }) : [];
    const before = new Map<string, { body?: string; note?: string }>();
    for (const e of edits.filter((x) => x.editedAt > at).sort((a, b) => a.editedAt.getTime() - b.editedAt.getTime())) {
      const key = e.deliveryRecordId ?? e.observationId ?? "";
      if (!before.has(key)) before.set(key, e.snapshotJson as { body?: string; note?: string });
    }
    await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "RECORD_VIEWED_AS_AT", entityType: "Pupil", entityId: pupil.id, after: { date: raw } });
    return NextResponse.json({
      date: raw,
      plan: inForce ? { id: inForce.id, versionNumber: inForce.versionNumber, status: inForce.status, issueDate: inForce.issueDate, effectiveDate: inForce.effectiveDate } : null,
      provision: provision.map((p) => ({ itemRef: p.itemRef, section: p.section, wording: p.wordingAsIssued })),
      outcomes: outcomes.map((o) => ({ itemRef: o.itemRef, wording: o.wording })),
      entries: entries.map((e) => {
        const then = before.get(e.id);
        // The council never reads delivery notes or observations, so nothing is restored for them.
        const restore = then && !e.restricted && lead;
        const text = !restore ? undefined : e.type === "observation" ? then.body : then.note !== undefined ? `${e.summary.split(" — ")[0]} — ${then.note}` : undefined;
        return { id: e.id, at: e.at, type: e.type, author: e.authorName, summary: text ?? e.summary, changedSince: before.has(e.id) || e.status === "WITHDRAWN" };
      }),
    });
  });
}
