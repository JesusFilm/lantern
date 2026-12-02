import { useId } from "react";
import type { Ref } from "react";
import type { ObjectiveAlignment, ObjectiveAlignmentChoice } from "../../shared/focus.js";
import { InitiativeIdentity } from "./InitiativeIdentity.js";
import type { InitiativeReadiness } from "./useDraftFocusWorkflow.js";
import { useAfterDelay } from "./useAfterDelay.js";

export const initiativeErrorId = "initiative-choices-error";

export function InitiativeChoices({ selection, readiness, recommended = [], error, groupRef, onInitiative, onOther, onRetry }: {
  selection: ObjectiveAlignmentChoice;
  readiness: InitiativeReadiness;
  recommended?: string[];
  /** Shown below the choices; marks the group invalid for assistive technology. */
  error?: string;
  groupRef?: Ref<HTMLFieldSetElement>;
  onInitiative: (id: string, checked: boolean) => void;
  onOther: (checked: boolean) => void;
  onRetry: () => void;
}) {
  const showLoading = useAfterDelay(readiness.status === "loading");
  return (
    <fieldset className="initiative-choices" ref={groupRef} aria-invalid={error ? true : undefined} aria-describedby={error ? initiativeErrorId : undefined}>
      <legend>Strategic initiatives</legend>
      <p className="muted">Select all that apply, or choose Other.</p>
      {readiness.status === "failed" ? <p role="alert">{readiness.error} <button type="button" onClick={onRetry}>Retry initiatives</button></p> :
        readiness.status === "loading" ? (showLoading ? <p role="status">Loading initiatives…</p> : null) : <>
          <div className="initiative-options">
            {!readiness.choices.length && <p className="muted">No active initiatives have been configured yet.</p>}
            {readiness.choices.map(item => <label className="initiative-option" key={item.id}>
              <input type="checkbox" aria-invalid={error ? true : undefined} aria-describedby={error ? initiativeErrorId : undefined} checked={selection.initiatives.some(choice => choice.id === item.id)}
                onChange={event => onInitiative(item.id, event.target.checked)} />
              <span><InitiativeIdentity name={item.name} appearance={item.appearance} />{recommended.includes(item.id) && <small>AI recommended</small>}{item.archived && <small>Archived · retained on this objective</small>}</span>
            </label>)}
            <label className="initiative-option initiative-other">
              <input type="checkbox" aria-invalid={error ? true : undefined} aria-describedby={error ? initiativeErrorId : undefined} checked={selection.other}
                onChange={event => onOther(event.target.checked)} />
              <span>Other — none of these apply</span>
            </label>
          </div>
        </>}
      {error && readiness.status !== "ready" && <p role="status">Wait for initiatives to load, or retry loading them before saving.</p>}
      {error && <p id={initiativeErrorId} role="alert">{error}</p>}
    </fieldset>
  );
}

export function AlignmentSummary({ alignment, note }: { alignment?: ObjectiveAlignment; note?: string }) {
  const noteId = useId();
  if (!alignment || (!alignment.other && !alignment.initiatives.length)) return null;
  return <div className="alignment-summary">
    <h3>Strategic initiatives</h3>
    {alignment.other ? <span className="badge">Other — none of these apply</span> :
      <ul aria-describedby={note ? noteId : undefined}>{alignment.initiatives.map(item => <li key={item.id}><InitiativeIdentity name={item.name} appearance={item.appearance} chip /></li>)}</ul>}
    {note && <p id={noteId} className="alignment-note muted">{note}</p>}
  </div>;
}
