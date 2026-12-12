import { NextResponse } from "next/server";
import { notifyApprovers } from "@/lib/notify";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requirePupilAccess, withAuthz } from "@/lib/authz";
import { cleanAudience, cleanText } from "@/lib/input";
import { chooseSensitivity, defaultSensitivity } from "@/lib/sensitivity";

export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const body = await req.json().catch(() => ({}));
    const pupil = await requirePupilAccess(user, body.pupilId, "record");
    const text = cleanText(body.body);
    if (!text) return NextResponse.json({ error: "BODY_REQUIRED" }, { status: 400 });
    const audience = cleanAudience(body.audience, "SENCO_ONLY");
    if (!audience) return NextResponse.json({ error: "BAD_AUDIENCE" }, { status: 400 });
    // Q1: the author's default class, or a narrower one they chose. Never wider.
    let sensitivity;
    try {
      // U10: an incident is restricted (S4, the safeguarding lead) by default, whoever records it.
      sensitivity = body.incident === true ? "S4" : chooseSensitivity(body.sensitivity, defaultSensitivity(user.role, "observation"));
    } catch (e) {
      return NextResponse.json({ error: (e as { code?: string }).code ?? "INVALID_SENSITIVITY" }, { status: 400 });
    }
    // Q2: mental health notes need a summary, which is all the school sees without the family's consent.
    const summary = body.summary ? cleanText(body.summary, 1000) : null;
    if (sensitivity === "S2_MH" && !summary) return NextResponse.json({ error: "SUMMARY_REQUIRED" }, { status: 400 });
    // Restricted classes never go to families automatically.
    if ((sensitivity === "S4" || sensitivity === "S5") && audience === "PARENT") return NextResponse.json({ error: "RESTRICTED_NOT_FOR_FAMILY" }, { status: 400 });
    const obs = await prisma.observation.create({
      data: {
        pupilId: pupil.id,
        tenantId: pupil.tenantId,
        authorId: user.id,
        authorRole: user.role,
        body: text,
        audience,
        approvalStatus: "SUBMITTED",
        sensitiveReviewNeeded: Boolean(body.sensitive) || sensitivity !== "S1",
        sensitivity,
        summary,
      },
    });
    await prisma.recordHistory.create({
      data: { observationId: obs.id, version: 1, snapshotJson: obs, editedById: user.id },
    });
    await notifyApprovers(pupil.tenantId, pupil.id);
    return NextResponse.json({ observation: obs });
  });
}
