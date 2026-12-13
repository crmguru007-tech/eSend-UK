import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isParentPool } from "@/lib/rbac";
import { Card } from "@/components/ui/primitives";
import { guidesFor } from "@/lib/help-guides";

export default async function HelpPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const mine = guidesFor(user.role, isParentPool(user.role));
  return (
    <div className="rise-in mx-auto max-w-3xl space-y-4">
      <div>
        <p className="text-sm font-medium text-[var(--accent)]">Help</p>
        <h1 className="font-display text-2xl font-semibold">How to</h1>
        <p className="mt-1 text-sm text-[var(--ink-muted)]">Short guides for what you do most. Your school or council can help with anything else.</p>
      </div>
      {mine.map((g) => (
        <Card key={g.title} className="space-y-2 p-4 text-sm">
          <h2 className="font-display text-lg font-semibold">{g.title}</h2>
          <ol className="list-decimal space-y-1 pl-5">
            {g.steps.map((s) => <li key={s}>{s}</li>)}
          </ol>
        </Card>
      ))}
      <p className="text-sm"><a className="underline" href="/accessibility">Accessibility</a> · <a className="underline" href="/privacy">How we use information</a></p>
    </div>
  );
}
