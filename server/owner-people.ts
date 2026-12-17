import { findLinkedAccount } from './delegated-account.js';
import type { PoolClient } from 'pg';
import { approvedEmails, normalizeEmail } from './admission.js';
import { DepartmentError, isObject, isId } from './department-lifecycle.js';

const memberFeatures = ['member-focus-mcp'] as const;
const draftFeatures = [...memberFeatures, 'member-draft-mcp'] as const;
const sendFeatures = [...memberFeatures, 'member-send-mcp'] as const;
const leadFeatures = [...memberFeatures, 'lead-read-mcp'] as const;
const discussionFeatures = [...memberFeatures, 'review-discussion-mcp'] as const;
interface PeopleTool {
  requires?: typeof memberFeatures | typeof draftFeatures | typeof sendFeatures | typeof leadFeatures | typeof discussionFeatures;
  method: 'get' | 'post' | 'put' | 'delete';
  path: string;
  fields: readonly string[];
  grant?: {
    table: 'focus_read_grants' | 'guide_read_grants' | 'focus_write_grants' | 'review_request_grants' | 'lead_read_grants' | 'review_discussion_grants';
    operation: 'list' | 'grant' | 'revoke';
  };
  description: string;
}
const leadPath = '/api/v1/departments/:id/career-lead';
export const peopleTools = {
  'agentAccess.listFocusRead': {
    requires: memberFeatures,
    grant: { table: 'focus_read_grants', operation: 'list' },
    method: 'get', path: '/api/v1/agent-access/focus-read', fields: [],
    description: 'List active account grants for reading own position focuses.',
  },
  'agentAccess.grantFocusRead': {
    requires: memberFeatures,
    grant: { table: 'focus_read_grants', operation: 'grant' },
    method: 'put', path: '/api/v1/agent-access/focus-read/:id', fields: ['id'],
    description: 'Grant an account permission to read its own focuses through MCP.',
  },
  'agentAccess.revokeFocusRead': {
    requires: memberFeatures,
    grant: { table: 'focus_read_grants', operation: 'revoke' },
    method: 'delete', path: '/api/v1/agent-access/focus-read/:id', fields: ['id'],
    description: 'Revoke own-focus MCP access for an account.',
  },
  'agentAccess.listFocusWrite': {
    requires: draftFeatures,
    grant: { table: 'focus_write_grants', operation: 'list' },
    method: 'get', path: '/api/v1/agent-access/focus-write', fields: [],
    description: 'List active account grants for authoring own drafts.',
  },
  'agentAccess.grantFocusWrite': {
    requires: draftFeatures,
    grant: { table: 'focus_write_grants', operation: 'grant' },
    method: 'put', path: '/api/v1/agent-access/focus-write/:id', fields: ['id'],
    description: 'Grant an account permission to create and edit its own drafts through MCP.',
  },
  'agentAccess.revokeFocusWrite': {
    requires: draftFeatures,
    grant: { table: 'focus_write_grants', operation: 'revoke' },
    method: 'delete', path: '/api/v1/agent-access/focus-write/:id', fields: ['id'],
    description: 'Revoke own-draft write access for an account.',
  },
  'agentAccess.listReviewRequest': {
    requires: sendFeatures,
    grant: { table: 'review_request_grants', operation: 'list' },
    method: 'get', path: '/api/v1/agent-access/review-request', fields: [],
    description: 'List active account grants for requesting review of own focuses.',
  },
  'agentAccess.grantReviewRequest': {
    requires: sendFeatures,
    grant: { table: 'review_request_grants', operation: 'grant' },
    method: 'put', path: '/api/v1/agent-access/review-request/:id', fields: ['id'],
    description: 'Grant an account permission to request review of its own focuses through MCP.',
  },
  'agentAccess.revokeReviewRequest': {
    requires: sendFeatures,
    grant: { table: 'review_request_grants', operation: 'revoke' },
    method: 'delete', path: '/api/v1/agent-access/review-request/:id', fields: ['id'],
    description: 'Revoke permission to request review for an account.',
  },
  'agentAccess.listLeadRead': {
    requires: leadFeatures,
    grant: { table: 'lead_read_grants', operation: 'list' },
    method: 'get', path: '/api/v1/agent-access/lead-read', fields: [],
    description: 'List active account grants for career leads reading submitted focuses.',
  },
  'agentAccess.grantLeadRead': {
    requires: leadFeatures,
    grant: { table: 'lead_read_grants', operation: 'grant' },
    method: 'put', path: '/api/v1/agent-access/lead-read/:id', fields: ['id'],
    description: 'Grant an account permission to read submitted focuses as an active career lead through MCP.',
  },
  'agentAccess.revokeLeadRead': {
    requires: leadFeatures,
    grant: { table: 'lead_read_grants', operation: 'revoke' },
    method: 'delete', path: '/api/v1/agent-access/lead-read/:id', fields: ['id'],
    description: 'Revoke career lead read access for an account.',
  },
  'agentAccess.listReviewDiscussion': {
    requires: discussionFeatures,
    grant: { table: 'review_discussion_grants', operation: 'list' },
    method: 'get', path: '/api/v1/agent-access/review-discussion', fields: [],
    description: 'List active account grants for reading and posting review notes.',
  },
  'agentAccess.grantReviewDiscussion': {
    requires: discussionFeatures,
    grant: { table: 'review_discussion_grants', operation: 'grant' },
    method: 'put', path: '/api/v1/agent-access/review-discussion/:id', fields: ['id'],
    description: 'Allow an account to read and post review notes through MCP with its own focus or career lead read permission.',
  },
  'agentAccess.revokeReviewDiscussion': {
    requires: discussionFeatures,
    grant: { table: 'review_discussion_grants', operation: 'revoke' },
    method: 'delete', path: '/api/v1/agent-access/review-discussion/:id', fields: ['id'],
    description: 'Revoke MCP discussion access for an account.',
  },
  'agentAccess.listGuideRead': {
    requires: memberFeatures,
    grant: { table: 'guide_read_grants', operation: 'list' },
    method: 'get', path: '/api/v1/agent-access/guide-read', fields: [],
    description: 'List active account grants for reading the Guide and current department direction.',
  },
  'agentAccess.grantGuideRead': {
    requires: memberFeatures,
    grant: { table: 'guide_read_grants', operation: 'grant' },
    method: 'put', path: '/api/v1/agent-access/guide-read/:id', fields: ['id'],
    description: 'Grant an account permission to read the Guide and current department direction through MCP.',
  },
  'agentAccess.revokeGuideRead': {
    requires: memberFeatures,
    grant: { table: 'guide_read_grants', operation: 'revoke' },
    method: 'delete', path: '/api/v1/agent-access/guide-read/:id', fields: ['id'],
    description: 'Revoke Guide and department direction MCP access for an account.',
  },
  'accounts.suspend': {
    method: 'put',
    path: '/api/v1/accounts/:id/suspension',
    fields: ['id', 'revision'],
    description: 'Suspend access for a registered account and preserve membership.',
  },
  'accounts.reinstate': {
    method: 'delete',
    path: '/api/v1/accounts/:id/suspension',
    fields: ['id', 'revision'],
    description: 'Restore the retained account. Requires a new browser sign-in.',
  },
  'accounts.find': {
    method: 'get',
    path: '/api/v1/accounts',
    fields: ['email'],
    description: 'Find a registered account by exact email. Includes membership and, when available, active Lantern grants. Grants do not indicate client consent.',
  },
  'accounts.list': {
    requires: memberFeatures,
    method: 'get',
    path: '/api/v1/agent-access/accounts',
    fields: [],
    description: 'List all registered accounts in this environment with membership and active Lantern grants. Grants do not indicate client consent or current eligibility.',
  },
  'careerLeads.get': {
    method: 'get',
    path: leadPath,
    fields: ['id'],
    description: 'Read the current lead or vacancy and department revision.',
  },
  'careerLeads.assign': {
    method: 'put',
    path: leadPath,
    fields: ['id', 'revision', 'accountId'],
    description: 'Appoint an eligible account to a vacant position.',
  },
  'careerLeads.replace': {
    method: 'post',
    path: leadPath + '/replacement',
    fields: ['id', 'revision', 'accountId', 'expectedLeadId'],
    description: 'Replace the expected lead in one transaction.',
  },
  'careerLeads.demote': {
    method: 'delete',
    path: leadPath,
    fields: ['id', 'revision', 'expectedLeadId'],
    description: 'Return the expected lead to ordinary membership.',
  },
  'approvals.list': {
    method: 'get',
    path: '/api/v1/approved-emails',
    fields: [],
    description: 'List exact email addresses approved for sign-in.',
  },
  'approvals.check': {
    method: 'get',
    path: '/api/v1/approved-emails/check',
    fields: ['email'],
    description: 'Check one email before first sign-in.',
  },
  'approvals.add': {
    method: 'post',
    path: '/api/v1/approved-emails',
    fields: ['email'],
    description: 'Approve an exact email for sign-in. Does not create an account.',
  },
} as const satisfies Record<string, PeopleTool>;
export type PeopleAction = keyof typeof peopleTools;
export const peopleActions = Object.keys(peopleTools) as PeopleAction[];
export function isPeopleAction(action: string): action is PeopleAction {
  return Object.hasOwn(peopleTools, action);
}
export function ownerActionVisible(name: string, enabled: (feature: string) => boolean) {
  if (!isPeopleAction(name)) return true;
  const tool = peopleTools[name];
  return !('requires' in tool) || tool.requires.every(enabled);
}
const invalid = () => new DepartmentError(400, 'invalid_input', 'Invalid account administration arguments.');

