import { NextResponse } from "next/server";
import { secureRouteFor, sendRequestSecurely } from "@/lib/secure-mail";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthzError, requirePupilAccess, withAuthz } from "@/lib/authz";
import { isParentPool } from "@/lib/rbac";
import { councilModeForPupil } from "@/lib/council";
import { cleanText } from "@/lib/input";
import { askForEvidence, PRE_SUBMIT_CHECKS, preSubmitOf, schoolSendBlockers } from "@/lib/request-school";
import { isSchoolRoute } from "@/lib/request-rules";
import {
  sectionsOf,
  RequestError,
  canEdit,
  canSee,
  caseFor,
  createRequest,
  inviteCoAuthor,
  linkedFamily,
  readinessFor,
  referrerTracker,
  directoryEntryFor,
  sendiassText,
  lettersFor,
  recordAcknowledgement,
  routesFor,
  saveDraft,
  submitRequest,
  tracker,
  withdrawRequest,
} from "@/lib/requests";

/**
 * Epic T: the child's case and the requests for assessment this person may see (?pupilId=), each with its
 * tracker (T17), readiness checklist (T11) for those who can edit it, and the routes they may start (T7).
 */
export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const pupil = await requirePupilAccess(user, new URL(req.url).searchParams.get("pupilId") || "", "read");
    const { mode } = await councilModeForPupil(pupil.id);
    const existing = await prisma.sendCase.findUnique({ where: { pupilId: pupil.id } });
    const all = await prisma.assessmentRequest.findMany({ where: { pupilId: pupil.id } });
    const visible = [];
    for (const r of all) if (await canSee(user, pupil, r, mode)) visible.push(r);
    const routes = routesFor(user, pupil);
    const directory = routes.length ? await prisma.laDirectoryEntry.findMany({}) : [];
    if (!visible.length && !routes.length) return NextResponse.json({ case: existing ? { status: existing.status } : null, requests: [], routes: [], mode });
    const sendCase = existing ?? (routes.length ? await caseFor(pupil) : null);
    const people = routes.length ? await linkedFamily(pupil.id) : [];
    const leads = routes.length ? await prisma.user.findMany({ where: { organisationId: pupil.tenantId, role: { in: ["SENCO", "HEADTEACHER"] }, accessRevokedAt: null } }) : [];
    const requests = await Promise.all(
      visible
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map(async (r) => {
          const editable = canEdit(user, r);
          const readiness = editable || r.requesterUserId === user.id ? await readinessFor(pupil, r) : null;
          return {
            ...r,
            // Possible duplicates are for the school and the LA, not the family (T18).
            possibleDuplicatesJson: isParentPool(user.role) ? null : r.possibleDuplicatesJson,
            editable,
            mine: r.requesterUserId === user.id,
            // T10: a referrer sees only acknowledgement and considering or not proceeding.
            tracker: r.route === "R6" && r.requesterUserId === user.id && !isParentPool(user.role) ? referrerTracker(r) : tracker(r, sendCase?.status ?? "READINESS_DRAFT", new Date(), sendiassText(await directoryEntryFor(r))),
            letters: await lettersFor(r),
            // T14: whether eSEND can send this one itself, and to which published address.
            secureEmail: editable && r.status === "DRAFT" && r.route !== "R6" ? await secureRouteFor(r) : null,
            sections: sectionsOf(r),
            readiness,
            // 360 feedback (video 11): what still stops a school request going to the council.
            school:
              readiness && isSchoolRoute(r.route) && r.status === "DRAFT"
                ? { blockers: await schoolSendBlockers(r, readiness), checks: PRE_SUBMIT_CHECKS.map((c) => ({ ...c, done: Boolean(preSubmitOf(r)[c.key]?.done) })), contributorsNotifiedAt: r.contributorsNotifiedAt }
                : null,
          };
        })
    );
    return NextResponse.json({
      case: sendCase ? { id: sendCase.id, status: sendCase.status, history: sendCase.historyJson } : null,
      requests,
      routes,
      mode,
      family: people,
      directory: directory.map((e) => ({ id: e.id, name: e.name })),
      invitable: [...people, ...leads.map((l) => ({ id: l.id, name: l.name, role: l.role }))].filter((p) => p.id !== user.id),
    });
  });
}

/**
 * { action, ... }:
 *  create { pupilId, route, onBehalfOfUserId?, authorityText? }   T7, T9; 409 REQUEST_EXISTS links to the open one (T18)
 *  save { id, sections?, evidence?, familyInformed?, familyInformedAt?, familyView?, preSubmit? }   autosave, T8, T11
 *  askEvidence { id }   school routes: ask everyone around the child (again) for evidence (360 feedback, video 11)
 *  invite { id, userId }                                            INIT-07 co-authors
 *  sendSecure { id, confirm: true }   T14: eSEND emails the one-PDF pack to the LA's published secure address
 *  submit { id, confirm: true, channel?, recipient?, sentAt?, reference?, deliveryNote? }   T14
 *  acknowledge { id, at?, reference? }                              T14, the LA's acknowledgement
 *  withdraw { id, reason? }
 */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    try {
      return await postAction(user, b);
    } catch (e) {
      const blockers = (e as { blockers?: string[] }).blockers;
      if (e instanceof RequestError && blockers) return NextResponse.json({ error: e.code, blockers }, { status: e.status });
      throw e;
    }
  });
}

async function postAction(user: NonNullable<Awaited<ReturnType<typeof getSessionUser>>>, b: Record<string, unknown>) {
  {
    if (b.action === "create") {
      const pupil = await requirePupilAccess(user, String(b.pupilId || ""), "read");
      try {
        return NextResponse.json({ request: await createRequest(user, pupil, b) });
      } catch (e) {
        const existingId = (e as { existingId?: string }).existingId;
        if (e instanceof RequestError && existingId) return NextResponse.json({ error: e.code, existingId }, { status: e.status });
        throw e;
      }
    }
    const r = await prisma.assessmentRequest.findUnique({ where: { id: String(b.id || "") } });
    if (!r) throw new AuthzError("NOT_FOUND", 404);
    const pupil = await requirePupilAccess(user, r.pupilId, "read");
    if (!(await canSee(user, pupil, r))) throw new AuthzError("NOT_FOUND", 404);
    switch (b.action) {
      case "save":
        return NextResponse.json({ request: await saveDraft(user, r, b) });
      case "invite":
        return NextResponse.json({ request: await inviteCoAuthor(user, pupil, r, String(b.userId || "")) });
      case "sendSecure":
        return NextResponse.json({ request: await sendRequestSecurely(user, pupil, r, b) });
      case "askEvidence":
        if (!canEdit(user, r)) throw new AuthzError("FORBIDDEN", 403);
        return NextResponse.json(await askForEvidence(user, pupil, r));
      case "submit":
        return NextResponse.json({ request: await submitRequest(user, pupil, r, b) });
      case "acknowledge":
        return NextResponse.json({ request: await recordAcknowledgement(user, pupil, r, b) });
      case "withdraw":
        return NextResponse.json({ request: await withdrawRequest(user, pupil, r, cleanText(b.reason, 500)) });
    }
    throw new AuthzError("INVALID_ACTION", 400);
  }
}
