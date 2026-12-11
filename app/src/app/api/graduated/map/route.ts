import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { getSettings } from "@/lib/settings";
import { provisionMap } from "@/lib/provision-map";

/** T3: the costed provision map (?pupilId=). Finance is for the school's leaders and the pupil's LA only. */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, new URL(req.url).searchParams.get("pupilId") || "", "read");
    const school = ["SENCO", "HEADTEACHER", "SCHOOL_ADMIN"].includes(user.role) && user.organisationId === pupil.tenantId;
    const la = user.role === "LA_USER" || user.role === "LA_ADMIN";
    if (!school && !la) throw new AuthzError("FORBIDDEN", 403);
    const cycles = await prisma.graduatedCycle.findMany({ where: { pupilId: pupil.id } });
    const s = await getSettings(pupil.tenantId);
    return NextResponse.json(provisionMap(cycles, s));
  });
}
