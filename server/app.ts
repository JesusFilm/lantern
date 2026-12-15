import { logFailure, requestLogging } from './request-logging.js';
import express from 'express';
import {slackInputRoutes} from './slack-input.js';
import type {Request,Response,NextFunction} from 'express';
import { accessRoutes, cacheControl } from './access.js';
import { ownerApiRoutes, type OwnerApiConfig } from './owner-api-http.js';
import type { AccessConfig } from './access.js';
import type { Pool } from 'pg';
import { assertSchemaReady } from './schema.js';
import type { HealthResponse } from '../shared/health.js';

export function createApp(database: Pool, config: AccessConfig & { ownerApi?: OwnerApiConfig } = { origin: 'http://127.0.0.1:4391' }, runtime?: { revision?: string; deployment?: string; canonicalRedirect?: boolean }) {
  const app = express();
  app.disable('x-powered-by');
  app.disable('etag');

  if (config.logging) app.use(requestLogging(config.logging));

  app.get('/health', async (request, response) => {
    response.set('Cache-Control', 'no-store');
    try {
      if (runtime) await assertSchemaReady(database);
      else await database.query('SELECT 1');
      if (runtime?.revision) response.set('X-Lantern-Revision', runtime.revision);
      if (runtime?.deployment) response.set('X-Lantern-Deployment', runtime.deployment);
      if (runtime) response.set('X-Lantern-Schema', '30');
      response.status(200).json({ status: 'ok', database: 'ok' } satisfies HealthResponse);
    } catch (error) {
      logFailure(request, error);
      response.status(503).json({
        status: 'unavailable',
        database: 'unavailable',
      } satisfies HealthResponse);
    }
  });

  // Railway probes health on its internal host. All other production requests
  // use the configured origin before cookies, authentication or bodies are read.
  if (runtime?.canonicalRedirect) {
    const canonicalHost = new URL(config.origin).host;
    app.use((request, response, next) => {
      if (request.headers.host?.toLowerCase() === canonicalHost) return next();
      response.set('Cache-Control', cacheControl(request.path));
      response.redirect(308, config.origin + request.originalUrl);
    });
  }

  app.use(ownerApiRoutes(database, config.origin, config.features, config.ownerApi));
  app.use(slackInputRoutes(database,config));
  app.post('/api/diagnostics/browser-error', (req, res, next) => {
    if (!config.logging) return res.sendStatus(404);
    if (req.headers['transfer-encoding'] || Number(req.headers['content-length'] ?? 0) !== 0)
      return res.status(400).json({error:'Send an empty report.'});
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  app.use(accessRoutes(database, config));
  app.use('/api', (_request, response) => { response.status(404).json({ error: 'Not found.' }); });
  app.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    const status = error && typeof error === 'object' && 'status' in error ? error.status : 503;
    if (typeof status !== 'number' || status >= 500) logFailure(req, error);
    res.set('Cache-Control', cacheControl(req.path));
    if (status === 400) res.status(400).json({error:'The request contains invalid JSON.'});
    else if (status === 413) res.status(413).json({error:'This document is too large to save. Reduce its size and try again.'});
    else res.status(503).json({error:'The service is temporarily unavailable. Please try again.'});
  });
  return app;
}
