/**
 * Q21: privacy notices written for each audience (UK GDPR Articles 12 to 14: concise, transparent,
 * intelligible, in clear and plain language, particularly for a child). DRAFT wording for the school's
 * DPO to check and add its own details (name, contact, retention schedule) before use.
 */
export type Notice = { audience: string; title: string; paragraphs: string[] };
export type Purpose = { purpose: string; basis: string; optional: boolean };

export const PURPOSES: Purpose[] = [
  { purpose: "Recording and delivering the support in the EHC plan", basis: "The law says schools and councils must do this (UK GDPR Article 6(1)(c) and (e); Children and Families Act 2014)", optional: false },
  { purpose: "Annual reviews and plan changes", basis: "Legal duty (SEND Regulations 2014)", optional: false },
  { purpose: "Health and wellbeing information in the plan", basis: "Substantial public interest for statutory purposes (Article 9(2)(g); Data Protection Act 2018, Schedule 1, paragraph 6)", optional: false },
  { purpose: "Keeping children safe", basis: "Safeguarding (Data Protection Act 2018, Schedule 1, paragraph 18)", optional: false },
  { purpose: "Photos and samples of work", basis: "Your consent (Article 6(1)(a)). You can withdraw it at any time", optional: true },
  { purpose: "Optional details such as a preferred name, home language or what helps", basis: "Public task; you can leave these out", optional: true },
];

export const NOTICES: Notice[] = [
  {
    audience: "parents",
    title: "For parents and carers",
    paragraphs: [
      "Your child's school uses eSEND to keep the Education, Health and Care (EHC) plan and to record the support your child gets. The school is in charge of this information (the 'controller'). eSEND looks after it for the school.",
      "We keep: your child's name, date of birth and school details; the plan; what support was given and when; notes about progress; reviews; and anything you or professionals add. Some of this is about health, which the law protects more strongly.",
      "We use it because the law says the school and the council must make sure your child gets the support in the plan and review it every year. We only ask for your consent for photos and samples of work, and you can say no or change your mind.",
      "Who can see it: staff who work with your child, school leaders, the council's SEN team, and professionals named in the plan. You can see the full list on your child's page, and who has looked at the record. You can ask for a change.",
      "Your rights: you can ask for a copy of the information, ask for mistakes to be corrected, and object or complain. Ask the school's data protection officer. You can complain to the school first, and you will hear back within 30 days. You can also complain to the Information Commissioner's Office (ico.org.uk, 0303 123 1113).",
      "How long we keep it: as set in the school's retention schedule, usually long after your child leaves, because SEN records may be needed later.",
    ],
  },
  {
    audience: "young-people",
    title: "For young people (16 and over)",
    paragraphs: [
      "From the end of the school year you turn 16, many decisions about your EHC plan are yours. This includes who sees your information, unless you need help to decide.",
      "Your school keeps your plan and notes about the support you get in eSEND. Only people who help you, your school leaders and the council's SEN team can see it. You can see the list and who has looked.",
      "You can ask for a copy of what is kept about you, ask for mistakes to be fixed, and complain. Talk to the school's data protection officer, or contact the ICO at ico.org.uk.",
    ],
  },
  {
    audience: "children",
    title: "For children",
    paragraphs: [
      "Your school writes down the help you get, so the right people know how to help you.",
      "Only grown-ups who help you can see it. Your family can see it too.",
      "If you are worried about what is written, tell a grown-up you trust. You can ask to see it.",
    ],
  },
  {
    audience: "professionals",
    title: "For staff and professionals",
    paragraphs: [
      "eSEND records your name, role, organisation, sign-ins and what you view or change, so the school can show who did what and keep records secure (UK GDPR Article 32).",
      "Only open records you need for your work. Every view is logged and may be shown to the child's family by organisation and role, without your name.",
      "Do not share exports further without consent or a lawful reason (SEND Regulations 2014, regulation 17).",
    ],
  },
];
