import { useId, useState } from "react";
import { formatFocusDate, localToday } from "../../shared/focusDate.js";
import "./goal-target-date.css";

export function goalDateError(value: string | null | undefined, saved: string | null | undefined,
  start: string, end: string, required: boolean) {
  if (value === null) return "";
  if (!value) return required ? "Choose a target date or select No target date." : "";
  const earliest = start > localToday() ? start : localToday();
  if (value < start || value > end || (value !== saved && value < earliest))
    return earliest > end ? "This focus has ended. Choose No target date or extend the focus period." :
      "Choose a target date between " + formatFocusDate(earliest) + " and " + formatFocusDate(end) + ".";
  return "";
}

export function GoalTargetDate({ value, saved, start, end, required = true, attempted = false, id, onChange }: {
  value: string | null | undefined; saved?: string | null; start: string; end: string;
  required?: boolean; attempted?: boolean; id: string; onChange: (value: string | null) => void;
}) {
  const errorId = useId();
  const [invalid, setInvalid] = useState(false);
  const error = goalDateError(value, saved, start, end, required);
  const showError = (attempted || invalid) && !!error;
  const earliest = start > localToday() ? start : localToday();
  return <div className="field goal-target-field">
    <label htmlFor={id}>Target date</label>
    <div className="goal-target-controls">
      <input id={id} name="targetDate" type="date" disabled={value === null}
        required={required && value !== null} min={value && value === saved ? start : earliest} max={end}
        aria-invalid={showError} aria-describedby={showError ? errorId : undefined} value={value ?? ""}
        onInvalid={event => {event.preventDefault(); setInvalid(true); event.currentTarget.focus();}}
        onChange={event => onChange(event.target.value)} />
      <label className="goal-date-opt-out"><input type="checkbox" checked={value === null}
        onChange={event => onChange(event.target.checked ? null : "")} />No target date</label>
    </div>
    {showError && <p id={errorId} role="alert">{error}</p>}
  </div>;
}
