import { whatsNewMedia, whatsNewFeed, packagedAnnouncements, requireWhatsNewMember, type WhatsNewSource } from './whats-new.js';
import type { ApplicationLogging } from './logging.js';
import { identifyLogSession, logRequest, logFailure } from './request-logging.js';
import type {SlackConnection} from './slack-bot.js';
import {memberTimezone} from './slack-preferences.js';
import {slackSettingsRoutes} from './slack-settings-http.js';
import type {CoachProvider} from './coach-provider.js';
import {reviewActivityRoutes} from './review-activity-http.js';
import { CoachAdmission } from './coach-admission.js';
import {coachRoutes} from './coach-http.js';
import { registerSession } from './accounts.js';
import { isAdmitted, normalizeEmail } from './admission.js';
import { createHash, randomBytes } from 'node:crypto';
import { Router } from 'express';
import type { Request, Response, NextFunction } from 'express';
import type { Pool } from 'pg';
import { IdentityProviderUnavailable, type IdentityProvider } from './identity.js';
import { focusRoutes } from './focus-http.js';
import type {ProgressDiagnostic} from './progress-http.js';
import { directionRoutes } from './direction-http.js';
import { githubRoutes } from './github-http.js';
import type { GitHubConnection } from './github.js';
import { githubAvatarRoutes } from './github-avatar-http.js';
import type { AvatarOptions } from './github-avatars.js';
import { teamAPIRoutes } from './team-api-http.js';
import { availabilityRoutes } from './availability-http.js';
import { teamWeeklyRoutes } from './team-weekly-http.js';
import { teamPointsRoutes } from './team-points-http.js';
import { weeklyRoutes } from './weekly-http.js';
import { guideContent } from './guide-content.js';
import { AccessError, addMember, membership } from './membership.js';
import type { RegisteredUser } from '../shared/access.js';
import { enabledFeatures, featureEnabled, resolveFeatureConfig } from './features.js';
import type { FeatureConfig } from './features.js';

export const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const random = () => randomBytes(32).toString('base64url');
function cookie(request: Request, name: string) {
  return request.headers.cookie?.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
}
export interface AccessConfig { whatsNew?: WhatsNewSource; logging?: ApplicationLogging; slack?:SlackConnection; now?: () => Date; origin: string; progressLog?: (event:ProgressDiagnostic)=>void; githubAvatars?: AvatarOptions; provider?: IdentityProvider; localUserId?: string; hostingOnly?: boolean; coach?: CoachProvider; features?: FeatureConfig; flagOwnerEmail?: string; github?: { ownerId: string; source: GitHubConnection } }
export function cacheControl(path: string) {
  return /^\/whats-new(?:[./]|$)/i.test(path) ? 'private, no-store' : 'no-store';
}

