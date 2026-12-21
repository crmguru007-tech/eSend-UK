"use client";

import { useEffect, useState } from "react";
import { Button, Card } from "@/components/ui/primitives";

type Kind = "frontDoor" | "lado" | "virtualSchool";

const FIELDS: { kind: Kind; label: string; help: string; placeholder: string }[] = [
  {
    kind: "frontDoor",
    label: "Front door or MASH",
    help: "When anyone raises a safeguarding concern about a child at one of your schools, this address gets an email saying so. The email names no child: the receiving team contacts the school's safeguarding lead.",
    placeholder: "mash@council.gov.uk",
  },
  {
    kind: "lado",
    label: "LADO",
    help: "When a concern is about an adult who works or volunteers with children, the Local Authority Designated Officer gets an email (Keeping Children Safe in Education, Part 4). The email names no child or adult.",
    placeholder: "lado@council.gov.uk",
  },
  {
    kind: "virtualSchool",
    label: "Virtual School Head",
    help: "When a school marks a pupil as looked after or previously looked after, the Virtual School gets an email (Children Act 1989 s22(3B) and s23ZZA). The email names no child.",
    placeholder: "virtualschool@council.gov.uk",
  },
];

/** R1, R4 and R6: where the LA wants safeguarding, LADO and Virtual School emails to go. */
export function FrontDoorContact() {
  const [values, setValues] = useState<Record<Kind, string>>({ frontDoor: "", lado: "", virtualSchool: "" });
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    void fetch("/api/la/safeguarding-contact").then(async (r) => {
      if (!r.ok) return;
      const d = await r.json();
      setValues({ frontDoor: d.email ?? "", lado: d.lado ?? "", virtualSchool: d.virtualSchool ?? "" });
    });
  }, []);
  return (
    <Card className="space-y-3 p-4 text-sm">
      <h2 className="font-display text-lg font-semibold">Safeguarding contacts</h2>
      {FIELDS.map((f) => (
        <div key={f.kind} className="space-y-1">
          <p className="text-[var(--ink-muted)]">{f.help}</p>
          <label className="flex flex-wrap items-center gap-2">
            {f.label}
            <input
              type="email"
              className="min-w-64 rounded-md border border-[var(--line)] bg-white px-2 py-1"
              value={values[f.kind]}
              onChange={(e) => setValues({ ...values, [f.kind]: e.target.value })}
              placeholder={f.placeholder}
            />
            <Button
              size="sm"
              onClick={async () => {
                const body = f.kind === "frontDoor" ? { email: values[f.kind] } : { kind: f.kind, email: values[f.kind] };
                const r = await fetch("/api/la/safeguarding-contact", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
                setMsg(r.ok ? `${f.label} saved.` : "That is not a valid email address.");
              }}
            >
              Save
            </Button>
          </label>
        </div>
      ))}
      {msg && <p role="status">{msg}</p>}
    </Card>
  );
}
