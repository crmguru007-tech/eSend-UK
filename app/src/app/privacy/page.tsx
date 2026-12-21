import Link from "next/link";
import { NOTICES, PURPOSES } from "@/lib/privacy-notices";

/** Q21: plain-English privacy notices for each audience, with the lawful basis for each purpose. */
export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-3xl space-y-8 p-6 text-[15px] leading-relaxed">
      <div>
        <h1 className="font-display text-3xl font-semibold">How we use information</h1>
        <p className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">Draft for the school&apos;s data protection officer to check and complete before it is used.</p>
        <nav className="mt-3 flex flex-wrap gap-3 text-sm" aria-label="Choose a version">
          {NOTICES.map((n) => (
            <a key={n.audience} className="underline" href={`#${n.audience}`}>
              {n.title}
            </a>
          ))}
          <a className="underline" href="#purposes">
            Why we use it
          </a>
        </nav>
      </div>
      {NOTICES.map((n) => (
        <section key={n.audience} id={n.audience} className="space-y-2">
          <h2 className="text-xl font-semibold">{n.title}</h2>
          {n.paragraphs.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </section>
      ))}
      <section id="purposes" className="space-y-2">
        <h2 className="text-xl font-semibold">Why we use it, and the law that allows it</h2>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th scope="col" className="border p-2 text-left">What for</th>
              <th scope="col" className="border p-2 text-left">Lawful basis</th>
              <th scope="col" className="border p-2 text-left">Can you say no?</th>
            </tr>
          </thead>
          <tbody>
            {PURPOSES.map((p) => (
              <tr key={p.purpose}>
                <th scope="row" className="border p-2 text-left font-normal">{p.purpose}</th>
                <td className="border p-2">{p.basis}</td>
                <td className="border p-2">{p.optional ? "Yes, it is optional" : "No, the law requires it"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <p className="text-sm">
        <Link className="underline" href="/policies">
          Policies, cookies and company information
        </Link>{" "}
        ·{" "}
        <Link className="underline" href="/login">
          Back to sign in
        </Link>
      </p>
    </main>
  );
}