type AccountView = {
  id: string;
  name: string;
  email: string;
  departmentId: string | null;
  role: 'member' | 'career-lead' | null;
  former: boolean;
  departmentArchived: boolean | null;
  revision: number;
  suspended: boolean;
  approved: boolean;
  agentAccess?: { focusRead: boolean; guideRead: boolean; focusWrite: boolean; reviewRequest: boolean; leadRead: boolean; reviewDiscussion: boolean };
};

const accountColumns = `u.id, u.name, lower(btrim(u.email)) AS email,
  m.department_id AS "departmentId", m.role, m.deleted_at IS NOT NULL AS former,
  CASE WHEN d.id IS NOT NULL THEN d.deleted_at IS NOT NULL END AS "departmentArchived",
  u.access_revision AS revision, u.suspended_at IS NOT NULL AS suspended, a.email IS NOT NULL AS approved`;
const accountTables = `FROM users u
  LEFT JOIN memberships m ON m.user_id=u.id
  LEFT JOIN departments d ON d.id=m.department_id
  LEFT JOIN approved_emails a ON a.email=lower(btrim(u.email))`;
const agentAccessColumn = `json_build_object(
  'focusRead', EXISTS (SELECT 1 FROM focus_read_grants WHERE account_id=u.id AND revoked_at IS NULL),
  'focusWrite', EXISTS (SELECT 1 FROM focus_write_grants WHERE account_id=u.id AND revoked_at IS NULL),
  'leadRead', EXISTS (SELECT 1 FROM lead_read_grants WHERE account_id=u.id AND revoked_at IS NULL),
  'reviewDiscussion', EXISTS (SELECT 1 FROM review_discussion_grants WHERE account_id=u.id AND revoked_at IS NULL),
  'reviewRequest', EXISTS (SELECT 1 FROM review_request_grants WHERE account_id=u.id AND revoked_at IS NULL),
  'guideRead', EXISTS (SELECT 1 FROM guide_read_grants WHERE account_id=u.id AND revoked_at IS NULL)
) AS "agentAccess"`;

