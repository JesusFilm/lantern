import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { lockOwnedDraft } from './focus.js';
import { AccessError } from './membership.js';

// Both callers resolve the active member inside membershipWrite. The focus/version
// pair identifies one immutable request, including across browser and MCP retries.
export async function requestReview(
  client: PoolClient,
  { userId, departmentId }: { userId: string; departmentId: string },
  id: string,
  version: number,
  note?: string,
) {
  const focus = await lockOwnedDraft(client, userId, departmentId, id, version);
  if (!focus.sections.some((section) => section.kind === 'normal' && section.goals.length)) {
    throw new AccessError(400, 'Add a Contribution objective with a SMART goal before requesting review.');
  }

  const requestId = randomUUID();
  const inserted = await client.query(
    `INSERT INTO focus_review_requests(id,focus_id,version,document) VALUES($1,$2,$3,$4)
     ON CONFLICT(focus_id,version) DO NOTHING`,
    [requestId, id, version, JSON.stringify(focus)],
  );
  if (!inserted.rowCount) {
    const prior = await client.query<{ id: string }>(
      'SELECT id FROM focus_review_requests WHERE focus_id=$1 AND version=$2',
      [id, version],
    );
    return { id, version, requestId: prior.rows[0]!.id, created: false, noteId: null };
  }
  const noteId = note ? randomUUID() : null;
  if (noteId) {
    await client.query('INSERT INTO focus_review_notes(id,request_id,author_id,body) VALUES($1,$2,$3,$4)', [
      noteId,
      requestId,
      userId,
      note,
    ]);
  }
  return { id, version, requestId, created: true, noteId };
}
