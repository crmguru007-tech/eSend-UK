# eSEND: what we still need from you

13 December 2026

Everything that can be built without you is now built and tested. That includes single sign-on, the MIS link, the Tribunal bundle, paper requests, a one-PDF request pack, sending that pack by secure email, sign-off of timescale changes, autosave and a first-use tour. The items below are the ones that need a decision, a service or a signature from you, or from the councils and schools. Where something is already built and only needs switching on, we say so.

## 1. Services we need you to provide or choose

1. **Hosting and database.** Where will eSEND run? We need a UK-region provider, a production Postgres database and a staging copy for testing. eSEND has passed every check on a local Postgres database, but it has not yet run on the real hosting. Backups, a read-only fallback mode and the offline app all depend on this choice.
2. **Email for everyday alerts.** Which service should send invites, reminders and alerts? Examples are GOV.UK Notify and Microsoft 365. These emails contain only a link, never details about a child. Everything is already queued and goes out as soon as a provider is connected.
3. **Secure email for request packs.** eSEND can now email the whole request pack to a council's SEND team itself. It needs a relay that enforces encrypted delivery (TLS), such as a Microsoft 365 connector, Egress or the council's own gateway. Until one is connected, people send the pack themselves and record that they did.
4. **Text messages and letters.** Do you want eSEND to send texts or post letters? If so, which providers? Today it uses email and in-app alerts only.
5. **File storage and virus scanning.** Which UK storage service should hold uploaded files? Is ClamAV acceptable as the virus scanner? Scanning is built and has been proven against a real ClamAV.
6. **Single sign-on.** Each council or school that wants staff to sign in with their Microsoft or Google work account needs to register eSEND with that provider and send us three things: the client ID, the secret and the tenant ID. This is built and tested against a test provider.
7. **MIS link.** Which feed should eSEND use to read school rolls and attendance (for example Wonde, Groupcall or the council's own service), and who pays for it? Each school also needs to approve the connection. This is built and tested against test data.
8. **Leaver feed (optional).** If a council or school can tell eSEND automatically when staff leave, their access will stop the same day. We would give each organisation a secret token to use.
9. **Safeguarding systems.** Do schools want concerns and data breaches sent into their own systems (for example CPOMS or MyConcern)? Or should they stay inside eSEND, as they do now?

## 2. Decisions we need from you

**Who can do what**

10. **Child logins.** Should children and young people have their own login to see their plan? If so, from what age, and with what safeguards?
11. **A legal basis before new people see the plan.** Should eSEND stop anyone new from seeing a child's plan until a consent or other legal ground has been recorded? The access log and consent withdrawal are already built.
12. **View-only roles.** Do council transport and finance teams need view-only access? If so, please send the list of roles.
13. **Allegations about a headteacher.** Should there be a chair of governors (or trust safeguarding lead) role, so that an allegation about the head can go to someone other than the head?
14. **Social care records.** Do social workers need a separate social care record, or is the current restricted, review-first approach enough?
15. **Data protection officer access.** Your earlier decision (D-15) says the DPO should not browse pupil records routinely, but they currently can. Which is right?
16. **Who signs off timescale changes.** We have built it so that a council admin, who did not propose the change, signs it off. Is that the right person, or should it be a named legal role?

**How the council works with eSEND**

17. **Pilot council: Option A or B.** Will the pilot council work inside eSEND (Option A) or in its own system with eSEND linked to it (Option B)? Ceasing a plan and the other council steps that follow (P4 to P6, P8 and P9) wait on this.
18. **Council directory.** Who keeps each council's contact details up to date (request route, secure email address, postal address and own forms)? Please also confirm the details for the pilot council.
19. **Linking schools to councils.** Who will give us the list linking each real school to its council? Council staff can only see children at schools in their area.

**Wording to sign off**

20. The neutral wording about the right to appeal in decision letters.
21. Privacy notices, the records of processing, the review invitation letter, the wording used for the LADO and the Virtual School, and the accessibility statement. All of these are drafted and in use as drafts.
22. The data-sharing agreement text. Should access be blocked until it is accepted?

**Numbers and defaults to confirm**

23. **How long records are kept.** The current setting is until the child turns 31, plus the specific periods in our legal log (L5, L10, L12, L17, L23 and L34). Do you follow the IRMS toolkit or the council's own schedule?
24. **Report limits.** Reports are capped at 5,000 words. Extra reports are capped at 10 without a reason and 20 at most for SENCos, and 5 and 10 for social workers.
25. **Amend permission.** Every council officer can amend plans until their admin withdraws it. Should it start withdrawn instead?
26. **Default access levels.** Parents get full or view-only access. A second school can read but not record unless the home school allows it.
27. **Sessions.** Expected sessions are created 6 weeks ahead by a nightly job.
28. **Set-up.** The order of the new-school set-up steps, and whether there is a standard spreadsheet layout for provision.
29. **Rights at 16.** At the end of compulsory school age, does the parent lose access automatically? Who confirms the young person's capacity, or who represents them?

**Other questions**

30. **Moving and closing records.** Which format should be used when a pupil moves school or a contract ends (for example CTF), and how should deletion be certified?
31. **Scanned plans.** Do councils send image-only scanned PDFs? If they do, text recognition (OCR) would be needed, which adds cost.
32. **Lost phones.** When a member of staff loses their phone, who resets their two-step verification, and how is their identity checked?
33. **Invite links.** Until email is connected, is it acceptable for a SENCo to see an invite link and pass it on?
34. **Old Excel files.** Does anyone still need to upload old .xls spreadsheets?

## 3. Before going live

35. **Assurance.** A penetration test, a full DPIA (our technical annex is ready), a data processing agreement with each school and council, and clinical and safeguarding sign-off. Who arranges each of these, and by when?
36. **Accessibility audit.** An independent WCAG 2.2 AA audit. A draft accessibility statement is already published.
37. **Run on the real hosting.** Repeat all our automated checks there (about 280 checks against a real database), test backup and restore, and schedule the nightly job.
38. **Production settings.** Turn off demo mode, set the public web address and secure cookies, and connect email, storage and the scanner.
39. **Existing data.** If any deployment already has real users, reset the default passwords and apply the audit lock before go-live.
40. **Offline app.** We will build this once hosting is decided.
41. **Code repository.** The work is committed locally and backed up, and is waiting to be pushed to GitHub when you are ready.
