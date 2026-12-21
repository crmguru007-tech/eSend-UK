import { isPrivateStaffNote } from "@/lib/staff-notes";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { parentCanSeeApproval } from "@/lib/permissions";
import { homeForRole } from "@/lib/nav";
import { isParentPool } from "@/lib/rbac";
import { AccessDenied } from "@/components/ui/AccessDenied";
import { displayName } from "@/lib/pupils";
import { PupilListMeta } from "@/components/pupils/PupilIdentity";
import { Badge, Card, EmptyState } from "@/components/ui/primitives";

export default async function ParentPortal() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!isParentPool(user.role)) {
    return (
      <AccessDenied
        homeHref={homeForRole(user.role)}
        message="Family portal is only for parent and pupil accounts."
      />
    );
  }
  const links = await prisma.parentPupilLink.findMany({
    where: { parentUserId: user.id },
    include: { pupil: true },
  });
  const pupilIds = links.map((l) => l.pupilId);
  const deliveries = await prisma.deliveryRecord.findMany({
    where: { pupilId: { in: pupilIds } },
    orderBy: { occurredAt: "desc" },
    take: 30,
  });
  const visible = deliveries.filter((d) => parentCanSeeApproval(d.approvalStatus));

  return (
    <div className="rise-in mx-auto max-w-3xl space-y-6">
      <div>
        <p className="text-sm font-medium text-[var(--accent)]">Family</p>
        <h1 className="font-display text-3xl font-semibold tracking-tight">Family view</h1>
        <p className="mt-1 text-sm text-[var(--ink-muted)]">Approved delivery only. Plan is read-only.</p>
      </div>

      <section className="space-y-3">
        <h2 className="font-display text-lg font-semibold">Linked children</h2>
        {links.length ? (
          <ul className="space-y-2">
            {links.map((l) => (
              <li key={l.id}>
                <Card className="flex items-center justify-between gap-3 p-4 text-sm">
                  <div>
                    <p className="font-medium">{displayName(l.pupil)}</p>
                    <PupilListMeta pupil={l.pupil} />
                  </div>
                  <Link href={`/app/pupils/${l.pupilId}`} className="font-medium text-[var(--accent)]">
                    Open →
                  </Link>
                </Card>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="No linked children" />
        )}
      </section>

      <section className="space-y-3">
        <div className="flex items-center gap-2">
          <h2 className="font-display text-lg font-semibold">Approved records</h2>
          <Badge tone="ok">{visible.length}</Badge>
        </div>
        {visible.length ? (
          <ul className="space-y-2">
            {visible.map((d) => (
              <li key={d.id}>
                <Card className="p-4 text-sm">
                  <p className="font-medium">{d.status}</p>
                  <p className="mt-1 text-[var(--ink-muted)]">
                    {new Date(d.occurredAt).toLocaleDateString("en-GB")}
                    {d.note && !isPrivateStaffNote(d.authorRole) ? ` · ${d.note}` : ""}
                  </p>
                </Card>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="No approved records yet" body="School-approved delivery will show here." />
        )}
      </section>
    </div>
  );
}
