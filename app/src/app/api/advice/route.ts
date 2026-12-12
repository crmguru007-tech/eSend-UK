import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { cleanText } from "@/lib/input";
import { ageYears } from "@/lib/pupils";
import { requiredAdvice } from "@/lib/advice-rules";
import {
  AdviceError,
  activeLink,
  adviceVisibleTo,
  coordinates,
  recordExistingAdvice,
  recordNomination,
  requestAdvice,
  requestChanges,
  requestStatutoryAdvice,
  setHold,
  submitAdvice,
} from "@/lib/advice";

/** An adviser with an account reaches the child through their advice link (U13), not a general pupil link. */
async function pupilFor(user: NonNullable<Awaited<ReturnType<typeof getSessionUser>>>, pupilId: string) {
  try {
    return await requirePupilAccess(user, pupilId, "full");
  } catch (e) {
    if (!(e instanceof AuthzError) || !(await activeLink(user.id, pupilId))) throw e;
    const pupil = await prisma.pupil.findUnique({ where: { id: pupilId } });
    if (!pupil) throw e;
    return pupil;
  }
}

/** Epic U: the advice for a child (?pupilId=), as this person may see it, and what they may do. */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const pupil = await pupilFor(user, new URL(req.url).searchParams.get("pupilId") || "");
    const advice = await adviceVisibleTo(user, pupil);
    const coordinator = await coordinates(user, pupil);
    const c = await prisma.sendCase.findUnique({ where: { pupilId: pupil.id } });
    const flags = (c?.flagsJson as Record<string, boolean> | null) ?? {};
    const school = await prisma.organisation.findUnique({ where: { id: pupil.tenantId } });
    const services = coordinator && school?.laId ? await prisma.serviceDirectoryEntry.findMany({ where: { laId: school.laId, active: true } }) : [];
    return NextResponse.json({
      advice,
      coordinator,
      flags,
      statutory: requiredAdvice({ age: ageYears(pupil.dateOfBirth), yearGroup: pupil.yearGroup, flags }),
      services: services.map((s) => ({ id: s.id, name: s.name, serviceType: s.serviceType })),
    });
  });
}

/**
 * { action, ... }:
 *  request { pupilId, adviceType, adviserUserId? | serviceId? | adviserName + adviserEmail, familyNominated? }
 *  statutory { pupilId, hearing?, vision?, armedForces? }
 *  submit { id, sections, outcomes?, qualifiedTeacher?, attachmentId? }
 *  changes { id, note }   hold { id, reason | null }   nomination { id, outcome, reason }
 *  existing { pupilId, adviceType, attachmentId, adviserAgrees, laAgrees, rightsHolderAgrees, adviserName?, note? }
 */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    try {
      if (b.action === "request" || b.action === "statutory" || b.action === "existing") {
        const pupil = await requirePupilAccess(user, String(b.pupilId || ""), "read");
        if (b.action === "request") return NextResponse.json({ advice: await requestAdvice(user, pupil, b) });
        if (b.action === "existing") return NextResponse.json({ advice: await recordExistingAdvice(user, pupil, b) });
        return NextResponse.json(await requestStatutoryAdvice(user, pupil, { hearing: b.hearing === true, vision: b.vision === true, armedForces: b.armedForces === true }));
      }
      const ar = await prisma.adviceRequest.findUnique({ where: { id: String(b.id || "") } });
      if (!ar) throw new AuthzError("NOT_FOUND", 404);
      const pupil = await pupilFor(user, ar.pupilId);
      switch (b.action) {
        case "submit":
          return NextResponse.json({ version: await submitAdvice(user, ar, b) });
        case "changes":
          return NextResponse.json({ advice: await requestChanges(user, pupil, ar, cleanText(b.note, 2000)) });
        case "hold":
          return NextResponse.json({ advice: await setHold(user, pupil, ar, b.reason ? cleanText(b.reason, 1000) : null) });
        case "nomination":
          return NextResponse.json({ advice: await recordNomination(user, pupil, ar, String(b.outcome || ""), cleanText(b.reason, 1000)) });
      }
      throw new AuthzError("INVALID_ACTION", 400);
    } catch (e) {
      const extra = e as { details?: string[]; existingId?: string };
      if (e instanceof AdviceError && (extra.details || extra.existingId)) return NextResponse.json({ error: e.code, details: extra.details, existingId: extra.existingId }, { status: e.status });
      throw e;
    }
  });
}
