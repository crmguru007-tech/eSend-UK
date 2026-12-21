import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { assertPupilAccess } from "@/lib/permissions";
import { canImportPlan, canManagePupils, isParentPool } from "@/lib/rbac";
import { mayAmendPlans } from "@/lib/authz";
import { councilModeForPupil, laScreensEnabled } from "@/lib/council";
import { homeForRole } from "@/lib/nav";
import { displayName } from "@/lib/pupils";
import { AccessDenied } from "@/components/ui/AccessDenied";
import { PupilIdentityCard } from "@/components/pupils/PupilIdentity";
import { AddressPanel } from "@/components/pupils/AddressPanel";
import { PupilAccessPanel } from "@/components/pupils/PupilAccessPanel";
import { Badge, Card } from "@/components/ui/primitives";
import { PupilActions } from "./ui";
import { PlanVersions } from "@/components/pupils/PlanVersions";
import { EvidenceTimeline } from "@/components/pupils/EvidenceTimeline";
import { WeekTimetable } from "@/components/pupils/WeekTimetable";
import { timetableWithSupport } from "@/lib/support-claims";
import { endOfWeek, startOfWeek } from "date-fns";
import { AccessBlocksPanel } from "@/components/pupils/AccessBlocksPanel";
import { GapsAndActions } from "@/components/pupils/GapsAndActions";
import { AboutMe } from "@/components/pupils/AboutMe";
import { ProvisionSetup, type SetupItem } from "@/components/pupils/ProvisionSetup";
import { OutcomeMeasures } from "@/components/pupils/OutcomeMeasures";
import { ConcernsPanel } from "@/components/pupils/ConcernsPanel";
import { SafeguardingButton } from "@/components/pupils/SafeguardingButton";
import { PlanSections } from "@/components/pupils/PlanSections";
import { DualRegistrationPanel } from "@/components/pupils/DualRegistrationPanel";
import { restrictedSectionsFor } from "@/lib/sections";
import { DeliveryProgress } from "@/components/pupils/DeliveryProgress";
import { PupilVoicePanel } from "@/components/pupils/PupilVoicePanel";
import { MediaPanel } from "@/components/pupils/MediaPanel";
import { RightsPanel } from "@/components/pupils/RightsPanel";
import { pupilSummary } from "@/lib/pupil-summary";
import { deliveryRates } from "@/lib/delivery-rate";
import { DeliveryRates } from "@/components/pupils/DeliveryRates";
import { PlanAmendmentEditor } from "@/components/pupils/PlanAmendmentEditor";
import { itemMarkers } from "@/lib/plan-changes";
import { ReviewsPanel, type ContributorOption } from "@/components/pupils/ReviewsPanel";
import { QuestionnairesPanel } from "@/components/pupils/QuestionnairesPanel";
import { RequestPanel } from "@/components/pupils/RequestPanel";
import { GraduatedPanel } from "@/components/pupils/GraduatedPanel";
import { EvidencePanel } from "@/components/pupils/EvidencePanel";
import { AttainmentPanel } from "@/components/pupils/AttainmentPanel";
import { AdvicePanel } from "@/components/pupils/AdvicePanel";
import { CaseLinksPanel, ChronologyPanel, LegalHoldPanel } from "@/components/pupils/CaseRecordPanels";
import { ProposalsPanel } from "@/components/pupils/ProposalsPanel";
import { SpecificityPanel } from "@/components/pupils/SpecificityPanel";
import { OutcomeProgressPanel } from "@/components/pupils/OutcomeProgressPanel";
import { activeLink } from "@/lib/advice";
import { officialPlanLine } from "@/lib/plan-banner";
import { activeBreakGlass, logRecordView } from "@/lib/governance";
import { PrivacyPanel } from "@/components/pupils/PrivacyPanel";
import { EarlyReviewPanel } from "@/components/pupils/EarlyReviewPanel";
import { SafeguardingRecordsPanel } from "@/components/pupils/SafeguardingRecordsPanel";
import { CommunicationsLog } from "@/components/pupils/CommunicationsLog";
import { limitedView } from "@/lib/authz";
import { ProviderNotes } from "@/components/pupils/ProviderNotes";
import { AsAtPanel } from "@/components/pupils/AsAtPanel";
import { TribunalBundlePanel } from "@/components/pupils/TribunalBundlePanel";
import { FullRecordGrants } from "@/components/pupils/FullRecordGrants";
import { providerProvisionIds } from "@/lib/timeline";
import { deliverySetupPrompts, scheduleDiffersFromPlan } from "@/lib/setup-prompts";
import { CONCERN_LABELS, CONCERN_TYPES, mayRaise } from "@/lib/concerns";
import type { ExtractedPlan } from "@/lib/ehcp-extract";
import { mayRateOnScreen } from "@/lib/ratings";
/* Callers: /app/pupils/[id]. APIs: access panel → /api/pupils/:id/access. User: TA/Teacher visibility + per-pupil parents. */

