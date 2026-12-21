import { leadReadScope, reviewDiscussionScope, memberConsent, memberAccess, memberReadDenied, eligibleReadScopes, memberFocusScope, memberGuideScope, memberWriteScope, memberSendScope } from './member-focus-mcp.js';
import { ownerActionVisible, peopleActions, peopleTools, type PeopleAction } from './owner-people.js';
import { randomUUID } from 'node:crypto';
import { DepartmentError, isId, isObject, type DepartmentAction } from './department-lifecycle.js';
import { logFailure, logRequest, logReviewRequest } from './request-logging.js';
import { json, Router, type NextFunction, type Request, type Response } from 'express';
import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';
import type { Pool } from 'pg';
import { requireFeature, type FeatureConfig } from './features.js';
import { jesusFilmIssuer } from './jesusfilm.js';
import { findLinkedAccount, type LinkedAccount } from './delegated-account.js';
import { linkedOwner, ownerAccountEnabled } from './owner-administration.js';
import { handleMcp, type McpAccess } from './owner-mcp-http.js';
import { AccessError } from './membership.js';

export interface OwnerApiConfig {
  environment: 'local' | 'staging' | 'production';
  ownerEmails: ReadonlySet<string>;
  fetch?: typeof fetch;
  limits?: { perOwner: number; overall: number };
}

const scope = 'lantern:admin';
const userInfoAudience = jesusFilmIssuer + '/oauth2/userinfo';
const metadataPath = '/.well-known/oauth-protected-resource';
const departmentsPath = '/api/v1/departments';
const mcpPath = '/mcp';
const detailPath = departmentsPath + '/:id';
const peoplePaths = peopleActions.map(a=>peopleTools[a].path);
const paths = [...peoplePaths,departmentsPath, detailPath, mcpPath, metadataPath];

