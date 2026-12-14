import { logRequest } from './request-logging.js';
import type { MemberAccess } from './member-focus-mcp.js';
import { peopleActions, peopleTools } from './owner-people.js';
import { actions, fields, DepartmentError } from './department-lifecycle.js';
import type { Request, Response } from 'express';
import type { OwnerPrincipal } from './owner-administration.js';

const protocolVersions = ['2025-11-25', '2025-06-18'] as const;
const properties = {
  accountId:{type:'string',format:'uuid'},
  expectedLeadId:{type:'string',format:'uuid'},
  email: { type:'string',format:'email' },
  id: { type: 'string', format: 'uuid' },
  name: { type: 'string', minLength: 1, maxLength: 160 },
  revision: { type: 'integer', minimum: 1 },
  status: { type: 'string', enum: ['active', 'archived'] },
  idempotencyKey: { type: 'string', minLength: 1, maxLength: 128 },
};
const descriptions = {
  list: 'List department IDs and names. Defaults to active.',
  get: 'Read department status, name and current revision.',
  create: 'Create a department. Reuse the idempotency key to retry.',
  rename: 'Rename a department at its current revision.',
  archive: 'Archive a department and suspend departmental access.',
  restore: 'Restore an archived department.',
  delete: 'Permanently remove an archived department and its owned data at the supplied revision.',
};
const departmentTools = actions.map((action) => ({
  name: 'departments.' + action,
  description: descriptions[action],
  inputSchema: {
    type: 'object',
    additionalProperties: false,
    required: action === 'list' ? [] : fields[action],
    properties: Object.fromEntries(
      fields[action].map((key) => [key, properties[key as keyof typeof properties]]),
    ),
  },
  annotations: {
    readOnlyHint: action === 'get' || action === 'list',
    destructiveHint: action === 'delete',
    openWorldHint: false,
  },
}));

const tools = [
  ...departmentTools,
  ...peopleActions.map((name) => {
    const tool = peopleTools[name];
    return {
      name,
      description: tool.description,
      inputSchema: {
        type: 'object',
        additionalProperties: false,
        required: tool.fields,
        properties: Object.fromEntries(tool.fields.map((k) => [k, properties[k as keyof typeof properties]])),
      },
      annotations: {
        readOnlyHint: tool.method === 'get',
        destructiveHint: tool.method !== 'get',
        openWorldHint: false,
      },
    };
  }),
];

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface McpAccess {
  owner?: OwnerPrincipal;
  member?: MemberAccess;
}

export async function handleMcp(req: Request, res: Response, { owner, member }: McpAccess) {
  const version = req.get('MCP-Protocol-Version');
  if (version !== undefined && !protocolVersions.some((supported) => supported === version)) {
    res.status(400).json({ error: 'Unsupported MCP protocol version.' });
    return;
  }
  const body: unknown = req.body;
  if (
    !object(body) ||
    body.jsonrpc !== '2.0' ||
    typeof body.method !== 'string' ||
    (body.id !== undefined && typeof body.id !== 'string' && !Number.isInteger(body.id))
  ) {
    res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request.' } });
    return;
  }
  if (body.id === undefined) {
    res.status(202).end();
    return;
  }

  const reply = { jsonrpc: '2.0', id: body.id };
  switch (body.method) {
    case 'initialize': {
      const requested = object(body.params) && body.params.protocolVersion;
      const protocolVersion =
        typeof requested === 'string' && protocolVersions.some((supported) => supported === requested)
          ? requested
          : protocolVersions[0];
      res.json({
        ...reply,
        result: {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: 'lantern', version: '0.1.0' },
        },
      });
      return;
    }
    case 'ping':
      res.json({ ...reply, result: {} });
      return;
    case 'tools/list':
      res.json({ ...reply, result: { tools: [
        ...(owner ? tools.filter(tool => owner.visible(tool.name)) : []),
        ...(member?.tools ?? []),
      ] } });
      return;
    case 'tools/call': {
      const params = body.params;
      if (!object(params)) {
        res.json({ ...reply, error: { code: -32602, message: 'Unknown MCP tool.' } });
        return;
      }
      const memberTool = member?.tools.find(tool => tool.name === params.name);
      const action = owner && (actions.find(candidate => params.name === 'departments.' + candidate)
        ?? peopleActions.find(name => params.name === name && owner.visible(name)));
      if (!memberTool && !action) {
        res.json({ ...reply, error: { code: -32602, message: 'Unknown MCP tool.' } });
        return;
      }
      const requestRef = res.get('X-Lantern-Request-Ref');
      const args = params.arguments === undefined ? {} : params.arguments;
      try {
        const result = memberTool && member ? await member.run(memberTool.name, args) : await owner!.run(action!, args);
        if (memberTool?.name === 'focuses.requestReview' && object(result) && 'created' in result && result.created === true) {
          logRequest(req, 'focus.review_requested', 'focus.request_review');
        }
        res.json({
          ...reply,
          result: {
            content: [{ type: 'text', text: JSON.stringify(result) }],
            structuredContent: result,
            _meta: { requestRef },
          },
        });
      } catch (error) {
        if (!(error instanceof DepartmentError)) throw error;
        const detail = { code: error.code, error: error.message, requestRef, retryAfter: error.retryAfter };
        if (action === 'list' && error.code === 'invalid_input') {
          res.json({ ...reply, error: { code: -32602, message: error.message, data: detail } });
          return;
        }
        if (error.retryAfter) res.status(429).set('Retry-After', String(error.retryAfter));
        res.json({
          ...reply,
          result: {
            isError: true,
            content: [{ type: 'text', text: JSON.stringify(detail) }],
            structuredContent: detail,
            _meta: { requestRef },
          },
        });
      }
      return;
    }
    default:
      res.json({ ...reply, error: { code: -32601, message: 'Method not found.' } });
  }
}
