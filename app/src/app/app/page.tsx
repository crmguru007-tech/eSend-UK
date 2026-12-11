import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { homeForRole } from "@/lib/nav";
import { canManagePupils, isParentPool } from "@/lib/rbac";
import { blockedPupilIds, dualPupilIds, listableTenantIds, listsWholeSchool } from "@/lib/authz";
import { displayName } from "@/lib/pupils";
import { PupilListMeta } from "@/components/pupils/PupilIdentity";
import { TenantAdmin } from "@/components/admin/TenantAdmin";
import { CouncilModes } from "@/components/admin/CouncilModes";
import { LaDirectory } from "@/components/admin/Directories";
import { Badge, Card, EmptyState, Stat } from "@/components/ui/primitives";

export default async function AppHome() {
  const user = await getSessionUser();
  if (!user) redirect("/login");

  if (isParentPool(user.role)) redirect(homeForRole(user.role));

  if (user.role === "SYSTEM_ADMIN") {
    return (
      <div className="rise-in mx-auto max-w-3xl space-y-4">
        <h1 className="font-display text-3xl font-semibold tracking-tight">System administration</h1>
        <Card className="p-5 text-sm text-[var(--ink-muted)]">
          Platform operators do not access pupil PHI from this console. Use tenant provisioning and
          support tools only. Pupil records stay in school / LA workspaces.
        </Card>
        <TenantAdmin />
        <CouncilModes />
        <LaDirectory />
      </div>
    );
  }

  // Only pupils at the caller's own school (or, for LA users, schools in their LA). Never "all".
  const tenantIds = await listableTenantIds(user);
  const tenantFilter = { tenantId: { in: tenantIds }, status: "ACTIVE" as const };

  let pupils;
  if (!listsWholeSchool(user.role)) {
    const assigns = await prisma.pupilAssignment.findMany({
      where: { userId: user.id, active: true, pupil: { status: "ACTIVE" } },
      include: { pupil: true },
      take: 100,
    });
    const blocked = new Set(await blockedPupilIds(user.id));
    pupils = assigns.map((a) => a.pupil).filter((p) => !blocked.has(p.id)).sort((a, b) => a.legalName.localeCompare(b.legalName));
  } else {
    const blocked = await blockedPupilIds(user.id);
    const dualIds = (await dualPupilIds(user)).filter((id) => !blocked.includes(id));
    pupils = [
      ...(await prisma.pupil.findMany({
        where: { ...tenantFilter, id: { notIn: blocked } },
        take: 200,
        orderBy: { legalName: "asc" },
      })),
      ...(dualIds.length ? await prisma.pupil.findMany({ where: { id: { in: dualIds }, status: "ACTIVE" } }) : []),
    ];
  }

  const showApprovalStat = user.role === "SENCO" || user.role === "HEADTEACHER";
  const canAdd = canManagePupils(user.role);
  const [pendingApprovals, gapsToday, ehcpCount] = await Promise.all([
    showApprovalStat
      ? prisma.deliveryRecord.count({
          where: { approvalStatus: "SUBMITTED", tenantId: { in: tenantIds } },
        })
      : Promise.resolve(0),
    prisma.expectedSession.count({
      where: {
        status: "NO_RECORD",
        endsAt: { lt: new Date() },
        tenantId: { in: tenantIds },
      },
    }),
    prisma.pupil.count({
      where: {
        ...tenantFilter,
        senStatus: "EHCP",
      },
    }),
  ]);

  return (
    <div className="rise-in mx-auto max-w-6xl space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-[var(--accent)]">Workspace</p>
          <h1 className="font-display text-3xl font-semibold tracking-tight text-[var(--ink)]">Pupils</h1>
          <p className="mt-1 text-sm text-[var(--ink-muted)]">
            {user.name} · {user.role.replaceAll("_", " ")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canAdd && (
            <>
              <Link
                href="/app/pupils/new"
                className="inline-flex h-10 items-center rounded-xl bg-[var(--accent)] px-4 text-sm font-medium text-white shadow-soft hover:bg-[var(--accent-strong)]"
              >
                Add pupil
              </Link>
              <Link
                href="/app/pupils/import"
                className="inline-flex h-10 items-center rounded-xl border border-[var(--line)] bg-white px-4 text-sm font-medium shadow-soft"
              >
                Import Excel
              </Link>
            </>
          )}
          {["SENCO", "TA", "TEACHER"].includes(user.role) && (
            <Link
              href="/app/my-day"
              className="inline-flex h-10 items-center rounded-xl border border-[var(--line)] bg-white px-4 text-sm font-medium shadow-soft"
            >
              My Day
            </Link>
          )}
          {showApprovalStat && (
            <Link
              href="/app/approvals"
              className="inline-flex h-10 items-center rounded-xl border border-[var(--line)] bg-white px-4 text-sm font-medium shadow-soft"
            >
              Approvals
            </Link>
          )}
        </div>
      </div>

      <div className={`grid gap-4 ${showApprovalStat ? "sm:grid-cols-4" : "sm:grid-cols-3"}`}>
        <Stat
          label="Active pupils"
          value={pupils.length}
          hint={user.role === "TA" || user.role === "TEACHER" ? "Assigned to you" : "In your organisation"}
        />
        <Stat label="With EHCP flag" value={ehcpCount} hint="senStatus = EHCP" />
        {showApprovalStat && (
          <Stat label="Awaiting approval" value={pendingApprovals} tone={pendingApprovals ? "danger" : "ok"} />
        )}
        <Stat label="No-record gaps" value={gapsToday} tone={gapsToday ? "danger" : "ok"} hint="Past expected sessions" />
      </div>

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-[var(--line)] px-5 py-4">
          <div>
            <h2 className="font-display text-lg font-semibold">Pupil register</h2>
            <p className="text-sm text-[var(--ink-muted)]">
              {user.role === "TA" || user.role === "TEACHER"
                ? "Only pupils assigned to you"
                : "Identity, year group, UPN and SEN status shown for each child"}
            </p>
          </div>
          <Badge tone="info">{pupils.length} shown</Badge>
        </div>
        {pupils.length ? (
          <ul className="divide-y divide-[var(--line)]">
            {pupils.map((p) => (
              <li key={p.id}>
                <Link
                  href={`/app/pupils/${p.id}`}
                  className="flex items-center justify-between gap-3 px-5 py-4 transition hover:bg-[var(--surface-2)]"
                >
                  <div>
                    <p className="font-medium text-[var(--ink)]">{displayName(p)}</p>
                    <PupilListMeta pupil={p} />
                  </div>
                  <span className="text-sm font-medium text-[var(--accent)]">Open →</span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <div className="p-5">
            <EmptyState
              title="No pupils yet"
              body={canAdd ? "Add a pupil or import an Excel roster to get started." : "Ask SENCo to add pupils and assign you."}
            />
          </div>
        )}
      </Card>
    </div>
  );
}
