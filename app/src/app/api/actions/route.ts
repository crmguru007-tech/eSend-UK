import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requirePupilAccess, requireSchoolStaff, withAuthz } from "@/lib/authz";
import { cleanText } from "@/lib/input";
import { writeAudit } from "@/lib/audit";
import { notify } from "@/lib/notify";
import { escalationPeople } from "@/lib/oversight";

/** Open and recent actions for a pupil (staff only). */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, new URL(req.url).searchParams.get("pupilId") || "", "record");
    const actions = await prisma.actionItem.findMany({ where: { pupilId: pupil.id }, orderBy: { dueDate: "asc" } });
    return NextResponse.json({ actions });
  });
}

/** Create an action, optionally from a no-record gap (F2): gapRef is that expected session's id. */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const body = await req.json().catch(() => ({}));
    const pupil = await requirePupilAccess(user, body.pupilId, "record");
    const title = cleanText(body.title, 300);
    if (!title) throw new AuthzError("TITLE_REQUIRED", 400);
    const ownerUserId = typeof body.ownerUserId === "string" && body.ownerUserId ? body.ownerUserId : user.id;
    if (ownerUserId !== user.id) await requireSchoolStaff(ownerUserId, pupil.tenantId);
    const dueDate = new Date(body.dueDate);
    if (Number.isNaN(dueDate.getTime())) throw new AuthzError("INVALID_DUE_DATE", 400);
    let gapRef: string | undefined;
    if (body.gapRef) {
      const gap = await prisma.expectedSession.findUnique({ where: { id: String(body.gapRef) } });
      if (!gap || gap.pupilId !== pupil.id) throw new AuthzError("INVALID_GAP", 400);
      gapRef = gap.id;
    }
    const action = await prisma.actionItem.create({
      data: { pupilId: pupil.id, tenantId: pupil.tenantId, gapRef, title, ownerUserId, dueDate },
    });
    return NextResponse.json({ action });
  });
}

/**
 * Close or reopen an action, or escalate it (F3). 360 feedback (videos 4 and 7): an escalation goes to the
 * SENCo and the SLT lead for SEND, not the headteacher. The SLT lead marks it acted on with { sltActed: true };
 * if they do not within HEAD_ESCALATION_DAYS, it goes on to the headteacher.
 */
export async function PATCH(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const body = await req.json().catch(() => ({}));
    const action = typeof body.id === "string" ? await prisma.actionItem.findUnique({ where: { id: body.id } }) : null;
    if (!action) throw new AuthzError("NOT_FOUND", 404);
    if (body.sltActed === true) {
      // The SLT lead (or the headteacher, once it reaches them) records that they have dealt with it.
      const me = await prisma.user.findUnique({ where: { id: user.id }, select: { sltSendLead: true } });
      const allowed = user.organisationId === action.tenantId && (me?.sltSendLead === true || user.role === "HEADTEACHER" || user.role === "SENCO");
      if (!allowed) throw new AuthzError("FORBIDDEN", 403);
      const note = cleanText(body.note, 500);
      const updated = await prisma.actionItem.update({ where: { id: action.id }, data: { sltActedAt: new Date(), sltActedById: user.id } });
      await writeAudit({ tenantId: action.tenantId, actorId: user.id, actorRole: user.role, action: "ACTION_ESCALATION_ACTED_ON", entityType: "ActionItem", entityId: action.id, after: { note } });
      return NextResponse.json({ action: updated });
    }
    await requirePupilAccess(user, action.pupilId, "record");
    const data: { status?: string; escalated?: boolean; escalatedAt?: Date | null } = {};
    if (body.status !== undefined) {
      if (!["OPEN", "DONE"].includes(body.status)) throw new AuthzError("INVALID_STATUS", 400);
      data.status = body.status;
    }
    if (body.escalated !== undefined) {
      data.escalated = Boolean(body.escalated);
      if (data.escalated && !action.escalatedAt) data.escalatedAt = new Date();
    }
    if (!Object.keys(data).length) throw new AuthzError("NOTHING_TO_CHANGE", 400);
    const updated = await prisma.actionItem.update({ where: { id: action.id }, data });
    if (data.escalatedAt) {
      const p = await escalationPeople(action.tenantId);
      await notify([...p.senco, ...(p.slt.length ? p.slt : p.heads)].filter((id) => id !== user.id), "overdue", "An action has been escalated to you", `/app/pupils/${action.pupilId}`);
    }
    return NextResponse.json({ action: updated });
  });
}
