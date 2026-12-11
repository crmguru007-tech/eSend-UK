import Link from "next/link";

/**
 * W3: accessibility statement. Councils and maintained schools must publish one for the services they use
 * (Public Sector Bodies (Websites and Mobile Applications) (No. 2) Accessibility Regulations 2018, regulation 8),
 * following the GOV.UK model statement. Draft until the WCAG 2.2 AA audit (W3) is done.
 */
export default function AccessibilityPage() {
  return (
    <main className="mx-auto max-w-3xl space-y-6 p-6 text-[15px] leading-relaxed">
      <h1 className="font-display text-3xl font-semibold">Accessibility statement for eSEND</h1>
      <p className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">
        Draft. The compliance status, known issues and dates are filled in after the independent WCAG 2.2 AA audit. The council or school publishing eSEND adds its own contact details.
      </p>
      <section className="space-y-2">
        <p>This statement applies to eSEND, the service schools, councils, health and care professionals and families use to manage Education, Health and Care plans.</p>
        <p>We want as many people as possible to be able to use it. You should be able to:</p>
        <ul className="list-disc pl-6">
          <li>change colours, contrast levels and fonts using browser or device settings</li>
          <li>zoom in up to 400% without the text spilling off the screen</li>
          <li>navigate most of the service using a keyboard or speech recognition software</li>
          <li>listen to most of the service using a screen reader (including recent versions of JAWS, NVDA and VoiceOver)</li>
        </ul>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">How accessible this service is</h2>
        <p>We have not yet completed a full audit. Parts we know may be hard to use: some long tables on small screens, and uploaded documents (such as scanned plans) that are not accessible PDFs.</p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Feedback and other formats</h2>
        <p>If you need information in a different format, such as large print, easy read, a translation, or a paper copy of a plan or letter, ask the school&apos;s SENCo or the council&apos;s SEND team. We will consider your request and get back to you within 10 working days.</p>
        <p>You can also tell eSEND how you want to hear from us, and in which language, under Alerts when you are signed in.</p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Enforcement procedure</h2>
        <p>
          The Equality and Human Rights Commission (EHRC) is responsible for enforcing the Public Sector Bodies (Websites and Mobile Applications) (No. 2) Accessibility Regulations 2018. If you are not happy with how we respond to your complaint, contact the Equality Advisory and Support Service (EASS).
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Technical information</h2>
        <p>eSEND aims to meet the Web Content Accessibility Guidelines version 2.2 AA standard. This statement was prepared on 11 December 2026 and will be reviewed after the audit.</p>
      </section>
      <p className="text-sm">
        <Link className="underline" href="/privacy">How we use information</Link> · <Link className="underline" href="/login">Sign in</Link>
      </p>
    </main>
  );
}
