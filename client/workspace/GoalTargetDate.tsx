import { useId, useState } from "react";
import { goalDateError } from "../../shared/focus.js";
import { localToday } from "../../shared/focusDate.js";
import "./goal-target-date.css";

export function GoalTargetDate({ value, saved, required = true, attempted = false, id, onChange }: {
  value: string | null | undefined; saved?: string | null;
  required?: boolean; attempted?: boolean; id: string; onChange: (value: string | null) => void;
}) {
  const errorId = useId();
  const [invalid, setInvalid] = useState(false);
  const today = localToday();
  const error = goalDateError(value, saved, today, required);
  const showError = (attempted || invalid) && !!error;
  return <div className="field goal-target-field">
    <label htmlFor={id}>Target date</label>
    <div className="goal-target-controls">
      <input id={id} name="targetDate" type="date" disabled={value === null}
        required={required && value !== null} min={value && value === saved && value < today ? undefined : today}
        aria-invalid={showError} aria-describedby={showError ? errorId : undefined} value={value ?? ""}
        onInvalid={event => {event.preventDefault(); setInvalid(true); event.currentTarget.focus();}}
        onChange={event => onChange(event.target.value)} />
      <label className="goal-date-opt-out"><input type="checkbox" checked={value === null}
        onChange={event => onChange(event.target.checked ? null : "")} />No target date</label>
    </div>
    {showError && <p id={errorId} role="alert">{error}</p>}
  </div>;
}