export function ownerApiRoutes(db: Pool, origin: string, features: FeatureConfig | undefined, config: OwnerApiConfig | undefined) {
  const router = Router();
  router.all(paths, (_req, res, next) => { res.set('Cache-Control', 'no-store'); if (!res.get('X-Lantern-Request-Ref')) res.set('X-Lantern-Request-Ref',randomUUID()); next(); });
  const state = features?.states.get('owner-api');
  const ownerEnabled = Boolean(state && state !== 'off');
  const memberState = features?.states.get('member-focus-mcp');
  const memberEnabled = Boolean(memberState && memberState !== 'off');
  if (!config || !features || (!ownerEnabled && !memberEnabled)) {
    router.all(paths, (_req, res) => { res.status(404).json({ error: 'Not found.' }); });
    return router;
  }

  if (!ownerEnabled) router.all([...peoplePaths, departmentsPath, detailPath], (_req, res) => { res.status(404).json({error:'Not found.'}); });
  // Hide disabled routes before authentication. linkedOwner checks preview eligibility for the verified account.
  const available = (flag: string) => (features.states.get(flag) ?? 'off') !== 'off';
  const leadEnabled = memberEnabled && available('lead-read-mcp');
  const discussionEnabled = memberEnabled && available('review-discussion-mcp');
  const sendEnabled = memberEnabled && available('member-send-mcp');
  const draftEnabled = memberEnabled && available('member-draft-mcp');
  const hiddenPaths = peopleActions.filter(name => !ownerActionVisible(name, available)).map(name => peopleTools[name].path);
  if (hiddenPaths.length) router.all(hiddenPaths,
    (_req, res) => { res.status(404).json({error:'Not found.'}); });
  const resource = origin + mcpPath;
  const challenge = (requested?: string) =>
    `Bearer resource_metadata="${origin + metadataPath}"` + (requested ? `, scope="${requested}"` : '');
  const keys = createRemoteJWKSet(new URL(jesusFilmIssuer + '/jwks'), {
    timeoutDuration: 5000,
    [customFetch]: (url, options) => (config.fetch ?? fetch)(url, { ...options, redirect: 'error' }),
  });
  const { host } = new URL(origin);

  const verify = async (req: Request, res: Response, requestedScope: string) => {
    const token = /^Bearer +([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(req.headers.authorization ?? '')?.[1];
    let payload;
    if (token && token.length <= 16384) {
      try {
        ({ payload } = await jwtVerify(token, keys, {
          issuer: jesusFilmIssuer,
          audience: resource,
          requiredClaims: ['sub', 'exp'],
          algorithms: ['EdDSA', 'RS256', 'ES256'],
        }));
      } catch {
        /* Authentication failures share the same response. */
      }
    }
    const audience = payload?.aud;
    // jose already requires the Lantern resource. Better Auth can add its own
    // UserInfo endpoint as an implicit audience for OpenID requests.
    const unexpectedAudiences =
      Array.isArray(audience) &&
      audience.length > 1 &&
      (audience.length !== 2 || !audience.includes(userInfoAudience));
    if (
      typeof payload?.sub !== 'string' ||
      !payload.sub.trim() ||
      unexpectedAudiences ||
      payload['https://jesusfilm.org/claims/environment'] !== config.environment ||
      payload['https://jesusfilm.org/claims/app'] !== 'lantern-mcp'
    ) {
      res.set('WWW-Authenticate', challenge(requestedScope));
      throw new DepartmentError(401, 'invalid_token', 'A valid JFP One access token is required.');
    }
    return { subject: payload.sub, scopes: typeof payload.scope === 'string' ? payload.scope.split(' ') : [], clientId: payload.client_id ?? payload.azp };
  };
  const requireOwner = async (req: Request, res: Response, adapter: 'rest' | 'mcp', peopleAction?:PeopleAction,
    credential?: Awaited<ReturnType<typeof verify>>, account?: LinkedAccount | null) => {
    const token = credential ?? await verify(req, res, scope);
    const hasScope = token.scopes.includes(scope);
    const id = req.params.id;
    let action = 'authenticate';
    if (adapter === 'rest') {
      const resourceAction: Record<string, string> = { GET: id ? 'get' : 'list', POST: 'create', PATCH: 'change', DELETE: 'delete' };
      action = peopleAction ?? resourceAction[req.method] ?? 'request';
    }
    const clientId = token.clientId;
    return linkedOwner(
      db,
      config.ownerEmails,
      token.subject,
      {
        ref: res.get('X-Lantern-Request-Ref')!,
        adapter,
        client: typeof clientId === 'string' ? clientId : null,
      },
      config.limits ?? { perOwner: 60, overall: 240 },
      features,
      hasScope,
      action,
      isId(id) ? id : null,
      account,
    ).catch((error: unknown) => {
      if (error instanceof DepartmentError && error.code === 'insufficient_scope')
        res.set('WWW-Authenticate', challenge(scope) + ', error="insufficient_scope"');
      throw error;
    });
  };

  const invalidBody = (action?: PeopleAction) => async (
    error: unknown, req: Request, res: Response, next: NextFunction,
  ) => {
    const status = isObject(error) ? error.status : undefined;
    if (!res.locals.owner || (status !== 400 && status !== 413 && status !== 415)) return next(error);
    const operation = action ?? (req.method === 'DELETE' ? 'delete' : req.method === 'POST' ? 'create' : 'rename');
    await res.locals.owner.run(operation, req.params, new DepartmentError(status, 'invalid_input', 'Invalid request body.'));
  };

  for (const action of peopleActions) {
    const { method, path } = peopleTools[action];
    router[method](
      path,
      async (req: Request, res: Response, next: NextFunction) => {
        res.locals.owner = await requireOwner(req, res, 'rest', action);
        next();
      },
      json({ limit: '16kb' }),
      invalidBody(action),
      async (req: Request, res: Response) => {
        const input: unknown = method === 'get' ? req.query : (req.body ?? {});
        const pathArgs = req.params;
        const args =
          isObject(input) && Object.keys(pathArgs).every((k) => !Object.hasOwn(input, k))
            ? { ...input, ...pathArgs }
            : null;
        res.json(await res.locals.owner.run(action, args));
      },
    );
  }
  router.all(
    [departmentsPath, detailPath],
    async (req: Request, res: Response, next: NextFunction) => {
      res.locals.owner = await requireOwner(req, res, 'rest');
      next();
    },
    json({ limit: '16kb' }),
    invalidBody(),
  );
  router.get(departmentsPath, async (req, res) => res.json(await res.locals.owner.run('list', req.query)));
  router.post(departmentsPath, async (req, res) =>
    res.status(201).json(await res.locals.owner.run('create', req.body)),
  );
  router.get(detailPath, async (req, res) =>
    res.json(await res.locals.owner.run('get', { id: req.params.id })),
  );
  router.patch(detailPath, async (req, res) => {
    const body = req.body;
    let action: DepartmentAction = 'rename';
    let args: unknown;
    if (isObject(body) && !('id' in body)) {
      if (body.status === 'archived' || body.status === 'active') {
        const { status, ...fields } = body;
        action = status === 'archived' ? 'archive' : 'restore';
        args = { ...fields, id: req.params.id };
      } else {
        args = { ...body, id: req.params.id };
      }
    }
    res.json(await res.locals.owner.run(action, args));
  });
  router.delete(detailPath, async (req, res) => {
    const body = req.body;
    const args = isObject(body) && !('id' in body) ? { ...body, id: req.params.id } : undefined;
    await res.locals.owner.run('delete', args);
    res.status(204).end();
  });
  router.get(metadataPath, (_req, res) => {
    res.json({
      resource, authorization_servers: [jesusFilmIssuer], bearer_methods_supported: ['header'],
      scopes_supported: [
        ...(memberEnabled ? [memberFocusScope, memberGuideScope] : []),
        ...(draftEnabled ? [memberWriteScope] : []),
        ...(sendEnabled ? [memberSendScope] : []),
        ...(leadEnabled ? [leadReadScope] : []),
        ...(discussionEnabled ? [reviewDiscussionScope] : []),
        ...(ownerEnabled ? [scope] : []),
      ],
    });
  });
  router.all(mcpPath, (req, _res, next) => {
    // MCP is independent of cookies and accepts requests from native clients
    // without an Origin. Reject foreign origins and rebinding to a local host.
    if (req.headers.host?.toLowerCase() !== host || (req.headers.origin !== undefined && req.headers.origin !== origin)) {
      throw new AccessError(403, 'Request origin is not allowed.');
    }
    next();
  });
  type McpResponse = Response<unknown, { access: McpAccess }>;
  router.post(mcpPath, async (req: Request, res: McpResponse, next: NextFunction) => {
    // With both roles enabled, default to member consent. Admin clients explicitly
    // request lantern:admin from the scopes advertised in resource metadata.
    const token = await verify(req, res, memberEnabled ? memberFocusScope : scope);
    const access: McpAccess = {};
    const account = await findLinkedAccount(db, token.subject);
    const consent = memberConsent(token.scopes);
    if (memberEnabled && (consent.focus || consent.guide || consent.lead)) {
      access.member = await memberAccess(db, token.subject, account, features, consent, {
        reviewRequested: () => logReviewRequest(req),
        usageIssue: issue => logRequest(req, 'server.exception', 'mcp.usage_insert_' + issue, 'database'),
      });
    }
    if (ownerEnabled && (!memberEnabled || token.scopes.includes(scope))) {
      // A dual-scope token may belong to a member who was never an owner.
      if (!access.member || ownerAccountEnabled(account, config.ownerEmails, features))
        access.owner = await requireOwner(req, res, 'mcp', undefined, token, account);
    }
    if (!access.owner && !access.member) {
      if (!account) throw new DepartmentError(403, 'access_denied', 'Access denied.');
      requireFeature(features, 'member-focus-mcp', account.email);
      if (!consent.focus && !consent.guide && !consent.lead) {
        const reads = await eligibleReadScopes(db, account, features, consent);
        const hint = reads.length === 1 ? (consent.discussion ? reads[0] + ' ' + reviewDiscussionScope : reads[0]) : undefined;
        res.set('WWW-Authenticate', challenge(hint) + ', error="insufficient_scope"');
        if (consent.discussion) throw new DepartmentError(403, 'insufficient_scope',
          'Discussion requires both discussion access and a granted read scope for the selected focus.');
        throw new DepartmentError(403, 'insufficient_scope', reads.includes(leadReadScope)
          ? 'Choose a granted read scope for this connection. Request lantern:lead:read for submitted focuses.'
          : 'Request lantern:guide:read for the Guide or lantern:focus:read for your focuses.');
      }
      if ([consent.guide, consent.focus, consent.lead].filter(Boolean).length > 1)
        throw new DepartmentError(403, 'member_access_required', 'Member access is required for the requested capability.');
      if (consent.lead) throw memberReadDenied(leadReadScope);
      throw memberReadDenied(consent.guide ? memberGuideScope : memberFocusScope);
    }
    res.locals.access = access;
    next();
  }, json({ limit: '64kb', strict: false }), (req: Request, res: McpResponse) => handleMcp(req, res, res.locals.access),
  (error: unknown, _req: Request, res: Response, next: NextFunction) => {
    const status = error && typeof error === 'object' && 'status' in error ? error.status : undefined;
    if (error instanceof SyntaxError) {
      res.status(400).json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error.' } });
    } else if (status === 413) {
      res.status(413).json({ error: 'MCP request is too large.' });
    } else if (status === 415) {
      res.status(415).json({ error: 'Unsupported MCP request encoding or charset.' });
    } else next(error);
  });
  router.all(mcpPath, (_req, res) => { res.set('Allow', 'POST').sendStatus(405); });
  router.use((error: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (error instanceof DepartmentError) {
      if (error.retryAfter) res.set('Retry-After',String(error.retryAfter));
      res.status(error.status).json({retryAfter:error.retryAfter,error:error.message,code:error.code,requestRef:res.get('X-Lantern-Request-Ref')});
      return;
    }
    if (!(error instanceof AccessError)) {
      const status=isObject(error)?error.status:undefined;
      if (status===400 || status===413 || status===415) {
        res.status(status).json({error:'Invalid request body.',code:'invalid_input',requestRef:res.get('X-Lantern-Request-Ref')});
      } else {
        logFailure(_req,error);
        res.status(503).json({error:'Owner operation unavailable.',code:'service_unavailable',requestRef:res.get('X-Lantern-Request-Ref')});
      }
      return;
    }
    logFailure(_req, error);
    res.status(error.status).json({ error: error.message });
  });
  return router;
}
