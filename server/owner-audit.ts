import type { Pool, PoolClient } from 'pg';
import { DepartmentError } from './department-lifecycle.js';

export interface OwnerRequest {
  ref: string;
  adapter: 'rest' | 'mcp';
  client: string | null;
}
export interface OwnerLimits {
  perOwner: number;
  overall: number;
}
export function recordReceipt(
  db: Pool | PoolClient,
  request: OwnerRequest,
  actor: string | null,
  action: string,
  target: string | null,
  outcome: string,
  related?: {incoming:string|null;outgoing:string|null},
) {
  return db.query(
    `INSERT INTO owner_audit(request_ref,adapter,client_id,actor_id,action,target_id,outcome,incoming_account_id,outgoing_account_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
    [request.ref, request.adapter, request.client, actor, action, target, outcome,related?.incoming??null,related?.outgoing??null],
  );
}

export async function consumeOwnerLimit(db: PoolClient, actor: string, limits: OwnerLimits) {
  // Acquire the global bucket first so all replicas and adapters lock rows in the same order.
  for (const [bucket, limit] of [
    ['overall', limits.overall],
    [actor, limits.perOwner],
  ] as const) {
    const {
      rows: [row],
    } = await db.query(
      `INSERT INTO owner_rate_limits AS current(bucket,minute,attempts)
      VALUES($1,date_trunc('minute',now()),1)
      ON CONFLICT(bucket) DO UPDATE SET minute=excluded.minute, attempts=CASE
        WHEN current.minute=excluded.minute THEN least(current.attempts+1,2147483647::bigint) ELSE 1 END
      RETURNING attempts, greatest(1,ceil(extract(epoch FROM minute+interval '1 minute'-now())))::integer AS delay`,
      [bucket],
    );
    if (Number(row.attempts) > limit)
      return new DepartmentError(429, 'rate_limited', 'Owner request limit reached.', row.delay);
  }
}
