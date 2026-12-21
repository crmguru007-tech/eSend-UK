import Link from "next/link";
import { AI_STATEMENT, PROCESSING_TERMS, ROLES, SECURITY, SERVICE, STORAGE, SUBPROCESSORS, companyDetails, isConfirmed } from "@/lib/company-policies";

export const dynamic = "force-dynamic";

const cell = "border p-2 align-top";

/** Public policies page: company details, roles, cookies, suppliers, AI, service, security and equality. */
export default function PoliciesPage() {
  const c = companyDetails();
  const details: [string, string][] = [
    ["Company name", c.name],
    ["Company number", c.number],
    ["Registered in", c.registeredIn],
    ["Registered office", c.registeredOffice],
    ["Contact email", c.contactEmail],
    ["Phone", c.phone],
    ["Information Commissioner registration number", c.icoRegistration],
    ["Director responsible for security", c.securityDirector],
    ["Data protection officer", c.dpoContact],
    ["Support hours", c.supportHours],
  ];
  return (
    <main className="mx-auto max-w-3xl space-y-8 p-6 text-[15px] leading-relaxed">
      <div>
        <h1 className="font-display text-3xl font-semibold">Policies and company information</h1>
        <p className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">
          Draft for our solicitor and data protection officer to approve. Statements about hosting, backups and suppliers apply once the live service runs on its UK hosting.
        </p>
        <p className="mt-3 text-sm">
          eSEND is software used by schools, councils and professionals. It is not the council, and nothing in it is legal advice. For advice about an Education, Health and Care plan, families can contact their local SEND information, advice and support service (SENDIASS), free of charge.
        </p>
        <nav className="mt-3 flex flex-wrap gap-3 text-sm" aria-label="On this page">
          {[
            ["company", "Who we are"],
            ["roles", "Who is in charge of the information"],
            ["cookies", "Cookies"],
            ["suppliers", "Our suppliers"],
            ["terms", "Data processing terms"],
            ["ai", "Artificial intelligence"],
            ["service", "Service description"],
            ["security", "Security"],
            ["equality", "Equality and accessibility"],
          ].map(([id, label]) => (
            <a key={id} className="underline" href={`#${id}`}>
              {label}
            </a>
          ))}
        </nav>
      </div>

      <section id="company" className="space-y-2">
        <h2 className="text-xl font-semibold">Who we are</h2>
        <dl className="grid grid-cols-1 gap-x-4 gap-y-1 sm:grid-cols-[16rem_1fr]">
          {details.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="font-medium">{k}</dt>
              <dd className={isConfirmed(v) ? "" : "text-[var(--ink-muted)]"}>{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section id="roles" className="space-y-2">
        <h2 className="text-xl font-semibold">Who is in charge of the information</h2>
        <p>The organisation that decides why and how information is used is the controller. A company that only follows its instructions is the processor.</p>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th scope="col" className={`${cell} text-left`}>Information</th>
              <th scope="col" className={`${cell} text-left`}>Who decides (controller)</th>
              <th scope="col" className={`${cell} text-left`}>eSEND&apos;s role</th>
            </tr>
          </thead>
          <tbody>
            {ROLES.map((r) => (
              <tr key={r.use}>
                <th scope="row" className={`${cell} text-left font-normal`}>{r.use}</th>
                <td className={cell}>{r.whoDecides}</td>
                <td className={cell}>{r.eSend}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>
          The privacy notice for each audience, including a version for children, is on{" "}
          <Link className="underline" href="/privacy">
            How we use information
          </Link>
          .
        </p>
      </section>

      <section id="cookies" className="space-y-2">
        <h2 className="text-xl font-semibold">Cookies and similar storage</h2>
        <p>eSEND uses no analytics, advertising or tracking cookies, and does not follow what you do to nudge you. It stores only what the service needs to work, so there is nothing to switch on or off.</p>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th scope="col" className={`${cell} text-left`}>Name</th>
              <th scope="col" className={`${cell} text-left`}>Type</th>
              <th scope="col" className={`${cell} text-left`}>What it is for</th>
              <th scope="col" className={`${cell} text-left`}>How long</th>
              <th scope="col" className={`${cell} text-left`}>Why it is allowed</th>
            </tr>
          </thead>
          <tbody>
            {STORAGE.map((s) => (
              <tr key={s.name}>
                <th scope="row" className={`${cell} text-left font-normal`}>{s.name}</th>
                <td className={cell}>{s.kind}</td>
                <td className={cell}>{s.purpose}</td>
                <td className={cell}>{s.lasts}</td>
                <td className={cell}>{s.needed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section id="suppliers" className="space-y-2">
        <h2 className="text-xl font-semibold">Our suppliers (sub-processors)</h2>
        <p>We use a supplier that handles personal data only with each customer&apos;s prior written approval, under a contract with the same protections. We tell customers before any change to this list.</p>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th scope="col" className={`${cell} text-left`}>What for</th>
              <th scope="col" className={`${cell} text-left`}>Supplier</th>
              <th scope="col" className={`${cell} text-left`}>Where the data is</th>
              <th scope="col" className={`${cell} text-left`}>Status</th>
            </tr>
          </thead>
          <tbody>
            {SUBPROCESSORS.map((s) => (
              <tr key={s.what}>
                <th scope="row" className={`${cell} text-left font-normal`}>{s.what}</th>
                <td className={cell}>{s.supplier}</td>
                <td className={cell}>{s.where}</td>
                <td className={cell}>{s.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section id="terms" className="space-y-2">
        <h2 className="text-xl font-semibold">Data processing terms</h2>
        <p>Every customer contract includes these terms (UK GDPR Article 28). The full contract is available on request.</p>
        <ul className="list-disc pl-6">
          {PROCESSING_TERMS.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </section>

      <section id="ai" className="space-y-2">
        <h2 className="text-xl font-semibold">Artificial intelligence</h2>
        <ul className="list-disc pl-6">
          {AI_STATEMENT.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
      </section>

      <section id="service" className="space-y-2">
        <h2 className="text-xl font-semibold">Service description</h2>
        {SERVICE.map((s) => (
          <div key={s.heading}>
            <h3 className="font-medium">{s.heading}</h3>
            <p>{s.text}</p>
          </div>
        ))}
      </section>

      <section id="security" className="space-y-2">
        <h2 className="text-xl font-semibold">Security</h2>
        <ul className="list-disc pl-6">
          {SECURITY.map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ul>
        <p>To report a security problem, email the contact address above.</p>
      </section>

      <section id="equality" className="space-y-2">
        <h2 className="text-xl font-semibold">Equality and accessibility</h2>
        <p>
          We do not treat anyone less favourably because of a protected characteristic under the Equality Act 2010, and we make reasonable adjustments for disabled people who use eSEND. How to ask for one, and what we know is not yet accessible, is in the{" "}
          <Link className="underline" href="/accessibility">
            accessibility statement
          </Link>
          .
        </p>
      </section>

      <p className="text-sm">
        <Link className="underline" href="/privacy">How we use information</Link> · <Link className="underline" href="/accessibility">Accessibility</Link> ·{" "}
        <Link className="underline" href="/login">Sign in</Link>
      </p>
    </main>
  );
}