export function accessRoutes(db: Pool, config: AccessConfig) {
  const router = Router();
  // Without explicit settings every registered feature is hidden, as production starts.
  const features = config.features ?? resolveFeatureConfig({}, 'production');
  const secure = config.origin.startsWith('https:');
  const sessionCookie = secure ? '__Host-lantern-session' : 'lantern-session';
  const loginCookie = secure ? '__Host-lantern-login' : 'lantern-login';
  const options = { httpOnly: true, secure, sameSite: 'lax' as const, path: '/' };
  router.use((req, res, next) => {
    res.set('Cache-Control', cacheControl(req.path));
    next();
  });
  router.use((req, _res, next) => {
    if (req.headers.authorization && !req.path.startsWith("/api/v1/")) return next(new AccessError(401, "Bearer tokens are accepted only by the read-only team API."));
    const availabilityImport = req.method === 'POST' && req.path === '/api/v1/availability-imports' && /^Bearer \S+$/i.test(req.headers.authorization ?? '') && !req.headers.origin;
    if (req.method !== 'GET' && req.headers.origin !== config.origin && !availabilityImport) return next(new AccessError(403, 'Request origin is not allowed.'));
    next();
  });
  async function currentUser(req: Request) {
    if (config.hostingOnly) return undefined;
    if (config.localUserId) {
      const local = await db.query('SELECT id,name,email,suspended_at IS NOT NULL AS suspended FROM users WHERE id=$1', [config.localUserId]);
      return local.rows[0] as { id: string; name: string; email: string; suspended?: boolean } | undefined;
    }
    const token = cookie(req, sessionCookie);
    if (!token) return undefined;
    identifyLogSession(req, token);
    const result = await db.query(`SELECT u.id,u.name,u.email,u.suspended_at IS NOT NULL AS suspended FROM sessions s JOIN users u ON u.id=s.user_id
      WHERE s.token_hash=$1 AND s.expires_at>now()`, [hash(token)]);
    const user = result.rows[0];
    if (!user || !await isAdmitted(db, user)) return undefined;
    return { ...(user.suspended ? {suspended:true} : {}), id: user.id as string, name: user.name as string, email: user.email as string };
  }
  async function requireUser(req: Request) {
    const user = await currentUser(req);
    if (!user) throw new AccessError(401, 'Sign in to continue.');
    if (user.suspended) throw new AccessError(403, 'Your Lantern account is suspended.');
    return user;
  }
  router.get(['/', '/index.html'], async (req, res, next) => {
    if (!config.provider || config.hostingOnly || 'signInError' in req.query || await currentUser(req)) return next();
    res.redirect('/auth/jesusfilm');
  });
  router.get('/auth/jesusfilm', async (req, res) => {
    if (config.hostingOnly || !config.provider) throw new AccessError(503, 'Jesus Film sign-in is not configured.', true);
    // The entire state is bound to a single login attempt and browser.
    // A dot cannot occur in the ordinary base64url state.
    const state = (req.query.from === 'whats-new' ? 'news.' : '') + random();
    const nonce = random(), verifier = random();
    await db.query('DELETE FROM login_attempts WHERE expires_at<=now()');
    await db.query("INSERT INTO login_attempts VALUES($1,$2,$3,now()+interval '10 minutes')", [hash(state), nonce, verifier]);
    res.cookie(loginCookie, state, { ...options, maxAge: 600000 });
    res.redirect(config.provider.authorizationUrl(state, nonce, createHash('sha256').update(verifier).digest('base64url')));
  });
  router.get('/auth/jesusfilm/callback', async (req, res) => {
    const state = req.query.state;
    res.clearCookie(loginCookie, options);
    if (config.hostingOnly || !config.provider || typeof state !== 'string' || cookie(req, loginCookie) !== state) return res.redirect('/?signInError=1');
    const attempt = await db.query('DELETE FROM login_attempts WHERE state_hash=$1 AND expires_at>now() RETURNING nonce,verifier', [hash(state)]);
    if (!attempt.rowCount || typeof req.query.code !== 'string') return res.redirect('/?signInError=1');
    let identity;
    try { identity = await config.provider.exchange(req.query.code, attempt.rows[0].verifier, attempt.rows[0].nonce); }
    catch (error) {
      if (error instanceof IdentityProviderUnavailable) logFailure(req, error);
      return res.redirect('/?signInError=1');
    }
    const token = random();
    const old = cookie(req, sessionCookie);
    if (!await registerSession(db, identity, hash(token), old ? hash(old) : undefined)) {
      return res.redirect('/?signInError=1');
    }
    res.cookie(sessionCookie, token, { ...options, maxAge: 7 * 86400000 });
    res.redirect(state.startsWith('news.') ? '/whats-new' : '/');
  });
  router.post('/api/sign-out', async (req, res) => {
    const token = cookie(req, sessionCookie);
    if (token) await db.query('DELETE FROM sessions WHERE token_hash=$1', [hash(token)]);
    res.clearCookie(sessionCookie, options).sendStatus(204);
  });
  const announcements = config.whatsNew ?? packagedAnnouncements();
  async function authorizeAnnouncements(req: Request) {
    const user = await requireUser(req);
    await requireWhatsNewMember(db, user.id);
  }
  router.get(/^\/whats-new$/, async (req, res, next) => {
    try {
      await authorizeAnnouncements(req);
    } catch (error) {
      if (error instanceof AccessError && error.status === 401 && config.provider && !config.hostingOnly) {
        // Clear the incoming fragment before leaving Lantern for sign-in.
        return res.redirect('/auth/jesusfilm?from=whats-new#');
      }
      if (error instanceof AccessError && error.status === 403) {
        return res.status(403).type('html').send(`<!doctype html><html lang="en"><meta name="viewport" content="width=device-width, initial-scale=1">
          <title>Access required — Lantern</title><main><h1>Access required</h1>
          <p>Only active department members can read these updates.</p><a href="/">Back to Lantern</a></main></html>`);
      }
      throw error;
    }
    // Use the same document in Vite and the compiled static client.
    req.url = '/index.html';
    next();
  });
  // Match the raw path without Express decoding untrusted path parameters.
  router.get(/^\/whats-new(?:\.json|\/images)/i, async (req, res) => {
    await authorizeAnnouncements(req);
    if (req.path === '/whats-new.json') {
      return res.json(whatsNewFeed(await announcements.entries(), config.origin));
    }
    const media = await whatsNewMedia(announcements, req.path);
    if (!media) throw new AccessError(404, 'Not found.');
    const { bytes, type } = media;
    if (type === 'video/webm') {
      res.set('Accept-Ranges', 'bytes');
      const ranges = req.range(bytes.length);
      if (ranges === -1) {
        res.set('Content-Range', 'bytes */' + bytes.length).status(416).end();
        return;
      }
      if (ranges && ranges !== -2 && ranges.type === 'bytes' && ranges.length === 1) {
        const { start, end } = ranges[0]!;
        res.set('Content-Range', `bytes ${start}-${end}/${bytes.length}`);
        res.status(206).type(type).send(bytes.subarray(start, end + 1));
        return;
      }
    }
    res.type(type).send(bytes);
  });
  router.get('/ops/feature-flags', async (req, res) => {
    const user = await requireUser(req);
    if (!config.flagOwnerEmail || normalizeEmail(user.email) !== config.flagOwnerEmail || !await membership(db, user.id)) {
      throw new AccessError(403, 'This page is available to the configured owner with active membership.');
    }
    const escape = (value: string) => value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!);
    const rows = [...features.states].map(([name, state]) => `<tr><th scope="row">${escape(name)}</th><td>${escape(state)}</td></tr>`).join('');
    res.type('html').send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Feature flags · Lantern</title><style>body{margin:0;background:#f6f5f1;color:#252521;font:16px/1.5 system-ui,sans-serif}main{max-width:720px;margin:48px auto;padding:0 24px}h1{font-size:28px;margin-bottom:4px}p{color:#5d605a}table{width:100%;border-collapse:collapse;background:white;border:1px solid #dedfd8;border-radius:8px}th,td{padding:14px 18px;text-align:left;border-bottom:1px solid #dedfd8}thead th{font-size:13px;color:#5d605a}tbody th{font-weight:500}@media(max-width:500px){main{margin:24px auto;padding:0 16px}}</style></head><body><main><h1>Feature flags</h1><p>Current settings for this Lantern environment. Change settings in Railway.</p><table><thead><tr><th>Feature</th><th>State</th></tr></thead><tbody>${rows}</tbody></table></main></body></html>`);
  });
  if (config.logging) {
    const reports = new Map<string, number>();
    let resetAt = 0;
    router.post('/api/diagnostics/browser-error', async (req, res) => {
      const user = await requireUser(req);
      const now = Date.now();
      if (now >= resetAt) {
        reports.clear();
        resetAt = now + 60_000;
      }
      const count = reports.get(user.id) ?? 0;
      if (count >= 10 || (!count && reports.size >= 100))
        throw new AccessError(429, 'Browser report limit reached.');
      reports.set(user.id, count + 1);
      const view = req.get('X-Lantern-View') ?? '';
      const pages = ['focuses','department','reviews','week','team','account','guide'];
      logRequest(req, 'browser.exception', 'browser.' + (pages.includes(view) ? view : 'runtime'));
      res.sendStatus(204);
    });
  }
  router.get('/api/session', async (req, res) => {
    const user = await currentUser(req);
    if (user?.suspended) { res.json({user:null,suspended:true,signInAvailable:false,features:[]}); return; }
    const department = user ? await membership(db,user.id) : undefined;
    const timezone = user && department && featureEnabled(features,'slack-updates',user.email) ? await memberTimezone(db,user.id) : undefined;
    const slackBotOwner = !!(user && department && config.flagOwnerEmail && normalizeEmail(user.email) === normalizeEmail(config.flagOwnerEmail));
    res.json({ browserDiagnostics: user && config.logging ? true : undefined, timezone, slackBotOwner, coachAvailable: !!config.coach && featureEnabled(features, 'coach', user?.email), features: enabledFeatures(features, user?.email).filter(name => name !== 'weekly-goal-guidance' || !!(user && department && config.slack?.goalCoaching?.memberIds.has(user.id) && featureEnabled(features,'slack-updates',user.email))), user: user ?? null, department, signInAvailable: !config.hostingOnly && !!config.provider, localAccess: !!config.localUserId });
  });
  router.use(slackSettingsRoutes(db, requireUser, features, config.flagOwnerEmail, config.slack, config.origin, config.now));
  router.use(reviewActivityRoutes(db, requireUser, features));
  const coachAdmission = new CoachAdmission();
  router.use(coachRoutes(db, requireUser, coachAdmission, config.coach, (user) => featureEnabled(features, 'coach', user.email), (user) => featureEnabled(features, 'coach-redesign', user.email), config.now, user => featureEnabled(features, 'objective-ideas', user.email), user => featureEnabled(features, 'smart-goal-target-date', user.email)));
  router.use(focusRoutes(db, requireUser, features, config.progressLog, config.now));
  router.use(directionRoutes(db, requireUser));
  router.use(weeklyRoutes(db, requireUser, coachAdmission, features, config.now, () => config.slack?.goalCoaching?.memberIds, config.coach));
  router.use(teamWeeklyRoutes(db, requireUser));
  router.use(availabilityRoutes(db, requireUser, features));
  router.use(teamPointsRoutes(db, requireUser, features, '/api/team-points', config.now));
  router.use(teamAPIRoutes(db, requireUser, features, config.githubAvatars, config.localUserId, config.now, config.slack));
  router.use(githubAvatarRoutes(db, requireUser, config.githubAvatars));
  router.use(githubRoutes(db, requireUser, config.origin, config.github));
  router.patch('/api/account', async (req, res) => {
    const user = await requireUser(req);
    if (!req.body || Object.keys(req.body).some(k => k !== 'name') || typeof req.body.name !== 'string' || !req.body.name.trim() || req.body.name.trim().length > 100) throw new AccessError(400, 'Enter a display name of 1–100 characters.');
    const result = await db.query('UPDATE users SET name=$1 WHERE id=$2 RETURNING id,name,email', [req.body.name.trim(), user.id]);
    res.json(result.rows[0]);
  });
  router.get('/api/guide', async (req, res) => {
    const user = await requireUser(req);
    if (!await membership(db, user.id)) throw new AccessError(403, 'Active department membership is required.');
    res.json(guideContent);
  });
  router.get('/api/department', async (req, res) => {
    const user = await requireUser(req);
    const department = await membership(db, user.id);
    if (department?.role !== 'career-lead') throw new AccessError(403, 'Only the career lead can browse department users.');
    const members = await db.query(`SELECT u.id,u.name,u.email,m.role FROM memberships m JOIN users u ON u.id=m.user_id
      WHERE m.department_id=$1 AND m.deleted_at IS NULL ORDER BY lower(u.name),u.id`, [department.id]);
    res.json({ department, members: members.rows });
  });
  router.get('/api/department/registered-users', async (req, res) => {
    const user = await requireUser(req);
    const department = await membership(db, user.id);
    if (department?.role !== 'career-lead') throw new AccessError(403, 'Only the career lead can browse registered users.');
    const result = await db.query(`SELECT u.id,u.name,u.email,d.name AS department,m.department_id,m.deleted_at,
      u.suspended_at, count(*) OVER (PARTITION BY lower(btrim(u.email)))>1 AS identity_conflict
      FROM users u LEFT JOIN memberships m ON m.user_id=u.id LEFT JOIN departments d ON d.id=m.department_id
      ORDER BY lower(u.email),u.id`);
    res.json(result.rows.filter(row=>!row.suspended_at).map((row): RegisteredUser => ({ id: row.id, name: row.name, email: row.email, department: row.department,
      status: row.identity_conflict ? 'identity-conflict' : !row.department_id ? 'available' : row.department_id !== department.id ? 'other-department' : row.deleted_at ? 'former' : 'member' })));
  });
  router.post('/api/department/members', async (req, res) => {
    const user = await requireUser(req);
    if (!req.body || Object.keys(req.body).some((key) => key !== 'userId') || typeof req.body.userId !== 'string') {
      throw new AccessError(400, 'Select a registered user; no roles or departments may be supplied.');
    }
    await addMember(db, user.id, req.body.userId);
    res.sendStatus(204);
  });
  router.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
    logFailure(req, error);
    if (error instanceof AccessError) res.status(error.status).json({ error: error.message });
    else res.status(503).json({ error: 'The service is temporarily unavailable. Please try again.' });
  });
  return router;
}
