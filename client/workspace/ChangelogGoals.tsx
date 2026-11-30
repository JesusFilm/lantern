import { useEffect, useRef, useState } from 'react';
import { LockKeyhole } from 'lucide-react';
import type { ChangelogGoal } from '../../shared/changelog.js';
import type { WeekRecord } from '../../shared/weekly.js';
import { GoalMarkdown } from './GoalDescription.js';
import { api } from './api.js';

type GoalChoice = Pick<ChangelogGoal, 'id' | 'text'>;

export function GoalPicker({ week, linked, selected, onChange }: {
  week: string;
  linked: GoalChoice[];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  const [choices, setChoices] = useState<GoalChoice[]>();
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!week) return;
    const controller = new AbortController();
    setError('');
    api<WeekRecord>('/api/weeks/' + week, 'GET', undefined, controller.signal)
      .then(record => {
        if (!controller.signal.aborted) setChoices(record.plans.at(-1)?.goals ?? []);
      })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  }, [week, attempt]);
  const options = new Map(choices?.map(goal => [goal.id, goal]));
  for (const goal of linked) options.set(goal.id, goal);
  return <fieldset className="changelog-goals">
    <legend>Weekly goals (optional)</legend>
    {error ? <p role="alert">{error} <button type="button" onClick={() => retry(n => n + 1)}>Retry goals</button></p>
      : week && !choices ? <p role="status">Loading weekly goals…</p>
      : !options.size && <p>No saved goals for this week.</p>}
    {Array.from(options.values(), goal => <label key={goal.id}>
      <input type="checkbox" checked={selected.includes(goal.id)}
        onChange={e => onChange(e.target.checked ? [...selected, goal.id] : selected.filter(id => id !== goal.id))} />
      {goal.text}
    </label>)}
  </fieldset>;
}

export function LinkedGoals({ goals }: { goals: ChangelogGoal[] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [current, setCurrent] = useState<ChangelogGoal>();
  if (!goals.length) return null;
  return <section aria-label="Linked weekly goals">
    <h3>Weekly goals</h3>
    <ul>{goals.map(goal => <li key={goal.id}>
      <button type="button" aria-haspopup="dialog" onClick={() => {
        setCurrent(goal);
        dialog.current?.showModal();
      }}>
        {goal.restricted && <LockKeyhole size={16} aria-label="Only you can see this goal link." />}
        {goal.text.length > 80 ? goal.text.slice(0, 79) + '…' : goal.text}
      </button>
    </li>)}</ul>
    <dialog className="changelog-goal-panel" aria-label="Linked weekly goal" ref={dialog}>
      <button type="button" onClick={() => dialog.current?.close()}>Close</button>
      <h2>{current?.text}</h2>
      {current?.restricted && <p>Only you can see this goal link.</p>}
      {current?.description && <GoalMarkdown text={current.description} />}
    </dialog>
  </section>;
}
