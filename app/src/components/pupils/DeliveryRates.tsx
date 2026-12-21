import { Card } from "@/components/ui/primitives";

type Rate = { ref: string; expected: number; delivered: number; percent: number | null; text: string; gaps: { label: string; count: number }[]; absence?: { count: number; madeUp: number } };

/** N4: delivered against expected for each provision item, this term so far. Factual figures only. */
export function DeliveryRates({ termLabel, rates, family }: { termLabel: string; rates: Rate[]; family: boolean }) {
  if (!rates.length) return null;
  return (
    <Card className="space-y-2 p-4 text-sm">
      <h2 className="font-display text-lg font-semibold">Sessions delivered against expected</h2>
      <p className="text-xs text-[var(--ink-muted)]">
        {termLabel} so far. Expected sessions come from the timetable for each provision item; school closure days are not counted.
        {family ? " Only sessions the school has confirmed are counted as delivered." : ""} Sessions missed because the child was absent are
        shown as missed due to absence and counted as delivered: the school may deliver them at another time, but does not have to.
      </p>
      <table className="w-full text-left">
        <caption className="sr-only">Sessions delivered against expected for each provision item</caption>
        <thead>
          <tr className="text-xs text-[var(--ink-muted)]">
            <th scope="col" className="py-1 pr-2 font-medium">Provision</th>
            <th scope="col" className="py-1 pr-2 font-medium">Delivered</th>
            <th scope="col" className="py-1 font-medium">Why the others were not</th>
          </tr>
        </thead>
        <tbody>
          {rates.map((r) => (
            <tr key={r.ref} className="border-t border-[var(--line)] align-top">
              <th scope="row" className="py-1 pr-2 font-medium">{r.ref}</th>
              <td className="py-1 pr-2">
                {r.text}
                {r.percent !== null && (
                  <span aria-hidden className="mt-1 block h-1.5 w-24 rounded bg-[var(--line)]">
                    <span className="block h-1.5 rounded bg-[var(--accent)]" style={{ width: `${r.percent}%` }} />
                  </span>
                )}
              </td>
              <td className="py-1 text-[var(--ink-muted)]">
                {r.gaps.length ? r.gaps.map((g) => `${g.label}: ${g.count}`).join("; ") : r.expected ? "All delivered" : ""}
                {r.absence && r.absence.count > 0 && (
                  <span className="block">
                    Missed due to absence: {r.absence.count}
                    {r.absence.madeUp ? ` (${r.absence.madeUp} delivered at another time)` : " (not made up; the school does not have to)"}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
