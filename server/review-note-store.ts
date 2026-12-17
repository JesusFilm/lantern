import { randomUUID } from 'node:crypto';
import { AccessError } from './membership.js';
import type { PoolClient } from 'pg';
import type { CoachNote } from '../shared/coach.js';

export async function listReviewNotes(client: PoolClient, id: string, requestId?: string) {
  return (
    await client.query<CoachNote>(
      `SELECT n.id,n.author_id AS "authorId",u.name AS "authorName",CASE WHEN n.deleted_at IS NULL THEN n.body ELSE '' END AS body,
        n.created_at AS "createdAt",n.deleted_at AS "deletedAt",r.version AS "requestVersion"
        FROM focus_review_notes n JOIN focus_review_requests r ON r.id=n.request_id JOIN users u ON u.id=n.author_id WHERE r.focus_id::text=$1 AND ($2::uuid IS NULL OR r.id=$2) ORDER BY n.created_at,n.id`,
      [id, requestId],
    )
  ).rows;
}

export class ReviewNoteConflict extends AccessError {
  constructor(
    readonly code: 'confirmed' | 'stale_version' | 'idempotency_conflict',
    message: string,
  ) {
    super(409, message);
  }
}

// Both callers resolve the actor and the selected owner under membershipWrite.
// A later private save leaves the last submitted version open for discussion.
export async function appendReviewNote(
  client: PoolClient,
  { userId, departmentId, owner }: { userId: string; departmentId: string; owner: string },
  id: string,
  version: number,
  body: string,
  attempt?: { requestId: string; idempotencyKey: string },
) {
  const {
    rows: [focus],
  } = await client.query<{ status: string; submitted: boolean }>(
    `SELECT status, EXISTS(SELECT 1 FROM focus_review_requests r WHERE r.focus_id=f.id) AS submitted
     FROM position_focuses f WHERE id=$1 AND department_id=$2 AND user_id=$3 FOR UPDATE`,
    [id, departmentId, owner],
  );
  // A lead must not be able to distinguish unsent drafts from missing IDs through MCP.
  if (!focus || (attempt && !focus.submitted)) throw new AccessError(404, 'Position focus not found.');
  if (attempt) {
    // Check only after resolving access, but before the lock and version rules
    // for a new note. A successful retry never restores a removed note.
    const {
      rows: [prior],
    } = await client.query<{ id: string; matches: boolean }>(
      `SELECT n.id, (r.id=$3 AND r.focus_id=$4 AND r.version=$5 AND n.body=$6) AS matches
       FROM focus_review_notes n JOIN focus_review_requests r ON r.id=n.request_id
       WHERE n.author_id=$1 AND n.idempotency_key=$2`,
      [userId, attempt.idempotencyKey, attempt.requestId, id, version, body],
    );
    if (prior) {
      if (!prior.matches)
        throw new ReviewNoteConflict(
          'idempotency_conflict',
          'That key was used for a different note. Check the original request before posting again.',
        );
      return { id, version, requestId: attempt.requestId, noteId: prior.id, created: false };
    }
  }
  if (focus.status !== 'draft')
    throw new ReviewNoteConflict('confirmed', 'Notes are read-only after the focus is confirmed.');
  const {
    rows: [request],
  } = await client.query<{ id: string; version: number }>(
    'SELECT id,version FROM focus_review_requests WHERE focus_id=$1 ORDER BY version DESC LIMIT 1',
    [id],
  );
  if (!request || request.version !== version || (attempt && request.id !== attempt.requestId))
    throw new ReviewNoteConflict('stale_version', 'The review changed. Reopen it before adding your note.');
  const noteId = randomUUID();
  await client.query(
    'INSERT INTO focus_review_notes(id,request_id,author_id,body,idempotency_key) VALUES($1,$2,$3,$4,$5)',
    [noteId, request.id, userId, body, attempt?.idempotencyKey],
  );
  return { id, version, requestId: request.id, noteId, created: true };
}
