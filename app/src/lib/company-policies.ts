/**
 * The public policies page (/policies): what buyers, families and auditors need to see before anyone signs up.
 * Legal and launch checklist v3: section 1 (company details on the website), section 2 (controller or processor,
 * supplier contracts, cookies), section 3 (AI), section 9 (policies page, service description, security lead).
 *
 * Company details come from the environment so each deployment shows the real ones. Anything not yet set shows
 * "To be confirmed" rather than a made-up value. The text is a draft for the solicitor and the DPO to approve.
 */

const TBC = "To be confirmed";
const env = (k: string) => (process.env[k] ?? "").trim() || TBC;

/** The Company, Limited Liability Partnership and Business (Names and Trading Disclosures) Regulations 2015. */
export function companyDetails() {
  return {
    name: env("COMPANY_LEGAL_NAME"),
    number: env("COMPANY_NUMBER"),
    registeredIn: env("COMPANY_REGISTERED_IN"),
    registeredOffice: env("COMPANY_REGISTERED_OFFICE"),
    contactEmail: env("COMPANY_CONTACT_EMAIL"),
    phone: env("COMPANY_PHONE"),
    icoRegistration: env("COMPANY_ICO_REGISTRATION"),
    securityDirector: env("COMPANY_SECURITY_DIRECTOR"),
    dpoContact: env("COMPANY_DPO_CONTACT"),
    supportHours: env("SUPPORT_HOURS"),
  };
}

export const isConfirmed = (v: string) => v !== TBC;

/** Who decides how the information is used, for each use (UK GDPR Articles 4(7), 4(8), 28). */
export const ROLES: { use: string; whoDecides: string; eSend: string }[] = [
  {
    use: "Children's plans, provision, notes, reviews and safeguarding records kept by a school",
    whoDecides: "The school (or its trust)",
    eSend: "Processor: we act only on the school's written instructions",
  },
  {
    use: "Assessment requests, plan decisions, amendments and reviews handled by a council",
    whoDecides: "The council",
    eSend: "Processor",
  },
  {
    use: "Health advice and therapy notes recorded by an NHS or health professional",
    whoDecides: "The school or council that gave the professional access, and the health body for its own records",
    eSend: "Processor",
  },
  {
    use: "Accounts for families invited by a school or council",
    whoDecides: "The school or council that sent the invitation",
    eSend: "Processor. Families cannot sign up to eSEND on their own.",
  },
  {
    use: "Our own business: customer contacts, contracts, invoices, support requests, and the security of our service",
    whoDecides: "eSEND (the company named above)",
    eSend: "Controller",
  },
];

/** Cookies and similar storage (Privacy and Electronic Communications Regulations 2003, regulation 6). */
export const STORAGE: { name: string; kind: string; purpose: string; lasts: string; needed: string }[] = [
  { name: "esend_session", kind: "Cookie", purpose: "Keeps you signed in after you enter your password and code", lasts: "Until you sign out, or 10 hours at most", needed: "Strictly necessary" },
  { name: "esend_secure", kind: "Cookie", purpose: "Lets someone without an account finish the one task a secure link was sent for, after the emailed code", lasts: "30 minutes", needed: "Strictly necessary" },
  { name: "Unsaved text", kind: "Browser session storage", purpose: "Keeps what you are typing if the page reloads", lasts: "Until the tab closes or you sign out, 12 hours at most", needed: "Strictly necessary" },
  { name: "esend-tour-done", kind: "Browser local storage", purpose: "Remembers that you have seen the first-use tour, so it is not shown again. It holds nothing about children.", lasts: "Until you clear your browser", needed: "Part of the service you asked for" },
];

/**
 * Suppliers who handle personal data for us (sub-processors). Each is added only with the customer's prior
 * written approval (UK GDPR Article 28(2)). Update this list, and give customers notice, before any change.
 */
export const SUBPROCESSORS: { what: string; supplier: string; where: string; status: string }[] = [
  { what: "Hosting and database", supplier: TBC, where: "United Kingdom", status: "Being chosen" },
  { what: "File storage", supplier: TBC, where: "United Kingdom", status: "Being chosen" },
  { what: "Everyday email alerts (a link only, never details about a child)", supplier: TBC, where: "United Kingdom", status: "Being chosen" },
  { what: "Secure email for request packs (enforced encryption)", supplier: TBC, where: "United Kingdom", status: "Being chosen" },
  { what: "Virus scanning of uploads", supplier: "ClamAV, run on our own servers", where: "United Kingdom", status: "No data leaves our servers" },
  { what: "Text messages and letters", supplier: "Not used", where: "Not applicable", status: "Not used" },
  { what: "Artificial intelligence", supplier: "Not used", where: "Not applicable", status: "Not used" },
];

/** UK GDPR Article 28(3): the terms every customer contract covers. */
export const PROCESSING_TERMS: string[] = [
  "We use the information only on the customer's documented instructions, including for any transfer.",
  "Everyone who can reach the information is bound by confidentiality and trained.",
  "We keep it secure in line with Article 32 (see Security below).",
  "We use a supplier who handles personal data only with the customer's prior written approval, on the same terms.",
  "We help the customer answer requests from people to see, correct or delete their information.",
  "We help with security, breach reporting, impact assessments and consultation with the Information Commissioner.",
  "We tell the customer about a breach without undue delay, and within 24 hours of becoming aware of it.",
  "At the end of the contract we return the information (a full export) and then delete it, with a certificate.",
  "We give the customer the information they need to show we meet these terms, and allow audits.",
];

/** Checklist section 3: the safest launch has every AI feature switched off. */
export const AI_STATEMENT: string[] = [
  "eSEND does not use artificial intelligence. No AI feature is switched on, and no information is sent to an AI service.",
  "Reading an uploaded plan, and flagging vague wording in Sections F and H, use fixed rules written by people. A person checks and corrects every result before it is used.",
  "Every decision about a child is made by a person: the school, the council or the professional.",
  "Information in eSEND is never used to train any model.",
  "If an AI feature is ever offered, it will be off by default, covered in the impact assessment first, switched on only by the customer, and people will be told when it is used on their information.",
];

export const SERVICE: { heading: string; text: string }[] = [
  { heading: "Availability", text: "Our target is 99.9% availability each month, outside planned maintenance. Planned maintenance is announced at least 5 working days ahead and done outside school hours where we can." },
  { heading: "Support", text: "Support hours are shown above. Urgent problems that stop a school or council meeting a statutory deadline are treated as the highest priority." },
  { heading: "If eSEND is unavailable", text: "Councils can keep a protected list of open cases and their next legal deadlines, to work from during an outage. We tell customers about an outage, and when it is fixed." },
  { heading: "Backups", text: "The database is backed up every day and copies are kept in the UK. Restores are tested every quarter with made-up data. Records deleted under the retention schedule are deleted again after any restore." },
  { heading: "Getting your data back", text: "A school can export its whole record at any time, with a second person's approval, and a child's record can be transferred when they move school. At the end of a contract we return the data first and then delete it, with a deletion certificate." },
];

export const SECURITY: string[] = [
  "Two-step sign-in with an authenticator app for every member of staff and every professional.",
  "Each school's and council's information is kept apart, and people see only the children and the parts of the record their role needs.",
  "Every view, change, download, export and refused attempt to open a child's record is logged. The log cannot be changed or deleted, even in the database.",
  "Information is encrypted in transit, and held in the UK.",
  "Uploaded files are scanned for viruses before anyone can open them.",
  "Only made-up data is used in testing and development.",
];
