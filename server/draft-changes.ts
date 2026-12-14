import { z } from 'zod';
import type { GoalDateChange, PositionFocus, TargetMove } from '../shared/focus.js';
import { AccessError } from './membership.js';
import { resolveDraftDates, validateFocus } from './focus.js';

export const period = { title: z.string().max(200), start: z.iso.date(), end: z.iso.date() };
const number = z.int().min(1).max(100);
const objectiveNumber = number.describe('One-based objective number from focuses.get at this version.');
const goalNumber = number.describe('One-based number within this objective at this version.');
const wording = z.string().min(1).max(10000);
const targetDate = z.iso
  .date()
  .nullable()
  .optional()
  .describe(
    'For a new goal or an edited undated goal when date editing is on, select a date or explicit null for no date. Otherwise omit to keep.',
  );
const alignment = z.strictObject({
  initiatives: z.array(z.strictObject({ id: z.guid() })).max(100),
  other: z.boolean(),
});
const kind = z.enum(['normal', 'personal-development', 'leadership']);
const objectiveFields = { objective: wording.optional(), kind: kind.optional(), alignment: alignment.optional() };
const goalFields = { wording: wording.optional(), targetDate };
const metadata = z.strictObject(period).partial();
const replacementGoal = z.strictObject({ goalNumber: goalNumber.optional(), ...goalFields });
const replacementObjective = z.strictObject({
  objectiveNumber: objectiveNumber.optional(),
  ...objectiveFields,
  goals: z.array(replacementGoal).max(100).optional(),
});
export const changeSchema = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('replace'),
    ...metadata.shape,
    sections: z
      .array(replacementObjective)
      .max(100)
      .describe(
        'All objectives. Include source numbers to retain existing rows. Omit goals to keep all. Omitted rows in supplied lists require removal confirmation. New rows need wording and no number.',
      ),
  }),
  z.strictObject({ action: z.literal('metadata'), ...metadata.shape }).refine((x) => Object.keys(x).length > 1),
  z.strictObject({ action: z.literal('removeObjective'), objectiveNumber }),
  z.strictObject({ action: z.literal('removeGoal'), objectiveNumber, goalNumber }),
  z.strictObject({ action: z.literal('addObjective'), ...objectiveFields, objective: wording, kind }),
  z
    .strictObject({ action: z.literal('editObjective'), objectiveNumber, ...objectiveFields })
    .refine((x) => Object.keys(x).length > 2),
  z.strictObject({ action: z.literal('addGoal'), objectiveNumber, wording, targetDate }),
  z
    .strictObject({ action: z.literal('editGoal'), objectiveNumber, goalNumber, ...goalFields })
    .refine((x) => Object.keys(x).length > 3),
]);

type Change = z.infer<typeof changeSchema>;
type Goal = z.infer<typeof replacementGoal>;
type Objective = z.infer<typeof replacementObjective> & { goals: Goal[] };

function distinct(numbers: (number | undefined)[]) {
  const used = numbers.filter((n) => n !== undefined);
  if (used.length !== new Set(used).size) throw new AccessError(400, 'Use each source number at most once.');
}

function existing<T>(items: T[], number: number) {
  const item = items[number - 1];
  if (item === undefined) throw new AccessError(400, 'Choose an existing number from focuses.get.');
  return item;
}

// Keep source positions until validation so a sibling edit never has to infer identity from wording.
function projection(current: PositionFocus, change: Change): Objective[] {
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
        const source = row.objectiveNumber ? existing(sections, row.objectiveNumber) : undefined;
        const goals = row.goals ?? source?.goals ?? [];
        distinct(goals.map((g) => g.goalNumber));
        return { ...row, goals };
      });
    case 'removeObjective':
      existing(sections, change.objectiveNumber);
      sections.splice(change.objectiveNumber - 1, 1);
      break;
    case 'removeGoal': {
      const goals = existing(sections, change.objectiveNumber).goals;
      existing(goals, change.goalNumber);
      goals.splice(change.goalNumber - 1, 1);
      break;
    }
    case 'addObjective':
      sections.push({ ...change, goals: [] });
      break;
    case 'editObjective':
      Object.assign(existing(sections, change.objectiveNumber), change);
      break;
    case 'addGoal':
      existing(sections, change.objectiveNumber).goals.push(change);
      break;
    case 'editGoal': {
      const goals = existing(sections, change.objectiveNumber).goals;
      goals[change.goalNumber - 1] = { ...existing(goals, change.goalNumber), ...change };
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
  const next = projection(current, change);
  const sources = next.map((row) =>
    row.objectiveNumber ? existing(current.sections, row.objectiveNumber) : undefined,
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
      const saved = item.goalNumber ? existing(source?.goals ?? [], item.goalNumber) : undefined;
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
  const { title, start, end, version } = current;
  const fields = change.action === 'metadata' || change.action === 'replace' ? change : {};
  const draft = validateFocus(
    {
      title,
      start,
      end,
      version,
      ...z.object(metadata.shape).parse(fields),
      sections,
      targetMoves: moves,
      ...(choices.length ? { goalDateChanges: choices } : {}),
      timeZone,
    },
    'update',
  );
  return { draft: resolveDraftDates(draft, current, datesEnabled, now), removals };
}
