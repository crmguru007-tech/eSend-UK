"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { SERVICE_TYPES } from "@/lib/advice-rules";

const field = "w-full rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";

type Service = { id: string; name: string; serviceType: string; leadName: string; leadEmail: string; area: string | null; active: boolean };
const SERVICE_LABELS: Record<string, string> = {
  EP: "Educational psychology",
  SALT: "Speech and language therapy",
  OT: "Occupational therapy",
  PAEDIATRICS: "Paediatrics (health advice)",
  CAMHS: "CAMHS",
  SOCIAL_CARE: "Social care",
  SENSORY: "Sensory support (QTVI, QTOD)",
  CAREERS: "Careers and preparing for adulthood",
  SCHOOL: "School",
  MOD: "Ministry of Defence",
  OTHER: "Other",
};

/** U8: the services the LA asks for advice, each with a lead who gets escalations. LA admin edits. */
export function ServiceDirectory() {
  const [rows, setRows] = useState<Service[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [f, setF] = useState<Partial<Service>>({ serviceType: "EP", active: true });
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/services");
    if (!r.ok) return;
    const j = await r.json();
    setRows(j.services);
    setCanEdit(j.canEdit);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  async function save() {
    const r = await fetch("/api/services", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(f) });
    const j = await r.json().catch(() => ({}));
    setMsg(r.ok ? "Saved." : `Could not save (${j.error ?? r.status}).`);
    if (r.ok) setF({ serviceType: "EP", active: true });
    void load();
  }
  return (
    <Card className="space-y-2 p-4 text-sm">
      <h2 className="font-display text-lg font-semibold">Advice services</h2>
      <p className="text-[var(--ink-muted)]">Used when you ask for all the statutory advice at once. The lead gets the escalation when advice is 5 working days late.</p>
      {msg && <p role="status">{msg}</p>}
      <ul className="space-y-1">
        {rows.map((s) => (
          <li key={s.id} className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {s.name} ({SERVICE_LABELS[s.serviceType] ?? s.serviceType}). Lead: {s.leadName}, {s.leadEmail}
              {s.area ? `. Area: ${s.area}` : ""}
            </span>
            <span className="flex items-center gap-2">
              <Badge tone={s.active ? "ok" : "neutral"}>{s.active ? "In use" : "Not in use"}</Badge>
              {canEdit && (
                <Button size="sm" variant="ghost" onClick={() => setF(s)}>
                  Edit
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {canEdit && (
        <div className="space-y-2 border-t border-[var(--line)] pt-2">
          <p className="font-medium">{f.id ? "Edit service" : "Add a service"}</p>
          <div className="grid grid-cols-2 gap-2">
            <input className={field} placeholder="Service name" aria-label="Service name" value={f.name ?? ""} onChange={(e) => setF({ ...f, name: e.target.value })} />
            <select className={field} aria-label="Type" value={f.serviceType} onChange={(e) => setF({ ...f, serviceType: e.target.value })}>
              {SERVICE_TYPES.map((t) => (
                <option key={t} value={t}>
                  {SERVICE_LABELS[t] ?? t}
                </option>
              ))}
            </select>
            <input className={field} placeholder="Lead's name" aria-label="Lead's name" value={f.leadName ?? ""} onChange={(e) => setF({ ...f, leadName: e.target.value })} />
            <input className={field} type="email" placeholder="Lead's work email" aria-label="Lead's email" value={f.leadEmail ?? ""} onChange={(e) => setF({ ...f, leadEmail: e.target.value })} />
            <input className={field} placeholder="Area covered (optional)" aria-label="Area" value={f.area ?? ""} onChange={(e) => setF({ ...f, area: e.target.value })} />
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={f.active !== false} onChange={(e) => setF({ ...f, active: e.target.checked })} /> In use
            </label>
          </div>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => void save()}>
              Save
            </Button>
            {f.id && (
              <Button size="sm" variant="ghost" onClick={() => setF({ serviceType: "EP", active: true })}>
                Cancel
              </Button>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

type Entry = {
  id: string;
  name: string;
  organisationId: string | null;
  intakeChannel: string;
  intakeEmail: string | null;
  portalUrl: string | null;
  postalAddress: string | null;
  ownFormRequired: boolean;
  ownFormUrl: string | null;
  expectedEvidenceJson: string[] | null;
  sendiassName: string | null;
  sendiassPhone: string | null;
  sendiassUrl: string | null;
  localOfferUrl: string | null;
  postcodesJson: string[] | null;
  verifiedAt: string | null;
  ownerName: string | null;
};
type Form = Record<string, string | boolean>;
const CHANNEL_LABELS: Record<string, string> = { PORTAL: "Online portal", SECURE_EMAIL: "Secure email", POST: "Post", API: "Direct link (API)" };

/** T8: how each council takes requests, what it expects, and who its SENDIASS is. System admin keeps it. */
export function LaDirectory() {
  const [rows, setRows] = useState<Entry[]>([]);
  const [f, setF] = useState<Form>({ intakeChannel: "SECURE_EMAIL" });
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const r = await fetch("/api/admin/la-directory");
    if (r.ok) setRows((await r.json()).entries);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const edit = (e: Entry) =>
    setF({
      id: e.id,
      name: e.name,
      organisationId: e.organisationId ?? "",
      intakeChannel: e.intakeChannel,
      intakeEmail: e.intakeEmail ?? "",
      portalUrl: e.portalUrl ?? "",
      postalAddress: e.postalAddress ?? "",
      ownFormRequired: e.ownFormRequired,
      ownFormUrl: e.ownFormUrl ?? "",
      expectedEvidence: (e.expectedEvidenceJson ?? []).join(", "),
      sendiassName: e.sendiassName ?? "",
      sendiassPhone: e.sendiassPhone ?? "",
      sendiassUrl: e.sendiassUrl ?? "",
      localOfferUrl: e.localOfferUrl ?? "",
      postcodes: (e.postcodesJson ?? []).join(", "),
      ownerName: e.ownerName ?? "",
      verified: false,
    });
  async function save() {
    const list = (v: unknown) => String(v ?? "").split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
    const body = { ...f, organisationId: f.organisationId || null, expectedEvidence: list(f.expectedEvidence), postcodes: list(f.postcodes).map((x) => x.toUpperCase()) };
    const r = await fetch("/api/admin/la-directory", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    setMsg(r.ok ? "Saved." : j.error === "INVALID_URL" ? "Web addresses must start with https://." : `Could not save (${j.error ?? r.status}).`);
    if (r.ok) setF({ intakeChannel: "SECURE_EMAIL" });
    void load();
  }
  const box = (k: string, label: string) => (
    <input className={field} placeholder={label} aria-label={label} value={String(f[k] ?? "")} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
  );
  return (
    <Card className="space-y-2 p-4 text-sm">
      <h2 className="font-display text-lg font-semibold">Council directory</h2>
      <p className="text-[var(--ink-muted)]">How each council takes requests for an EHC needs assessment. Families and schools see this when they choose where a request goes.</p>
      {msg && <p role="status">{msg}</p>}
      <ul className="space-y-1">
        {rows.map((e) => (
          <li key={e.id} className="flex flex-wrap items-center justify-between gap-2">
            <span>
              {e.name}: {CHANNEL_LABELS[e.intakeChannel] ?? e.intakeChannel}
              {e.intakeEmail ? ` (${e.intakeEmail})` : ""}
              {e.postcodesJson?.length ? `. Postcodes ${e.postcodesJson.join(", ")}` : ""}
            </span>
            <span className="flex items-center gap-2">
              <Badge tone={e.verifiedAt ? "ok" : "warn"}>{e.verifiedAt ? `Checked ${new Date(e.verifiedAt).toLocaleDateString("en-GB")}` : "Not checked"}</Badge>
              <Button size="sm" variant="ghost" onClick={() => edit(e)}>
                Edit
              </Button>
            </span>
          </li>
        ))}
      </ul>
      <div className="space-y-2 border-t border-[var(--line)] pt-2">
        <p className="font-medium">{f.id ? "Edit council" : "Add a council"}</p>
        <div className="grid grid-cols-2 gap-2">
          {box("name", "Council name")}
          <select className={field} aria-label="How it takes requests" value={String(f.intakeChannel)} onChange={(e) => setF({ ...f, intakeChannel: e.target.value })}>
            {Object.entries(CHANNEL_LABELS).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
          {box("intakeEmail", "Secure email address")}
          {box("portalUrl", "Portal web address (https://)")}
          {box("postalAddress", "Postal address")}
          {box("ownFormUrl", "Council's own form (https://)")}
          {box("expectedEvidence", "Usually expects (e.g. ep, attainment)")}
          {box("postcodes", "Postcode districts (e.g. AT1, AT2)")}
          {box("sendiassName", "SENDIASS name")}
          {box("sendiassPhone", "SENDIASS phone")}
          {box("sendiassUrl", "SENDIASS web address (https://)")}
          {box("localOfferUrl", "Local offer (https://)")}
          {box("organisationId", "eSEND organisation id (if on eSEND)")}
          {box("ownerName", "Who keeps this entry")}
        </div>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={Boolean(f.ownFormRequired)} onChange={(e) => setF({ ...f, ownFormRequired: e.target.checked })} /> The council needs its own form as well
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={Boolean(f.verified)} onChange={(e) => setF({ ...f, verified: e.target.checked })} /> I have checked this with the council today
        </label>
        <div className="flex gap-2">
          <Button size="sm" disabled={!f.name} onClick={() => void save()}>
            Save
          </Button>
          {Boolean(f.id) && (
            <Button size="sm" variant="ghost" onClick={() => setF({ intakeChannel: "SECURE_EMAIL" })}>
              Cancel
            </Button>
          )}
        </div>
      </div>
    </Card>
  );
}
