import { peopleActions, peopleTools, type PeopleAction } from './owner-people.js';
import { randomUUID } from 'node:crypto';
import { DepartmentError, isId, isObject, type DepartmentAction } from './department-lifecycle.js';
import { logFailure } from './request-logging.js';
import { json, Router, type NextFunction, type Request, type Response } from 'express';
import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';
import type { Pool } from 'pg';
import type { FeatureConfig } from './features.js';
import { jesusFilmIssuer } from './jesusfilm.js';
import { linkedOwner, type OwnerPrincipal } from './owner-administration.js';
import { handleOwnerMcp } from './owner-mcp-http.js';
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
  if (!config || !features || !state || state === 'off') {
    router.all(paths, (_req, res) => { res.status(404).json({ error: 'Not found.' }); });
    return router;
  }

  const resource = origin + mcpPath;
  const challenge = `Bearer resource_metadata="${origin + metadataPath}", scope="${scope}"`;
  const keys = createRemoteJWKSet(new URL(jesusFilmIssuer + '/jwks'), {
    timeoutDuration: 5000,
    [customFetch]: (url, options) => (config.fetch ?? fetch)(url, { ...options, redirect: 'error' }),
  });
  const { host } = new URL(origin);

  const requireOwner = async (req: Request, res: Response, adapter: 'rest' | 'mcp', peopleAction?:PeopleAction) => {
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
      res.set('WWW-Authenticate', challenge);
      throw new DepartmentError(401, 'invalid_token', 'A valid JFP One access token is required.');
    }
    const hasScope = typeof payload.scope === 'string' && payload.scope.split(' ').includes(scope);
    if (!hasScope) res.set('WWW-Authenticate', challenge + ', error="insufficient_scope"');
    const id = req.params.id;
    let action = 'authenticate';
    if (adapter === 'rest') {
      const resourceAction: Record<string, string> = { GET: id ? 'get' : 'list', POST: 'create', PATCH: 'change', DELETE: 'delete' };
      action = peopleAction ?? resourceAction[req.method] ?? 'request';
    }
    const clientId = payload.client_id ?? payload.azp;
    const owner = await linkedOwner(
      db,
      config.ownerEmails,
      payload.sub,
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
    );
    return owner;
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
      async (error: unknown, req: Request, res: Response, next: NextFunction) => {
        const status = isObject(error) ? error.status : undefined;
        if (!res.locals.owner || (status !== 400 && status !== 413 && status !== 415)) return next(error);
        await res.locals.owner.run(
          action,
          req.params,
          new DepartmentError(status, 'invalid_input', 'Invalid request body.'),
        );
      },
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
    async (error: unknown, req: Request, res: Response, next: NextFunction) => {
      const status = isObject(error) ? error.status : undefined;
      if (!res.locals.owner || (status !== 400 && status !== 413 && status !== 415)) return next(error);
      const action = req.method === 'DELETE' ? 'delete' : req.method === 'POST' ? 'create' : 'rename';
      await res.locals.owner.run(action, {id:req.params.id}, new DepartmentError(status,'invalid_input','Invalid request body.'));
    },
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
    res.json({ resource, authorization_servers: [jesusFilmIssuer], scopes_supported: [scope], bearer_methods_supported: ['header'] });
  });
  router.all(mcpPath, (req, _res, next) => {
    // MCP is independent of cookies and accepts requests from native clients
    // without an Origin. Reject foreign origins and rebinding to a local host.
    if (req.headers.host?.toLowerCase() !== host || (req.headers.origin !== undefined && req.headers.origin !== origin)) {
      throw new AccessError(403, 'Request origin is not allowed.');
    }
    next();
  });
  type McpResponse = Response<unknown, { owner: OwnerPrincipal }>;
  router.post(mcpPath, async (req: Request, res: McpResponse, next: NextFunction) => {
    res.locals.owner = await requireOwner(req, res, 'mcp');
    next();
  }, json({ limit: '64kb', strict: false }), (req: Request, res: McpResponse) => handleOwnerMcp(req, res, res.locals.owner),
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
