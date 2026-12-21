import { NextResponse } from "next/server";
import { isParentPool } from "@/lib/rbac";
import { getSessionUser } from "@/lib/auth";
import { canManagePupils } from "@/lib/rbac";
import { createPupil } from "@/lib/pupils";
import { prisma } from "@/lib/db";
import { viewerFor } from "@/lib/sensitivity-server";
import { withoutHiddenAddress } from "@/lib/pupil-address";
import { blockedPupilIds, dualPupilIds, listableTenantIds, listsWholeSchool } from "@/lib/authz";

/** List pupils for current tenant (or assigned-only for TA/Teacher). */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (user.role === "SYSTEM_ADMIN") {
    return NextResponse.json({ error: "SYSADMIN_NO_PUPIL" }, { status: 403 });
  }
  if (isParentPool(user.role)) {
    // Families see the children they are linked to (previously an empty list).
    const links = await prisma.parentPupilLink.findMany({ where: { parentUserId: user.id } });
    const pupils = links.length ? await prisma.pupil.findMany({ where: { id: { in: links.map((l) => l.pupilId) } }, orderBy: { legalName: "asc" } }) : [];
    return NextResponse.json({ pupils: pupils.map((p) => ({ id: p.id, legalName: p.legalName, preferredName: p.preferredName, yearGroup: p.yearGroup, status: p.status })) });
  }
  if (!listsWholeSchool(user.role)) {
    const assigns = await prisma.pupilAssignment.findMany({
      where: { userId: user.id, active: true },
      include: { pupil: true },
      orderBy: { pupil: { legalName: "asc" } },
    });
    const blocked = new Set(await blockedPupilIds(user.id));
    const v = await viewerFor(user);
    return NextResponse.json({ pupils: assigns.map((a) => a.pupil).filter((p) => !blocked.has(p.id)).map((p) => withoutHiddenAddress(v, p)) });
  }
  if (!user.organisationId) {
    return NextResponse.json({ error: "NO_TENANT" }, { status: 400 });
  }


  const tenantIds = await listableTenantIds(user);
  const blocked = await blockedPupilIds(user.id);
  const own = await prisma.pupil.findMany({
    where: { tenantId: { in: tenantIds }, status: "ACTIVE", id: { notIn: blocked } },
    orderBy: { legalName: "asc" },
    take: 200,
  });
  const dualIds = (await dualPupilIds(user)).filter((id) => !blocked.includes(id));
  const dual = dualIds.length ? await prisma.pupil.findMany({ where: { id: { in: dualIds }, status: "ACTIVE" } }) : [];
  const v = await viewerFor(user);
  const pupils = [...own, ...dual.map((p) => ({ ...p, dualRegistered: true }))].map((p) => withoutHiddenAddress(v, p));
  return NextResponse.json({ pupils });
}

/** Create a single pupil. */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  if (!canManagePupils(user.role)) {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  if (!user.organisationId) {
    return NextResponse.json({ error: "NO_TENANT" }, { status: 400 });
  }

  const body = await req.json();
  const assigneeUserIds: string[] = Array.isArray(body.assigneeUserIds)
    ? body.assigneeUserIds.filter((id: unknown) => typeof id === "string")
    : [];
  const parentEmails: string[] = Array.isArray(body.parentEmails)
    ? body.parentEmails.filter((e: unknown) => typeof e === "string")
    : typeof body.parentEmails === "string"
      ? body.parentEmails
          .split(/[,;]+/)
          .map((e: string) => e.trim())
          .filter(Boolean)
      : [];

  try {
    const pupil = await createPupil({
      tenantId: user.organisationId,
      actorId: user.id,
      actorRole: user.role,
      input: body,
      assignActor: true,
      assigneeUserIds,
      // Explicit only — never auto-link demo parent to every new pupil
      parentEmails,
    });
    return NextResponse.json({ pupil }, { status: 201 });
  } catch (e) {
    const err = e as Error & { code?: string; errors?: unknown; pupilId?: string; message?: string };
    const status = err.code === "UPN_EXISTS" ? 409 : 400;
    return NextResponse.json(
      {
        error: err.code || err.message,
        errors: err.errors,
        pupilId: err.pupilId,
        message: err.message,
      },
      { status }
    );
  }
}
