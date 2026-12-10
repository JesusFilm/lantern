import { logRequest, logFailure } from './request-logging.js';
import { draftWeek, type PullContext, type WriteChangelog } from './changelog-drafting.js';
import { weekOf } from './week-date.js';
import { changeTypes } from '../shared/changelog.js';
import { Router, type Response, type Request } from 'express';
import type { Pool } from 'pg';
import { requireFeature, type FeatureConfig } from './features.js';
import { AccessError } from './membership.js';
import { addProduct, readChangelog, saveEntry, publishBatch } from './changelog.js';

import { validateTimeZone } from './week-date.js';
import { discoverMemberPRs } from './changelog.js';
import type { DiscoverPullRequests } from './changelog-pr.js';
import type { EntryOperation } from './changelog.js';
import type { PullRequestLookup } from './changelog-pr.js';

function uuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value)
  );
}

function entryOperation(id: unknown, body: Record<string, unknown>): EntryOperation {
  if (id === undefined) {
    if (!uuid(body.publicationKey))
      throw new AccessError(400, 'Supply a valid publication key.');
    return { publicationKey: body.publicationKey };
  }
  if (!uuid(id)) throw new AccessError(404, 'Entry not found.');
  const revision = body.revision;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1)
    throw new AccessError(400, 'Supply the entry revision you read.');
  return { id, revision };
}

export function changelogRoutes(
  db: Pool,
  requireUser: (req: Request) => Promise<{ id: string; email: string }>,
  features: FeatureConfig,
  lookup?: PullRequestLookup,
  discover?: DiscoverPullRequests,
  context?: PullContext,
  write?: WriteChangelog,
) {
  const router = Router();
  function observedDiscovery(req: Request): DiscoverPullRequests | undefined {
    if (!discover) return;
    const reportFailure = () => logRequest(req, 'server.exception', 'changelog.discover');
    return async (username, week, zone) => {
      const result = await discover(username, week, zone, reportFailure).catch(() => ({status: 'unavailable' as const, links: []}));
      if (result.status === 'unavailable') reportFailure();
      return result;
    };
  }
  async function actor(req: Request) {
    const user = await requireUser(req);
    requireFeature(features, 'changelog', user.email);
    return user.id;
  }
  router.get('/api/changelog', async (req, res) => {
    const user = await actor(req);
    res.set('Cache-Control', 'private, no-store').json(
      await readChangelog(db, user, req.query.week, req.query.view === 'mine'),
    );
  });
  router.post('/api/changelog/drafts', async (req, res) => {
    const user = await actor(req);
    if (!req.body || Object.keys(req.body).some(key => !['week','timeZone','reviewed','regenerating'].includes(key)) || typeof req.body.timeZone !== 'string')
      throw new AccessError(400,'Supply a week and time zone.');
    const reviewed = req.body.reviewed ?? [];
    const regenerating = req.body.regenerating === undefined ? [] : req.body.regenerating;
    if (!Array.isArray(regenerating) || regenerating.some(url => typeof url !== 'string')) throw new AccessError(400,'Supply regenerating PR URLs.');
    if (!Array.isArray(reviewed) || reviewed.some(group => !Array.isArray(group) || group.some(url => typeof url !== 'string'))) throw new AccessError(400,'Supply reviewed PR URLs.');
    validateTimeZone(req.body.timeZone);
    const week = weekOf(req.body.week);
    res.set({'Content-Type':'application/x-ndjson','Cache-Control':'private, no-store'});
    try {
      await draftWeek(db,user,week,req.body.timeZone,observedDiscovery(req),context,write,
        event => { res.write(JSON.stringify(event)+'\n'); }, () => !res.destroyed, reviewed, () => logRequest(req, 'server.exception', 'changelog.write'), regenerating);
    } catch (err) {
      if (!res.headersSent) throw err;
      if (!res.destroyed) logFailure(req, err);
      res.write(JSON.stringify({stage:'error',message:'Drafting could not finish. Try again or write manually.'})+'\n');
    }
    res.end();
  });
  router.get('/api/changelog/pull-requests', async (req, res) => {
    const user = await actor(req);
    if (Object.keys(req.query).some(key => key !== 'week' && key !== 'timeZone'))
      throw new AccessError(400, 'Supply only a week and time zone.');
    res.set('Cache-Control', 'private, no-store').json(await discoverMemberPRs(db, user, req.query.week, req.query.timeZone, observedDiscovery(req)));
  });
  router.post('/api/changelog/products', async (req, res) => {
    const user = await actor(req);
    const name = req.body?.name;
    if (!req.body || Object.keys(req.body).length !== 1)
      throw new AccessError(400, 'Supply a product name.');
    res.status(201).json(await addProduct(db, user, name));
  });
  function validateEntry(body: Request['body'], create: boolean) {
    if (
      !body ||
      typeof body !== 'object' ||
      Object.keys(body).some(
        (key) =>
          ![
            create ? 'publicationKey' : 'revision',
            'week',
            'productId',
            'title',
            'changed',
            'benefit',
            'links',
            'goalIds',
            'changeType',
          ].includes(key),
      )
    )
      throw new AccessError(400, 'Supply only entry fields.');
    if (body.changeType != null && !changeTypes.includes(body.changeType)) throw new AccessError(400, 'Choose Feature, Improvement or Fix.');
    if (!uuid(body.productId)) throw new AccessError(400, 'Choose a department product.');
    if (body.goalIds !== undefined && (!Array.isArray(body.goalIds) ||
        !body.goalIds.every(uuid) || new Set(body.goalIds).size !== body.goalIds.length))
      throw new AccessError(400, 'Choose each weekly goal only once.');
  }
  router.post('/api/changelog/batches', async (req, res) => {
    const user = await actor(req);
    const entries = req.body?.entries;
    if (!Array.isArray(entries) || !entries.length || Object.keys(req.body).length !== 1)
      throw new AccessError(400, 'Review at least one entry.');
    for (const entry of entries) {
      validateEntry(entry, true);
      entryOperation(undefined, entry);
    }
    if (new Set(entries.map(entry => entry.publicationKey.toLowerCase())).size !== entries.length)
      throw new AccessError(400, 'Each entry needs a distinct publication key.');
    res.status(201).json(await publishBatch(db, user, entries, lookup));
  });
  async function save(req: Request, res: Response) {
    const user = await actor(req);
    const body = req.body;
    validateEntry(body, req.method === 'POST');
    const operation = entryOperation(req.params.id, body);
    const saved = await saveEntry(db, user, body, operation, lookup);
    res.status('id' in operation ? 200 : 201).json(saved);
  }
  router.post('/api/changelog/entries', save);
  router.put('/api/changelog/entries/:id', save);
  return router;
}
