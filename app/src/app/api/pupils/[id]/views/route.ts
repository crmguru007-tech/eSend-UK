import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requireFamilyWrite, requirePupilAccess, withAuthz } from "@/lib/authz";
import { isParentPool } from "@/lib/rbac";
import { writeAudit } from "@/lib/audit";
import { ageYears } from "@/lib/pupils";
import { VIEW_SECTIONS } from "@/lib/request-rules";

/**
 * T5: views given once, reused for the request and later for advice and Section A. One entry per parent
 * (APP-06, so separated parents each have their own), and the young person's own (APP-07). Families see
 * their own; the home school's SENCo and head see all.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, id, "full");
    const all = await prisma.familyView.findMany({ where: { pupilId: pupil.id } });
    const lead = ["SENCO", "HEADTEACHER"].includes(user.role) && user.organisationId === pupil.tenantId;
    const kind = user.role === "PUPIL" ? "YOUNG_PERSON" : user.role === "PARENT" ? "PARENT" : null;
    const canGive = Boolean(kind) && (kind !== "YOUNG_PERSON" || ageYears(pupil.dateOfBirth) >= 16);
    return NextResponse.json({ views: lead ? all : all.filter((v) => v.authorUserId === user.id), canGive, kind: canGive ? kind : null });
  });
}

/** { answers: { section id: text } }: the parent's or young person's own views. */
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    if (!isParentPool(user.role)) throw new AuthzError("FORBIDDEN", 403);
    const pupil = await requirePupilAccess(user, id, "full");
    await requireFamilyWrite(user, pupil.id);
    const kind = user.role === "PUPIL" ? "YOUNG_PERSON" : "PARENT";
    if (kind === "YOUNG_PERSON" && ageYears(pupil.dateOfBirth) < 16) throw new AuthzError("FORBIDDEN", 403);
    const b = await req.json().catch(() => ({}));
    const input = (b.answers && typeof b.answers === "object" ? b.answers : {}) as Record<string, unknown>;
    const answers: Record<string, string> = {};
    for (const s of VIEW_SECTIONS[kind]) if (typeof input[s.id] === "string" && (input[s.id] as string).trim()) answers[s.id] = (input[s.id] as string).trim().slice(0, 8000);
    if (!Object.keys(answers).length) throw new AuthzError("VIEWS_REQUIRED", 400);
    const where = { pupilId_kind_authorUserId: { pupilId: pupil.id, kind, authorUserId: user.id } };
    const view = await prisma.familyView.upsert({
      where,
      create: { pupilId: pupil.id, tenantId: pupil.tenantId, kind, authorUserId: user.id, authorLabel: user.name, answersJson: answers },
      update: { answersJson: answers, authorLabel: user.name },
    });
    await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "FAMILY_VIEWS_SAVED", entityType: "FamilyView", entityId: view.id, after: { kind } });
    return NextResponse.json({ view });
  });
}
