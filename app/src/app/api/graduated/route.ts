import type { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { isParentPool } from "@/lib/rbac";
import { cleanText } from "@/lib/input";
import { writeAudit } from "@/lib/audit";

/**
 * T2: the graduated approach record (assess, plan, do, review; APP-08), for pupils with or without a plan.
 * The SENCo or headteacher writes cycles; class teachers and TAs who work with the pupil add what they saw.
 * Families see reviewed cycles.
 */
const LEADS = ["SENCO", "HEADTEACHER"];
const CONTRIBUTORS = ["TEACHER", "TA"];
const NEXT_STEPS = ["CONTINUE", "ADJUST", "REQUEST_ASSESSMENT", "STEP_DOWN"];

export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, new URL(req.url).searchParams.get("pupilId") || "", "full");
    const home = user.organisationId === pupil.tenantId;
    const staff = home && [...LEADS, ...CONTRIBUTORS, "SCHOOL_ADMIN"].includes(user.role);
    if (!staff && !isParentPool(user.role)) return NextResponse.json({ cycles: [], canWrite: false, canContribute: false });
    const all = await prisma.graduatedCycle.findMany({ where: { pupilId: pupil.id } });
    const cycles = (staff ? all : all.filter((c) => c.status === "REVIEWED")).sort((a, b) => a.cycleNumber - b.cycleNumber);
    return NextResponse.json({ cycles, canWrite: home && LEADS.includes(user.role), canContribute: home && CONTRIBUTORS.includes(user.role) });
  });
}

const text = (v: unknown, max = 4000) => (v === undefined ? undefined : v === null || v === "" ? null : cleanText(v, max) ?? undefined);
const date = (v: unknown) => {
  if (v === undefined) return undefined;
  if (v === null || v === "") return null;
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) throw new AuthzError("INVALID_DATE", 400);
  return d;
};
function rows(v: unknown, keys: string[]) {
  if (v === undefined) return undefined;
  if (!Array.isArray(v)) throw new AuthzError("INVALID_ROWS", 400);
  return v.slice(0, 30).map((r) => Object.fromEntries(keys.map((k) => [k, cleanText((r as Record<string, unknown>)?.[k], 300) ?? ""]))).filter((r) => Object.values(r).some(Boolean)) as unknown as Prisma.InputJsonValue;
}

/**
 * { action: "save", pupilId, id?, startDate, reviewDate?, needsSummary?, assessments?, outcomes?, provision?, entryData?,
 *   exitData?, childView?, parentView?, reviewNotes?, nextStep?, reviewed? }  (SENCo or head)
 * { action: "contribute", id, text }  (teacher or TA at the school with access to the pupil)
 */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    if (b.action === "contribute") {
      const c = await prisma.graduatedCycle.findUnique({ where: { id: String(b.id || "") } });
      if (!c) throw new AuthzError("NOT_FOUND", 404);
      const pupil = await requirePupilAccess(user, c.pupilId, "full");
      if (user.organisationId !== pupil.tenantId || ![...CONTRIBUTORS, ...LEADS].includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
      const t = cleanText(b.text, 2000);
      if (!t) throw new AuthzError("TEXT_REQUIRED", 400);
      const list = [...((c.contributionsJson as unknown[] | null) ?? []), { userId: user.id, name: user.name, role: user.role, at: new Date().toISOString(), text: t }];
      const updated = await prisma.graduatedCycle.update({ where: { id: c.id }, data: { contributionsJson: list as Prisma.InputJsonValue } });
      await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: "GRADUATED_CONTRIBUTION_ADDED", entityType: "GraduatedCycle", entityId: c.id });
      return NextResponse.json({ cycle: updated });
    }
    if (b.action !== "save") throw new AuthzError("INVALID_ACTION", 400);
    if (!LEADS.includes(user.role)) throw new AuthzError("FORBIDDEN", 403);
    const pupil = await requirePupilAccess(user, String(b.pupilId || ""), "home");
    const existing = b.id ? await prisma.graduatedCycle.findUnique({ where: { id: String(b.id) } }) : null;
    if (b.id && (!existing || existing.pupilId !== pupil.id)) throw new AuthzError("NOT_FOUND", 404);
    if (b.nextStep !== undefined && b.nextStep !== null && !NEXT_STEPS.includes(b.nextStep)) throw new AuthzError("INVALID_NEXT_STEP", 400);
    const data = {
      startDate: date(b.startDate),
      reviewDate: date(b.reviewDate),
      needsSummary: text(b.needsSummary),
      assessmentsJson: rows(b.assessments, ["name", "score", "date", "by"]),
      outcomes: text(b.outcomes),
      provisionJson: rows(b.provision, ["what", "who", "frequency", "groupSize", "weeks", "role", "sessionsPerWeek", "minutes", "externalCost", "impact"]),
      entryData: text(b.entryData),
      exitData: text(b.exitData),
      childView: text(b.childView),
      parentView: text(b.parentView),
      reviewNotes: text(b.reviewNotes),
      nextStep: b.nextStep === undefined ? undefined : b.nextStep,
    };
    let cycle;
    if (existing) {
      cycle = await prisma.graduatedCycle.update({ where: { id: existing.id }, data: Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) });
    } else {
      if (!data.startDate) throw new AuthzError("START_DATE_REQUIRED", 400);
      const n = await prisma.graduatedCycle.count({ where: { pupilId: pupil.id } });
      cycle = await prisma.graduatedCycle.create({
        data: { ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)), startDate: data.startDate, pupilId: pupil.id, tenantId: pupil.tenantId, cycleNumber: n + 1, status: "DRAFT", createdById: user.id },
      });
    }
    if (b.reviewed === true) {
      // A cycle counts as reviewed only with its review written and a next step chosen.
      if (!cycle.reviewNotes || !cycle.nextStep || !cycle.reviewDate) throw new AuthzError("REVIEW_INCOMPLETE", 400);
      cycle = await prisma.graduatedCycle.update({ where: { id: cycle.id }, data: { status: "REVIEWED" } });
    }
    await writeAudit({ tenantId: pupil.tenantId, actorId: user.id, actorRole: user.role, action: existing ? "GRADUATED_CYCLE_UPDATED" : "GRADUATED_CYCLE_CREATED", entityType: "GraduatedCycle", entityId: cycle.id, after: { status: cycle.status } });
    return NextResponse.json({ cycle });
  });
}
