import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { requirePupilAccess, withAuthz } from "@/lib/authz";
import { cleanText } from "@/lib/input";
import { notifyPlanChange } from "@/lib/notify";
import { PlanChangeError } from "@/lib/plan-changes";
import { ProposalError, answerConsultation, consultationView, declineProposal, issueProposal, proposalsFor, respondToProposal, serveProposal } from "@/lib/amendment-proposals";

/**
 * Epic P1 to P3. GET ?pupilId= lists proposals as this person may see them; GET ?consultation=<draftId> is a
 * consulted school's view. POST { action, ... }:
 *   serve { pupilId, draftId }                         LA author
 *   respond { pupilId, draftId, kind, text?, settingName?, settingOrganisationId?, settingType? }   family
 *   consult { consultationId, text }                   consulted school lead
 *   issue { pupilId, draftId, reason?, effectiveDate?, healthBody? }   LA author, after the 15 days
 *   decline { pupilId, draftId, reason, healthBody? }  LA author: notice that the plan will not be amended
 */
const fail = (e: unknown) => {
  if (e instanceof PlanChangeError) return NextResponse.json({ error: e.code }, { status: 400 });
  if (e instanceof ProposalError && (e as { details?: string[] }).details) return NextResponse.json({ error: e.code, details: (e as { details?: string[] }).details }, { status: e.status });
  throw e;
};

export async function GET(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const url = new URL(req.url);
    const consultation = url.searchParams.get("consultation");
    if (consultation) return NextResponse.json(await consultationView(user, consultation));
    const pupil = await requirePupilAccess(user, url.searchParams.get("pupilId") || "", "read");
    return NextResponse.json({ proposals: await proposalsFor(user, pupil) });
  });
}

export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: "UNAUTHENTICATED" }, { status: 401 });
  return withAuthz(async () => {
    const b = await req.json().catch(() => ({}));
    try {
      if (b.action === "consult") return NextResponse.json({ consultation: await answerConsultation(user, String(b.consultationId || ""), cleanText(b.text, 4000)) });
      const pupil = await requirePupilAccess(user, String(b.pupilId || ""), "read");
      const draftId = String(b.draftId || "");
      switch (b.action) {
        case "serve":
          return NextResponse.json({ draft: await serveProposal(user, pupil, draftId) });
        case "respond":
          return NextResponse.json({ response: await respondToProposal(user, pupil, draftId, b) });
        case "issue": {
          const out = await issueProposal(user, pupil, draftId, b);
          await notifyPlanChange(pupil.id);
          return NextResponse.json(out);
        }
        case "decline":
          return NextResponse.json({ draft: await declineProposal(user, pupil, draftId, b) });
      }
      return NextResponse.json({ error: "INVALID_ACTION" }, { status: 400 });
    } catch (e) {
      return fail(e);
    }
  });
}
