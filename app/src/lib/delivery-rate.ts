import { prisma } from "./db";

/**
 * N4: for each provision item, how many sessions were expected so far this term and how many were
 * delivered, with the reasons for the rest grouped in plain words. Wording is factual: a percentage,
 * never a finding that a duty was breached.
 *
 * Terms use fixed approximate dates until LA term dates are set (S4): autumn 1 September to 31 December,
 * spring 1 January to 31 March, summer 1 April to 31 August. Closure days (INSET, trips) are not expected.
 */
export type Term = { label: string; start: Date; end: Date };

export function termFor(d: Date): Term {
  const y = d.getFullYear();
  const m = d.getMonth();
  if (m >= 8) return { label: `Autumn term ${y}`, start: new Date(y, 8, 1), end: new Date(y, 11, 31, 23, 59, 59) };
  if (m <= 2) return { label: `Spring term ${y}`, start: new Date(y, 0, 1), end: new Date(y, 2, 31, 23, 59, 59) };
  return { label: `Summer term ${y}`, start: new Date(y, 3, 1), end: new Date(y, 7, 31, 23, 59, 59) };
}

/** Reason groups shown to everyone (story N4). */
export const GAP_GROUPS = {
  CHILD_ABSENT: "Missed due to absence",
  CHILD_UNABLE: "Child unable or refused",
  STAFF_ABSENT: "Staff absent or redeployed",
  EXTERNAL: "External service did not provide it",
  CLOSURE: "School closed",
  PARTIAL: "Partly delivered",
  OTHER_SCHOOL: "Other school reasons",
  NOT_RECORDED: "No record yet",
  NOT_CONFIRMED: "Not yet confirmed by the school",
} as const;
export type GapGroup = keyof typeof GAP_GROUPS;

const REASON_GROUP: Record<string, GapGroup> = {
  PUPIL_ABSENT: "CHILD_ABSENT",
  PUPIL_UNABLE: "CHILD_UNABLE",
  STAFF_ABSENT: "STAFF_ABSENT",
  STAFF_REDEPLOYED: "STAFF_ABSENT",
  EXTERNAL_DID_NOT_ATTEND: "EXTERNAL",
  EXTERNAL_NOT_COMMISSIONED: "EXTERNAL",
  SCHOOL_CLOSED: "CLOSURE",
};

/** Delivered, or delivered in a different way from the schedule. */
const COUNTS_AS_DELIVERED = new Set(["DELIVERED", "ALTERED"]);
const PUBLISHED = new Set(["APPROVED", "AUTO_PUBLISHED"]);

export type ItemRate = {
  provisionItemId: string;
  ref: string;
  expected: number;
  delivered: number;
  /** Whole percentage, or null when nothing was expected yet. */
  percent: number | null;
  /** "34 of 38 sessions (89%)" */
  text: string;
  /** N6: missed sessions later made up (counted once, as delivered). */
  recovered: number;
  /**
   * 360 feedback (videos 4 and 5): sessions missed because the child was absent. They are recorded as
   * "missed due to absence" and counted as delivered, because the absence is not the school's doing and the
   * school has no duty to make them up. `madeUp` says how many the school chose to deliver later anyway.
   */
  absence: { count: number; madeUp: number };
  gaps: { group: GapGroup; label: string; count: number }[];
};

export function rateText(delivered: number, expected: number) {
  if (!expected) return "No sessions expected yet this term";
  return `${delivered} of ${expected} session${expected === 1 ? "" : "s"} (${Math.round((delivered / expected) * 100)}%)`;
}

/** "2 missed through absence (counted as delivered), 1 of them made up later" */
export function absenceText(a: { count: number; madeUp: number }) {
  if (!a.count) return "";
  const made = a.madeUp ? `, ${a.madeUp} of them delivered later` : "";
  return `${a.count} missed through absence (counted as delivered${made})`;
}

/** A session missed because the child was absent: not counted against the school (360 feedback). */
export const isAbsence = (r: { status: string; reason: string | null }) => r.reason === "PUPIL_ABSENT" && r.status === "MISSED";

type Session = { id: string; provisionItemId: string; status: string };
type Record_ = { expectedSessionId: string | null; status: string; reason: string | null; approvalStatus: string; makesUpSessionId?: string | null };

