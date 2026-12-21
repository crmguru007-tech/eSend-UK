import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { blockedPupilIds } from "@/lib/authz";
import { homeForRole, OVERSIGHT_ROLES } from "@/lib/nav";
import { GAP_ESCALATION_DAYS, HEAD_ESCALATION_DAYS, schoolOversight } from "@/lib/oversight";
import { prisma } from "@/lib/db";
import { ActedOn } from "./ui";
import { provisionNeedingStaff } from "@/lib/accountability";
import { AccessDenied } from "@/components/ui/AccessDenied";
import { Badge, Card, Stat } from "@/components/ui/primitives";

export default async function OversightPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const me = await prisma.user.findUnique({ where: { id: user.id }, select: { sltSendLead: true } });
  const sltSendLead = me?.sltSendLead === true;
  if ((!OVERSIGHT_ROLES.includes(user.role) && !sltSendLead) || !user.organisationId) {
    return <AccessDenied homeHref={homeForRole(user.role)} message="Escalations are for the SENCo, the SLT lead for SEND and the headteacher." />;
  }
  const blocked = await blockedPupilIds(user.id);
  const schoolHasSltLead = Boolean(await prisma.user.findFirst({ where: { organisationId: user.organisationId, sltSendLead: true, accessRevokedAt: null } }));
  const { escalatedActions, persistentGaps, overdueConcerns } = await schoolOversight(user.organisationId, new Date(), blocked, { role: user.role, sltSendLead, schoolHasSltLead });
  // N3 and N7: provision on a plan in force that no one is delivering.
  const needStaff = (await provisionNeedingStaff(user.organisationId)).filter((p) => !blocked.includes(p.pupilId));
  const day = (d: Date | null) => (d ? d.toLocaleDateString("en-GB", { day: "numeric", month: "short" }) : "");
  return (
    <div className="rise-in mx-auto max-w-4xl space-y-6">
      <div>
        <p className="text-sm font-medium text-[var(--accent)]">Oversight</p>
        <h1 className="font-display text-2xl font-semibold">Escalations</h1>
        <p className="mt-1 text-sm text-[var(--ink-muted)]">
          Actions that are overdue or were escalated, sessions unrecorded for more than {GAP_ESCALATION_DAYS} days, and concerns past their response date.
        </p>
        <p className="mt-1 text-sm text-[var(--ink-muted)]">
          Escalated actions go to the SENCo and the SLT lead for SEND. If the SLT lead has not acted on one within {HEAD_ESCALATION_DAYS} days, it goes on to the headteacher.
          {!schoolHasSltLead && " No SLT lead for SEND is named yet, so the headteacher sees every escalation: name one on the Staff page."}
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label="Escalated actions" value={escalatedActions.length} tone={escalatedActions.length ? "danger" : "ok"} />
        <Stat label="Pupils with old gaps" value={persistentGaps.length} tone={persistentGaps.length ? "danger" : "ok"} />
        <Stat label="Overdue concerns" value={overdueConcerns.length} tone={overdueConcerns.length ? "danger" : "ok"} />
        <Stat label="Provision with no one delivering it" value={needStaff.length} tone={needStaff.length ? "danger" : "ok"} />
      </div>
      <Section title="Actions">
        {escalatedActions.map((a) => (
          <Row key={a.id} href={`/app/pupils/${a.pupilId}`}>
            <strong>{a.pupilName}</strong> · {a.title} · due {day(a.dueDate)}{" "}
            {a.escalated ? <Badge tone="danger">escalated</Badge> : <Badge tone="warn">{a.daysOverdue} days overdue</Badge>}{" "}
            {a.stage === "HEAD" ? <Badge tone="danger">with the headteacher</Badge> : <Badge tone="info">with the SENCo and SLT lead</Badge>}{" "}
            {a.sltActedAt ? <Badge tone="ok">SLT lead acted {day(a.sltActedAt)}</Badge> : (sltSendLead || user.role === "HEADTEACHER") && <ActedOn id={a.id} />}
          </Row>
        ))}
      </Section>
      <Section title="Unrecorded sessions">
        {persistentGaps.map((g) => (
          <Row key={g.pupilId} href={`/app/pupils/${g.pupilId}`}>
            <strong>{g.pupilName}</strong> · {g.count} session(s) with no record, oldest {day(g.oldest)}
          </Row>
        ))}
      </Section>
      <Section title="Provision with no one delivering it">
        {needStaff.map((p) => (
          <Row key={p.id} href={`/app/pupils/${p.pupilId}`}>
            <strong>{p.pupil}</strong> · {p.itemRef} · {p.why}
            {p.area !== "EDUCATION" && <> · {p.area === "HEALTH" ? "health provision: tell the health lead" : "social care provision: tell the social care lead"}</>}
          </Row>
        ))}
      </Section>
      <Section title="Concerns">
        {overdueConcerns.map((c) => (
          <Row key={c.id} href={`/app/pupils/${c.pupilId}`}>
            <strong>{c.pupilName}</strong> · {c.type.replace(/_/g, " ").toLowerCase()} · {c.status.toLowerCase()}
            {c.respondDueAt && <> · response was due {day(c.respondDueAt)}</>} {c.escalated && <Badge tone="danger">escalated</Badge>}
          </Row>
        ))}
      </Section>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode[] }) {
  return (
    <section>
      <h2 className="mb-2 font-display text-lg font-semibold">{title}</h2>
      <ul className="space-y-2">{children.length ? children : <Card className="p-3 text-sm text-[var(--ink-muted)]">Nothing needs stepping in.</Card>}</ul>
    </section>
  );
}

function Row({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <li>
      <Link href={href}>
        <Card className="p-3 text-sm hover:border-[var(--accent)]">{children}</Card>
      </Link>
    </li>
  );
}
