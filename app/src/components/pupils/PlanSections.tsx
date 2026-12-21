import { BINDING_LABEL, EXTRACTED_NOTE, isBinding } from "@/lib/plan-banner";
const TITLES: Record<string, string> = {
  A: "Views, interests and aspirations",
  B: "Special educational needs",
  C: "Health needs",
  D: "Social care needs",
  E: "Outcomes",
  F: "Special educational provision",
  G: "Health provision",
  H: "Social care provision",
  I: "Placement",
  J: "Personal budget",
  K: "Advice and information",
};

/** The plan's sections as read from the issued document, minus any hidden from this person (A3). */
export function PlanSections({ sections, hidden }: { sections: Record<string, string>; hidden: string[] }) {
  const keys = Object.keys(sections).sort();
  if (!keys.length) return null;
  return (
    <details className="rounded-xl border border-[var(--line)] bg-white/70 p-4 text-sm">
      <summary className="cursor-pointer font-display text-lg font-semibold">Plan sections</summary>
      <p className="mt-1 text-xs text-[var(--ink-muted)]">{EXTRACTED_NOTE}</p>
      <div className="mt-3 space-y-3">
        {keys.map((k) => (
          <section key={k}>
            <h3 className="font-semibold">
              Section {k}
              {TITLES[k] ? `: ${TITLES[k]}` : ""}
              {isBinding(k) && <span className="ml-2 rounded bg-indigo-100 px-1.5 py-0.5 text-xs font-medium text-indigo-900">{BINDING_LABEL}</span>}
            </h3>
            {hidden.includes(k) ? (
              <p className="text-[var(--ink-muted)]">Not shown for your role.</p>
            ) : (
              <p className="whitespace-pre-wrap">{sections[k]}</p>
            )}
          </section>
        ))}
      </div>
      {hidden.length > 0 && <p className="mt-3 text-xs text-[var(--ink-muted)]">Because some sections are hidden for you, the original document cannot be downloaded from your account.</p>}
    </details>
  );
}
