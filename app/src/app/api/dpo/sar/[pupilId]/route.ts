import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { compileSar } from "@/lib/trust";
import { requirePupilAccess, withAuthz, reauthRedirect } from "@/lib/authz";
import { writeAudit } from "@/lib/audit";

export async function GET(req: Request, ctx: { params: Promise<{ pupilId: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const again = reauthRedirect(user, req);
  if (again) return again;
  if (user.role !== "DPO" && user.role !== "SENCO") {
    return NextResponse.json({ error: "FORBIDDEN" }, { status: 403 });
  }
  return withAuthz(async () => {
    const { pupilId } = await ctx.params;
    // Full-record export: the pupil's home school only.
    const pupil = await requirePupilAccess(user, pupilId, "home");
    const pack = await compileSar(pupil.id);
    await writeAudit({
      tenantId: pupil.tenantId,
      actorId: user.id,
      actorRole: user.role,
      action: "SAR_EXPORT",
      entityType: "Pupil",
      entityId: pupil.id,
    });
    return NextResponse.json(pack);
  });
}
