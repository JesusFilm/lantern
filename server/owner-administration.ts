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
import type { Pool, PoolClient } from 'pg';
import { featureEnabled, type FeatureConfig } from './features.js';

export interface OwnerPrincipal {
  run(action: DepartmentAction, args: unknown, inputFailure?: DepartmentError): ReturnType<typeof departmentOperation>;
}

async function findLinkedAccount(db: Pool | PoolClient, subject: string) {
  const {
    rows: [account],
  } = await db.query<{ email: string; id: string }>(
    `SELECT linked.id, lower(btrim(linked.email)) AS email FROM users linked
     WHERE linked.google_sub=$1
       AND NOT EXISTS (
         SELECT 1 FROM users other
         WHERE other.id<>linked.id AND lower(btrim(other.email))=lower(btrim(linked.email))
       )
       AND NOT EXISTS (
         SELECT 1 FROM auth_identity_candidates candidate
         WHERE candidate.subject<>linked.google_sub AND candidate.email=lower(btrim(linked.email))
           AND candidate.verified_at>now()-interval '1 day'
       )`,
    ['jesusfilm:' + subject],
  );
  return account;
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
): Promise<OwnerPrincipal> {
  const account = await findLinkedAccount(db, subject);
  function refusal(account: Awaited<ReturnType<typeof findLinkedAccount>>, expectedId?: string) {
    if (!hasScope)
      return new DepartmentError(
        403,
        'insufficient_scope',
        'The JFP One access token needs the Lantern admin scope.',
      );
    if (!account || !ownerEmails.has(account.email) || (expectedId && account.id !== expectedId))
      return new DepartmentError(403, 'owner_required', 'Lantern owner access is required.');
    if (!featureEnabled(features, 'owner-api', account.email))
      return new DepartmentError(404, 'not_found', 'Not found.');
  }
  const denial = refusal(account);
  if (denial) {
    await recordReceipt(db, request, account?.id ?? null, deniedAction, routeTarget, denial.code);
    throw denial;
  }
  if (!account) throw new Error('Owner identity unavailable.');
  return {
    async run(action, args, inputFailure) {
      const client = await db.connect();
      const target = routeTarget ?? (fields[action].includes('id') && isObject(args) && isId(args.id) ? args.id : null);
      try {
        await client.query('BEGIN');
        const limit = await consumeOwnerLimit(client, account.id, limits);
        await client.query('COMMIT');
        await client.query('BEGIN');
        if (limit) throw limit;
        if (inputFailure) throw inputFailure;
        // Coordinate with identity changes through the operation and its receipt.
        const readOnly = action === 'get' || action === 'list';
        await client.query(readOnly
          ? 'SELECT pg_advisory_xact_lock_shared(603106)'
          : 'SELECT pg_advisory_xact_lock(603106)');
        const current = await findLinkedAccount(client, subject);
        const denied = refusal(current, account.id);
        if (denied) throw denied;
        const result = await departmentOperation(client, account.id, action, args);
        const receiptTarget = 'id' in result && isId(result.id) ? result.id : target;
        await recordReceipt(client, request, account.id, action, receiptTarget, 'success');
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        const failure = departmentFailure(error);
        if (!failure) throw error;
        await recordReceipt(client, request, account.id, inputFailure ? deniedAction : action, target, failure.code);
        throw failure;
      } finally {
        client.release();
      }
    },
  };
}
