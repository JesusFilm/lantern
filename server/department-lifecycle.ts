import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';

export const actions = ['list', 'get', 'create', 'rename', 'archive', 'restore', 'delete'] as const;
export type DepartmentAction = (typeof actions)[number];
export class DepartmentError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryAfter?: number,
  ) {
    super(message);
  }
}
export const isObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);
export const isId = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(v);
const invalid = () => new DepartmentError(400, 'invalid_input', 'Invalid department operation arguments.');
const hash = (text: string) => createHash('sha256').update(text).digest('hex');
export const fields = {
  list: ['status'],
  get: ['id'],
  create: ['name', 'idempotencyKey'],
  rename: ['id', 'revision', 'name'],
  archive: ['id', 'revision'],
  restore: ['id', 'revision'],
  delete: ['id', 'revision'],
};
interface DepartmentView {
  id: string;
  name: string;
  revision: number;
  status: 'active' | 'archived';
}
async function detail(db: PoolClient, id: string) {
  const { rows } = await db.query<DepartmentView>(
    `SELECT id,name,revision,CASE WHEN deleted_at IS NULL THEN 'active' ELSE 'archived' END AS status
    FROM departments WHERE id=$1`,
    [id],
  );
  if (!rows.length) throw new DepartmentError(404, 'department_not_found', 'Department not found.');
  return rows[0]!;
}
export function departmentFailure(error: unknown): DepartmentError | undefined {
  if (error instanceof DepartmentError) return error;
  if (!isObject(error)) return;
  switch (error.code) {
    case '23505':
      if (error.constraint === 'department_active_name')
        return new DepartmentError(
          409,
          'department_name_taken',
          'An active department already uses that name.',
        );
      break;
    case 'P0409':
      return new DepartmentError(409, 'department_active', 'Archive the department before deletion.');
    case 'P0423':
      return new DepartmentError(409, 'department_delivery_in_progress', 'A Slack delivery is in progress. Retry archive shortly.');
    case 'P0412':
      return new DepartmentError(409, 'stale_revision', 'Read the current department before retrying.');
    case 'P0404':
      return new DepartmentError(404, 'department_not_found', 'Department not found.');
  }
}
export async function departmentOperation(
  db: PoolClient,
  actor: string,
  action: DepartmentAction,
  args: unknown,
) {
  if (!isObject(args) || Object.keys(args).some((k) => !fields[action].includes(k))) throw invalid();
  if (action === 'list') {
    const status = 'status' in args ? args.status : 'active';
    if (status !== 'active' && status !== 'archived') throw invalid();
    const { rows } = await db.query(
      'SELECT id,name FROM departments WHERE (deleted_at IS NULL)=$1 ORDER BY lower(name),id',
      [status === 'active'],
    );
    return { departments: rows };
  }
  const name = typeof args.name === 'string' ? args.name.trim() : '';
  if (
    (action === 'create' || action === 'rename') &&
    (!name || Array.from(name).length > 160 || name.includes('\0'))
  )
    throw invalid();
  if (action === 'create') {
    if (typeof args.idempotencyKey !== 'string' || !/^[A-Za-z0-9._:-]{1,128}$/.test(args.idempotencyKey))
      throw invalid();
    const key = hash(args.idempotencyKey);
    const id = randomUUID();
    const saved = await db.query(
      `INSERT INTO department_creation_keys(actor_id,key_hash,name_hash,department_id)
      VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING department_id`,
      [actor, key, hash(name), id],
    );
    if (!saved.rowCount) {
      const {
        rows: [prior],
      } = await db.query(
        'SELECT name_hash,department_id FROM department_creation_keys WHERE actor_id=$1 AND key_hash=$2',
        [actor, key],
      );
      if (prior.name_hash !== hash(name))
        throw new DepartmentError(409, 'idempotency_conflict', 'This key was used with another name.');
      return { id: prior.department_id, name, status: 'active', revision: 1 };
    }
    await db.query('SELECT create_owner_department($1,$2)', [id, name]);
    return detail(db, id);
  }
  if (!isId(args.id)) throw invalid();
  if (action === 'get') return detail(db, args.id);
  if (
    typeof args.revision !== 'number' ||
    !Number.isInteger(args.revision) ||
    args.revision < 1 ||
    args.revision > 2147483647
  )
    throw invalid();
  await db.query('SELECT change_owner_department($1,$2,$3,$4)', [args.id, args.revision, action, name]);
  return action === 'delete' ? { id: args.id } : detail(db, args.id);
}
