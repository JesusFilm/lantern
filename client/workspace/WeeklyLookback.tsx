import { useEffect, useRef, useState } from "react";
import type { HistoryDirection, HistoryGoal, WeeklyLookback as History } from "../../shared/weekly-lookback.js";
import { goalStatusLabels } from "../../shared/weekly.js";
import { api } from "./api.js";
import { formatFocusDate } from "./focusDate.js";
import "./weekly-lookback.css";

type Props = { guided?: boolean; available: boolean; value: string; onChange: (text: string) => void };

function report(goal: HistoryGoal) {
  return goal.status && goal.reported ? formatFocusDate(goal.reported) + " reported " + goalStatusLabels[goal.status] : "";
}

export function WeeklyLookback(props: Props) {
  const [open, setOpen] = useState(false);
  return <section className="lookback" aria-label="Weekly goal look-back">
    <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Close weekly goals" : "Look back at my weekly goals"}</button>
    {open && <HistoryPanel {...props} />}
  </section>;
}

function HistoryPanel({guided, available, value, onChange}: Props) {
  const [history, setHistory] = useState<History>();
  const [error, setError] = useState("");
  const [directions, setDirections] = useState<HistoryDirection[]>();
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [intent, setIntent] = useState("");
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void api<History>("/api/weekly-lookback", "GET", undefined, controller.signal).then(setHistory)
      .catch((e: Error) => { if (!controller.signal.aborted) setError(e.message); });
    return () => { controller.abort(); pending.current?.abort(); };
  }, []);
  async function synthesize() {
    if (!history) return;
    const controller = new AbortController();
    pending.current = controller;
    setBusy(true); setError(""); setDirections(undefined);
    try {
      const response = await api<{directions: HistoryDirection[]}>("/api/weekly-lookback/directions","POST",{revision:history.revision},controller.signal);
      setDirections(response.directions);
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    } finally { setBusy(false); }
  }
  function apply() {
    const records = guided ? history?.goals.filter(goal => chosen.includes(goal.id)).map(goal =>
      ["Week of " + goal.week + " · Planned: " + goal.title, goal.detail, goal.completed ? "Marked complete" : "", report(goal)].filter(Boolean).join(" · ")) ?? [] : [];
    const next = [value.trim(), ...records, intent.trim()].filter(Boolean).join("\n\n");
    if (next.length > 10000) { setError("Choose fewer goals or shorten your wording to fit the writing field."); return; }
    onChange(next); setIntent(""); setChosen([]); setDirections(undefined); setError("");
  }
  return <div className="lookback-panel">
    <h3>My recent weekly goals</h3>
    <p>Your private look-back covers four weeks. Your career lead can see the wording you save in your focus.</p>
    {error && <p role="alert">{error}</p>}
    {!history ? !error && <p role="status">Loading goals…</p> : !history.goals.length ? <p>No recent weekly goals.</p> : <>
      {[...new Set(history.goals.map(goal => goal.week))].map(week => <section key={week}>
        <h4>Week of {formatFocusDate(week)}</h4>
        {history.goals.filter(goal => goal.week === week).map(goal => <article key={goal.id}>
          {guided ? <label><input type="checkbox" checked={chosen.includes(goal.id)} onChange={e => setChosen(e.target.checked ? [...chosen,goal.id] : chosen.filter(id => id !== goal.id))} /> {goal.title}</label> : <strong>{goal.title}</strong>}
          {goal.detail && <p>{goal.detail}</p>}
          <small>{[goal.completed ? "Marked complete" : "Weekly plan", goal.visibility === "private" ? "Only me" : goal.visibility === "lead" ? "Career lead" : "Team", report(goal)].filter(Boolean).join(" · ")}</small>
        </article>)}
      </section>)}
      {available && <section>
        <h4>Possible directions</h4>
        <p>Ask the AI coach to compare the goals shown here, including Only me entries.</p>
        <button type="button" disabled={busy} onClick={synthesize}>{busy ? "Comparing goals…" : "Suggest directions with AI"}</button>
        {directions?.length === 0 && <p>The coach found no clear direction. You can start with your own idea.</p>}
        {directions?.map((direction,index) => <article key={index}>
          <strong>{direction.wording}</strong>
          <ul>{history.goals.filter(g => direction.sources.includes(g.id)).map(g => <li key={g.id}>{formatFocusDate(g.week)} · {g.title}</li>)}</ul>
          <button type="button" onClick={() => { setIntent(direction.wording); setChosen(direction.sources); }}>Choose this direction</button>
        </article>)}
        {!!directions?.length && <button type="button" onClick={() => setDirections(undefined)}>Dismiss suggestions</button>}
      </section>}
      {(guided || chosen.length > 0) && <div className="field">
        <label htmlFor="lookback-intent">What do you want to continue or change?</label>
        <textarea id="lookback-intent" maxLength={4000} value={intent} onChange={e => setIntent(e.target.value)} />
        <button type="button" disabled={!intent.trim() && (!guided || !chosen.length)} onClick={apply}>{guided ? "Add to Your work" : "Add to Objective"}</button>
      </div>}
    </>}
  </div>;
}
