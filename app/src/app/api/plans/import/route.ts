import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { importPlan } from "@/lib/plan-vault";
import { PlanFileError } from "@/lib/ehcp-extract";
import { requirePupilAccess, withAuthz } from "@/lib/authz";
import { prisma } from "@/lib/db";
import { notify } from "@/lib/notify";

export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const form = await req.formData();
    const pupilId = String(form.get("pupilId") || "");
    const file = form.get("file") as File | null;
    if (!pupilId || !file) return NextResponse.json({ error: "BAD_REQUEST" }, { status: 400 });
    // The plan belongs to the pupil's home school, never to the uploader's organisation.
    const pupil = await requirePupilAccess(user, pupilId, "plan");
    const bytes = Buffer.from(await file.arrayBuffer());
    try {
      const result = await importPlan({
        pupilId: pupil.id,
        tenantId: pupil.tenantId,
        actorId: user.id,
        actorRole: user.role,
        filename: file.name,
        bytes,
      });
      // 360 feedback (video 2): when someone other than the SENCo loads a plan (an administrator, the headteacher
      // or the council sending it straight in), the SENCo is told so they can check and activate it.
      if (user.role !== "SENCO") {
        const sencos = await prisma.user.findMany({ where: { organisationId: pupil.tenantId, role: "SENCO", accessRevokedAt: null }, select: { id: true } });
        const fromCouncil = user.role === "LA_USER" || user.role === "LA_ADMIN";
        await notify(sencos.map((s) => s.id), "planVersion", fromCouncil ? "The council has sent a plan into eSEND: please check and activate it" : "A plan has been loaded: please check and activate it", `/app/pupils/${pupil.id}`);
      }
      return NextResponse.json(result);
    } catch (e) {
      if (e instanceof PlanFileError) {
        return NextResponse.json({ error: e.code, message: e.message }, { status: 400 });
      }
      const err = e as Error & { code?: string };
      return NextResponse.json({ error: err.code || err.message }, { status: err.code === "FORBIDDEN" ? 403 : 400 });
    }
  });
}
