import { z } from 'zod';

const draftFields = { title: z.string().max(200), start: z.iso.date(), end: z.iso.date() };
const rowNumber = z.int().min(1).max(100);
const objectiveNumber = rowNumber.describe('One-based objective number from focuses.get at this version.');
const goalNumber = rowNumber.describe('One-based number within this objective at this version.');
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
const metadata = z.strictObject(draftFields).partial();
const replacementGoal = z.strictObject({ goalNumber: goalNumber.optional(), ...goalFields });
const replacementObjective = z.strictObject({
  objectiveNumber: objectiveNumber.optional(),
  ...objectiveFields,
  goals: z.array(replacementGoal).max(100).optional(),
});
const changeSchema = z.discriminatedUnion('action', [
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

export type Change = z.infer<typeof changeSchema>;
type Goal = z.infer<typeof replacementGoal>;
export type Objective = z.infer<typeof replacementObjective> & { goals: Goal[] };

export const createInput = z.strictObject({ requestId: z.guid(), ...draftFields });
const selection = { id: z.guid(), version: z.int().positive() };
export const cancelInput = z.strictObject({ ...selection, previewId: z.guid() });
export const updateInput = z.strictObject({
  ...selection,
  change: changeSchema,
  confirmation: z.strictObject({ previewId: z.guid(), confirmed: z.literal(true) }).optional(),
  timeZone: z.string().max(100).optional().describe('Member IANA zone for date choices.'),
});