export default async function PupilPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const { id } = await params;

  if (user.role === "SYSTEM_ADMIN" && !(await activeBreakGlass(user.id, id))) {
    return (
      <AccessDenied
        homeHref={homeForRole(user.role)}
        message="System administrators cannot open pupil PHI records."
      />
    );
  }

  try {
    await assertPupilAccess(user, id);
  } catch (e) {
    // U13: an adviser with an advice link sees the advice task only, not the record.
    if (await activeLink(user.id, id)) {
      return (
        <div className="rise-in mx-auto max-w-3xl space-y-4">
          <p className="text-sm text-[var(--ink-muted)]">You have been asked for advice for this child&apos;s EHC needs assessment. You can see the advice task only.</p>
          <AdvicePanel pupilId={id} />
        </div>
      );
    }
    const code = (e as Error & { code?: string }).code || (e as Error).message;
    return (
      <AccessDenied
        homeHref={homeForRole(user.role)}
        message={`You cannot open this pupil (${code}).`}
      />
    );
  }

  const pupil = await prisma.pupil.findUnique({ where: { id } });
  if (!pupil) {
    return (
      <div className="rise-in mx-auto max-w-3xl">
        <Card className="p-6 text-sm">Pupil not found.</Card>
      </div>
    );
  }
  // Q6: every view is logged (at most once an hour per person) so the family can see who looked.
  await logRecordView(user, pupil.id, pupil.tenantId);

  // U9: a commissioned provider sees only the provision they deliver, the plan's outcomes and their own entries.
  if (await limitedView(user, id)) {
    const scope = await providerProvisionIds(user.id, id);
    const live = await prisma.ehcpVersion.findFirst({ where: { pupilId: id, status: "CURRENT" }, orderBy: { versionNumber: "desc" } });
    const mine = live ? (await prisma.provisionItem.findMany({ where: { pupilId: id, planVersionId: live.id } })).filter((p) => scope.has(p.id)) : [];
    const outs = live ? await prisma.outcome.findMany({ where: { pupilId: id, planVersionId: live.id } }) : [];
    const DAYS = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
    return (
      <div className="rise-in mx-auto max-w-4xl space-y-6">
        <div>
          <Link href="/app" className="text-sm font-medium text-[var(--accent)]">← Back</Link>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight">{displayName(pupil)}</h1>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">You see what you are involved in: the provision you deliver, the outcomes it works towards, your advice and your own entries. If you need the whole record, ask the school&apos;s SENCo.</p>
          {mayRaise(user.role, "SAFEGUARDING_ROUTE") && (
            <div className="mt-3">
              <SafeguardingButton pupilId={id} />
            </div>
          )}
        </div>
        <Card className="space-y-2 p-4 text-sm">
          <h2 className="font-display text-lg font-semibold">Provision you deliver</h2>
          {mine.length === 0 && <p className="text-[var(--ink-muted)]">None is assigned to you yet.</p>}
          {mine.map((p) => {
            const sch = p.scheduleJson as { daysOfWeek?: number[]; startHour?: number; startMinute?: number; durationMinutes?: number } | null;
            return (
              <p key={p.id}>
                <strong>{p.itemRef}</strong> {p.wordingAsIssued}
                {sch?.daysOfWeek?.length ? ` (${sch.daysOfWeek.map((d) => DAYS[d]).join(", ")}, ${String(sch.startHour ?? 0).padStart(2, "0")}:${String(sch.startMinute ?? 0).padStart(2, "0")}, ${sch.durationMinutes ?? "?"} minutes)` : ""}
              </p>
            );
          })}
        </Card>
        <Card className="space-y-2 p-4 text-sm">
          <h2 className="font-display text-lg font-semibold">Outcomes in the plan</h2>
          {outs.map((o) => (
            <p key={o.id}><strong>{o.itemRef}</strong> {o.wording}</p>
          ))}
        </Card>
        <EvidenceTimeline
          pupilId={id}
          provisions={mine.map((p) => ({ id: p.id, itemRef: p.itemRef }))}
          canObserve
          isFamily={false}
          currentUserId={user.id}
          canWithdrawAny={false}
          outcomes={outs.map((o) => ({ id: o.id, itemRef: o.itemRef }))}
        />
        <AdvicePanel pupilId={id} />
        <ProviderNotes pupilId={id} />
      </div>
    );
  }

  const plan = await prisma.ehcpVersion.findFirst({
    where: { pupilId: id },
    orderBy: { versionNumber: "desc" },
  });
  // Provision shown is from the plan in force, not one still awaiting activation.
  const currentPlan = await prisma.ehcpVersion.findFirst({
    where: { pupilId: id, status: "CURRENT" },
    orderBy: { versionNumber: "desc" },
  });
  const provisions = currentPlan
    ? await prisma.provisionItem.findMany({ where: { pupilId: id, planVersionId: currentPlan.id } })
    : [];
  const family = user.role === "PARENT" || user.role === "PUPIL";
  const headerPlan = family ? currentPlan : plan;
  const versions = await prisma.ehcpVersion.findMany({
    where: { pupilId: id, ...(family ? { status: "CURRENT" as const } : {}) },
    orderBy: { versionNumber: "desc" },
  });
  // N6: a missed session that has been made up is no longer a gap.
  const makeUps = await prisma.deliveryRecord.findMany({
    where: { pupilId: id, makesUpSessionId: { not: null }, approvalStatus: { notIn: ["WITHDRAWN", "REJECTED"] } },
    select: { makesUpSessionId: true, occurredAt: true },
  });
  const madeUpOn = new Map(makeUps.map((m) => [m.makesUpSessionId!, m.occurredAt]));
  const gaps = await prisma.expectedSession.count({
    where: { pupilId: id, status: "NO_RECORD", endsAt: { lt: new Date() }, ...(madeUpOn.size ? { id: { notIn: [...madeUpOn.keys()] } } : {}) },
  });
  const isStaff = !family && !["LA_USER", "LA_ADMIN"].includes(user.role);
  const leadsReview = ["SENCO", "HEADTEACHER", "SCHOOL_ADMIN"].includes(user.role) && user.organisationId === pupil.tenantId;
  let contributorOptions: ContributorOption[] = [];
  if (leadsReview) {
    const [parents, assigned] = await Promise.all([
      prisma.parentPupilLink.findMany({ where: { pupilId: id }, include: { parentUser: true } }),
      prisma.pupilAssignment.findMany({ where: { pupilId: id, active: true }, include: { user: true } }),
    ]);
    contributorOptions = [
      ...parents.filter((l) => !l.parentUser.accessRevokedAt).map((l) => ({ userId: l.parentUserId, name: l.parentUser.name, kind: "PARENT" })),
      ...assigned
        .filter((a) => !a.user.accessRevokedAt)
        .map((a) => ({ userId: a.userId, name: a.user.name, kind: a.user.organisationId === pupil.tenantId && !["HEALTH_PROFESSIONAL", "SOCIAL_WORKER", "EXTERNAL_PROFESSIONAL", "OTHER_PROVIDER"].includes(a.user.role) ? "SCHOOL" : "PROFESSIONAL" })),
    ];
  }
  const gapList = isStaff
    ? await prisma.expectedSession.findMany({
        where: { pupilId: id, status: "NO_RECORD", endsAt: { lt: new Date() } },
        include: { provisionItem: { select: { itemRef: true } } },
        orderBy: { startsAt: "desc" },
        take: 20,
      })
    : [];
  const outcomeRows = currentPlan ? await prisma.outcome.findMany({ where: { pupilId: id, planVersionId: currentPlan.id } }) : [];
  const outcomeOptions = outcomeRows.map((o) => ({ id: o.id, itemRef: o.itemRef }));
  // N8: evidence and photos can be linked to an outcome or provision of the plan in force.
  const planLinkOptions = [
    ...outcomeRows.map((o) => ({ kind: "outcome" as const, id: o.id, label: `outcome ${o.itemRef}` })),
    ...provisions.filter((p) => !p.isSchoolOnly).map((p) => ({ kind: "provision" as const, id: p.id, label: `provision ${p.itemRef}` })),
  ];
  const isSenco = user.role === "SENCO" && user.organisationId === pupil.tenantId;
  // G2: progress ratings per outcome. Staff see pending ones too; families and the council see approved ratings only.
  const ratingRows = outcomeRows.length
    ? await prisma.outcomeRating.findMany({
        where: { outcomeId: { in: outcomeRows.map((o) => o.id) }, status: isStaff ? { in: ["SUBMITTED", "APPROVED"] } : "APPROVED" },
        orderBy: { createdAt: "desc" },
      })
    : [];
  const raters = isStaff && ratingRows.length
    ? await prisma.user.findMany({ where: { id: { in: [...new Set(ratingRows.map((r) => r.proposedById))] } }, select: { id: true, name: true } })
    : [];
  const raterName = new Map(raters.map((u) => [u.id, u.name]));
  const ratingsFor = (outcomeId: string) =>
    ratingRows
      .filter((r) => r.outcomeId === outcomeId)
      .map((r) => ({
        id: r.id,
        rating: r.rating,
        evidence: r.evidenceRef,
        status: r.status,
        createdAt: r.createdAt.toISOString(),
        by: isStaff ? raterName.get(r.proposedById) ?? null : null,
      }));
  const canRate = isStaff && mayRateOnScreen(user.role);
  const markers = currentPlan ? await itemMarkers(currentPlan.id, currentPlan.extractedJson) : { amended: {}, corrected: [] as string[] };
  const markersFor = (ref: string | null) => (ref ? { amended: (markers.amended as Record<string, { at: string; reason: string }>)[ref] ?? null, corrected: markers.corrected.includes(ref) } : undefined);
  // X5: eSEND's own amendment screens only for an LA that uses them (Option A).
  const council = await councilModeForPupil(id);
  const laAmends = Boolean(currentPlan) && (await mayAmendPlans(user)) && laScreensEnabled(council.mode);
  const hiddenSections = await restrictedSectionsFor(user);
  const planSections = ((currentPlan?.extractedJson as ExtractedPlan | null)?.sections ?? {}) as Record<string, string>;
  const summary = await pupilSummary(id, currentPlan?.id ?? null, family);
  const rates = await deliveryRates(id, currentPlan?.id ?? null, { publishedOnly: family });
  // 360 feedback (video 1): this week's sessions and who supported the pupil in each.
  const week = isStaff ? await timetableWithSupport(id, startOfWeek(new Date(), { weekStartsOn: 1 }), endOfWeek(new Date(), { weekStartsOn: 1 })) : [];
  const setupPrompts =
    ["SENCO", "SCHOOL_ADMIN", "HEADTEACHER"].includes(user.role) && user.organisationId === pupil.tenantId
      ? await deliverySetupPrompts(id)
      : [];
  const canBlock = ["SENCO", "DPO"].includes(user.role) && user.organisationId === pupil.tenantId;
  const showActions = canImportPlan(user.role) || user.role === "SENCO";
  const manageAccess = canManagePupils(user.role);

  return (
    <div className="rise-in mx-auto max-w-4xl space-y-6">
      <div>
        <Link
          href={user.role === "PARENT" || user.role === "PUPIL" ? "/app/parent" : "/app"}
          className="text-sm font-medium text-[var(--accent)]"
        >
          ← Back
        </Link>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight">{displayName(pupil)}</h1>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-sm text-[var(--ink-muted)]">
          <span>{pupil.yearGroup || "Year unset"}</span>
          {pupil.tutorGroup && <span>· Class {pupil.tutorGroup}</span>}
          <span>·</span>
          <span>Plan {headerPlan ? `v${headerPlan.versionNumber}` : "none"}</span>
          {headerPlan && <Badge tone="info">{headerPlan.status}</Badge>}
        </p>
        {mayRaise(user.role, "SAFEGUARDING_ROUTE") && (
          <div className="mt-3">
            <SafeguardingButton pupilId={id} />
          </div>
        )}
      </div>

      <PupilIdentityCard pupil={pupil} />
      {user.role !== "PUPIL" && <AddressPanel pupilId={id} />}
      <AboutMe pupilId={id} canEdit={user.role === "SENCO" && user.organisationId === pupil.tenantId} />

      <PlanVersions
        versions={versions.map((v) => ({
          id: v.id,
          versionNumber: v.versionNumber,
          status: v.status,
          issueDate: v.issueDate?.toISOString() ?? null,
          effectiveDate: v.effectiveDate?.toISOString() ?? null,
          reasonForChange: v.reasonForChange,
          differsFromOriginal: v.differsFromOriginal,
          hasOriginal: Boolean(v.originalFileKey),
        }))}
      />

      {currentPlan && (
        <Card className="border-indigo-200 bg-indigo-50/60 p-4 text-sm">
          <p className="font-semibold text-indigo-950">{officialPlanLine(currentPlan)}</p>
          <p className="mt-1 text-indigo-950/80">Sections B (needs), F (special educational provision) and I (placement) are legally binding. School records shown on this page are not part of the plan.</p>
        </Card>
      )}
      <PlanSections sections={planSections} hidden={hiddenSections} />

      <PupilAccessPanel pupilId={id} canManage={manageAccess} />
      {manageAccess && user.organisationId === pupil.tenantId && <DualRegistrationPanel pupilId={id} />}
      {(isParentPool(user.role) || (["HEADTEACHER", "DPO", "SENCO"].includes(user.role) && user.organisationId === pupil.tenantId) || ["LA_USER", "LA_ADMIN"].includes(user.role)) && <PrivacyPanel pupilId={id} />}
      <RightsPanel pupilId={id} canDecide={["SENCO", "HEADTEACHER"].includes(user.role) && user.organisationId === pupil.tenantId} />
      {["SENCO", "HEADTEACHER"].includes(user.role) && user.organisationId === pupil.tenantId && (
        <p className="text-sm">
          <a className="underline" href={`/api/pupils/${id}/transfer`}>
            Download the full record for a transfer
          </a>{" "}
          <span className="text-[var(--ink-muted)]">(a zip of everything held, to send securely to the next school or the LA)</span>
        </p>
      )}
      {canBlock && <AccessBlocksPanel pupilId={id} />}

      <DeliveryProgress summary={summary} />
      <DeliveryRates termLabel={rates.term.label} rates={rates.items} family={family} />
      {isStaff && <WeekTimetable rows={week} />}
      <p className="text-xs text-[var(--ink-muted)]">
        {provisions.length} provision item{provisions.length === 1 ? "" : "s"} on the plan in force{gaps ? `; ${gaps} past session${gaps === 1 ? "" : "s"} with no record` : ""}. The plan stays as issued; school records sit alongside it.
      </p>

      <Card className="border-dashed border-amber-300/70 bg-amber-50/50 p-4 text-sm">
        <p className="text-xs font-semibold uppercase tracking-wide text-amber-900">School record — not part of the EHCP</p>
        <p className="mt-1 text-amber-950/80">
          Delivery, schedule, and notes live here. Official plan wording is never overwritten by school users.
        </p>
      </Card>

      {setupPrompts.length > 0 && (
        <Card className="border-amber-300 bg-amber-50/60 p-4 text-sm">
          <p className="font-semibold text-amber-950">Delivery set-up needs attention</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-amber-950/90">
            {setupPrompts.map((p, i) => (
              <li key={i}>{p.text}</li>
            ))}
          </ul>
        </Card>
      )}

      {laAmends && (
        <PlanAmendmentEditor
          pupilId={id}
          provisions={provisions.filter((p) => !p.isSchoolOnly).map((p) => ({ itemRef: p.itemRef, wording: p.wordingAsIssued, frequency: p.frequencyText, provider: p.providedByText }))}
          outcomes={outcomeRows.map((o) => ({ itemRef: o.itemRef, wording: o.wording }))}
        />
      )}

      <ProvisionSetup
        pupilId={id}
        canEdit={isSenco}
        items={provisions.map((p) => ({
          id: p.id,
          itemRef: p.itemRef,
          wording: p.wordingAsIssued,
          frequencyText: p.frequencyText,
          providedByText: p.providedByText,
          isSchoolOnly: p.isSchoolOnly,
          assigneeUserId: isStaff ? p.assigneeUserId : null,
          schedule: (p.scheduleJson as SetupItem["schedule"]) ?? null,
          asNeeded: p.recordingFrequency === "as_needed",
          differs: family ? null : scheduleDiffersFromPlan(p),
          markers: markersFor(p.itemRef),
        }))}
      />

      <OutcomeMeasures
        canEdit={isSenco}
        canRate={canRate}
        approvesOwn={isSenco}
        outcomes={outcomeRows.map((o) => ({
          id: o.id,
          itemRef: o.itemRef,
          wording: o.wording,
          baseline: o.baseline,
          target: o.target,
          measureMethod: o.measureMethod,
          evidenceRequired: o.evidenceRequired,
          reviewDate: o.reviewDate?.toISOString() ?? null,
          markers: markersFor(o.itemRef),
          ratings: ratingsFor(o.id),
        }))}
      />

      <OutcomeProgressPanel pupilId={id} />
      {((["SENCO", "HEADTEACHER"].includes(user.role) && user.organisationId === pupil.tenantId) || ["LA_USER", "LA_ADMIN", "SOCIAL_WORKER"].includes(user.role)) && <SpecificityPanel pupilId={id} />}

      {isStaff && (
        <GapsAndActions
          pupilId={id}
          gaps={gapList.map((g) => ({ id: g.id, startsAt: g.startsAt.toISOString(), provisionRef: g.provisionItem.itemRef, provisionItemId: g.provisionItemId, madeUpOn: madeUpOn.get(g.id)?.toISOString() ?? null }))}
        />
      )}

      <EvidenceTimeline
        pupilId={id}
        provisions={provisions.map((p) => ({ id: p.id, itemRef: p.itemRef }))}
        canObserve={isStaff}
        isFamily={isParentPool(user.role)}
        currentUserId={user.id}
        canWithdrawAny={user.role === "SENCO" && user.organisationId === pupil.tenantId}
        outcomes={outcomeOptions}
      />

      <ConcernsPanel
        pupilId={id}
        types={CONCERN_TYPES.filter((t) => mayRaise(user.role, t)).map((t) => ({ value: t, label: CONCERN_LABELS[t] }))}
        canHandle={
          ["LA_USER", "LA_ADMIN"].includes(user.role) ||
          (["SENCO", "HEADTEACHER", "DPO"].includes(user.role) && user.organisationId === pupil.tenantId)
        }
        canEscalate={["SENCO", "HEADTEACHER", "DPO", "SCHOOL_ADMIN"].includes(user.role) && user.organisationId === pupil.tenantId}
        targets={[
          ...provisions.filter((p) => !p.isSchoolOnly).map((p) => ({ type: "ProvisionItem" as const, id: p.id, label: `provision ${p.itemRef}` })),
          ...outcomeRows.map((o) => ({ type: "Outcome" as const, id: o.id, label: `outcome ${o.itemRef}` })),
        ]}
      />

      <PupilVoicePanel pupilId={id} canAdd={user.role === "PUPIL" || (isStaff && user.organisationId === pupil.tenantId)} isPupil={user.role === "PUPIL"} outcomes={outcomeOptions} />
      {user.role !== "PUPIL" && <MediaPanel pupilId={id} canUpload={isStaff && user.organisationId === pupil.tenantId} links={planLinkOptions} />}

      <ReviewsPanel
        pupilId={id}
        contributorOptions={contributorOptions}
        planItems={{
          yearGroup: pupil.yearGroup,
          outcomes: outcomeRows.map((o) => ({ ref: o.itemRef, wording: o.wording })),
          provision: provisions.filter((p) => !p.isSchoolOnly).map((p) => ({ ref: p.itemRef, wording: p.wordingAsIssued })),
        }}
      />
      {user.role !== "PUPIL" && <EarlyReviewPanel pupilId={id} />}
      {!isParentPool(user.role) && <SafeguardingRecordsPanel pupilId={id} />}
      {((["SENCO", "HEADTEACHER", "DPO"].includes(user.role) && user.organisationId === pupil.tenantId) || ["LA_USER", "LA_ADMIN"].includes(user.role)) && <AsAtPanel pupilId={id} />}
      {["LA_USER", "LA_ADMIN"].includes(user.role) && <TribunalBundlePanel pupilId={id} />}
      {["SENCO", "HEADTEACHER"].includes(user.role) && user.organisationId === pupil.tenantId && <FullRecordGrants pupilId={id} />}
      {["HEALTH_PROFESSIONAL", "SOCIAL_WORKER", "EXTERNAL_PROFESSIONAL"].includes(user.role) && <ProviderNotes pupilId={id} />}
      {(isParentPool(user.role) || (["SENCO", "HEADTEACHER"].includes(user.role) && user.organisationId === pupil.tenantId) || ["LA_USER", "LA_ADMIN"].includes(user.role)) && <CommunicationsLog pupilId={id} />}
      <QuestionnairesPanel pupilId={id} />
      <RequestPanel pupilId={id} isFamily={family} isStaffLead={["SENCO", "HEADTEACHER"].includes(user.role) && user.organisationId === pupil.tenantId} isLa={["LA_USER", "LA_ADMIN"].includes(user.role)} />
      {user.role !== "PUPIL" && (
        <EvidencePanel
          pupilId={id}
          canAdd={user.role === "PARENT" || (isStaff && user.organisationId === pupil.tenantId)}
          isLa={["LA_USER", "LA_ADMIN"].includes(user.role)}
          links={planLinkOptions}
        />
      )}
      <AdvicePanel pupilId={id} />
      {!["LA_USER", "LA_ADMIN"].includes(user.role) && <GraduatedPanel pupilId={id} />}
      {user.role !== "PUPIL" && <AttainmentPanel pupilId={id} />}
      {(user.role === "PARENT" || ["SENCO", "HEADTEACHER"].includes(user.role) && user.organisationId === pupil.tenantId || ["LA_USER", "LA_ADMIN"].includes(user.role)) && <ChronologyPanel pupilId={id} />}
      {(["SENCO", "HEADTEACHER"].includes(user.role) && user.organisationId === pupil.tenantId || ["LA_USER", "LA_ADMIN"].includes(user.role)) && <CaseLinksPanel pupilId={id} />}
      <ProposalsPanel pupilId={id} />
      {(["DPO", "SENCO", "HEADTEACHER"].includes(user.role) && user.organisationId === pupil.tenantId || ["LA_USER", "LA_ADMIN"].includes(user.role)) && <LegalHoldPanel pupilId={id} />}

      {showActions && (
        <PupilActions
          pupilId={id}
          pendingPlan={
            plan?.status === "AWAITING_ACTIVATION"
              ? {
                  id: plan.id,
                  versionNumber: plan.versionNumber,
                  extracted: (plan.extractedJson as ExtractedPlan | null) ?? null,
                }
              : null
          }
          role={user.role}
        />
      )}
    </div>
  );
}
