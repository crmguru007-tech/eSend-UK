# eSEND: story status and open questions

Last updated: 13 December 2026 (release 5: finishing everything on our side). Release 4 and 5 stories are listed in their own sections below. What still needs the stakeholder is in `STAKEHOLDER_PENDING.md`. Covers all 85 stories in User Stories v3.0 (79 Must, 6 Should).

**How to read this.** "Done" means it is built, wired into the app, and covered by automated tests against an in-memory database (169 tests). It has also been run against a real PostgreSQL 17 database in production mode: 73 of 73 smoke checks passed (see `REAL_DB_TEST.md`). It has not yet been run on the chosen hosting (Q1).

| Status | Count | Meaning |
|---|---|---|
| Done | 82 | Built end to end (API and screen) with tests; 13 of these use provisional rules or defaults to confirm |
| Partial | 3 | Built as far as possible; the rest waits on a stakeholder answer or service |
| Missing | 0 | Nothing meaningful built yet |
| Blocked | 0 | Cannot be started without an answer or a service from the stakeholder |

## Work done in this handover (all committed locally, not pushed)

| Commit | What |
|---|---|
| 0233e1d | Next.js upgraded to 15.5.29 (critical CVEs); npm audit now 0 |
| 2e2273a | Real TOTP MFA with QR enrolment, replay and lockout protection; parent invite and set-password flow instead of `Password123!` |
| 93f6cb2 | Per-school authorisation rebuilt across every pupil-data route, with cross-school regression tests |
| cc849ba | Vulnerable `xlsx` library replaced (.xlsx and .csv supported, .xls no longer accepted) |
| d05012b | EHCP import reads the uploaded Word/PDF/text file and extracts sections A to K, outcomes and provision for review |
| a0c09da | Plan versions panel, checksum-verified original download, version compare |
| 5f94d72 | Evidence timeline with filters and CSV export, observation and comment forms |
| e808d04 | Access blocks, calendar exceptions, actions from gaps, access expiry |
| 189f202 | Withdraw and edit entries, About Me, concerns and plan-change recommendations, delivery reasons, set-up prompts, escalations page |
| 3bfbe4f | Provision set-up: timetable, assignment, school-only items, outcome measures, session generation and nightly job |
| 72e14b6 | Staff management: invites, staff import, end dates, cover, leaver handover |
| 59f5b24 | Annual reviews: set-up, contributions, circulated pack, postponement, decision letter |
| 1b049b3 | Plan amendments as hidden drafts, Amended markers, correcting the extracted copy |
| 86b5fa2 | Pupil voice, sensitive-first approvals, in-app alerts and preferences, delivery versus progress dashboard |
| 2c0df43 | Hidden plan sections per person, per-parent access levels, dual registration |
| 69510d4 | School settings, subject access with redaction, breach log, database audit lock, new academic year, group logging |
| fe52fb3 | Creating schools and LAs, per-officer amend permission |
| 1733ff0 | Authors correct their own delivery records and comments |
| 00ded8e | Email outbox and provider-neutral sending; file storage and virus-scanning layers; family uploads; media consent |
| 67f1a68 | Review pack export as Word and an accessible print/PDF page |
| 9456833 | Retention review, two-person disposal, deletion certificates |
| 78ac6dc | Pupil transfer bundle, whole-school export, contract-end deletion |
| 88b0d52 | Rights at the end of compulsory school age |
| 319663e | School set-up checklist and provision timetable import |
| abe16ca | Tested on a real Postgres database (73 of 73 checks); three fixes |

## Status by story

### A. Access and tenancy
| Story | Status | Notes |
|---|---|---|
| A1 Create school tenant, invite staff, no amend grant | Done | Platform operators create LAs and schools with a first administrator; schools invite staff from the Staff page. Schools can never be given amend rights. |
| A2 Only see assigned pupils | Done | TAs and teachers see assigned pupils only; leaders see their own school. See Q6 on the DPO. |
| A3 Restrict sections C, D, J, K per staff member | Done | Headteacher sets hidden sections per person; school admins default to C, D, J and K hidden. |
| A4 Block a named adult | Done | |
| A5 Parent signs in separately, sees approved content only | Done | |
| A6 Access expiry for cover staff | Done | End dates set from the Staff page; enforced on every request. |
| A7 School admin sees delivery status and comments only | Done | |
| A8 Several parents per pupil with different access | Done | Full or view-only per parent. Provisional: confirm the levels (Q23). |
| A9 Rights transfer to young person | Done | SENCo alerted 60 days before the end of compulsory school age and records the decision: young person's own account, or a representative with the capacity decision recorded. Provisional: confirm the rules (Q7). |
| A10 Dual registration | Done | Home school leads set it up; the second school reads, and records only if allowed. Provisional: confirm the default (Q23). |
| A11 Immediate revocation | Done | |

