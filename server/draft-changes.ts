import type { Change, Objective } from './draft-input.js';
import type { GoalDateChange, PositionFocus, TargetMove } from '../shared/focus.js';
import { AccessError } from './membership.js';
import { resolveDraftDates, validateFocus } from './focus.js';

function distinct(numbers: (number | undefined)[]) {
  const used = numbers.filter((n) => n !== undefined);
  if (used.length !== new Set(used).size) throw new AccessError(400, 'Use each source number at most once.');
}

function requireNumberedItem<T>(items: T[], rowNumber: number) {
  const item = items[rowNumber - 1];
  if (item === undefined) throw new AccessError(400, 'Choose an existing number from focuses.get.');
  return item;
}

// Keep source positions until validation so a sibling edit never has to infer identity from wording.
function projectNumberedRows(current: PositionFocus, change: Change): Objective[] {
  const sections: Objective[] = current.sections.map((section, i) => ({
    objectiveNumber: i + 1,
    goals: section.goals.map((_, j) => ({ goalNumber: j + 1 })),
  }));
  switch (change.action) {
    case 'metadata':
      break;
    case 'replace':
      distinct(change.sections.map((row) => row.objectiveNumber));
      return change.sections.map((row) => {
        const source = row.objectiveNumber ? requireNumberedItem(sections, row.objectiveNumber) : undefined;
        const goals = row.goals ?? source?.goals ?? [];
        distinct(goals.map((g) => g.goalNumber));
        return { ...row, goals };
      });
    case 'removeObjective':
      requireNumberedItem(sections, change.objectiveNumber);
      sections.splice(change.objectiveNumber - 1, 1);
      break;
    case 'removeGoal': {
      const goals = requireNumberedItem(sections, change.objectiveNumber).goals;
      requireNumberedItem(goals, change.goalNumber);
      goals.splice(change.goalNumber - 1, 1);
      break;
    }
    case 'addObjective':
      sections.push({ ...change, goals: [] });
      break;
    case 'editObjective':
      Object.assign(requireNumberedItem(sections, change.objectiveNumber), change);
      break;
    case 'addGoal':
      requireNumberedItem(sections, change.objectiveNumber).goals.push(change);
      break;
    case 'editGoal': {
      const goals = requireNumberedItem(sections, change.objectiveNumber).goals;
      goals[change.goalNumber - 1] = { ...requireNumberedItem(goals, change.goalNumber), ...change };
      break;
    }
  }
  return sections;
}

export function prepareChange(
  current: PositionFocus,
  change: Change,
  datesEnabled: boolean,
  now: Date,
  timeZone?: string,
) {
  const next = projectNumberedRows(current, change);
  const sources = next.map((row) =>
    row.objectiveNumber ? requireNumberedItem(current.sections, row.objectiveNumber) : undefined,
  );
  const removals: Array<
    { objectiveNumber: number; objective: string } & (
      | { goals: string[] }
      | { goalNumber: number; wording: string }
    )
  > = [];
  const moves: TargetMove[] = [];
  const choices: GoalDateChange[] = [];
  const sections = next.map((row, section) => {
    const source = sources[section];
    const goals = row.goals.map((item, goal) => {
      const saved = item.goalNumber ? requireNumberedItem(source?.goals ?? [], item.goalNumber) : undefined;
      if (item.targetDate !== undefined) choices.push({ section, goal, targetDate: item.targetDate });
      return item.wording ?? saved;
    });
    return {
      kind: row.kind ?? source?.kind,
      objective: row.objective ?? source?.objective,
      alignment: row.alignment ?? source?.alignment,
      goals,
    };
  });
  current.sections.forEach((section, i) => {
    const dest = sources.indexOf(section);
    const parent = { objectiveNumber: i + 1, objective: section.objective };
    const retained = next[dest];
    if (!retained) removals.push({ ...parent, goals: section.goals });
    else
      section.goals.forEach((wording, j) => {
        if (!retained.goals.some((g) => g.goalNumber === j + 1))
          removals.push({ ...parent, goalNumber: j + 1, wording });
      });
    for (const { goal } of section.goalTargetDates ?? []) {
      const index = next[dest]?.goals.findIndex((g) => g.goalNumber === goal + 1) ?? -1;
      moves.push({ from: [i, goal], to: index < 0 ? null : [dest, index] });
    }
  });
  const fields = change.action === 'metadata' || change.action === 'replace' ? change : current;
  const draft = validateFocus(
    {
      title: fields.title ?? current.title,
      start: fields.start ?? current.start,
      end: fields.end ?? current.end,
      version: current.version,
      sections,
      targetMoves: moves,
      ...(choices.length ? { goalDateChanges: choices } : {}),
      timeZone,
    },
    'update',
  );
  return { draft: resolveDraftDates(draft, current, datesEnabled, now), removals };
}
