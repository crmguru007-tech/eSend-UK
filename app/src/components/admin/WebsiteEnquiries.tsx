"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card, EmptyState } from "@/components/ui/primitives";
import { INTERESTS, ORG_TYPES, STATUSES } from "@/lib/website-enquiries-labels";

type Enquiry = {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  organisation: string;
  orgType: string;
  jobTitle: string | null;
  interest: string;
  message: string;
  pupilCount: number | null;
  marketingOptIn: boolean;
  sourceUrl: string | null;
  status: string;
  notes: string | null;
  handledAt: string | null;
  createdAt: string;
};

const STATUS_LABEL: Record<string, string> = { NEW: "New", CONTACTED: "Contacted", QUALIFIED: "Qualified", CLOSED: "Closed", SPAM: "Spam" };
const STATUS_TONE: Record<string, "info" | "warn" | "ok" | "neutral" | "danger"> = { NEW: "info", CONTACTED: "warn", QUALIFIED: "ok", CLOSED: "neutral", SPAM: "danger" };
const field = "rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";

function when(iso: string) {
  return new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
}

/** eSEND 360 website: work through enquiries from the public form. */
export function WebsiteEnquiries() {
  const [filter, setFilter] = useState<string>("");
  const [rows, setRows] = useState<Enquiry[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    const r = await fetch(`/api/admin/enquiries${filter ? `?status=${filter}` : ""}`);
    if (r.ok) {
      const j = await r.json();
      setRows(j.enquiries);
      setCounts(j.counts ?? {});
    }
    setLoading(false);
  }, [filter]);
  useEffect(() => {
    void load();
  }, [load]);

  async function update(id: string, body: Record<string, unknown>, done: string) {
    const r = await fetch(`/api/admin/enquiries/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setMsg(r.ok ? done : "That didn't save. Please try again.");
    if (r.ok) await load();
  }

  async function erase(id: string) {
    if (!window.confirm("Erase this enquiry and the sender's details? This cannot be undone.")) return;
    const r = await fetch(`/api/admin/enquiries/${id}`, { method: "DELETE" });
    setMsg(r.ok ? "Enquiry erased." : "That didn't work. Please try again.");
    if (r.ok) {
      setOpen(null);
      await load();
    }
  }

  async function download() {
    const r = await fetch("/api/admin/enquiries/export");
    if (!r.ok) return setMsg("The download needs your password confirmed. Please try again.");
    const blob = await r.blob();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `esend360-enquiries-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const total = Object.values(counts).reduce((a, b) => a + b, 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {[["", `All (${total})`], ...STATUSES.map((s) => [s, `${STATUS_LABEL[s]} (${counts[s] ?? 0})`])].map(([value, label]) => (
          <Button key={value || "all"} size="sm" variant={filter === value ? "primary" : "secondary"} onClick={() => setFilter(value)}>
            {label}
          </Button>
        ))}
        <span className="flex-1" />
        <Button size="sm" variant="soft" onClick={download} disabled={!total}>
          Download CSV
        </Button>
      </div>
      {msg && <p className="text-sm text-[var(--ink-muted)]" role="status">{msg}</p>}
      {!loading && rows.length === 0 && <EmptyState title="No enquiries here yet" body="When someone sends the form on the eSEND 360 website, it appears here and you get an alert." />}
      {rows.map((e) => {
        const isOpen = open === e.id;
        return (
          <Card key={e.id} className="p-4 text-sm">
            <button type="button" className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 text-left" onClick={() => setOpen(isOpen ? null : e.id)} aria-expanded={isOpen}>
              <Badge tone={STATUS_TONE[e.status] ?? "neutral"}>{STATUS_LABEL[e.status] ?? e.status}</Badge>
              <span className="font-semibold text-[var(--ink)]">{e.name}</span>
              <span className="text-[var(--ink-muted)]">{e.organisation}</span>
              <span className="text-[var(--ink-faint)]">· {INTERESTS[e.interest as keyof typeof INTERESTS] ?? e.interest}</span>
              <span className="ml-auto text-xs text-[var(--ink-faint)]">{when(e.createdAt)}</span>
            </button>
            {isOpen && (
              <div className="mt-3 space-y-3 border-t border-[var(--line)] pt-3">
                <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
                  <div><dt className="inline text-[var(--ink-faint)]">Email: </dt><dd className="inline"><a className="text-[var(--accent)] underline" href={`mailto:${e.email}`}>{e.email}</a></dd></div>
                  {e.phone && <div><dt className="inline text-[var(--ink-faint)]">Phone: </dt><dd className="inline">{e.phone}</dd></div>}
                  <div><dt className="inline text-[var(--ink-faint)]">Organisation type: </dt><dd className="inline">{ORG_TYPES[e.orgType as keyof typeof ORG_TYPES] ?? e.orgType}</dd></div>
                  {e.jobTitle && <div><dt className="inline text-[var(--ink-faint)]">Role: </dt><dd className="inline">{e.jobTitle}</dd></div>}
                  {e.pupilCount !== null && <div><dt className="inline text-[var(--ink-faint)]">Pupils with EHCPs: </dt><dd className="inline">{e.pupilCount}</dd></div>}
                  <div><dt className="inline text-[var(--ink-faint)]">Product news: </dt><dd className="inline">{e.marketingOptIn ? "Yes, opted in" : "No"}</dd></div>
                  <div><dt className="inline text-[var(--ink-faint)]">Reference: </dt><dd className="inline font-mono">{e.id.slice(-8).toUpperCase()}</dd></div>
                </dl>
                <p className="whitespace-pre-wrap rounded-lg bg-[var(--surface-2)] p-3 text-[var(--ink)]">{e.message}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="text-[var(--ink-muted)]" htmlFor={`st-${e.id}`}>Status</label>
                  <select id={`st-${e.id}`} className={field} value={e.status} onChange={(ev) => update(e.id, { status: ev.target.value }, "Status updated.")}>
                    {STATUSES.map((s) => (
                      <option key={s} value={s}>{STATUS_LABEL[s]}</option>
                    ))}
                  </select>
                  <a className="text-sm font-medium text-[var(--accent)] underline" href={`mailto:${e.email}?subject=${encodeURIComponent("Your eSEND 360 enquiry")}`}>Reply by email</a>
                </div>
                <div className="space-y-1">
                  <label className="text-[var(--ink-muted)]" htmlFor={`n-${e.id}`}>Internal notes (never shown to the sender)</label>
                  <textarea id={`n-${e.id}`} className={`${field} block w-full`} rows={3} value={notes[e.id] ?? e.notes ?? ""} onChange={(ev) => setNotes({ ...notes, [e.id]: ev.target.value })} />
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => update(e.id, { notes: notes[e.id] ?? e.notes ?? "" }, "Notes saved.")}>Save notes</Button>
                    <Button size="sm" variant="danger" onClick={() => erase(e.id)}>Erase enquiry</Button>
                  </div>
                </div>
              </div>
            )}
          </Card>
        );
      })}
    </div>
  );
}
