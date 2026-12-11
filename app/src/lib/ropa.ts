/**
 * Q18: records of processing activities (UK GDPR Article 30) for a school using eSEND. A starting draft:
 * the DPO checks and adapts it before relying on it. Lawful bases: UK GDPR Article 6 and, for health and
 * other special category data, Article 9(2)(g) with the Data Protection Act 2018 Schedule 1 conditions.
 */
import { CONFIDENTIAL_FOOTER } from "./review-export";
export { CONFIDENTIAL_FOOTER };

export type Activity = { purpose: string; subjects: string; data: string; lawfulBasis: string; specialCategory: string; recipients: string; retention: string; security: string };

export const ACTIVITIES: Activity[] = [
  {
    purpose: "Recording and delivering the special educational provision in a child's EHC plan",
    subjects: "Pupils with EHC plans; parents and carers; staff and providers",
    data: "Identity, plan contents, provision delivered, observations, progress ratings",
    lawfulBasis: "Art 6(1)(c) legal obligation (Children and Families Act 2014 ss42 and 66) and 6(1)(e) public task",
    specialCategory: "Health and SEN data: Art 9(2)(g), DPA 2018 Sch 1 para 6 (statutory purposes)",
    recipients: "The council (local authority); health and social care where the plan names them; the next school on transfer",
    retention: "As set on the retention page (placeholder: date of birth plus 31 years, after the pupil leaves)",
    security: "Encryption in transit and at rest, two-step sign-in for staff, need-to-know roles, audit log of every view and change",
  },
  {
    purpose: "Annual reviews of EHC plans",
    subjects: "Pupils; parents and carers; contributors",
    data: "Review pack, contributions, questionnaires, meeting record, recommendations",
    lawfulBasis: "Art 6(1)(c) (SEND Regulations 2014 regs 18 to 21) and 6(1)(e)",
    specialCategory: "Art 9(2)(g), DPA 2018 Sch 1 para 6",
    recipients: "The council; invited contributors; the family",
    retention: "As for the SEN record",
    security: "As above; exports carry a confidentiality footer and are logged",
  },
  {
    purpose: "Requests for an EHC needs assessment and advice",
    subjects: "Pupils; parents and carers; advisers",
    data: "Request, evidence, advice, council letters and dates",
    lawfulBasis: "Art 6(1)(c) (Children and Families Act 2014 s36; SEND Regulations 2014 regs 3 to 10) and 6(1)(e)",
    specialCategory: "Art 9(2)(g), DPA 2018 Sch 1 para 6",
    recipients: "The council; named advisers",
    retention: "By case outcome (refused, not issued, ceased, appealed) as set on the retention page",
    security: "As above; outside advisers use a one-time link",
  },
  {
    purpose: "Safeguarding concerns raised through eSEND",
    subjects: "Pupils; adults named in a concern",
    data: "Concern text and routing (restricted class S4)",
    lawfulBasis: "Art 6(1)(c) and 6(1)(e) (Children Act 1989 and 2004; Keeping Children Safe in Education)",
    specialCategory: "Art 9(2)(g), DPA 2018 Sch 1 para 18 (safeguarding of children and individuals at risk)",
    recipients: "Designated safeguarding lead; council front door; police where needed",
    retention: "As for the SEN record unless the school's safeguarding policy says longer",
    security: "Visible only to the safeguarding lead; kept out of exports unless they decide, with a reason",
  },
  {
    purpose: "Photos and samples of work",
    subjects: "Pupils",
    data: "Images and documents",
    lawfulBasis: "Art 6(1)(a) consent of the parent (or young person)",
    specialCategory: "None expected",
    recipients: "School staff working with the child; the family",
    retention: "Hidden at once when consent is withdrawn; deleted 30 days later",
    security: "Files virus-checked and checksummed; downloads logged",
  },
  {
    purpose: "Family accounts, notifications and requests",
    subjects: "Parents, carers and young people",
    data: "Name, email, preferences, messages",
    lawfulBasis: "Art 6(1)(e) public task",
    specialCategory: "None",
    recipients: "None outside the school and council",
    retention: "While the child is on roll, then as for the SEN record",
    security: "Email links only, no personal data in messages",
  },
  {
    purpose: "Security, audit and data protection rights (access requests, complaints, breaches)",
    subjects: "All users",
    data: "Sign-ins, views, changes, requests and complaints",
    lawfulBasis: "Art 6(1)(c) (UK GDPR Arts 15, 32, 33; Data (Use and Access) Act 2025 s103)",
    specialCategory: "None",
    recipients: "The ICO where a breach must be reported",
    retention: "Audit log kept with the record it describes",
    security: "Audit log is append-only in the database",
  },
];

const cell = (v: string) => `"${v.replace(/"/g, '""')}"`;

export function ropaCsv(controller: string) {
  const head = ["Controller", "Purpose", "Data subjects", "Personal data", "Lawful basis", "Special category condition", "Recipients", "Retention", "Security measures"];
  const rows = ACTIVITIES.map((a) => [controller, a.purpose, a.subjects, a.data, a.lawfulBasis, a.specialCategory, a.recipients, a.retention, a.security]);
  return [head, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + `\r\n\r\n${cell("DRAFT for the data protection officer to check. Processor: eSEND (hosting and transfers outside the UK: to be confirmed).")}\r\n${cell(CONFIDENTIAL_FOOTER)}\r\n`;
}