### B. Plan import and integrity
| Story | Status | Notes |
|---|---|---|
| B1 Import EHCP (PDF or Word) | Done | Scanned PDFs need OCR (Q9). |
| B2 Check extracted fields before activation | Done | |
| B3 Original kept unchanged, checksum | Done | |
| B4 No editing of plan wording; attempts logged and alerted | Done | Blocked and logged; the head and DPO are alerted in the app and by email once a provider is connected (Q2). |
| B5 SENCo corrects extracted copy, marked as differing | Done | Correct button on the plan review; marked as differing from the original. |
| B6 Open original separately | Done | |
| B7 Plan lifecycle status | Done | |

### C. Provision, outcomes and schedule
| Story | Status | Notes |
|---|---|---|
| C1 Timetable from plan frequency, with reason and effective date | Done | |
| C2 Assign provision to a person or service | Done | |
| C3 Expected sessions generated and recalculated | Done | Regenerated on a new plan version; the nightly job needs scheduling in hosting. Provisional: 6 weeks ahead (Q10). |
| C4 INSET, trips, closures | Done | |
| C5 School-only provision | Done | |
| C6 Flag when schedule differs from plan wording | Done | |
| C7 Outcome baseline, target, method, evidence, review date | Done | |
| C8 Delegate to cover staff, reassign leavers' records | Done | Cover with an end date; reassign a leaver's work to a colleague. |
| C9 Cancelled, partial or altered delivery with reason | Done | |

### D. Daily recording
| Story | Status | Notes |
|---|---|---|
| D1 My Day | Done | |
| D2 Three-tap logging, group logging | Done | Tick several sessions on My Day and record them together; no shared notes. |
| D3 Observation separate from delivery | Done | |
| D4 Edit own entry, keep history | Done | Observations, delivery records and comments; every earlier version kept. |
| D5 No future dating; reason for late entries | Done | |
| D6 Health and social care log only their own service's provision | Done | |
| D7 Choose audience, nothing shared with all by default | Done | |

### E. Approval, comments and reports
| Story | Status | Notes |
|---|---|---|
| E1 Approve, edit, return, reject | Done | |
| E2 Simple logs auto-publish, narrative needs approval | Done | |
| E3 Comment without changing the record | Done | |
| E4 Withdraw instead of delete | Done | |
| E5 Parent comments reviewed first | Done | |
| E6 Reports at any frequency within limits, addenda | Done | Limits come from school settings. |
| E7 Social worker reports, restricted audience, sensitive review | Partial | Sensitive items reviewed first; a separate social care record waits on Q15. |
| E8 Headteacher or LA manager owns report limits | Done | Settings page. Provisional: confirm the default numbers (Q11). |
| E9 No future dating, late flag, no copying between pupils | Done | |

### F. Gaps and accountability
| Story | Status | Notes |
|---|---|---|
| F1 See missed sessions automatically | Done | |
| F2 Action from a gap with owner and due date | Done | |
| F3 Head sees escalated overdue gaps and actions | Done | |
| F4 External therapy not received, without blaming the school | Done | |

### G. Impact, timeline and dashboard
| Story | Status | Notes |
|---|---|---|
| G1 Filterable provision-to-evidence timeline | Done | |
| G2 Evidence-cited ratings, SENCo approval | Done | |
| G3 Dashboard separating delivery from progress | Done | |
| G4 Export timeline | Done | CSV; Word/PDF follows Q12. |

### H. Parent and pupil
| Story | Status | Notes |
|---|---|---|
| H1 Parent sees current plan and approved records | Done | |
| H2 Parent contribution or upload for a review | Done | Written contributions and file uploads (PDF, Word, photos), scanned before storing. Production needs a scanner (Q4). |
| H3 Pupil voice with "who helped" recorded | Done | |
| H4 About Me profile | Done | |
| H5 Review third-party and sensitive family content first | Done | Sensitive items lead the approval queue. |

### I. Reviews and statutory dates
| Story | Status | Notes |
|---|---|---|
| I1 Review pack from approved records | Done | |
| I2 Invite contributors with deadlines | Done | Invites and reminders in the app and queued as email; sending starts once a provider is connected (Q2). |
| I3 Freeze when circulated | Done | |
| I4 Statutory dates as settings, school and LA duties apart, reminders | Done | Timescales are settings; nightly reminders. Provisional: confirm the dates (Q13). |
| I5 Export pack as Word and accessible PDF | Done | Word document and an accessible page to print or save as PDF, from the frozen pack. Provisional layout until the template is agreed (Q12). |
| I6 Decision letter date and neutral appeal deadline | Partial | Built; the neutral appeal wording needs sign-off (Q13). |
| I7 Outstanding contributions, missed deadlines, postponements | Done | |

### J. LA amendment
| Story | Status | Notes |
|---|---|---|
| J1 Draft hidden changes, issue as new version with reason and effective date | Done | |
| J2 Server stamp, Amended marker, history | Done | |
| J3 Prompts to update delivery set-up after a new version | Done | |
| J4 Compare two versions | Done | |
| J5 Social worker recommends a change to the LA | Done | |
| J6 LA admin grants and withdraws amend permission | Done | Per officer, from the Settings page. Provisional: confirm the default (Q14). |

