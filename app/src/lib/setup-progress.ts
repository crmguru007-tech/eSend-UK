import { prisma } from "./db";

export type SetupStep = { key: string; title: string; detail: string; done: boolean; href: string; who: string };

/** M1: where a school is in getting started, worked out from what it has already done. */
export async function setupProgress(tenantId: string): Promise<SetupStep[]> {
  const pupils = await prisma.pupil.findMany({ where: { tenantId, status: "ACTIVE" }, select: { id: true } });
  const pupilIds = pupils.map((p) => p.id);
  const [settings, staff, links, plans, closures, dsl] = await Promise.all([
    prisma.schoolSetting.findUnique({ where: { tenantId } }),
    prisma.user.count({ where: { organisationId: tenantId, role: { in: ["SENCO", "TA", "TEACHER", "SCHOOL_ADMIN", "DPO"] }, accessRevokedAt: null } }),
    prisma.parentPupilLink.findMany({ where: { pupilId: { in: pupilIds } }, select: { pupilId: true } }),
    prisma.ehcpVersion.findMany({ where: { status: "CURRENT", pupilId: { in: pupilIds } }, select: { id: true, pupilId: true } }),
    prisma.calendarException.count({ where: { tenantId } }),
    prisma.user.count({ where: { organisationId: tenantId, designatedSafeguardingLead: true, accessRevokedAt: null } }),
  ]);
  const ids = new Set(pupils.map((p) => p.id));
  const withParent = new Set(links.map((l) => l.pupilId).filter((id) => ids.has(id))).size;
  const withPlan = new Set(plans.map((p) => p.pupilId).filter((id) => ids.has(id))).size;
  const items = plans.length ? await prisma.provisionItem.findMany({ where: { planVersionId: { in: plans.map((p) => p.id) } }, select: { scheduleJson: true, recordingFrequency: true, assigneeUserId: true } }) : [];
  const timetabled = items.filter((i) => (i.scheduleJson || i.recordingFrequency === "as_needed") && i.assigneeUserId).length;
  const of = (n: number, total: number) => `${n} of ${total}`;
  return [
    { key: "settings", title: "Check school settings", detail: settings ? "Settings saved" : "Using the default limits and timescales", done: Boolean(settings), href: "/app/settings", who: "Headteacher" },
    { key: "dsl", title: "Name a safeguarding lead", detail: dsl ? `${dsl} named` : "Staff cannot open pupil records until one is named (Keeping Children Safe in Education)", done: dsl > 0, href: "/app/staff", who: "Headteacher" },
    { key: "staff", title: "Invite staff", detail: `${staff} staff accounts`, done: staff >= 2, href: "/app/staff", who: "Headteacher or school admin" },
    { key: "pupils", title: "Import pupils", detail: `${pupils.length} pupils`, done: pupils.length > 0, href: "/app/pupils/import", who: "SENCo or school admin" },
    { key: "parents", title: "Link parents", detail: `${of(withParent, pupils.length)} pupils have a parent linked`, done: pupils.length > 0 && withParent === pupils.length, href: "/app", who: "SENCo" },
    { key: "plans", title: "Upload each plan", detail: `${of(withPlan, pupils.length)} pupils have a current plan`, done: pupils.length > 0 && withPlan === pupils.length, href: "/app", who: "SENCo" },
    { key: "provision", title: "Timetable and assign provision", detail: `${of(timetabled, items.length)} provision items set up`, done: items.length > 0 && timetabled === items.length, href: "/app/setup#provision", who: "SENCo" },
    { key: "calendar", title: "Add closures and INSET days", detail: `${closures} days added`, done: closures > 0, href: "/app/calendar", who: "SENCo or school admin" },
  ];
}
