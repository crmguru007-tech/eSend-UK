import { Badge, Card } from "@/components/ui/primitives";
import { reasonLabel } from "@/lib/delivery-reasons";

type Row = { id: string; startsAt: Date; provisionRef: string; status: string; reason: string | null; supportedBy: string[]; plannedWith: string | null };

/** 360 feedback (video 1): this week's timetable for the pupil, with who supported them in each session. */
export function WeekTimetable({ rows }: { rows: Row[] }) {
  if (!rows.length) return null;
  const when = (d: Date) => d.toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <Card className="space-y-2 p-4 text-sm">
      <h2 className="font-display text-lg font-semibold">This week&apos;s timetable</h2>
      <table className="w-full text-left">
        <caption className="sr-only">Sessions this week and who supported the pupil</caption>
        <thead>
          <tr className="text-xs text-[var(--ink-muted)]">
            <th scope="col" className="py-1 pr-2 font-medium">When</th>
            <th scope="col" className="py-1 pr-2 font-medium">Provision</th>
            <th scope="col" className="py-1 pr-2 font-medium">Supported by</th>
            <th scope="col" className="py-1 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-[var(--line)] align-top">
              <td className="py-1 pr-2">{when(r.startsAt)}</td>
              <td className="py-1 pr-2">{r.provisionRef}</td>
              <td className="py-1 pr-2">
                {r.supportedBy.length ? r.supportedBy.join(", ") : <span className="text-[var(--ink-muted)]">{r.plannedWith ? `planned with ${r.plannedWith}` : "no one yet"}</span>}
              </td>
              <td className="py-1">
                {r.status === "NO_RECORD" ? (
                  <Badge tone="neutral">not recorded</Badge>
                ) : r.status === "MISSED" && r.reason === "PUPIL_ABSENT" ? (
                  <Badge tone="info">missed due to absence</Badge>
                ) : (
                  <Badge tone={r.status === "DELIVERED" || r.status === "ALTERED" ? "ok" : "warn"}>
                    {r.status.toLowerCase()}
                    {r.reason ? `: ${reasonLabel(r.reason)}` : ""}
                  </Badge>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
