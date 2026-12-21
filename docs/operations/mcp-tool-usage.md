# Position Focus MCP usage

Use the administrative database role. Start a transaction with `BEGIN READ ONLY`, run the queries and finish with `COMMIT`. Replace the UTC bounds in each query. The start is inclusive and the end exclusive.

## Calls by tool

```sql
SELECT tool_name, count(*) AS calls, count(DISTINCT account_id) AS accounts,
       count(*) FILTER (WHERE outcome = 'failure') AS failures,
       round(avg(duration_ms), 1) AS mean_ms,
       percentile_disc(0.95) WITHIN GROUP (ORDER BY duration_ms) AS p95_ms
FROM mcp_tool_usage
WHERE occurred_at >= '2030-01-01 00:00+00' AND occurred_at < '2030-02-01 00:00+00'
GROUP BY tool_name
ORDER BY calls DESC, tool_name;
```

## Distinct and returning accounts across tools

A returning account called tools on at least two different UTC dates in the window. Multiple calls on one date count as one active day. Both queries include failures. An account can use several tools, so adding the per-tool account counts can overstate adoption.

```sql
WITH activity AS (
  SELECT account_id, count(DISTINCT (occurred_at AT TIME ZONE 'UTC')::date) AS active_days
  FROM mcp_tool_usage
  WHERE occurred_at >= '2030-01-01 00:00+00' AND occurred_at < '2030-02-01 00:00+00'
  GROUP BY account_id
)
SELECT count(*) AS distinct_accounts,
       count(*) FILTER (WHERE active_days >= 2) AS returning_accounts
FROM activity;
```

## Interpretation and retention

- One row represents one dispatched member or career-lead invocation. Retries count again even when the underlying change happens once. Shared discussion tools count once for the signed-in actor. A lead reading a submission counts toward the lead's activity. The table has no separate target, department or role fields.
- A failure includes invalid arguments, a failed authority recheck or any other exception during execution. Initialization, discovery, pings, unknown tools and pre-dispatch rejections are excluded. Owner operations keep their separate audit receipts.
- PostgreSQL timestamps the insert after execution. Duration covers tool execution through transaction completion, rounded to milliseconds. It excludes initial authentication, recording and network delivery. Tracking is best effort. The response waits up to 250 ms for tracking, including pool checkout. A queued insert can finish later. A failed insert or process interruption can leave gaps. There is no backfill.
- Schema 36 limits runtime inserts to the internal actor ID, allowed tool name, outcome and duration. Extend the database allowlist when adding tools. The admin role can only read this table. Keep account-level data private and share aggregates only.
- Rows have no scheduled expiry. They survive suspension, grant revocation, transfer and membership removal. Deleting the underlying account cascades to its rows, so historical totals can decrease.

## Diagnose missing records

When [application logging](logging.md) is enabled, search for `service:lantern status:error @event:server.exception` and filter by operation.

| Operation | Meaning |
| --- | --- |
| `mcp.usage_insert_failed` | The database write reported an error before the deadline. Check database health and usage table grants. |
| `mcp.usage_insert_timeout` | The 250 ms budget elapsed, including pool checkout. Check pool pressure and database locks. A queued insert can still succeed. |

Lantern reports only the first tracking problem for an invocation. These diagnostics carry the request reference and database error category, without the actor ID, tool name, arguments, results or database error text. A tool error with a successful usage insert generates no tracking diagnostic. Log delivery runs independently of the response and never retries the tool.
