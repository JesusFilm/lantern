// Run with the trusted, read-only operator connection and a private manifest.
import { readFile } from 'node:fs/promises';
import pg from 'pg';

const steps = [
  ['approvals.list'],
  ['approvals.add', 'approval'],
  ['approvals.check', 'approval'],
  ['accounts.find', 'a'],
  ['careerLeads.get', 'department'],
  ['careerLeads.assign', 'department', 'success', 'a'],
  ['accounts.suspend', 'a', 'career_lead_required_handover'],
  ['careerLeads.replace', 'department', 'success', 'b', 'a'],
  ['careerLeads.replace', 'department', 'stale_revision', 'b', 'a'],
  ['careerLeads.demote', 'department', 'success', null, 'b'],
  ['accounts.suspend', 'a'],
  ['careerLeads.assign', 'department', 'account_ineligible', 'a'],
  ['accounts.reinstate', 'a'],
  ['authenticate', null, 'owner_required'],
];
const uuid = (value) => typeof value === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value);
const template = {
  owner: 'owner account UUID',
  nonOwner: 'linked non-owner account UUID',
  department: 'disposable department UUID',
  approval: 'approval UUID',
  a: 'first participant account UUID',
  b: 'second participant account UUID',
  startedAt: 'UTC timestamp before setup',
  finishedAt: 'UTC timestamp after cleanup',
  refs: steps.map(([action, , outcome = 'success']) => action + ' ' + outcome + ' request reference'),
};

async function verify(run) {
  const ids = ['owner', 'nonOwner', 'department', 'approval', 'a', 'b'];
  if (
    !ids.every((key) => uuid(run[key])) ||
    !Array.isArray(run.refs) ||
    run.refs.length !== steps.length ||
    !run.refs.every(uuid) ||
    !Number.isFinite(Date.parse(run.startedAt)) ||
    !(Date.parse(run.finishedAt) >= Date.parse(run.startedAt))
  )
    throw Error();
  for (const key of ids) run[key] = run[key].toLowerCase();
  run.refs = run.refs.map(ref => ref.toLowerCase());
  if (run.owner === run.nonOwner || run.a === run.b || new Set(run.refs).size !== steps.length) throw Error();
  if (!process.env.OWNER_AUDIT_DATABASE_URL) throw Error();
  const db = new pg.Client({
    connectionString: process.env.OWNER_AUDIT_DATABASE_URL,
    connectionTimeoutMillis: 5000,
  });
  await db.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    await db.query("SET LOCAL statement_timeout='10s'");
    const { rows } = await db.query(
      `SELECT request_ref,actor_id,action,outcome,target_id,incoming_account_id,outgoing_account_id
      FROM owner_audit WHERE adapter='mcp' AND request_ref=ANY($1::uuid[]) AND occurred_at BETWEEN $2 AND $3`,
      [run.refs, run.startedAt, run.finishedAt],
    );
    for (const [i, [action, target, outcome = 'success', incoming, outgoing]] of steps.entries()) {
      const row = rows.find((receipt) => receipt.request_ref === run.refs[i]);
      const passed =
        row &&
        row.action === action &&
        row.outcome === outcome &&
        row.actor_id === (action === 'authenticate' ? run.nonOwner : run.owner) &&
        row.target_id === (target ? run[target] : null) &&
        row.incoming_account_id === (incoming ? run[incoming] : null) &&
        row.outgoing_account_id === (outgoing ? run[outgoing] : null);
      console.log((passed ? 'PASS ' : 'FAIL ') + action + ' ' + outcome);
      if (!passed) process.exitCode = 1;
    }
    await db.query('COMMIT');
  } finally {
    await db.end();
  }
}
try {
  if (process.argv[2] === '--template') console.log(JSON.stringify(template, null, 2));
  else await verify(JSON.parse(await readFile(process.argv[2], 'utf8')));
} catch {
  console.error('FAIL Check the private manifest, read-only connection and receipt visibility.');
  process.exitCode = 1;
}
