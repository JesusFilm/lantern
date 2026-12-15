import { Router, type Request } from 'express';
import type { Pool } from 'pg';
import { AccessError } from './membership.js';
import { requireFeature, type FeatureConfig } from './features.js';
import { availabilityTokens } from './availability-tokens.js';
import { availabilityStore } from './availability.js';

export function availabilityRoutes(db: Pool, requireUser: (request: Request) => Promise<{ id: string; email: string }>, features: FeatureConfig) {
  const router = Router(), tokens = availabilityTokens(db), store = availabilityStore(db);
  async function actor(req: Request) {
    const user = await requireUser(req);
    requireFeature(features, 'team-availability', user.email);
    return user;
  }
  router.get('/api/availability-tokens', async (req, res) => {
    const user = await actor(req);
    res.json({ tokens: await tokens.list(user.id) });
  });
  router.post('/api/availability-tokens', async (req, res) => {
    const user = await actor(req);
    if (!req.body || Array.isArray(req.body) || Object.keys(req.body).some(key => key !== 'name') || typeof req.body.name !== 'string')
      throw new AccessError(400, 'Supply only a name for this token.');
    res.status(201).json(await tokens.create(user.id, req.body.name));
  });
  router.delete('/api/availability-tokens/:id', async (req, res) => {
    const user = await actor(req), id = String(req.params.id);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new AccessError(400, 'Choose a valid token.');
    await tokens.revoke(user.id, id);
    res.sendStatus(204);
  });
  router.get('/api/availability-settings', async (req, res) => {
    const user = await actor(req);
    res.json(await store.settings(user.id));
  });
  router.put('/api/availability-mappings', async (req, res) => {
    const user = await actor(req);
    res.json(await store.map(user.id, req.body));
  });
  for (const [path, own] of [['/api/team-availability', false], ['/api/my-availability', true]] as const) {
    router.get(path, async (req, res) => {
      const user = await actor(req);
      if (own ? Object.keys(req.query).length > 0 : Object.keys(req.query).some(key => key !== 'date') || typeof req.query.date !== 'string') throw new AccessError(400, 'Choose a valid calendar date.');
      const date = own ? new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()) : String(req.query.date);
      res.json(await store.read(user.id, date, own));
    });
  }
  router.post('/api/v1/availability-imports', async (req, res) => {
    if (features.states.get('team-availability') === 'off') throw new AccessError(404, 'Not found.');
    const match = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '');
    if (!match) throw new AccessError(401, 'An availability import token is required.');
    const result = await store.import(match[1]!, req.body, email => requireFeature(features, 'team-availability', email));
    res.status(result.replay ? 200 : 201).json(result);
  });
  return router;
}
