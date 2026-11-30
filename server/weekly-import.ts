import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { weeklyLinkDraft, type WeeklyGoal, type WeeklyPlan } from '../shared/weekly.js';

function sameWork(a: WeeklyGoal, b: WeeklyGoal) {
  return a.text === b.text && (a.description ?? '') === (b.description ?? '')
    && (a.visibility ?? 'team') === (b.visibility ?? 'team')
    && isDeepStrictEqual(a.links.map(weeklyLinkDraft), b.links.map(weeklyLinkDraft));
}

export function goalsToImport(week: string, source: WeeklyGoal[], destination: WeeklyPlan[]): WeeklyGoal[] {
  const seen = new Set(destination.flatMap(plan => plan.goals.map(goal => goal.id)));
  const copies = source.map(({ completed, ...goal }) => ({
    ...goal, id: 'carry-' + createHash('sha256').update(week + '/' + goal.id).digest('hex'),
  })).filter(goal => !seen.has(goal.id));

  // Prefer current matches. A manual goal covers one source goal across all its saved revisions,
  // so a retry after a privacy change or deletion cannot recreate the original Team-visible copy.
  const matched = new Set<string>();
  for (const plan of destination.slice().reverse()) {
    for (const goal of plan.goals) {
      if (goal.id.startsWith('carry-') || matched.has(goal.id)) continue;
      const index = copies.findIndex(copy => sameWork(goal, copy));
      if (index < 0) continue;
      matched.add(goal.id);
      copies.splice(index, 1);
    }
  }
  return copies;
}
