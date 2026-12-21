/** W14: short how-to guides per role, shown on the Help page and, the first time, as a step-by-step tour. */
export type Guide = { title: string; steps: string[]; roles: string[] | "all" | "family" };

/** W14 (part): short guides for the jobs people do most, shown for the person's role. */
export const GUIDES: Guide[] = [
  { title: "Activate a child's plan", roles: ["SENCO", "SCHOOL_ADMIN", "HEADTEACHER"], steps: ["Open the child and choose Import plan. Upload the issued plan (Word or PDF).", "Check each section, outcome and provision line eSEND found, and correct any mistakes.", "Set who delivers each provision line and when (Set-up, then Provision).", "Choose Activate. Sections B, F and I are legally binding, and eSEND keeps the original file."] },
  { title: "Record a session", roles: ["TA", "TEACHER", "SENCO", "HEALTH_PROFESSIONAL", "SOCIAL_WORKER", "EXTERNAL_PROFESSIONAL", "OTHER_PROVIDER"], steps: ["Open My day. Each session you are expected to deliver is listed.", "Choose Delivered, Partly, Missed or Cancelled, and add a short note if it helps. Your notes are seen only by you and the SENCo.", "If the child was absent, choose Missed and the reason Pupil absent: it counts as delivered. You may make it up later, but do not have to.", "If something worrying happens, raise a safeguarding concern from the child's page straight away."] },
  { title: "Prepare an annual review", roles: ["SENCO", "HEADTEACHER"], steps: ["Open the child and add a review with the meeting date.", "Pre-fill the invitations: everyone the law requires is added. Send them at least two weeks before.", "Ask for contributions; advisers are told six weeks ahead.", "Freeze and circulate the pack two weeks before, hold the meeting, record it, and send the report within two weeks."] },
  { title: "Raise a safeguarding concern", roles: "all", steps: ["If a child is in immediate danger, call 999.", "Open the child and choose Raise a safeguarding concern.", "Write what you saw or heard, when, and who was involved. Tick the box if it is about an adult who works with children.", "It goes only to the safeguarding lead and the headteacher. Nothing leaves the school unless they send it. You will not see their reply unless they share it."] },
  { title: "See and update what you share", roles: "family", steps: ["Open your child's page to see the plan, sessions and progress the school has shared.", "Under Who can see this record you can see who has access and who has looked.", "Under Alerts you choose how we contact you, your language and quiet hours.", "Under Your data you can make a complaint about how information is used."] },
  { title: "Council: decide and amend", roles: ["LA_USER", "LA_ADMIN"], steps: ["Requests, reviews waiting for a decision and plans to amend are listed on your home page.", "Serve proposed amendments: the family has at least 15 days to reply, and the amended plan is due within 8 weeks.", "Every due date has a Why this date? link to the law behind it.", "The LA admin sets term dates, the LADO and Virtual School contacts, and the area's designated officers."] },
  { title: "Data protection tasks", roles: ["DPO", "HEADTEACHER"], steps: ["Subject access requests are due within one month; the pack is redacted before release.", "A whole-school export needs a second person's approval.", "Complaints from families are acknowledged within 30 days.", "The records of processing register and retention policies are on the Data protection page."] },
];


export function guidesFor(role: string, family: boolean) {
  return GUIDES.filter((g) => g.roles === "all" || (g.roles === "family" ? family : g.roles.includes(role)));
}

/** The tour: the person's first guide for their own job (not the safeguarding one everyone sees), then where help lives. */
export function tourFor(role: string, family: boolean) {
  const mine = guidesFor(role, family);
  const main = mine.find((g) => g.roles !== "all") ?? mine[0];
  if (!main) return [];
  return [
    { title: "Welcome to eSEND", text: "A quick tour of what you will do most. It takes under a minute, and you can see it again from Help." },
    ...main.steps.map((s, i) => ({ title: `${main.title}: step ${i + 1} of ${main.steps.length}`, text: s })),
    { title: "If you are worried about a child", text: "Open the child and choose Raise a safeguarding concern. If a child is in immediate danger, call 999." },
    { title: "Help is always here", text: "Choose Help in the menu for all the guides for your role." },
  ];
}
