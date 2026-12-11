import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { isParentPool } from "@/lib/rbac";
import { cleanText } from "@/lib/input";
import { writeAudit } from "@/lib/audit";
import { ADVICE_LABELS, type AdviceType } from "@/lib/advice-rules";
import { CASE_STAGE, ROUTE_INFO, type CaseStatus, type RequestRoute } from "@/lib/request-rules";

/**
 * U12: chronology of needs and involvement (APP-16), built from the case and added to by hand. The school's
 * SENCo and head, the pupil's LA and the family can read it; the SENCo, head and LA add entries.
 */
const WRITERS = ["SENCO", "HEADTEACHER", "LA_USER", "LA_ADMIN"];

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, id, "read");
    const lead = ["SENCO", "HEADTEACHER"].includes(user.role) && user.organisationId === pupil.tenantId;
    const la = user.role === "LA_USER" || user.role === "LA_ADMIN";
    if (!lead && !la && !isParentPool(user.role)) throw new AuthzError("FORBIDDEN", 403);
    const [manual, requests, letters, advice, cycles, plans, reviews, c] = await Promise.all([
      prisma.chronologyEntry.findMany({ where: { pupilId: pupil.id } }),
      prisma.assessmentRequest.findMany({ where: { pupilId: pupil.id } }),
      prisma.laLetter.findMany({ where: { pupilId: pupil.id } }),
      prisma.adviceRequest.findMany({ where: { pupilId: pupil.id } }),
      prisma.graduatedCycle.findMany({ where: { pupilId: pupil.id } }),
      prisma.ehcpVersion.findMany({ where: { pupilId: pupil.id } }),
      prisma.reviewPack.findMany({ where: { pupilId: pupil.id } }),
      prisma.sendCase.findUnique({ where: { pupilId: pupil.id } }),
    ]);
    type Row = { date: Date; event: string; agency: string | null; source: string };
    const rows: Row[] = [
      ...manual.map((m) => ({ date: m.date, event: m.event, agency: m.agency, source: "Added by hand" })),
      // Referrals are shown to the family; drafts are not part of the history.
      ...requests.filter((r) => r.submittedAt).map((r) => ({ date: r.submittedAt!, event: `${ROUTE_INFO[r.route as RequestRoute]?.label ?? r.route} sent`, agency: r.laName, source: "Request" })),
      ...letters.map((l) => ({ date: l.letterDate, event: `Council letter: ${l.kind.toLowerCase().replace(/_/g, " ")}${l.source === "LA_SCREEN" ? "" : " (reported by requester)"}`, agency: "Local authority", source: "Letter" })),
      ...advice.map((a) => ({ date: a.requestedAt, event: `${ADVICE_LABELS[a.adviceType as AdviceType] ?? a.adviceType} asked of ${a.adviserName}`, agency: a.adviserName, source: "Advice" })),
      ...cycles.map((g) => ({ date: g.startDate, event: `Graduated approach cycle ${g.cycleNumber} started${g.needsSummary ? `: ${g.needsSummary}` : ""}`, agency: "School", source: "School" })),
      ...plans.filter((p) => p.issueDate).map((p) => ({ date: p.issueDate!, event: `EHC plan version ${p.versionNumber} issued`, agency: "Local authority", source: "Plan" })),
      ...reviews.filter((r) => r.heldAt).map((r) => ({ date: r.heldAt!, event: "Annual review meeting held", agency: "School", source: "Review" })),
      ...(((c?.historyJson as { status: string; at: string; reason: string | null }[] | null) ?? []).map((h) => ({ date: new Date(h.at), event: `Case: ${CASE_STAGE[h.status as CaseStatus]?.stage ?? h.status}${h.reason ? ` (${h.reason})` : ""}`, agency: null, source: "Case" }))),
    ];
    rows.sort((a, b) => a.date.getTime() - b.date.getTime());
    return NextResponse.json({ entries: rows.map((r) => ({ ...r, date: r.date.toISOString().slice(0, 10) })), canAdd: lead || la });
  });
}

/** { date, event, agency? } */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    if (!WRITERS.includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
    const pupil = await requirePupilAccess(user, id, "read");
    if ((user.role === "SENCO" || user.role === "HEADTEACHER") && user.organisationId !== pupil.tenantId) throw new AuthzError("FORBIDDEN", 403);
    const b = await req.json().catch(() => ({}));
    const date = new Date(String(b.date || ""));
    const event = cleanText(b.event, 1000);
    if (Number.isNaN(date.getTime()) || date > new Date() || !event) throw new AuthzError("DATE_AND_EVENT_REQUIRED", 400);
    const e = await prisma.chronologyEntry.create({ data: { pupilId: pupil.id, tenantId: pupil.tenantId, date, event, agency: cleanText(b.agency, 200), addedById: user.id } });
    await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "CHRONOLOGY_ENTRY_ADDED", entityType: "ChronologyEntry", entityId: e.id });
    return NextResponse.json({ entry: e });
  });
}
