import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { z } from 'zod';
import { changeSchema, period, prepareChange } from './draft-changes.js';
import { DepartmentError } from './department-lifecycle.js';
import { insertOwnedDraft, lockOwnedDraft, readOwnedFocus, saveOwnedDraft, validateFocus } from './focus.js';

const createInput = z.strictObject({ requestId: z.guid(), ...period });
const selection = { id: z.guid(), version: z.int().positive() };
const cancelInput = z.strictObject({ ...selection, previewId: z.guid() });
const updateInput = z.strictObject({
  ...selection,
  change: changeSchema,
  confirmation: z.strictObject({ previewId: z.guid(), confirmed: z.literal(true) }).optional(),
  timeZone: z.string().max(100).optional().describe('Member IANA zone for date choices.'),
});
function parse<T>(schema: z.ZodType<T>, value: unknown) {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new DepartmentError(400, 'invalid_input', 'Check the tool arguments, required fields and selection.');
  return result.data;
}

export const draftTools = [
  {
    name: 'focuses.createDraft',
    description:
      'Only for a new draft. Check focuses.list first. Supply title, period and a fresh UUID. Retry with the same requestId and input. Never submits for review.',
    inputSchema: z.toJSONSchema(createInput),
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'focuses.updateDraft',
    description:
      'Edit only my chosen draft at the ID and version shown by focuses.get. Keep omitted fields. After stale_version redisplay the current choices and ask again. Never auto-rebase numbered changes. For removals omit confirmation first. Show every removal as data and wait for explicit approval. Repeat identical arguments with confirmation {previewId, confirmed:true} or call focuses.cancelRemoval.',
    inputSchema: z.toJSONSchema(updateInput),
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
  },
  {
    name: 'focuses.cancelRemoval',
    description: 'Cancel a pending removal preview without changing the draft.',
    inputSchema: z.toJSONSchema(cancelInput),
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
] as const;

export interface DraftAuthor {
  userId: string;
  departmentId: string;
}

export async function createDraft(
  client: PoolClient,
  { userId, departmentId }: DraftAuthor,
  args: Record<string, unknown>,
) {
  const { requestId, title, start, end } = parse(createInput, args);
  const draft = validateFocus({ title, start, end, sections: [] });
  const hash = createHash('sha256').update(JSON.stringify(draft)).digest('hex');
  // The membership lock serializes retries. Never recreate a request after a transfer.
  const {
    rows: [prior],
  } = await client.query(
    'SELECT focus_id, department_id, input_hash FROM draft_creation_keys WHERE account_id=$1 AND request_id=$2',
    [userId, requestId],
  );
  if (prior) {
    if (prior.department_id !== departmentId || prior.input_hash !== hash)
      throw new DepartmentError(
        409,
        'request_conflict',
        'This request ID already belongs to a different draft request.',
      );
    return readOwnedFocus(client, userId, departmentId, prior.focus_id);
  }
  const saved = await insertOwnedDraft(client, userId, departmentId, randomUUID(), draft, false, new Date());
  await client.query(
    `INSERT INTO draft_creation_keys(account_id,request_id,department_id,focus_id,input_hash)
    VALUES ($1,$2,$3,$4,$5)`,
    [userId, requestId, departmentId, saved.id, hash],
  );
  return saved;
}

export async function updateDraft(
  client: PoolClient,
  { userId, departmentId }: DraftAuthor,
  args: unknown,
  datesEnabled: boolean,
) {
  const { id, version, change, timeZone, confirmation } = parse(updateInput, args);
  const current = await lockOwnedDraft(client, userId, departmentId, id.toLowerCase(), version);
  const now = new Date();
  const { draft, removals } = prepareChange(current, change, datesEnabled, now, timeZone);
  if (removals.length) {
    const hash = createHash('sha256').update(JSON.stringify({ change, timeZone })).digest('hex');
    if (!confirmation) {
      const previewId = randomUUID();
      // Bound pending state to one short-lived preview per draft. Store no wording.
      await client.query(
        `INSERT INTO draft_removal_previews(focus_id, version, preview_id, change_hash, expires_at)
        VALUES ($1,$2,$3,$4,now()+interval '15 minutes')
        ON CONFLICT (focus_id) DO UPDATE SET version=excluded.version, preview_id=excluded.preview_id,
          change_hash=excluded.change_hash, expires_at=excluded.expires_at`,
        [current.id, version, previewId, hash],
      );
      return { id: current.id, version, previewId, confirmationRequired: true, removals };
    }
    await consumePreview(client, current.id, version, confirmation.previewId, hash);
  } else if (confirmation) throw invalidPreview();
  return saveOwnedDraft(client, userId, departmentId, current, draft, now);
}

const invalidPreview = () =>
  new DepartmentError(
    409,
    'invalid_preview',
    'Preview this exact change again and ask for explicit confirmation.',
  );

async function consumePreview(client: PoolClient, id: string, version: number, previewId: string, hash?: string) {
  const result = await client.query(
    `UPDATE draft_removal_previews SET preview_id=NULL
    WHERE focus_id=$1 AND version=$2 AND preview_id=$3 AND expires_at>clock_timestamp()
      AND ($4::text IS NULL OR change_hash=$4)`,
    [id, version, previewId, hash ?? null],
  );
  if (!result.rowCount) throw invalidPreview();
}

export async function cancelRemoval(client: PoolClient, { userId, departmentId }: DraftAuthor, args: unknown) {
  const { id, version, previewId } = parse(cancelInput, args);
  const current = await lockOwnedDraft(client, userId, departmentId, id.toLowerCase(), version);
  await consumePreview(client, current.id, version, previewId);
  return { id: current.id, version, cancelled: true };
}
