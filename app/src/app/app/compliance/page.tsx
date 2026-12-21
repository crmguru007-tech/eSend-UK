import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isParentPool } from "@/lib/rbac";
import { DUE_RULES } from "@/lib/due-rules";
import { Card } from "@/components/ui/primitives";

/** S3 (partial) and S5: the statutory timescales eSEND uses, with their source and version. Read only. */
export default async function CompliancePage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (isParentPool(user.role)) redirect("/app");
  return (
    <div className="rise-in mx-auto max-w-4xl space-y-4">
      <div>
        <p className="text-sm font-medium text-[var(--accent)]">Compliance register</p>
        <h1 className="font-display text-2xl font-semibold">Timescales eSEND uses</h1>
        <p className="mt-1 text-sm text-[var(--ink-muted)]">
          Each due date in eSEND comes from one of these rules. Family response windows are minimums and are never shortened. A council sign-off step for changes is planned.
        </p>
      </div>
      <Card className="overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-[var(--line)]">
              <th className="p-2">Step</th>
              <th className="p-2">Rule</th>
              <th className="p-2">Source</th>
              <th className="p-2">In force from</th>
              <th className="p-2">Version</th>
            </tr>
          </thead>
          <tbody>
            {Object.values(DUE_RULES).map((r) => (
              <tr key={r.key} className="border-b border-[var(--line)] align-top">
                <td className="p-2 font-medium">{r.label}</td>
                <td className="p-2">{r.rule}{r.familyMinimum ? " (minimum)" : ""}</td>
                <td className="p-2"><a className="underline" href={r.url} target="_blank" rel="noreferrer">{r.source}</a></td>
                <td className="p-2">{new Date(r.effectiveFrom).toLocaleDateString("en-GB")}</td>
                <td className="p-2">{r.version}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
