import { useEffect, useId, useRef, useState } from "react";
import { ArrowRight, Info, LoaderCircle, Sparkles } from "lucide-react";
import { objectiveTypes } from "../../shared/objective-types.js";
import type { ObjectiveIdeas, HistoryDirection } from "../../shared/weekly-lookback.js";
import type { ObjectiveKind } from "../../shared/focus.js";
import { api } from "./api.js";
import { formatFocusDate } from "../../shared/focusDate.js";
import { lockPageScroll } from "./scrollLock.js";
import { useInlineHelp } from "./usePhoneLayout.js";
import "./weekly-lookback.css";

const reason = "Suggestions use your weekly goals from the last four weeks. Add a goal in My week to get started.";
const infoLabel = "Why are objective suggestions unavailable?";

function UnavailableHelp({ inline }: { inline: boolean }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (inline || !open) return;
    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("keydown", dismissOnEscape);
    return () => document.removeEventListener("keydown", dismissOnEscape);
  }, [open, inline]);
  if (inline) return <>
    <button type="button" className="idea-info" aria-label={infoLabel} aria-controls={id}
      aria-expanded={open} onClick={() => setOpen(!open)}><Info aria-hidden="true" size={19}/></button>
    <p className="idea-explanation" id={id} hidden={!open}>{reason}</p>
  </>;
  return <span className="idea-help" onMouseEnter={() => setOpen(true)}
    onMouseLeave={event => { if (!event.currentTarget.contains(document.activeElement)) setOpen(false); }}>
    <button type="button" className="idea-info" aria-label={infoLabel} aria-describedby={id}
      onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onClick={() => setOpen(true)}>
      <Info aria-hidden="true" size={19}/>
    </button>
    <span id={id} role="tooltip" className="idea-tooltip" hidden={!open}>{reason}</span>
  </span>;
}

export function ObjectiveIdeasPicker({kind, replacing, changing, onPick}: {
  kind?: ObjectiveKind;
  replacing: boolean;
  changing: boolean;
  onPick: (idea:HistoryDirection) => void;
}) {
  const inline = useInlineHelp();
  const [availability, setAvailability] = useState<"checking" | "empty" | "available" | "failed">("checking");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let pendingCheck: AbortController | undefined;
    function check() {
      if (document.visibilityState === "hidden") return;
      pendingCheck?.abort();
      const controller = new AbortController();
      pendingCheck = controller;
      api<Pick<ObjectiveIdeas, "hasHistory">>("/api/weekly-lookback/availability", "GET", undefined, controller.signal)
        .then(result => { if (!controller.signal.aborted) setAvailability(result.hasHistory ? "available" : "empty"); })
        .catch(() => { if (!controller.signal.aborted) setAvailability("failed"); });
    }
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      pendingCheck?.abort();
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [attempt]);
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
    <div className="idea-controls">
      <button disabled={availability !== "available"} className={changing ? "idea-trigger" : "idea-trigger primary"} type="button" onClick={() => void generate()}><Sparkles size={16} aria-hidden="true"/>{changing ? "Change idea" : "Suggest objectives"}</button>
      {availability === "empty" && <UnavailableHelp key={String(inline)} inline={inline}/>}
    </div>
    {availability === "failed" && <small role="status">Couldn’t check your weekly goals.{" "}
      <button type="button" className="link" onClick={() => { setAvailability("checking"); setAttempt(attempt + 1); }}>Try again</button>
    </small>}
    {availability === "available" && !changing && <small>AI compares your last four weeks of goals, including Only me entries, with your existing objectives.</small>}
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
