import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { isParentPool } from "@/lib/rbac";
import { Card } from "@/components/ui/primitives";

type Guide = { title: string; steps: string[]; roles: string[] | "all" | "family" };

/** W14 (part): short guides for the jobs people do most, shown for the person's role. */
const GUIDES: Guide[] = [
  { title: "Activate a child's plan", roles: ["SENCO", "SCHOOL_ADMIN", "HEADTEACHER"], steps: ["Open the child and choose Import plan. Upload the issued plan (Word or PDF).", "Check each section, outcome and provision line eSEND found, and correct any mistakes.", "Set who delivers each provision line and when (Set-up, then Provision).", "Choose Activate. Sections B, F and I are legally binding, and eSEND keeps the original file."] },
  { title: "Record a session", roles: ["TA", "TEACHER", "SENCO", "HEALTH_PROFESSIONAL", "SOCIAL_WORKER", "EXTERNAL_PROFESSIONAL", "OTHER_PROVIDER"], steps: ["Open My day. Each session you are expected to deliver is listed.", "Choose Delivered, Partly, Missed or Cancelled, and add a short note if it helps.", "A missed session can be made up later: open the child's gaps and choose Log make-up.", "If something worrying happens, raise a safeguarding concern from the child's page straight away."] },
  { title: "Prepare an annual review", roles: ["SENCO", "HEADTEACHER"], steps: ["Open the child and add a review with the meeting date.", "Pre-fill the invitations: everyone the law requires is added. Send them at least two weeks before.", "Ask for contributions; advisers are told six weeks ahead.", "Freeze and circulate the pack two weeks before, hold the meeting, record it, and send the report within two weeks."] },
  { title: "Raise a safeguarding concern", roles: "all", steps: ["If a child is in immediate danger, call 999.", "Open the child and choose Raise a safeguarding concern.", "Write what you saw or heard, when, and who was involved. Tick the box if it is about an adult who works with children.", "It goes only to the safeguarding lead and the council. You will not see their reply unless they share it."] },
  { title: "See and update what you share", roles: "family", steps: ["Open your child's page to see the plan, sessions and progress the school has shared.", "Under Who can see this record you can see who has access and who has looked.", "Under Alerts you choose how we contact you, your language and quiet hours.", "Under Your data you can make a complaint about how information is used."] },
  { title: "Council: decide and amend", roles: ["LA_USER", "LA_ADMIN"], steps: ["Requests, reviews waiting for a decision and plans to amend are listed on your home page.", "Serve proposed amendments: the family has at least 15 days to reply, and the amended plan is due within 8 weeks.", "Every due date has a Why this date? link to the law behind it.", "The LA admin sets term dates, the LADO and Virtual School contacts, and the area's designated officers."] },
  { title: "Data protection tasks", roles: ["DPO", "HEADTEACHER"], steps: ["Subject access requests are due within one month; the pack is redacted before release.", "A whole-school export needs a second person's approval.", "Complaints from families are acknowledged within 30 days.", "The records of processing register and retention policies are on the Data protection page."] },
];

export default async function HelpPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const family = isParentPool(user.role);
  const mine = GUIDES.filter((g) => g.roles === "all" || (g.roles === "family" ? family : g.roles.includes(user.role)));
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