### K. Safety, disputes, data protection and retention
| Story | Status | Notes |
|---|---|---|
| K1 Concern routes to the school's safeguarding process | Partial | Kept inside eSEND for senior staff; routing to the school's own system needs Q15. |
| K2 Append-only audit | Done | Database trigger (`npm run db:audit-lock`) must be applied once on the real database. |
| K3 Subject access request with redaction | Done | DPO page: log, review suggested redactions, give reasons, release. |
| K4 Legal hold on escalated disputes | Done | Set on escalation and enforced: disposal is refused while a hold applies. |
| K5 Parent disputes accuracy, original stays | Done | |
| K6 Concern or disagreement with statuses and timescales | Done | Timescales are school settings. |
| K7 Media consent recorded and withdrawable | Done | Families give or withdraw consent; staff add photos only with consent; withdrawing hides them at once. |
| K8 Breach workflow | Done | DPO breach log with containment, ICO decision and reason. Routing elsewhere is Q15. |
| K9 Retention schedules, approval, certificate | Done | Two-person disposal with a certificate; legal holds and open requests block it. Provisional period: date of birth + 31 years (Q16). |
| K10 Structured transfer when a pupil leaves | Done | Full record as a checksummed zip (JSON, CSV, original files). Provisional format until the target is agreed (Q17). |
| K11 Full export and certified deletion at contract end | Done | Whole-school export, then two-person deletion of everything with a certificate. Provisional format (Q17). |

### L. Notifications
| Story | Status | Notes |
|---|---|---|
| L1 Link-only alerts | Done | In-app alerts, and emails holding only a link, queued until a provider is connected (Q2). |
| L2 Choose which alerts | Done | |

### M. Onboarding and school operations
| Story | Status | Notes |
|---|---|---|
| M1 Set-up wizard with bulk import | Done | Set-up page with seven steps and live progress, plus pupil, staff and provision imports. Provisional order (Q24). |
| M2 Roll into a new academic year | Done | Preview, move up, final year marked as left. |
| M3 Validate imports before go-live | Done | Pupil, staff and provision imports all check every row before saving. Provisional provision layout (Q24). |

### Release 1 of the v6 brief (stories from the December 2026 document review)

Stories N to W come from `SEND_DOCS_GAP_ANALYSIS_AND_STORIES.md`. These are the first built, covered by `src/test/release1.test.ts` (19 tests) and `scripts/smoke-release1.mjs` (40 of 40 checks on a real Postgres 16 database; the existing 73-check smoke still passes).

| Story | Status | Notes |
|---|---|---|
| N4 Delivered against expected, as numbers | Done | "34 of 38 sessions (89%)" per item for this term so far, reasons grouped, on the pupil page, the family view (confirmed records only) and the review pack and report. Terms use fixed dates until LA term dates exist (S4). |
| O1 Review tracker | Done | Reviews page for school leaders and the LA. Due 12 months from first issue, then from the last meeting; under-5s use a setting (default 6 months). |
| O4 Review questionnaires | Done | Parent, young person (16+) and child versions sent when a review is set up. The child version uses a picture scale with words; with no pupil account, the SENCo completes it with the child and records who helped and whether the child agrees. Answers go into the circulated pack. Symbol sets and read-aloud are W5. |
| O5 Fuller review pack | Done | Pack carries delivered against expected, attendance (entered by the school until the MIS link, W2) and the returned questionnaires. |
| O6 Meeting record | Done | MGT-03 fields; amend needs changes per section with reasons; cease needs reasons; Year 9+ needs preparing-for-adulthood discussion. |
| O7 Review report sent within 2 weeks | Done | Word and print/PDF; sent to the LA case officer (or LA admins), the family and invited contributors; due date from the meeting. |
| O8 LA decision after review | Done | Maintain, amend or cease, by LA users with the Decide permission (V11 part: granted or withdrawn by the LA admin separately from Amend, audited). Amend opens an amendment draft seeded with the review's proposals; cease is recorded, the ceasing process is P4. Rights wording is provisional (Q13). |
| Q1 Sensitivity classes | Partial | S0 to S5 on observations, reports, concerns, files, delivery notes and comments, enforced on the timeline, approvals, review pack, transfer export and file downloads. Subject access exports keep their own DPO review step (K3). |
| Q2 Mental health summary only | Done | S2_MH notes need a summary; school leaders see only that unless the family gives the new consent. |
| Q3 Masked fields | Done | Records outside your class show as "Restricted" without content (safeguarding is hidden entirely). The pupil's address can be marked a restricted location (S5): only the safeguarding lead, SENCo and headteacher see it; everyone else, including the family and the LA, sees "Restricted address", in lists too. It is withheld from transfers unless the safeguarding lead includes restricted items, and the audit trail never holds the address. |
| R2 Safeguarding kept out of exports | Done | Transfer bundles leave out S4 records and count them in the manifest; only a safeguarding lead can include them, with a reason that is logged. The review pack never includes them. |
| R1 Raise a concern from any screen | Done | Button on the pupil page with the 999 message. Routed to named DSLs (headteacher if none named, recorded), LA case officers assigned to the pupil, and the LA front door email set in Settings. Content is S4. Q15 (CPOMS or MyConcern) still open. |
| S1 Weekly digest | Done | Counts only, first name only, on DIGEST_WEEKDAY. Non-urgent alert emails to staff now wait for the digest unless they ask for each one; safeguarding, decisions and passed statutory dates are sent straight away. |

