import { consumeOwnerLimit, recordReceipt, type OwnerLimits, type OwnerRequest } from './owner-audit.js';
import {
  DepartmentError,
  departmentOperation,
  departmentFailure,
  fields,
  isId,
  isObject,
  type DepartmentAction,
} from './department-lifecycle.js';
import { findLinkedAccount, type LinkedAccount } from './delegated-account.js';
import type { Pool } from 'pg';
import { featureEnabled, type FeatureConfig } from './features.js';

import { isPeopleAction, ownerActionVisible, peopleOperation, peopleTools, type PeopleAction } from './owner-people.js';
type OwnerAction = DepartmentAction | PeopleAction;
export interface OwnerPrincipal {
  memberGrantsEnabled: boolean;
  draftGrantsEnabled: boolean;
  run(action: OwnerAction, args: unknown, inputFailure?: DepartmentError): Promise<Record<string,unknown>>;
}

export function ownerAccountEnabled(account: LinkedAccount | null, ownerEmails: ReadonlySet<string>, features: FeatureConfig) {
  return !!account && !account.suspended && ownerEmails.has(account.email) && featureEnabled(features, 'owner-api', account.email);
}

/** Resolve a verified JFP One subject to owner authority through its linked Lantern account. */
export async function linkedOwner(
  db: Pool,
  ownerEmails: ReadonlySet<string>,
  subject: string,
  request: OwnerRequest,
  limits: OwnerLimits,
  features: FeatureConfig,
  hasScope: boolean,
  deniedAction: string,
  routeTarget: string | null,
  resolvedAccount?: LinkedAccount | null,
): Promise<OwnerPrincipal> {
  const account = resolvedAccount === undefined ? await findLinkedAccount(db, subject) : resolvedAccount;
  const memberGrantsEnabled = (owner: LinkedAccount | null) =>
    !!owner && featureEnabled(features, 'member-focus-mcp', owner.email);
  const draftGrantsEnabled = (owner: LinkedAccount | null) =>
    !!owner && featureEnabled(features, 'member-draft-mcp', owner.email);
  function refusal(account: LinkedAccount | null, action: string, expectedId?: string) {
    if (account && (!featureEnabled(features, 'owner-api', account.email)
      || !ownerActionVisible(action, memberGrantsEnabled(account), draftGrantsEnabled(account))))
      return new DepartmentError(404, 'not_found', 'Not found.');
    if (!account || account.suspended || !ownerEmails.has(account.email) || (expectedId && account.id !== expectedId))
      return new DepartmentError(403, 'owner_required', 'Lantern owner access is required.');
    if (!hasScope)
      return new DepartmentError(
        403,
        'insufficient_scope',
        'The JFP One access token needs the Lantern admin scope.',
      );
  }
  const denial = refusal(account, deniedAction);
  if (denial) {
    await recordReceipt(db, request, account?.id ?? null, deniedAction, routeTarget, denial.code);
    throw denial;
  }
  if (!account) throw new Error('Owner identity unavailable.');
  return {
    memberGrantsEnabled: memberGrantsEnabled(account),
    draftGrantsEnabled: draftGrantsEnabled(account),
    async run(action, args, inputFailure) {
      const client = await db.connect();
      const supportedFields: readonly string[] = isPeopleAction(action)
        ? peopleTools[action].fields
        : fields[action];
      const target =
        routeTarget ?? (supportedFields.includes('id') && isObject(args) && isId(args.id) ? args.id : null);
      const related =
        isObject(args) && (supportedFields.includes('accountId') || supportedFields.includes('expectedLeadId'))
          ? {
              incoming: supportedFields.includes('accountId') && isId(args.accountId) ? args.accountId : null,
              outgoing: supportedFields.includes('expectedLeadId') && isId(args.expectedLeadId) ? args.expectedLeadId : null,
            }
          : undefined;
      try {
        await client.query('BEGIN');
        const limit = await consumeOwnerLimit(client, account.id, limits);
        await client.query('COMMIT');
        await client.query('BEGIN');
        if (limit) throw limit;
        if (inputFailure) throw inputFailure;
        // Coordinate with identity changes through the operation and its receipt.
        const readOnly = isPeopleAction(action) ? peopleTools[action].method === 'get' : action === 'get' || action === 'list';
        await client.query(readOnly
          ? 'SELECT pg_advisory_xact_lock_shared(603106)'
          : 'SELECT pg_advisory_xact_lock(603106)');
        const current = await findLinkedAccount(client, subject);
        const denied = refusal(current, action, account.id);
        if (denied) throw denied;
        const result = isPeopleAction(action)
          ? await peopleOperation(client, action, args, ownerEmails, account.id, memberGrantsEnabled(current))
          : await departmentOperation(client, account.id, action, args);
        const receiptTarget = 'id' in result && isId(result.id) ? result.id : target;
        await recordReceipt(client, request, account.id, action, receiptTarget, 'success',related);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        const failure = departmentFailure(error);
        if (!failure) throw error;
        await recordReceipt(client, request, account.id, inputFailure ? deniedAction : action, target, failure.code,related);
        throw failure;
      } finally {
        client.release();
      }
    },
  };
}
