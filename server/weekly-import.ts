import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { weeklyLinkDraft, type WeeklyGoal, type WeeklyPlan } from '../shared/weekly.js';

function sameWork(a: WeeklyGoal, b: WeeklyGoal) {
  return a.text === b.text && (a.description ?? '') === (b.description ?? '')
    && (a.visibility ?? 'team') === (b.visibility ?? 'team')
    && isDeepStrictEqual(a.links.map(weeklyLinkDraft), b.links.map(weeklyLinkDraft));
}

export function goalsToImport(week: string, source: WeeklyGoal[], destination: WeeklyPlan[]): WeeklyGoal[] {
  // One opaque identity per source goal and destination week makes retries safe after edits or deletion.
  const copies = source.map(({ completed, ...goal }) => ({
    ...goal, id: createHash('sha256').update(week + '/' + goal.id).digest('hex'),
  }));
  const copyIds = new Set(copies.map(goal => goal.id));
  const seen = new Set(destination.flatMap(plan => plan.goals.map(goal => goal.id)));
  const manual = destination.at(-1)?.goals.filter(goal => !copyIds.has(goal.id)) ?? [];
  return copies.filter(copy => {
    if (seen.has(copy.id)) return false;
    const match = manual.findIndex(goal => sameWork(goal, copy));
    if (match < 0) return true;
    // One manually entered goal covers one matching source row, including when two have the same title.
    manual.splice(match, 1);
    return false;
  });
}
