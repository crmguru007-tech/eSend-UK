"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { ADULT_SCALE, PICTURE_SCALE, QUESTIONS, VERSION_LABELS, answerLines, type QuestionnaireVersion } from "@/lib/review-questionnaire";

type Q = {
  id: string;
  version: QuestionnaireVersion;
  respondentUserId: string | null;
  respondentLabel: string;
  status: string;
  answersJson: Record<string, string | number> | null;
  helpedBy: string | null;
  childAgrees: boolean | null;
  sentAt: string;
  returnedAt: string | null;
};

const field = "w-full rounded-md border border-[var(--line)] bg-white px-2 py-1 text-sm";

/** O4: review questionnaires. Families and pupils answer their own; a school lead completes a child's with them. */
export function QuestionnairesPanel({ pupilId }: { pupilId: string }) {
  const [items, setItems] = useState<Q[]>([]);
  const [lead, setLead] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const res = await fetch(`/api/reviews/questionnaires?pupilId=${pupilId}`);
    if (!res.ok) return;
    const d = await res.json();
    setItems(d.questionnaires);
    setLead(Boolean(d.lead));
  }, [pupilId]);
  useEffect(() => {
    void load();
  }, [load]);

  async function submit(body: Record<string, unknown>) {
    setMsg(null);
    const res = await fetch("/api/reviews/questionnaires", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await res.json().catch(() => ({}));
    setMsg(res.ok ? "Thank you. Your answers have been sent for the review." : Array.isArray(d.details) ? `Not sent yet: ${d.details.join("; ")}.` : `Could not send (${d.error ?? res.status}).`);
    void load();
    return res.ok;
  }

  if (items.length === 0) return null;
  return (
    <section className="space-y-3">
      <h2 className="font-display text-lg font-semibold">Review questionnaires</h2>
      {msg && <p className="text-sm text-[var(--ink-muted)]" role="status">{msg}</p>}
      {items.map((q) => (
        <Card key={q.id} className="space-y-2 p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <strong>{VERSION_LABELS[q.version]}</strong>
            <span className="flex items-center gap-2">
              {lead && <span className="text-[var(--ink-muted)]">{q.respondentLabel}</span>}
              <Badge tone={q.status === "RETURNED" ? "ok" : "neutral"}>{q.status === "RETURNED" ? "Returned" : "Waiting"}</Badge>
            </span>
          </div>
          {q.status === "RETURNED" && q.answersJson ? (
            <div className="space-y-1">
              {answerLines(q.version, q.answersJson).map((l, i) => (
                <p key={i}>{l}</p>
              ))}
              {q.helpedBy && <p className="text-[var(--ink-muted)]">Helped by: {q.helpedBy}</p>}
              {q.childAgrees !== null && <p className="text-[var(--ink-muted)]">{q.childAgrees ? "The child agreed these are their views." : "The child did not confirm these are their views."}</p>}
            </div>
          ) : (
            <QuestionnaireForm q={q} onBehalf={!q.respondentUserId && lead} submit={submit} />
          )}
        </Card>
      ))}
    </section>
  );
}

function QuestionnaireForm({ q, onBehalf, submit }: { q: Q; onBehalf: boolean; submit: (b: Record<string, unknown>) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string | number>>({});
  const [helpedBy, setHelpedBy] = useState("");
  const [agrees, setAgrees] = useState(true);
  const child = q.version === "CHILD";
  const scale = child ? PICTURE_SCALE.map((s) => ({ value: s.value as number, label: `${s.picture} ${s.label}` })) : ADULT_SCALE.map((s) => ({ value: s.value as number, label: s.label }));
  if (!q.respondentUserId && !onBehalf) return <p className="text-[var(--ink-muted)]">To be completed with school staff.</p>;
  if (!open) return <Button size="sm" onClick={() => setOpen(true)}>{onBehalf ? "Complete with the child" : "Answer the questionnaire"}</Button>;
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await submit({ id: q.id, answers, ...(onBehalf ? { helpedBy, childAgrees: agrees } : {}) });
        if (ok) setOpen(false);
      }}
    >
      {QUESTIONS[q.version].map((question) => (
        <fieldset key={question.id} className="space-y-1">
          <legend className="font-medium">
            {question.text}
            {question.required ? " (needed)" : ""}
          </legend>
          {question.kind === "scale" ? (
            <div className="flex flex-wrap gap-2">
              {scale.map((s) => (
                <label key={s.value} className={`flex cursor-pointer items-center gap-1 rounded-md border px-2 py-1 ${answers[question.id] === s.value ? "border-[var(--brand,#2563eb)] bg-[var(--surface-2,#eef2ff)]" : "border-[var(--line)]"}`}>
                  <input type="radio" name={`${q.id}-${question.id}`} value={s.value} checked={answers[question.id] === s.value} onChange={() => setAnswers({ ...answers, [question.id]: s.value })} />
                  <span className={child ? "text-base" : ""}>{s.label}</span>
                </label>
              ))}
            </div>
          ) : (
            <textarea className={field} rows={2} value={String(answers[question.id] ?? "")} onChange={(e) => setAnswers({ ...answers, [question.id]: e.target.value })} />
          )}
        </fieldset>
      ))}
      {onBehalf && (
        <>
          <label className="block">
            Who helped the child, and how (for example: &quot;Ms Khan, TA, read the questions aloud&quot;)
            <input className={field} value={helpedBy} onChange={(e) => setHelpedBy(e.target.value)} required />
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={agrees} onChange={(e) => setAgrees(e.target.checked)} /> The child agreed these are their views
          </label>
        </>
      )}
      <div className="flex gap-2">
        <Button size="sm" type="submit">Send answers</Button>
        <Button size="sm" variant="ghost" type="button" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </form>
  );
}
