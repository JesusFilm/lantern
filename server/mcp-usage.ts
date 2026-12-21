import type { Pool } from 'pg';
import type { MemberAction } from './member-focus-mcp.js';

const budgetMs = 250;
export type UsageIssue = 'failed' | 'timeout';

export async function recordToolUsage(
  db: Pool, actorId: string, action: MemberAction, outcome: 'success' | 'failure', durationMs: number,
): Promise<UsageIssue | undefined> {
  let timer: NodeJS.Timeout | undefined;
  try {
    const insert = {
      text: 'INSERT INTO mcp_tool_usage(account_id,tool_name,outcome,duration_ms) VALUES($1,$2,$3,$4)',
      values: [actorId, action, outcome, durationMs],
      query_timeout: budgetMs,
    };
    // Start the budget before checkout. Report only the first result, even if
    // a queued insert finishes or rejects after the response has been sent.
    const timeout = new Promise<'timeout'>(resolve => {
      timer = setTimeout(() => resolve('timeout'), budgetMs);
    });
    return await Promise.race([timeout, db.query(insert).then(() => undefined)]);
  } catch {
    return 'failed';
  } finally {
    clearTimeout(timer);
  }
}