export async function peopleOperation(
  db: PoolClient,
  action: PeopleAction,
  args: unknown,
  ownerEmails: ReadonlySet<string>,
  actorId: string,
  memberGrantsEnabled: boolean,
): Promise<Record<string, unknown>> {
  const allowed: readonly string[] = peopleTools[action].fields;
  if (
    !isObject(args) ||
    Object.keys(args).length !== allowed.length ||
    !allowed.every((k) => Object.hasOwn(args, k))
  )
    throw invalid();
  const tool = peopleTools[action];
  if ('grant' in tool) {
    const { table: grantsTable, operation } = tool.grant;
    if (operation === 'list') {
      const grants = await db.query(`SELECT account_id AS "accountId", granted_by AS "grantedBy", granted_at AS "grantedAt"
        FROM ${grantsTable} WHERE revoked_at IS NULL ORDER BY account_id`);
      return { grants: grants.rows };
    }
    if (!isId(args.id)) throw invalid();
    const { rows: [target] } = await db.query<{id:string;subject:string}>('SELECT id,google_sub AS subject FROM users WHERE id=$1', [args.id]);
    if (!target) throw new DepartmentError(404, 'account_not_found', 'Account not found.');
    const active = operation === 'grant';
    if (active) {
      const subject = target.subject.startsWith('jesusfilm:') && target.subject.slice('jesusfilm:'.length);
      if (!subject || (await findLinkedAccount(db, subject))?.id !== target.id)
        throw new DepartmentError(409, 'account_unlinked', 'A uniquely linked Lantern account is required.');
      await db.query(`INSERT INTO ${grantsTable}(account_id, granted_by) VALUES ($1,$2)
        ON CONFLICT (account_id) WHERE revoked_at IS NULL DO NOTHING`, [args.id, actorId]);
    } else {
      await db.query(`UPDATE ${grantsTable} SET revoked_at=now(), revoked_by=$2
        WHERE account_id=$1 AND revoked_at IS NULL`, [args.id, actorId]);
    }
    return { id: target.id, active };
  }
  if (action === 'accounts.list') {
    const { rows } = await db.query<AccountView>(
      `SELECT ${accountColumns}, ${agentAccessColumn} ${accountTables} ORDER BY email, u.id`,
    );
    return { accounts: rows };
  }
  if (action === 'approvals.list') return { emails: await approvedEmails(db) };
  if (action === 'accounts.suspend' || action === 'accounts.reinstate') {
    if (!isId(args.id) || !Number.isSafeInteger(args.revision)) throw invalid();
    const {
      rows: [account],
    } = await db.query(
      `SELECT lower(btrim(u.email)) AS email,u.suspended_at IS NOT NULL AS suspended,u.access_revision AS revision, m.role, m.department_id AS department
      FROM users u LEFT JOIN memberships m ON m.user_id=u.id AND m.deleted_at IS NULL WHERE u.id=$1`,
      [args.id],
    );
    if (!account) throw new DepartmentError(404, 'account_not_found', 'Registered account not found.');
    if (account.revision !== args.revision)
      throw new DepartmentError(409, 'stale_revision', 'Look up the account before retrying.');
    const suspended = action === 'accounts.suspend';
    if (suspended && ownerEmails.has(account.email))
      throw new DepartmentError(
        409,
        'configured_owner',
        'Remove this account from the environment owner list first.',
      );
    if (suspended && account.role === 'career-lead')
      throw new DepartmentError(
        409,
        'career_lead_required_handover',
        'Demote or replace the career lead in department ' + account.department + ' first.',
      );
    await db.query('SELECT owner_set_suspension($1,$2)', [args.id, suspended]);
    return { id: args.id, suspended, revision: account.revision + Number(account.suspended !== suspended) };
  }
  if ('id' in args) return leadOperation(db, action, args);
  if (typeof args.email !== 'string') throw invalid();
  let email: string;
  try {
    email = normalizeEmail(args.email);
  } catch {
    throw invalid();
  }
  if (email.includes('\0') || email.length > 254) throw invalid();
  if (action === 'accounts.find') {
    const found = await db.query<AccountView & { ambiguous: boolean }>(
      `SELECT ${accountColumns}, ${memberGrantsEnabled ? agentAccessColumn + ',' : ''}
      EXISTS(SELECT 1 FROM auth_identity_candidates c WHERE c.email=lower(btrim(u.email)) AND c.subject<>u.google_sub
        AND c.verified_at>now()-interval '1 day') AS ambiguous
      ${accountTables}
      WHERE lower(btrim(u.email))=$1`,
      [email],
    );
    if (!found.rowCount)
      throw new DepartmentError(404, 'account_not_found', 'No registered account matches this email.');
    const { ambiguous, ...account } = found.rows[0]!;
    if (found.rowCount !== 1 || ambiguous)
      throw new DepartmentError(409, 'account_ambiguous', 'Resolve the ambiguous account before continuing.');
    return account;
  }
  if (action === 'approvals.add') await db.query('SELECT owner_approve_email($1)', [email]);
  const approval = await db.query('SELECT approval_id AS id FROM approved_emails WHERE email=$1', [email]);
  return { email, approved: !!approval.rowCount, id: approval.rows[0]?.id ?? null };
}

