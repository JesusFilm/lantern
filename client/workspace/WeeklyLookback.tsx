import { useEffect, useRef, useState } from "react";
import { ArrowRight, LoaderCircle, Sparkles } from "lucide-react";
import { objectiveTypes } from "./ObjectiveType.js";
import type { ObjectiveIdeas, HistoryDirection } from "../../shared/weekly-lookback.js";
import type { ObjectiveKind } from "../../shared/focus.js";
import { api } from "./api.js";
import { formatFocusDate } from "./focusDate.js";
import { lockPageScroll } from "./scrollLock.js";
import "./weekly-lookback.css";

export function ObjectiveIdeasPicker({kind, replacing, changing, onPick}: {
  kind?: ObjectiveKind;
  replacing: boolean;
  changing: boolean;
  onPick: (idea:HistoryDirection) => void;
}) {
  const [open, setOpen] = useState(false);
  const [ideas, setIdeas] = useState<ObjectiveIdeas>();
  const [error, setError] = useState("");
  const pending = useRef<AbortController | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!open) return;
    const el = dialog.current!;
    el.showModal();
    const unlock = lockPageScroll();
    return () => { pending.current?.abort(); el.close(); unlock(); };
  }, [open]);
  function dismiss() {
    // Close before React removes the dialog so the browser can restore focus.
    dialog.current?.close();
    setOpen(false);
  }
  async function generate() {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setIdeas(undefined);
    setError("");
    setOpen(true);
    try {
      const result = await api<ObjectiveIdeas>("/api/weekly-lookback/directions","POST",{kind},controller.signal);
      if (!controller.signal.aborted) setIdeas(result);
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message);
    }
  }
  return <div className="idea-entry">
    <button className={changing ? "idea-trigger" : "idea-trigger primary"} type="button" onClick={() => void generate()}><Sparkles size={16} aria-hidden="true"/>{changing ? "Change idea" : "Suggest objectives"}</button>
    {!changing && <small>AI compares your last four weeks of goals, including Only me entries, with your existing objectives.</small>}
    {open && <dialog ref={dialog} className="idea-dialog" aria-labelledby="idea-title" onCancel={e => { e.preventDefault(); dismiss(); }}>
      <header className="idea-heading"><h2 id="idea-title">Choose an objective</h2>
        <button type="button" onClick={dismiss} aria-label="Close suggestions">Close</button>
      </header>
      {error ? <><p role="alert">{error}</p><button type="button" onClick={() => void generate()}>Try again</button></> :
        !ideas ? <p className="idea-loading" role="status"><LoaderCircle aria-hidden="true" size={22}/>Finding starting points in your weekly goals…</p> :
        !ideas.directions.length ? <p role="status">{ideas.hasHistory ? "No distinct new objective stood out in your recent goals." : "No weekly goals in the last four weeks."}</p> :
        <>
          <p className="idea-hint">{replacing ? "Pick an idea to replace your current objective wording. You can edit it before saving." : "Pick an idea to start your draft. You can edit it before saving."}</p>
          <div className="idea-options">{ideas.directions.map(idea => <article key={idea.wording} className="idea-card">
            <button type="button" className="idea-pick" onClick={() => { setOpen(false); onPick(idea); }}>
              <span>{idea.wording}</span><ArrowRight aria-hidden="true" size={18}/>
            </button>
            {idea.kind && <small className="idea-meta">{objectiveTypes[idea.kind].label}{idea.initiative && " · " + idea.initiative.name}</small>}
            <details><summary>Why this idea?</summary>
              <p>{idea.why}</p>
              <div className="idea-sources">
                <h3>Weekly goals behind this idea</h3>
                <ul>{idea.sources.map((source,index) =>
                  <li key={index}>Week of {formatFocusDate(source.week)} · {source.title}</li>
                )}</ul>
              </div>
            </details>
          </article>)}</div>
        </>}
      {ideas?.directions.length ? <footer>Your career lead sees the wording you save. Weekly sources stay in this view.</footer> : null}
    </dialog>}
  </div>;
}
