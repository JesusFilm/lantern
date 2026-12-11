import type { Pool, PoolClient } from 'pg';
import { isAdmitted } from './admission.js';
import { DepartmentError, isId, isObject } from './department-lifecycle.js';
import { featureEnabled, type FeatureConfig } from './features.js';
import { listOwnedFocuses, readOwnedFocus } from './focus.js';
import { AccessError, membership } from './membership.js';
import { findLinkedAccount, type LinkedAccount } from './delegated-account.js';

export const memberFocusScope = 'lantern:focus:read';
export const focusTools = [
  {
    name: 'focuses.list',
    description: 'List my focuses by title, period and status. If the intended focus is ambiguous, show the choices.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
  {
    name: 'focuses.get',
    description: 'Open my selected focus. Objective and goal numbers refer only to this focus ID and version. Redisplay choices after a version change. '
      + 'The submitted field is true only when this exact version was requested for review. Confirmation advances the version and sets status to confirmed. '
      + 'The latestRequestedVersion field gives the last version sent for review, or null if there is no recorded request.',
    inputSchema: { type: 'object', properties: { id: { type: 'string', format: 'uuid' } }, required: ['id'], additionalProperties: false },
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  },
] as const;

export type FocusAction = (typeof focusTools)[number]['name'];

async function focusAuthority(db: Pool | PoolClient, account: LinkedAccount | null, features: FeatureConfig) {
  if (!account || account.suspended || !featureEnabled(features, 'member-focus-mcp', account.email)
    || !(await isAdmitted(db, account))) return;
  const department = await membership(db, account.id);
  if (!department) return;
  const grant = await db.query('SELECT 1 FROM focus_read_grants WHERE account_id=$1 AND revoked_at IS NULL', [account.id]);
  if (grant.rowCount) return { userId: account.id, departmentId: department.id };
}

export async function memberFocusAccess(db: Pool, subject: string, account: LinkedAccount | null, features: FeatureConfig) {
  if (!await focusAuthority(db, account, features)) return;
  return async (action: FocusAction, args: unknown) => {
    const client = await db.connect();
    try {
      // Read current authority and the selected document in the same database snapshot.
      await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const current = await focusAuthority(client, await findLinkedAccount(client, subject), features);
      if (!current) throw new DepartmentError(403, 'focus_access_required', 'Focus read access is required.');
      if (!isObject(args)) throw new DepartmentError(400, 'invalid_input', 'Supply focus tool arguments.');
      let result;
      if (action === 'focuses.list') {
        if (Object.keys(args).length) throw new DepartmentError(400, 'invalid_input', 'The focus list takes no arguments.');
        const rows = await listOwnedFocuses(client, current.userId, current.departmentId);
        result = { focuses: rows.map(({id,title,start,end,status,version}) => ({id,title,start,end,status,version})) };
      } else {
        if (Object.keys(args).length !== 1 || !isId(args.id)) throw new DepartmentError(400, 'invalid_input', 'Choose a valid focus ID.');
        const focus = await readOwnedFocus(client, current.userId, current.departmentId, args.id.toLowerCase());
        result = {
          ...focus, submitted: focus.latestRequestedVersion === focus.version,
          sections: focus.sections.map((section, index) => ({
            ...section, objectiveNumber: index + 1,
            numberedGoals: section.goals.map((wording, goal) => ({goalNumber: goal + 1, wording})),
          })),
        };
      }
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      if (error instanceof AccessError && error.status === 404)
        throw new DepartmentError(404, 'focus_not_found', 'Position focus not found.');
      throw error;
    } finally {
      client.release();
    }
  };
}
export type FocusRead = NonNullable<Awaited<ReturnType<typeof memberFocusAccess>>>;
