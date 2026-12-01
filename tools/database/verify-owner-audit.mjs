// Operator-only, read-only verification for the #256 lifecycle journey.
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const steps = [
  ['create'],
  ['create'],
  ['list'],
  ['get'],
  ['rename'],
  ['get'],
  ['delete', 'department_active'],
  ['get'],
  ['archive'],
  ['get'],
  ['list'],
  ['list'],
  ['restore'],
  ['get'],
  ['list'],
  ['list'],
  ['archive'],
  ['delete'],
  ['get', 'department_not_found'],
  ['list'],
  ['list'],
  ['denial', 'owner_required'],
];
const adapters = ['rest', 'mcp'];
const utcTimestamp = (value) => typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(value);
const uuid = (value) => typeof value === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value);

function receiptAction(adapter, action) {
  if (action === 'denial') return adapter === 'mcp' ? 'authenticate' : 'list';
  return action;
}

function validate(runs) {
  if (!Array.isArray(runs) || runs.length !== 2 || new Set(runs.map((r) => r.id)).size !== 2) throw Error();
  const refs = new Set();
  for (const adapter of adapters) {
    const r = runs.find((entry) => entry.adapter === adapter);
    if (
      !r ||
      !utcTimestamp(r.startedAt) ||
      !utcTimestamp(r.finishedAt) ||
      ![r.id, r.owner, r.nonOwner].every(uuid) ||
      r.owner === r.nonOwner ||
      ![r.client, r.deniedClient].every((x) => x === null || typeof x === 'string') ||
      !Array.isArray(r.refs) ||
      r.refs.length !== steps.length
    )
      throw Error();
    for (const ref of r.refs) {
      if (!uuid(ref) || refs.has(ref)) throw Error();
      refs.add(ref);
    }
  }
}

async function verify(runs) {
  if (!process.env.OWNER_AUDIT_DATABASE_URL) throw Error();
  validate(runs);
  const db = new pg.Client({
    connectionString: process.env.OWNER_AUDIT_DATABASE_URL,
    connectionTimeoutMillis: 5000,
  });
  await db.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await db.query("SET LOCAL statement_timeout='10s'");
    for (const run of runs) {
      const { rows } = await db.query(
        `SELECT request_ref,actor_id,action,target_id,outcome,adapter,client_id,
        occurred_at BETWEEN now()-interval '90 days' AND now() AS within_retention,
        occurred_at BETWEEN $2::timestamptz AND $3::timestamptz AS within_run,
        occurred_at > lag(occurred_at, 1, '-infinity') OVER (ORDER BY array_position($1::uuid[], request_ref)) AS in_order
        FROM owner_audit WHERE request_ref = ANY($1::uuid[])`,
        [run.refs, run.startedAt, run.finishedAt],
      );
      function check(label, ok) {
        console.log((ok ? 'PASS ' : 'FAIL ') + run.adapter + ' ' + label);
        if (!ok) process.exitCode = 1;
      }
      steps.forEach(([action, outcome = 'success'], i) => {
        const denied = action === 'denial';
        const expectedAction = receiptAction(run.adapter, action);
        const matches = rows.filter((row) => row.request_ref === run.refs[i]);
        const row = matches[0];
        check(
          `${i + 1} ${expectedAction} ${outcome}`,
          matches.length === 1 &&
            row.within_retention &&
            row.within_run &&
            row.in_order &&
            row.adapter === run.adapter &&
            row.action === expectedAction &&
            row.outcome === outcome &&
            row.actor_id === (denied ? run.nonOwner : run.owner) &&
            row.client_id === (denied ? run.deniedClient : run.client) &&
            row.target_id === (action === 'list' || denied ? null : run.id),
        );
      });
      const {
        rows: [result],
      } = await db.query(
        `SELECT NOT EXISTS(SELECT FROM departments WHERE id=$1)
        AND (SELECT count(*) FROM owner_audit WHERE target_id=$1 AND action='delete' AND outcome='success')=1 AS cleaned`,
        [run.id],
      );
      check('cleanup', result.cleaned);
    }
    await db.query('COMMIT');
  } finally {
    await db.end();
  }
}

try {
  if (process.argv[2] === '--template') {
    console.log(
      JSON.stringify(
        adapters.map((adapter) => ({
          adapter,
          startedAt: 'UTC timestamp immediately before the first request',
          finishedAt: 'UTC timestamp immediately after the denial response',
          id: 'department UUID',
          owner: 'owner account UUID',
          nonOwner: 'non-owner account UUID',
          client: null,
          deniedClient: null,
          refs: steps.map(
            ([action, outcome = 'success'], i) => `${i + 1} ${receiptAction(adapter, action)} ${outcome} request reference`,
          ),
        })),
        null,
        2,
      ),
    );
  } else {
    await verify(JSON.parse(await readFile(process.argv[2], 'utf8')));
  }
} catch {
  console.error(
    'FAIL audit verification. Check the private manifest, database connection, schema and read privileges.',
  );
  process.exitCode = 1;
}
