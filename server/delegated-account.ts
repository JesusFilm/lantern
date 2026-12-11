import type { Pool, PoolClient } from 'pg';

export async function findLinkedAccount(db: Pool | PoolClient, subject: string) {
  const {
    rows: [account],
  } = await db.query<{ email: string; id: string; suspended: boolean }>(
    `SELECT linked.id, lower(btrim(linked.email)) AS email, linked.suspended_at IS NOT NULL AS suspended FROM users linked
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
  return account ?? null;
}

export type LinkedAccount = NonNullable<Awaited<ReturnType<typeof findLinkedAccount>>>;
