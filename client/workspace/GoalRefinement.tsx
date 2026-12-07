import { useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import type { CoachCheckpoint, CoachSuggestion } from "../../shared/coach.js";
import { api } from "./api.js";

interface Props {
  context: CoachCheckpoint;
  focusId: string;
  version: number;
  earliest: string;
  structured?: boolean;
  feedback?: string;
  onUse: (wording: string) => void;
}

export function GoalRefinement({context, focusId, version, earliest, structured, feedback, onUse}: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [proposal, setProposal] = useState("");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [notice, setNotice] = useState("");
  const [date, setDate] = useState(context.date);
  const request = useRef<AbortController | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => () => request.current?.abort(), []);
  function keep() {
    request.current?.abort();
    setOpen(false);
    setBusy(false);
    setQuestion("");
    setAnswer("");
    setProposal("");
    setNotice("");
    requestAnimationFrame(() => trigger.current?.focus());
  }
  async function refine() {
    setOpen(true);
    if (structured && context.targetDate === undefined) {setNotice("Choose a target date or select No target date before refining."); return;}
    if (context.targetDate !== null && (!date || date < earliest || date > context.end)) {
      if (structured) setNotice("Choose a target date today or later, within this position focus period.");
      return;
    }
    const controller = new AbortController();
    request.current?.abort();
    request.current = controller;
    setBusy(true);
    setNotice("");
    try {
      const reply = await api<CoachSuggestion>("/api/coach/suggest", "POST", {
        stage:"goal", focusId, version, timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
        context:{...context, date, question, answer, ...(answer.trim() && {answers:[...context.answers,{question,answer}]})},
      }, controller.signal);
      if (controller.signal.aborted) return;
      if (reply.question && !answer.trim()) setQuestion(reply.question);
      else if (reply.goal && reply.goal.trim() !== context.goal.trim()) setProposal(reply.goal);
      else setNotice(reply.concern || "The coach has no wording change to suggest.");
    } catch (error) {
      if (!controller.signal.aborted) setNotice((error as Error).message);
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return <section className="goal-coaching" aria-label="Goal coaching">
    {feedback && <><h3><Sparkles size={16} aria-hidden="true" />AI coach feedback</h3><p>{feedback}</p></>}
    {!open ? <button ref={trigger} type="button" className="link" onClick={() => void refine()}>Refine this goal with AI</button> : <>
      <div aria-live="polite">
        {busy ? <p role="status">Refining your goal…</p> : proposal ? <>
          <h3>Suggested wording</h3><p className="goal-proposal">{proposal}</p>
        </> : notice ? <p role="status">{notice}</p> : question ? <label>{question}
          <textarea value={answer} maxLength={4000} onChange={event => setAnswer(event.target.value)} />
        </label> : structured ? null : <label>Target date for this goal
          <input type="date" min={earliest} max={context.end} value={date} onChange={event => setDate(event.target.value)} />
        </label>}
      </div>
      <div className="goal-coaching-actions">
        {proposal ? <button type="button" className="primary" onClick={() => onUse(proposal)}>Use this wording</button>
          : !busy && <button type="button" disabled={context.targetDate !== null && (!date || date < earliest || date > context.end) || (!!question && !answer.trim())} onClick={() => void refine()}>{notice ? "Try again" : "Suggest wording"}</button>}
        <button type="button" className="link" onClick={keep}>Keep original</button>
      </div>
    </>}
  </section>;
}
