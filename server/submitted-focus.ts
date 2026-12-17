import type { PoolClient } from 'pg';
import type { FocusMember, FocusSection } from '../shared/focus.js';
import { DepartmentError } from './department-lifecycle.js';

// The caller rechecks authority in the same transaction.
const activeMembers = `SELECT u.id,u.name,u.email
  FROM memberships m JOIN users u ON u.id=m.user_id
  JOIN approved_emails a ON a.email=lower(btrim(u.email))
  WHERE m.department_id=$1 AND m.deleted_at IS NULL AND u.suspended_at IS NULL`;

export async function findActiveMembers(
  client: PoolClient,
  departmentId: string,
  field: 'email' | 'name',
  value: string,
) {
  const column = field === 'email' ? 'u.email' : 'u.name';
  const { rows: members } = await client.query<FocusMember>(
    activeMembers + ` AND lower(btrim(${column}))=lower($2) ORDER BY u.email,u.id`,
    [departmentId, value.trim()],
  );
  return members;
}

export type Submission = {
  id: string;
  title: string;
  start: string;
  end: string;
  status: 'confirmed' | 'review_requested';
  confirmedAt: Date | null;
  latestRequestedVersion: number;
  submittedVersions: number[];
  newerUnsentChanges: boolean;
};

type SubmissionDetail = Omit<Submission, 'submittedVersions' | 'status'> & {
  version: number;
  sections: FocusSection[];
  status: Submission['status'] | 'superseded';
};

function unavailable() {
  return new DepartmentError(404, 'focus_not_found', 'Member or submitted position focus unavailable.');
}

export async function requireActiveMember(client: PoolClient, departmentId: string, memberId: string) {
  const member = await client.query(activeMembers + ' AND u.id=$2', [departmentId, memberId]);
  if (!member.rowCount) throw unavailable();
}

export async function submittedFocus(
  client: PoolClient,
  departmentId: string,
  memberId: string,
  id: string,
  version: number,
) {
  const {
    rows: [row],
  } = await client.query<SubmissionDetail & { requestId: string }>(
    `SELECT f.id,r.version,r.id AS "requestId",r.document->>'title' AS title,r.document->>'start' AS start,r.document->>'end' AS end,
        r.document->'sections' AS sections,latest.version AS "latestRequestedVersion",
        CASE WHEN r.version<latest.version THEN 'superseded'
             WHEN f.status='confirmed' THEN 'confirmed' ELSE 'review_requested' END AS status,
        CASE WHEN r.version=latest.version THEN f.confirmed_at END AS "confirmedAt",
        f.status='draft' AND f.version>latest.version AS "newerUnsentChanges"
       FROM position_focuses f
       JOIN focus_review_requests r ON r.focus_id=f.id AND r.version=$4
       JOIN LATERAL (SELECT max(version) AS version FROM focus_review_requests WHERE focus_id=f.id) latest ON true
       WHERE f.department_id=$1 AND f.user_id=$2 AND f.id=$3`,
    [departmentId, memberId, id, version],
  );
  if (!row) throw unavailable();
  const { requestId, ...focus } = row;
  return { requestId, focus };
}