/** Pure calculation, kept apart from the database so the rules are easy to test. */
export function computeRates(items: { id: string; itemRef: string }[], sessions: Session[], records: Record_[], publishedOnly: boolean): ItemRate[] {
  const madeUp = new Map(records.filter((r) => r.makesUpSessionId && r.approvalStatus !== "WITHDRAWN" && r.approvalStatus !== "REJECTED" && COUNTS_AS_DELIVERED.has(r.status)).map((r) => [r.makesUpSessionId!, r]));
  const bySession = new Map(records.filter((r) => r.expectedSessionId && r.approvalStatus !== "WITHDRAWN" && r.approvalStatus !== "REJECTED").map((r) => [r.expectedSessionId!, r]));
  return items.map((item) => {
    const mine = sessions.filter((s) => s.provisionItemId === item.id);
    let delivered = 0;
    let recovered = 0;
    const absence = { count: 0, madeUp: 0 };
    const counts = new Map<GapGroup, number>();
    const add = (g: GapGroup) => counts.set(g, (counts.get(g) ?? 0) + 1);
    for (const s of mine) {
      const r = bySession.get(s.id);
      const makeUp = madeUp.get(s.id);
      const visible = (x: Record_) => !publishedOnly || PUBLISHED.has(x.approvalStatus);
      if (r && visible(r) && isAbsence(r)) {
        // Missed through absence: counted as delivered, and shown as such; a later make-up is noted, not counted twice.
        delivered++;
        absence.count++;
        if (makeUp && visible(makeUp)) absence.madeUp++;
        continue;
      }
      if ((!r || !COUNTS_AS_DELIVERED.has(r.status)) && makeUp && visible(makeUp)) {
        delivered++;
        recovered++;
        continue;
      }
      if (!r) {
        add(publishedOnly ? "NOT_CONFIRMED" : "NOT_RECORDED");
        continue;
      }
      if (publishedOnly && !PUBLISHED.has(r.approvalStatus)) {
        add("NOT_CONFIRMED");
        continue;
      }
      if (COUNTS_AS_DELIVERED.has(r.status)) delivered++;
      else if (r.status === "PARTIAL") add("PARTIAL");
      else add(REASON_GROUP[r.reason ?? ""] ?? "OTHER_SCHOOL");
    }
    const expected = mine.length;
    return {
      provisionItemId: item.id,
      ref: item.itemRef,
      expected,
      delivered,
      percent: expected ? Math.round((delivered / expected) * 100) : null,
      text: rateText(delivered, expected) + (recovered ? `, ${recovered} made up` : "") + (absence.count ? `, including ${absenceText(absence)}` : ""),
      recovered,
      absence,
      gaps: [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([group, count]) => ({ group, label: GAP_GROUPS[group], count })),
    };
  });
}

/**
 * Rates for a pupil's current-plan provision over a period (default: this term so far).
 * Families see delivery only from published records; anything else shows as "not yet confirmed".
 */
export async function deliveryRates(pupilId: string, planVersionId: string | null, opts: { publishedOnly: boolean; now?: Date; from?: Date; to?: Date }) {
  const now = opts.now ?? new Date();
  const term = termFor(now);
  const from = opts.from ?? term.start;
  const to = new Date(Math.min((opts.to ?? term.end).getTime(), now.getTime()));
  if (!planVersionId) return { term, from, to, items: [] as ItemRate[] };
  const items = (await prisma.provisionItem.findMany({ where: { pupilId, planVersionId } })).filter((p) => p.recordingFrequency !== "as_needed");
  if (!items.length) return { term, from, to, items: [] as ItemRate[] };
  const sessions = await prisma.expectedSession.findMany({
    where: { pupilId, provisionItemId: { in: items.map((i) => i.id) }, startsAt: { gte: from }, endsAt: { lte: to }, exceptionLabel: null },
    select: { id: true, provisionItemId: true, status: true },
  });
  const records = sessions.length
    ? await prisma.deliveryRecord.findMany({
        where: { OR: [{ expectedSessionId: { in: sessions.map((s) => s.id) } }, { makesUpSessionId: { in: sessions.map((s) => s.id) } }] },
        select: { expectedSessionId: true, status: true, reason: true, approvalStatus: true, makesUpSessionId: true },
      })
    : [];
  return { term, from, to, items: computeRates(items, sessions, records, opts.publishedOnly) };
}
