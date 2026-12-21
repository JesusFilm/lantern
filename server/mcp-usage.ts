import type { Pool } from 'pg';
import type { MemberAction } from './member-focus-mcp.js';

const budgetMs = 250;

export async function recordToolUsage(
  db: Pool, actorId: string, action: MemberAction, outcome: 'success' | 'failure', durationMs: number,
) {
  let timer: NodeJS.Timeout | undefined;
  try {
    const insert = {
      text: 'INSERT INTO mcp_tool_usage(account_id,tool_name,outcome,duration_ms) VALUES($1,$2,$3,$4)',
      values: [actorId, action, outcome, durationMs],
      query_timeout: budgetMs,
    };
    // pg starts query_timeout after checkout. Bound the response wait across both
    // checkout and execution. The pool can still finish a queued insert later.
    await Promise.race([
      db.query(insert),
      new Promise<void>(resolve => { timer = setTimeout(resolve, budgetMs); }),
    ]);
  } catch {
    // Best effort. Preserve the original result or error and never retry the tool.
  } finally {
    clearTimeout(timer);
  }
}
