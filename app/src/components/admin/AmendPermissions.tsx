"use client";

import { useCallback, useEffect, useState } from "react";
import { Card } from "@/components/ui/primitives";

type Person = { id: string; name: string; email: string; role: string; planAmendAllowed: boolean; planDecideAllowed: boolean; accessRevokedAt: string | null };

/** J6: the LA admin decides which LA staff may draft and issue plan amendments. */
export function AmendPermissions() {
  const [staff, setStaff] = useState<Person[]>([]);
  const load = useCallback(async () => {
    const r = await fetch("/api/la/amenders");
    if (r.ok) setStaff((await r.json()).staff);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <Card className="space-y-2 p-4 text-sm">
      <h2 className="font-display text-lg font-semibold">Who can amend plans and record decisions</h2>
      <p className="text-[var(--ink-muted)]">
        Amend: prepare and issue plan amendments. Decide: record the LA&apos;s decisions, such as maintain, amend or cease after a review. Schools can never do either. Withdrawing a permission takes effect straight away.
      </p>
      <ul className="space-y-1">
        {staff
          .filter((s) => !s.accessRevokedAt)
          .map((s) => (
            <li key={s.id}>
              <div className="flex flex-wrap items-center gap-3">
                <span className="min-w-48">
                  {s.name} <span className="text-[var(--ink-muted)]">{s.email}</span>
                </span>
                {(["amend", "decide"] as const).map((perm) => (
                  <label key={perm} className="flex items-center gap-1">
                    <input
                      type="checkbox"
                      checked={perm === "amend" ? s.planAmendAllowed : s.planDecideAllowed}
                      onChange={async (e) => {
                        await fetch("/api/la/amenders", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ userId: s.id, allowed: e.target.checked, permission: perm }) });
                        void load();
                      }}
                    />
                    {perm === "amend" ? "Amend" : "Decide"}
                  </label>
                ))}
              </div>
            </li>
          ))}
      </ul>
    </Card>
  );
}
