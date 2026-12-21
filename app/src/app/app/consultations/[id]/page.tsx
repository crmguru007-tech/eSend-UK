import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { consultationView } from "@/lib/amendment-proposals";
import { Card } from "@/components/ui/primitives";
import { ConsultationAnswer } from "./ui";

/** P2: a school the family asked for is consulted on proposed changes, without access to the child's record. */
export default async function ConsultationPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const { id } = await params;
  let v;
  try {
    v = await consultationView(user, id);
  } catch {
    return (
      <div className="rise-in mx-auto max-w-3xl">
        <Card className="p-6 text-sm">This consultation is not available to you.</Card>
      </div>
    );
  }
  const day = (d: Date | null) => (d ? d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" }) : "");
  return (
    <div className="rise-in mx-auto max-w-3xl space-y-4">
      <h1 className="font-display text-2xl font-semibold">Consultation on proposed changes to a plan</h1>
      <Card className="space-y-2 p-4 text-sm">
        <p>
          {v.child.name}, born {day(v.child.dateOfBirth)}
          {v.child.yearGroup ? `, ${v.child.yearGroup}` : ""}. The family has asked for your school to be considered. Responses are open until {day(v.responseDueBy)}.
        </p>
        <ul className="space-y-2">
          {v.changes.map((c, i) => (
            <li key={i} className="rounded-md border border-[var(--line)] p-2">
              {c.previousValue && <p>Now: {c.previousValue}</p>}
              {c.newValue && <p>Proposed: {c.newValue}</p>}
              {c.reason && <p className="text-[var(--ink-muted)]">Why: {c.reason}</p>}
            </li>
          ))}
        </ul>
        {v.consultation.responseText ? <p>Your response: {v.consultation.responseText}</p> : v.status === "SERVED" ? <ConsultationAnswer id={v.consultation.id} /> : <p>This consultation has closed.</p>}
      </Card>
    </div>
  );
}
