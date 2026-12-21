import Link from "next/link";
import { redirect } from "next/navigation";
import { addWeeks } from "date-fns";
import { getSessionUser } from "@/lib/auth";
import { blockedPupilIds, listableTenantIds } from "@/lib/authz";
import { homeForRole, REVIEW_TRACKER_ROLES } from "@/lib/nav";
import { reviewTracker, STAGE_LABELS, TRACKER_WEEKS_AHEAD, type TrackerRow } from "@/lib/review-cycle";
import { AccessDenied } from "@/components/ui/AccessDenied";
import { Badge, Card, Stat } from "@/components/ui/primitives";

const day = (d: Date | null) => (d ? d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "not set");

/** O1: every plan's next review date, and where each review has got to. */
export default async function ReviewTrackerPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!REVIEW_TRACKER_ROLES.includes(user.role)) {
    return <AccessDenied homeHref={homeForRole(user.role)} message="The review tracker is for school leaders and the local authority." />;
  }
  const now = new Date();
  const rows = await reviewTracker(await listableTenantIds(user), now, await blockedPupilIds(user.id));
  const horizon = addWeeks(now, TRACKER_WEEKS_AHEAD);
  const due = rows.filter((r) => (r.stage === "NOT_SET_UP" || r.stage === "DECIDED" || r.stage === "PREPARING" || r.stage === "CIRCULATED") && r.dueBy && r.dueBy <= horizon);
  const held = rows.filter((r) => r.stage === "HELD");
  const reported = rows.filter((r) => r.stage === "REPORTED");
  const decided = rows.filter((r) => r.stage === "DECIDED" && !due.includes(r));
  const isLa = user.role === "LA_USER" || user.role === "LA_ADMIN";
  return (
    <div className="rise-in mx-auto max-w-5xl space-y-6">
      <div>
        <p className="text-sm font-medium text-[var(--accent)]">Annual reviews</p>
        <h1 className="font-display text-2xl font-semibold">Review tracker</h1>
        <p className="mt-1 text-sm text-[var(--ink-muted)]">
          Each review is due 12 months after the plan was first issued, then 12 months after the last review meeting (more often for children under 5, as set in Settings). Dates here are for planning; they are not findings.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <Stat label={`Due in the next ${TRACKER_WEEKS_AHEAD} weeks`} value={due.length} tone={due.some((r) => r.flags.length) ? "danger" : "default"} />
        <Stat label="Held, report to send" value={held.length} tone={held.some((r) => r.flags.length) ? "danger" : "default"} />
        <Stat label="Waiting for LA decision" value={reported.length} tone={reported.some((r) => r.flags.length) ? "danger" : "default"} />
        <Stat label="Decided" value={decided.length} tone="ok" />
      </div>
      <Section title={`Due in the next ${TRACKER_WEEKS_AHEAD} weeks`} rows={due} empty="No reviews due in this period." isLa={isLa} />
      <Section title="Meeting held: report to send" rows={held} empty="No reports waiting to be sent." isLa={isLa} />
      <Section title="Report sent: waiting for the LA's decision" rows={reported} empty="Nothing waiting for a decision." isLa={isLa} />
      <Section title="Decided" rows={decided} empty="No decided reviews yet." isLa={isLa} />
    </div>
  );
}

function Section({ title, rows, empty, isLa }: { title: string; rows: TrackerRow[]; empty: string; isLa: boolean }) {
  return (
    <section>
      <h2 className="mb-2 font-display text-lg font-semibold">{title}</h2>
      {rows.length ? (
        <ul className="space-y-2">
          {rows.map((r) => (
            <li key={r.pupilId}>
              <Link href={`/app/pupils/${r.pupilId}`}>
                <Card className="flex flex-wrap items-center gap-x-3 gap-y-1 p-3 text-sm hover:border-[var(--accent)]">
                  <strong>{r.pupilName}</strong>
                  <span className="text-[var(--ink-muted)]">{r.yearGroup ?? "Year unset"}</span>
                  <span>Review due by {day(r.dueBy)}</span>
                  {r.meetingDate && r.stage !== "DECIDED" && <span>· meeting {day(r.meetingDate)}</span>}
                  {r.reportDue && <span>· report due {day(r.reportDue)}</span>}
                  {r.decisionDue && <span>· {isLa ? "decision due" : "LA decision expected"} {day(r.decisionDue)}</span>}
                  <Badge tone={r.stage === "DECIDED" ? "ok" : r.stage === "NOT_SET_UP" ? "neutral" : "info"}>
                    {r.stage === "NOT_SET_UP" ? "No review set up" : STAGE_LABELS[r.stage]}
                    {r.decision ? `: ${r.decision.toLowerCase()}` : ""}
                  </Badge>
                  {r.flags.map((f) => (
                    <Badge key={f} tone="warn">
                      {f}
                    </Badge>
                  ))}
                </Card>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <Card className="p-3 text-sm text-[var(--ink-muted)]">{empty}</Card>
      )}
    </section>
  );
}
