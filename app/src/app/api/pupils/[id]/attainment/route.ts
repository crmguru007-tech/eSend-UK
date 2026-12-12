import type { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";
import { cleanText } from "@/lib/input";
import { classAccess } from "@/lib/sensitivity";
import { viewerFor } from "@/lib/sensitivity-server";
import { attainmentGaps, cleanSubjects, type SubjectRow } from "@/lib/attainment";

/**
 * T4: attainment, progress and attendance summary. School staff, the family and the LA read it;
 * physical interventions are S4, for the safeguarding lead only. SENCo and head write it.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, id, "full");
    const row = await prisma.attainmentSummary.findUnique({ where: { pupilId: pupil.id } });
    const canEdit = ["SENCO", "HEADTEACHER"].includes(user.role) && user.organisationId === pupil.tenantId;
    if (!row) return NextResponse.json({ summary: null, gaps: attainmentGaps([]), canEdit });
    const dsl = classAccess(await viewerFor(user), "S4", { pupilTenantId: pupil.tenantId }) === "full";
    return NextResponse.json({ summary: { ...row, physicalInterventions: dsl ? row.physicalInterventions : undefined }, gaps: attainmentGaps((row.subjectsJson as SubjectRow[]) ?? []), canEdit, seesRestricted: dsl });
  });
}

const int = (v: unknown) => (v === undefined ? undefined : v === null || v === "" ? null : Number.isInteger(Number(v)) && Number(v) >= 0 ? Number(v) : NaN);

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    if (!["SENCO", "HEADTEACHER"].includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
    const pupil = await requirePupilAccess(user, id, "home");
    const b = await req.json().catch(() => ({}));
    const { subjects } = cleanSubjects(b.subjects);
    const pct = b.attendancePercent === undefined || b.attendancePercent === "" || b.attendancePercent === null ? null : Number(b.attendancePercent);
    if (pct !== null && (!Number.isFinite(pct) || pct < 0 || pct > 100)) throw new AuthzError("INVALID_ATTENDANCE", 400);
    const counts = { unauthorisedAbsences: int(b.unauthorisedAbsences), suspensions: int(b.suspensions), exclusions: int(b.exclusions) };
    if (Object.values(counts).some((n) => Number.isNaN(n))) throw new AuthzError("INVALID_COUNT", 400);
    const dsl = classAccess(await viewerFor(user), "S4", { pupilTenantId: pupil.tenantId }) === "full";
    if (b.physicalInterventions !== undefined && !dsl) throw new AuthzError("PHYSICAL_INTERVENTIONS_DSL_ONLY", 403);
    const data = {
      subjectsJson: subjects as unknown as Prisma.InputJsonValue,
      attendancePercent: pct === null ? null : Math.round(pct * 10) / 10,
      attendancePeriod: cleanText(b.attendancePeriod, 100),
      unauthorisedAbsences: counts.unauthorisedAbsences ?? null,
      suspensions: counts.suspensions ?? null,
      exclusions: counts.exclusions ?? null,
      partTimeTimetable: b.partTimeTimetable === true,
      partTimeNote: cleanText(b.partTimeNote, 1000),
      behaviourNote: cleanText(b.behaviourNote, 2000),
      ...(b.physicalInterventions !== undefined ? { physicalInterventions: cleanText(b.physicalInterventions, 2000) } : {}),
      updatedById: user.id,
    };
    const row = await prisma.attainmentSummary.upsert({ where: { pupilId: pupil.id }, create: { ...data, pupilId: pupil.id, tenantId: pupil.tenantId }, update: data });
    await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "ATTAINMENT_SUMMARY_SAVED", entityType: "AttainmentSummary", entityId: row.id, after: { subjects: subjects.length, physicalInterventionsChanged: b.physicalInterventions !== undefined } });
    return NextResponse.json({ summary: { ...row, physicalInterventions: dsl ? row.physicalInterventions : undefined }, gaps: attainmentGaps(subjects) });
  });
}
