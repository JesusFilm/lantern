import { PostingPlace } from './PostingPlace.js';
import { ChevronDown } from 'lucide-react';
import type { DailyUpdate, WeeklyPlan } from '../../shared/weekly.js';
import { goalStatusLabels } from '../../shared/weekly.js';

export function DailyEntries({ updates, plans, showPostingPlaces = false }: {
  updates: DailyUpdate[]; plans: WeeklyPlan[]; showPostingPlaces?: boolean;
}) {
  if (!updates.length) return null;
  return <section className="week-day-entries" aria-label="Saved daily updates">
    {[...updates].sort((a, b) => b.date.localeCompare(a.date)).map(update => <details className="week-day-entry" key={update.id}>
      <summary><span>{new Date(update.date + 'T12:00:00').toLocaleDateString('en-NZ', { weekday: 'long', day: 'numeric', month: 'short' })}</span><span className="week-entry-heading-actions">{showPostingPlaces && <PostingPlace rank={update.rank} />}<ChevronDown size={18} aria-hidden="true" /></span></summary>
      <div className="week-day-content">
        {!!update.goalStatuses.length && <ul className="week-today-goals">{update.goalStatuses.map(flag => <li key={flag.goalId}>
          <span className={`week-today-goal-title${flag.status === 'done' ? ' is-done' : ''}`}>{plans.find(plan => plan.version === update.planVersion)?.goals.find(goal => goal.id === flag.goalId)?.text}</span>
          <span className={`week-today-status flag-${flag.status}`}>{goalStatusLabels[flag.status]}</span>
        </li>)}</ul>}
        {update.body && <p className="week-day-body">{update.body}</p>}
      </div>
    </details>)}
  </section>;
}