### Release 2: shared council link and the request for assessment journey

Covered by `src/test/release2.test.ts` (8 tests), `src/test/requests.test.ts` (9 tests) and `scripts/smoke-release2.mjs` (33 of 33 checks on a real Postgres 16 database; the release 1 smoke (40) and the original smoke (73) still pass).

| Story | Status | Notes |
|---|---|---|
| X1 One interface for every council event | Done | `src/lib/council`: native implementation runs today's amendment (J1 to J6), review decision (O8) and decision letter (I6) with no change in behaviour; every event is stored as a CouncilEvent and audited as COUNCIL_<KIND>. The connector implementation (Option B, X2 to X7) is held until a pilot LA is chosen: council actions are refused with COUNCIL_INTEGRATED. |
| X5 Which option each LA uses | Done | Platform admin sets A (native), B (integrated) or C (off-platform) per LA on the System page. B and C turn off LA decide and amend screens and hide requests from LA users. Requests belong to the child's case, so moving an LA from C to A or B keeps them with their history. |
| T1 One child, one case | Done | One case per child with the brief's 16 statuses and a history; a child with a plan attaches as "plan issued". Case links for access are built (U13, release 3) and count as a full-record grant (L38). |
| T2 Graduated approach record | Done | Assess, plan, do, review cycles with needs, assessments, outcomes, support table, entry and exit data, views, review and next step. SENCo and head write; teachers and TAs add what they saw; families see reviewed cycles. |
| T5 Views told once | Done | One entry per parent (APP-06) and the young person's own (APP-07), reused by every request pack. The child's views reuse All About Me. |
| T6 Consent per purpose and service | Done | Request, LA SEND team, educational psychology, health and social care. Online by the family, or paper recorded by the school with the evidence seen. Withdrawal adds a record; nothing is deleted. |
| T7 Request builder for each route | Done (R7 in release 5) | Routes R1, R2, R3 (with authority), R4, R5 and R9, each with its own questions and legal status. Drafts autosave every 15 seconds and on leaving a box; the requester can invite the parent or SENCo to co-write. R6 and R8 were added in release 3 and R7 in release 5. |
| T8 School request records the family's view | Done | Told or not, when, and agrees, disagrees or not asked. Disagreement is printed in the pack and flagged to the LA; it never blocks. |
| T9 Submit on behalf | Done | The SENCo can start a parent or young person request on their behalf; they stay the rights-holder and are added as co-author. |
| T11 Readiness check | Done | APP-17 items: found automatically where eSEND holds them (request, consent, authority, About Me, parent and young person views, reviewed cycles, files), ticked by the requester otherwise, with owner, due date and note. Advice only. The per-LA list waits on the directory (T12). |
| T13 Request pack | Done (see release 5) | Covering letter under section 36, the request, views, consent, graduated approach, the APP-17 cover sheet and an evidence index, as Word or print/PDF, plus a JSON manifest with a hash of the letter. Restricted safeguarding files and a restricted address are withheld. The LA's own form, typed documents and one bookmarked PDF were added later (releases 3 and 5). |
| T14 Send and prove submission | Done (see release 5) | An LA on eSEND receives it directly (receipt is the acknowledgement, 6-week date set, LA staff told). Otherwise the requester sends the pack by the LA's route and records channel, recipient, date and reference (tracking reference required for post) after confirming; the LA's acknowledgement is recorded later. eSEND can also send the pack itself by secure email (release 5). |
| T15 Chase and next-step prompts | Done | Nightly: after 5 working days without an acknowledgement the requester is prompted with a pre-written message; after the 6-week date with no decision, the family and requester are told and pointed to SENDIASS. Bank holidays are counted (S4). |
| T17 Family tracker | Done | Stage, plain-English meaning, who is doing what and the next due date, for the family, the school and the LA. |
| T18 Duplicate detection | Done | One open request per child (a second links to the first). Other children in the same LA with the same name and date of birth, UPN or address are flagged to the school and LA, not the family. No NHS number field yet. |
| T3, T4, T10, T12, T16, T19 to T22 | Done in release 3 | See below. |

### Release 3: the rest of the request journey, advice for the assessment, and council pieces after issue