async function leadOperation(db: PoolClient, action: PeopleAction, args: Record<string, unknown>) {
  if (!isId(args.id)) throw invalid();
  const read = async () => {
    const { rows } = await db.query(
      `SELECT d.id,d.revision,
      CASE WHEN u.id IS NULL THEN NULL ELSE jsonb_build_object('id',u.id,'name',u.name) END AS lead
      FROM departments d LEFT JOIN memberships m ON m.department_id=d.id AND m.role='career-lead' AND m.deleted_at IS NULL
      LEFT JOIN users u ON u.id=m.user_id WHERE d.id=$1 AND (d.deleted_at IS NULL OR $2)`,
      [args.id, action === 'careerLeads.get' || action === 'careerLeads.demote'],
    );
    if (!rows.length) throw new DepartmentError(404, 'department_unavailable', 'Department unavailable for this operation.');
    return rows[0]!;
  };
  const current = await read();
  if (action === 'careerLeads.get') return current;
  if (
    !Number.isSafeInteger(args.revision) ||
    ('accountId' in args && !isId(args.accountId)) ||
    ('expectedLeadId' in args && !isId(args.expectedLeadId))
  )
    throw invalid();
  if (current.revision !== args.revision)
    throw new DepartmentError(409, 'stale_revision', 'Read the current lead before retrying.');
  if (action === 'careerLeads.assign' && current.lead)
    throw new DepartmentError(409, 'lead_occupied', 'The department already has a career lead.');
  const outgoing = typeof args.expectedLeadId === 'string' ? args.expectedLeadId.toLowerCase() : null;
  const incoming = typeof args.accountId === 'string' ? args.accountId.toLowerCase() : null;
  if (action !== 'careerLeads.assign' && current.lead?.id !== outgoing)
    throw new DepartmentError(409, 'lead_changed', 'The expected career lead is no longer in this position.');
  if (incoming && incoming === outgoing) throw invalid();
  const result = await db.query('SELECT owner_set_lead($1,$2,$3) AS changed', [
    args.id,
    outgoing,
    incoming,
  ]);
  if (!result.rows[0].changed)
    throw new DepartmentError(
      409,
      'account_ineligible',
      'Select an eligible approved account with no membership or an active membership here.',
    );
  return read();
}
