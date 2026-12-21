import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePupilAccess, withAuthz } from "@/lib/authz";
import { ageYears } from "@/lib/pupils";
import { outcomeProgress, pfaDue } from "@/lib/outcome-progress";

/** N10 to N13: each outcome of the current plan with steps, ratings over time and the child's own view. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  const { id } = await params;
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, id, "read");
    const plan = await prisma.ehcpVersion.findFirst({ where: { pupilId: pupil.id, status: "CURRENT" } });
    if (!plan) return NextResponse.json({ outcomes: [], pfaDue: false, canEdit: false });
    const outcomes = await outcomeProgress(user, pupil, plan.id);
    const due = pfaDue(pupil.yearGroup, ageYears(pupil.dateOfBirth));
    return NextResponse.json({
      outcomes,
      pfaDue: due,
      untagged: due ? outcomes.filter((o) => !o.pfaTags.length).length : 0,
      canEdit: ["SENCO", "HEADTEACHER"].includes(user.role) && user.organisationId === pupil.tenantId,
    });
  });
}