Covered by `src/test/release3.test.ts` (17 tests), `src/test/council-proposals.test.ts` (7 tests) and `scripts/smoke-release3.mjs` (50 of 50 checks on a real Postgres 16 database, with uploads going through a ClamAV-protocol scanner). The release 1 (40), release 2 (33) and original (74) smokes still pass. Kept locally; not yet pushed.

| Story | Status | Notes |
|---|---|---|
| T3 Costed provision map | Done | Built from the graduated approach rows: who delivers it, sessions a week, minutes, weeks, group size and bought-in cost. Hourly rates and the notional threshold are school settings (placeholders: TA 18, teacher 45, SENCo 50, specialist 60, threshold 6,000). School and LA only; added to the pack for them. |
| T4 Attainment, progress and attendance | Done | Subjects with dated data points (a gap is shown until there are three), attendance, absences, suspensions, exclusions, part-time timetable, behaviour. Physical interventions are restricted (S4) to the safeguarding lead. |
| T7 Request routes R6 and R8 | Done | R6: health, social care and other professionals bring a child to the LA's attention under section 24. It never starts the 6-week clock, moves an idle case to Referral only, and the referrer sees acknowledgement and considering or not proceeding only. R8: after a refusal, a new request links the earlier one and asks what is new first. R7 (paper) is later. |
| T10 Professional referral | Done | As R6 above; the school is told and can still make its own request. |
| T12 LA directory | Done (data to confirm) | Intake route, secure email, portal, postal address, own form, usually expected evidence, SENDIASS, local offer, postcode districts, who keeps it and when it was checked. Platform admin edits on the System page; a request suggests the LA from the child's postcode. Real entries need Q29. |
| T13 Request pack | Done (see release 5) | Now includes typed evidence with dates and authors, attainment, the costed map (school and LA), the earlier request for a re-request, the LA's own form note and the directory recipient. One bookmarked PDF/A added in release 5. |
| T16 LA letters | Done | Acknowledgement, considering, decisions to assess or not and to issue or not, and not proceeding with a referral. A file and the date on the letter (suggested from the file name, confirmed by the person). Off eSEND, the requester, family or school records them, labelled "reported by requester", and the case moves on; on eSEND, the LA records its own. |
| T19 Rights switch and request consent | Done | Consent counts for the request only if given after the rights decision; the rights-holder is told to give their own. |
| T21 Typed evidence | Done | Document type, author, date (flagged after 12 months), area of need and third-party flag. Third-party reports are seen by the uploader and the LA only until the LA reviews them. Readiness picks up typed documents. |
| T22 Document requests by secure link | Done | SENCo, head or LA ask a named person for a named document. A 14-day link, then a 6-digit emailed code (one a minute, 10 minutes, 5 tries), then upload. The link is spent after use; open requests expire with their links. |
| U1 Who coordinates advice | Done | The LA on eSEND; otherwise the school's SENCo or head, or the requester. |
| U2 Advisers without an account | Done | Secure link with a one-time code, the child's name, age and About Me, the advice template and submit. |
| U3 Locked, versioned advice | Done | Submitted advice is locked; changes asked for make a new version. Shared with the family and other advisers once submitted, unless a hold is recorded. |
| U4 Reminders and escalation | Done | Weeks 2, 4 and 5; overdue goes to the service lead at 5 working days and the LA admin at 10. |
| U7 Statutory advice set | Done | Educational (from the school's head or SENCo), psychological, health, social care; preparing for adulthood from Year 9; a qualified teacher of the deaf or visually impaired when flagged, and their input is needed in the educational advice; MOD offered for armed forces families. Existing advice can be used when the adviser, LA and rights-holder all agree. Family nominations recorded with an outcome and reason. |
| U8 Service directory | Done | LA admin lists services with a lead; statutory requests go to them, and what has no service is listed. |
| U13 Case links | Done | Time-limited links for outside professionals (read, provision, or advice only), with a basis and an end date within two years; ending needs a reason. Advisers with an account see only the advice task. |
| Chronology (APP-12) | Done | Built from requests, letters, advice, graduated cycles, plans, reviews and case history, plus entries added by hand. |
| U5, U6, U9 to U11 | See release 4 | U5, U6 and U11 are built in release 4; U9 and U10 are next. |
| P1 Proposed amendments as a change set | Done | Each change keeps the old wording, the new wording, its reason and linked evidence. Hidden from everyone but LA authors until served. |
| P2 Serve with a 15-day window | Done | The day served is day 1; the amended plan cannot be issued before the window ends. The family comments, asks for a meeting or asks for a setting (with its type); the current school and any eSEND school the family names are consulted, and a consulted school sees only the changes, not the record. |
| P3 8-week deadline and outcome | Done | Deadline shown from serving, with alerts 2 weeks before and when passed. The amended plan, or a notice that it will not be amended, goes to the family, the settings and the named health commissioning body with appeal and mediation information and SENDIASS. Direct issue from the J1 editor is still allowed (for corrections and Tribunal orders). |
| P7 Legal hold on the whole case | Done | Mediation, appeal or other dispute; placed by the school's DPO, SENCo or head or the LA; lifted only by the DPO or LA admin with a reason. Disposal and withdrawn-media deletion are refused while it applies. |
| P4 to P6, P8, P9 | Not started | Wait on the pilot LA decision (Option A or B). |

### Release 4: plan accountability, the statutory review process, data protection, safeguarding, clocks and notifications, area oversight

Covered by `src/test/release4-n.test.ts` (14 tests), `release4-q.test.ts` (14), `release4-or.test.ts` (18) and `release4-su.test.ts` (15), and by `scripts/smoke-release4.mjs` (29 of 29 checks on a real Postgres 16 database). The release 1 (40), release 2 (33), release 3 (50) and full real-database (76) smokes still pass. W1, W2 and W10 are covered by `sso.test.ts` (12), `mis.test.ts` (7) and `tribunal-bundle.test.ts` (7), and by `smoke-sso.mjs` (14 of 14, against `scripts/mock-oidc.mjs`), `smoke-mis.mjs` (10 of 10) and `smoke-tribunal.mjs` (8 of 8). 340 unit tests pass. Kept locally; not pushed. Every legal choice made along the way is in `LEGAL_DECISIONS.md`.

| Story | Status | Notes |
|---|---|---|
| N1 Official plan banner | Done | Sections B, F and I marked as legally binding (CFA 2014 s42); "this is a working copy, the issued plan is the official one". |
| N2 Section F specificity | Done | Flags vague wording ("access to", "regular", "as needed", no frequency or who). Leads and the LA see it; a lead can send a change recommendation to the council. |
| N3 Unassigned provision | Done | Alert after 10 school days with no one delivering; bank holidays and closures are not school days. |
| N4 to N6 Delivery numbers, fields, make-ups | Done | Minutes and group size; a make-up links to one missed session and stops it counting as a gap. |
| N7 Staffing change flags | Done | Leaver, cover end or expiry flags the provision they delivered. |
| N8 to N13 | Done | Evidence linked to outcomes and provision; family concern about one item; outcome steps; the child's own rating; progress over time; preparing-for-adulthood tags. |
| N14 Child view of the plan | Blocked | Needs the decision on child logins (Q26). |
| O2 Early notice to advisers | Done | Health, social care and other advisers told 6 weeks ahead (a school setting), once. |
| O3 Statutory invitations | Done | Pre-filled with everyone regulation 20(1) requires; cannot send with one missing; a reason is needed inside 2 weeks; families can add people. Invitation wording is a draft. |
| O9 Phase transfer | Done | Reception, Year 2 (if moving), Year 6 and Year 11, with the 15 February or 31 March deadline (regulation 18) and a yearly alert. |
| O10 Early review request | Done | Families, schools and professionals ask; the council decides (or the school records the council's decision); agreeing opens a review. |
| O11 Outcome comparison | Done | Each outcome beside the last review, with the evidence named. |
| O12 Meeting and actions | Done | Location or https link, a calendar file with a neutral title, actions after the meeting. |
| Q4 Consent or ground before anyone new sees the plan | Partial | Who can see, the access log and consent withdrawal are built. Blocking access until a ground is recorded waits on Q27. |
| Q5, Q6 Who can see, access log | Done | Families see who can see the record and who looked (at most one entry an hour per person). |
| Q7 Confidentiality footer | Done | On exports, the timeline CSV, subject access packs and the outage list. |
| Q8 Consent withdrawal | Done | Withdrawing consent for a service ends its access. |
| Q9 Quarterly access review | Done | Every 91 days, then 28 days' grace before unreviewed access ends. |
| Q10 Dormant accounts | Done | Paused after 90 days unused; the head, admin and SENCo are told and can turn it back on. |
| Q11 Shorter sessions | Done | 15 minutes idle for staff, 30 for families, 10 hours at most; password again after 15 minutes for exports and permission changes. |
| Q12 Break-glass | Done | LA admin emergency safeguarding access (24 hours, reviewed within 2 working days); support access needs approval (4 hours). |
| Q13 View-only roles | Blocked | Transport and finance roles need R3's role list. |
| Q14 Downloads and bulk exports | Done | Downloads logged; the whole-school export needs a second person's approval and is spent once. |
| Q15 Entered in error | Done | Marked, kept, and shown as entered in error. |
| Q16 Data-sharing agreements | Blocked | Needs the agreement text and the decision whether to block access until accepted. |
| Q17 Complaints | Done | Family complaints acknowledged within 30 days (Data (Use and Access) Act 2025 s103, in force 19 June 2026). |
| Q18 Records of processing | Done | Draft register (Article 30) with CSV download for the DPO. |
| Q19 Retention by outcome | Done | Policy per case outcome with owner and source; the longest applicable period wins. Periods are placeholders to confirm. |
| Q20 Anomaly alerts | Done | Unusual viewing, downloads or failed sign-ins alert the DPO. |
| Q21 Privacy notices | Done (draft) | Public page per audience with the lawful basis per purpose; needs the DPO's sign-off. |
| Q22 Fuller subject access | Done | Adds requests, review packs, advice, views and the access log. |
| R3 Safeguarding hold | Done | The lead holds one record or the whole case back from a named person without telling them. |
| R4 Concerns about an adult | Done | To the head and the LADO (email names no one). About the head: never to the head, even when the head is a lead. |
| R5 Named DSL before access | Done | Assigned staff cannot open records until the school names a lead; the named lead can read every record at the school. |
| R6 Care and protection status | Done | Looked after, child protection plan, previously looked after, care leaver; leads, the lead and the council only; Virtual School Head told. |
| R7 Sharing log | Done | Each decision to share or not, with whom, what, why and the lawful basis. |
| R8 Safer recruitment | Done | The head confirms the checks per person; no DBS details stored. |
| S2 Channel, language, log | Partial | Email or in-app only, language choice (flags translation needs), communications log per child. Text and post wait on providers. |
| S3 Versioned rule sets | Done | Every timescale has a source, version and in-force date, shown in a register. A school's own timescales change only through a proposal with a reason, signed off by a council admin who did not propose it; the law's limits cannot be crossed (release 5). Who signs off is to confirm. |
| S4 LA working days and term dates | Done | England and Wales bank holidays to 2028 built in; the council adds others, term holidays and closures; schools with their own term dates opt out. |
| S5 Why is this date due | Done | "Why this date?" beside review, appeal, phase transfer, invitation and subject access dates. |
| S6 Quiet hours | Done | Routine emails wait; safeguarding, statutory notices and things you asked for never do. |
| U5, U6 Designated officers | Done | The LA admin names the DMO/DCO and DSCO; they see their kind of advice and Section G or H provision in the area, reassign and sign off advice. |
| U9 Commissioned provider view | Done | All outside professionals (providers, health, social care, others) see only what they are involved in, unless the SENCo or head grants one person the whole record of one child with a reason (L38). "Other provider" accounts see only the provision they deliver (or deliver for a colleague), the plan's outcomes, their own entries and approved ratings; the rest of the record and its files are refused. |
| U10 Private notes and incidents | Done | Provider notes only the author sees until shared with the SENCo one at a time; any incident is restricted to the safeguarding lead. |
| W6 Autosave | Done | Every text box in the app keeps what is typed in the browser tab (never on the computer), puts it back after a reload or a dropped connection, and forgets it once saved (release 5). |
| W10 "As at" history and Tribunal bundle | Done | The plan in force, its provision and outcomes, and entries as they were on any date, with "changed since" flags. The LA builds the SEND Tribunal bundle as one PDF to the 2025 Practice Direction (Schedule One parts, index with links, pages numbered straight through, bookmarks, date order, file name rule, page-limit warnings), can leave documents out and black out named people in the pages eSEND writes. Uploaded files go in as they are, so the preview asks the LA to check them. |
| W1 Single sign-on | Done (against a test provider) | Sign in with the organisation's own Microsoft or Google account (OpenID Connect with PKCE). Only existing accounts at the organisations a provider is set up for; families never. eSEND's own code is still asked for unless the provider is trusted for MFA and did it. Leaver feed stops access at once. Real client ids and secrets plug in through SSO_PROVIDERS (see .env.example). |
| W2 MIS link | Done (against test data) | Nightly and on demand, reads the roll and attendance by UPN; keeps year groups and attendance current, lists name, date of birth and SEN status differences, pupils not on the roll and SEN-register pupils not on eSEND. Never writes to the MIS or creates pupils. Review packs can take the MIS figure. A real feed plugs in through MIS_HTTP_BASE_URL and MIS_HTTP_TOKEN (an aggregator such as Wonde or Groupcall, or the council's own service, speaking the documented contract). |
| W14 In-product help | Done | Short how-to guides for each role, and a first-use tour on the home page (release 5). |
| U11 Delegation | Done | Up to 90 days to a colleague with the same role in the same organisation; entries show both names. |
| W3 Accessibility | Partial | Draft accessibility statement published; the WCAG 2.2 AA audit is outside the code. |
| W7 Contingency | Partial | The council downloads every open statutory step with its due date. Read-only mode and backups belong to hosting (Q1). |

### Release 5: finishing everything on our side (13 December 2026)

Covered by `src/test/release5.test.ts` (13 tests) and `scripts/smoke-release5.mjs` (19 of 19 checks on a real Postgres database, including a real browser for the tour and drafts). All earlier smokes still pass on the same build: release 1 (40), release 2 (33), release 3 (50), release 4 (29), full real-database (76), single sign-on (14), MIS link (10), Tribunal bundle (8). 353 unit tests pass. PDFs eSEND writes itself pass veraPDF as PDF/A-2b. Kept locally; not pushed.

| Story | Status | Notes |
|---|---|---|
| T7 Route R7, paper requests | Done | Council staff enter a request that arrived on paper, under the route of whoever made it, with the scan attached. The 6-week clock runs from the day it arrived, not the day it was typed in. The family and school are told. |
| T13 One bookmarked PDF | Done | The request and every evidence file as one PDF: index with links, pages numbered through, a bookmark per section and per document, fonts embedded. It is PDF/A-2b when every page allows (eSEND's own pages always do; an uploaded PDF that is not itself PDF/A is copied as received, and then the file does not claim PDF/A). |
| T14 Send by secure email | Done (needs a relay) | eSEND emails the one-PDF pack to the council's published intake address (gov.uk or nhs.net only, never typed by hand) through a relay that must enforce TLS, keeps the relay's message reference and the file's fingerprint, and starts the clock. Off until a relay is connected. |
| S3 Sign-off of timescale changes | Done | See S3 above. |
| W6, W14 | Done | See above. |
| W15 Offline app | Waiting | Needs the hosting decision. |

## Questions for the stakeholder or previous owner

The current, plain-English list to send is `STAKEHOLDER_PENDING.md`. The numbered list below is the original record.

These are the things I could not decide or build without someone else.

**Infrastructure and access**
1. **Database and hosting.** Where will this run (provider, UK region), and can we get a staging Postgres? It has been tested on a local Postgres (all checks pass), but not yet on the real hosting.
2. **Email or SMS provider.** Which service sends invites, alerts and review reminders (for example Microsoft 365, SendGrid, GOV.UK Notify)? Everything is already queued in an email outbox; connecting a provider is one small adapter. Until then, links are shown on screen and alerts are in-app.
3. **GitHub.** Who owns the repository, which branch should this work go to, and can it be made private? (Making it private is something only the owner can do.)
4. **File storage and virus scanning.** Files go to local disk today. Scanning with ClamAV is built and proven against a real ClamAV daemon (clean files pass, the EICAR test file is blocked); production refuses every upload until a scanner is configured. How to run it on each kind of hosting is in `runbooks/virus-scanning.md`. Which UK object storage should be used, and is ClamAV acceptable as the scanner?
5. **Single sign-on.** Are Microsoft Entra or Google sign-in wanted for staff? If so, we need app registrations from each school or LA.

**Product decisions**
6. **DPO access.** Decision D-15 says the DPO has no routine browsing of pupils, but the code lets the DPO read every pupil at their school. Which is right?
7. **Rights transfer (A9).** What exactly happens at the end of compulsory school age: does the parent lose access automatically, and who confirms the young person's capacity or representative?
8. **Invite links shown to SENCos.** Is it acceptable that a SENCo sees and passes on an invite link until email exists?
9. **Scanned plans.** Do LAs send scanned (image-only) PDFs? If so, OCR is needed and adds cost.
10. **Session generation.** Sessions are created 6 weeks ahead by a nightly job. Is that right, and who schedules the job in hosting?
11. **Report limits (E6, E8).** Defaults are 5,000 words per report; ad-hoc reports 10 free and 20 maximum for SENCos, 5 and 10 for social workers. Are these right?
12. **Review pack format (I5).** Is there an existing Word template, and which accessibility standard should the PDF meet?
13. **Statutory dates (I4, I6).** Defaults: circulate 2 weeks before the meeting, school report 2 weeks after, LA decision 4 weeks after. Which dates and reminders are wanted, and who signs off the neutral appeal wording?
14. **Amend permission (J6).** Every LA officer can amend until their LA admin withdraws it. Should it start withdrawn instead?
15. **Safeguarding and breach routing (K1, K8, E7).** Do schools want concerns and breaches sent into their own systems (for example CPOMS or MyConcern), or handled inside eSEND?
16. **Retention schedule (K9).** Which retention periods apply to each record type (IRMS toolkit or the LA's own)?
17. **Transfers and exit (K10, K11).** What format should a pupil transfer or a contract-end export use (for example CTF/CSV/PDF bundle), and how should deletion be certified?
18. **Old spreadsheets.** Does anyone still need to upload `.xls` (Excel 97–2003) files?
19. **MFA recovery.** When a member of staff loses their phone, who resets their MFA and how is that checked? Should MFA secrets be encrypted with a separate key?
23. **Access defaults (A8, A10).** Parents get full or view-only access; a second school can only read unless the home school allows recording. Are these the right levels?
24. **Onboarding (M1, M3).** What order should a new school's set-up wizard follow, and is there a standard spreadsheet layout for provision?

**Before going live**
20. **Assurance.** Penetration test, DPIA, DPA with each school and LA, and clinical/safeguarding sign-off: who arranges these, and by when?
21. **LA-to-school mapping.** LA access depends on each school being linked to its LA. Who provides that list for real schools?
22. **Existing data.** Are there real users in any existing deployment? If so, run `scripts/rotate-default-passwords.ts` there first, and apply the audit lock (`npm run db:audit-lock`).
