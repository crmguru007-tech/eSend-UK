# 360 feedback on the December 2026 demo videos

Source: *eSEND 360 Feedback (AIA, 21 Dec 2026)* and the *EHC Needs Assessment Request Guide*, sent by the
stakeholder after watching the demo videos (project files, `demo-videos-dec-2026`).

Status key: **Done** = built and tested. **Decide** = built using the most likely reading, and needs a
stakeholder decision before the pilot (listed at the end).

## Video 1: sessions and support

| Ask | Status | Where |
| --- | --- | --- |
| A TA can select several pupils to support in a session, including when covering for an absent TA | Done | My day, "Pupils I'm supporting today" (`lib/support-claims.ts`, `app/my-day/SupportPicker.tsx`) |
| The pupil's timetable shows the TA who supported them | Done | Pupil page, "This week" (`components/pupils/WeekTimetable.tsx`) |

## Video 2: loading plans, unclear wording

| Ask | Status | Where |
| --- | --- | --- |
| A plan can be loaded by the SENCo, an admin, the headteacher, or sent in by the council; each school chooses | Done | School settings, "Loading plans" (`lib/settings.ts`, `lib/authz.ts` `planLoaderAllowed`) |
| Vague or unclear wording is flagged to the SENCo and the social care team to ask the council to clarify | Done (rule-based) | Plan check panel, sections F and H (`lib/section-f-check.ts`, `lib/plan-clarity.ts`) |

## Video 3: what each person sees

| Ask | Status | Where |
| --- | --- | --- |
| TAs and others see only the parts of the plan that concern them | Done | TA and teacher default: C, D, G, H, J, K hidden; the head can change it per person (`lib/sections.ts`) |
| The SENCo can edit, amend or delete TA notes | Done | Approvals ("Amend it myself") and the timeline (`lib/staff-notes-server.ts`, `api/notes/[kind]/[id]`) |
| TA and teacher notes are seen only by their author and the SENCo, even after approval | Done | `lib/staff-notes.ts`, timeline, dashboard, approvals, parent view, review pack |

## Video 4: notes, absence, overdue actions

| Ask | Status | Where |
| --- | --- | --- |
| The SENCo can amend notes themselves | Done | As above |
| A session missed because the pupil was absent is recorded as "missed due to absence" and counts as delivered; making it up later is optional | Done | `lib/delivery-rate.ts`, `components/pupils/DeliveryRates.tsx` |
| Overdue actions go to the SENCo and the SLT member managing SEND, not the head | Done | `lib/oversight.ts`, nightly job step `actionEscalations`; the head names the SLT lead on the Staff page |

## Video 5: delivery summary, family messages

| Ask | Status | Where |
| --- | --- | --- |
| The delivery summary shows absences and whether a missed session was made up | Done | Delivery rates panel |
| Parent messages and concerns are seen only by the SENCo and authorised people, not TAs or teachers | Done | `lib/timeline.ts` (family comments: author, SENCo, head, DPO) |

## Video 6: annual review

| Ask | Status | Where |
| --- | --- | --- |
| The five statutory invitees (regulation 20) are required | Done | Review workflow, "Who is invited" (`lib/review-workflow.ts` `inviteeTracker`) |
| Invited, advice received and attended are tracked separately | Done | Same table: invited, advice, attended |
| Contributor status: requested, received, overdue, nil return, not known to service | Done | `ADVICE_STATUSES` |
| The child's views: accessible format, and how they were gathered | Done | "Child's views" on the review |
| Advice is requested about 6 weeks before the meeting | Done | "Ask for advice" (due 3 weeks before) |
| The pack is built automatically with a must / normally / where relevant checklist | Done | `packChecklist` |
| When the pack is sent: a dated version is locked, recipients are logged, late documents become an addendum | Done | `circulate`, `receiveAsAddendum` |
| A redaction check before release | Done | Circulating needs "Redaction checked" ticked |
| Note-taker is a role on each review; notes and report are separate | Done | `setNoteTaker`, `recordMeeting` (notes), `draftReport` (report) |
| Parents and professionals comment only, within 3 working days; comments never overwrite the report | Done | `openForComment`, `commentOnReport` |
| The head or a delegate signs off | Done | `signOffReport`, `setSignOffDelegate` |
| The report is locked on submission; later corrections are a new version | Done | `lockOnSend`, `correctReport` |
| The council's 4-week countdown runs from the meeting date | Done | Already in place: the review tracker counts the council decision from the meeting date (`lib/review-cycle.ts`, setting capped at 4 weeks) |

## Video 7: roles

| Ask | Status | Where |
| --- | --- | --- |
| The headteacher and the DSL are different people | Done | A headteacher can no longer be named DSL (`api/staff/[id]/dsl`) |
| Escalations go to the SLT lead for SEND, then to the head if the SLT lead does not act | Done | `lib/oversight.ts`: SLT stage at once, head stage after 7 days with no action |

## Video 10: safeguarding

| Ask | Status | Where |
| --- | --- | --- |
| A concern raised in school goes to the DSL and head only, not the council | Done | `lib/safeguarding.ts` (no case officer, no front-door email) |
| Only the DSL or head sends anything outside the school, including LADO referrals | Done | `lib/safeguarding-extra.ts` no longer emails the LADO; "Who was told outside the school" log |
| Social care staff: the Registered Care Manager is told, and a log records LA, CQC, police, DBS, commissioner and family/advocate, each with date, reference, or why not | Done | `lib/safeguarding-notifications.ts`, `components/pupils/SafeguardingNotifications.tsx` |

## Video 11 and the request guide: request for an EHC needs assessment

| Ask | Status | Where |
| --- | --- | --- |
| The school opens the request | Done | Unchanged (routes R4, R5) |
| Stakeholders are emailed to provide evidence | Done | On opening, and "Remind everyone" (`lib/request-school.ts` `askForEvidence`) |
| The council is told only once everything is collated and agreed with the parent | Done | Sending is blocked until the parent agrees, consent is recorded, expected evidence is in and the guide's pre-submission checks are ticked |
| Evidence can be attached to every graduated approach item | Done | Graduated approach panel: needs, outcomes, each row of support, review (`Attachment.graduatedRef`) |
| The guide's pre-submission checklist | Done | Four checks the school ticks (`PRE_SUBMIT_CHECKS`) |

## Needs a decision

1. **Family messages.** "Authorised people" is read as the SENCo, the headteacher and the DPO.
2. **Health and social care notes.** The author-and-SENCo-only rule covers TA, teacher, school admin and
   other provider notes. Notes by health and social care professionals keep their own sensitivity rules.
3. **TA notes to families.** Read literally ("even after approval"), a TA's note never reaches the family, even
   one written for them. Should the SENCo be able to approve a TA's note for the family?
4. **Cover.** A TA can say they are covering today for an absent colleague; the SENCo is told at once and can end it.
5. **Default hidden sections** for TAs and teachers: C, D, G, H, J, K.
6. **Council integration and AI.** "The council sends the plan straight in" uses the existing council upload; no
   live link to a council system exists yet. The clarity check is rule-based, not a language model.
7. **Head escalation after 7 days**, and whether the head should also read the most restricted (S4) concerns.
8. **Report timings.** Comment window 3 working days; sign-off only after it closes; advice due 3 weeks before the meeting.
9. **Absence counted as delivered.** Confirm this is how the council wants the figure.
10. **Registered Care Manager.** Named by a system admin or another RCM; there is no provider admin screen yet.
11. **Parent agreement.** The law lets a school request without the parent's agreement. The block is on by default
    and each school can turn it off (setting "A school request is sent to the council only once the parent agrees").
