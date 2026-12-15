import { buildCatalogue } from './whats-new-catalogue.js';
import { createLogging } from './logging.js';
import {draftingPrompt} from './changelog-drafting.js';
import {createGoalAssessor} from './slack-goal-model.js';
import {createSlackClient} from './slack-client.js';
import {createDigestSelector} from './slack-digest-model.js';
import {createSlackBot} from './slack-bot.js';
import {startSlackScheduler} from './slack-scheduler.js';
import { changelogGitHub } from './changelog-github.js';
import { localGitHubApp } from './github.js';
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import {createCoachProvider} from './coach-provider.js';
import { localAccount } from './local-access.js';
import { seedLocalInitiatives } from './local-initiatives.js';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import express from 'express';
import { createApp } from './app.js';
import { jesusFilmProvider } from './jesusfilm.js';
import { createDatabase } from './database.js';
import { assertRuntimePrivileges } from './database-privileges.js';

import { resolveRuntime } from './runtime.js';
import { assertSchemaReady } from './schema.js';
const { loggingEnvironment, slack: slackConfig, changelogApp, coach, features, flagOwnerEmail, ownerApi, environment, connectionString, port, host, localAccess, origin, clientId, hosted, hostingOnly } = resolveRuntime();
if (features.unknown.length) console.warn('LANTERN_FEATURES names features this release does not have: ' + features.unknown.join(', ') + '.');
if (process.env.COACH_ENABLED !== undefined) console.warn('COACH_ENABLED is no longer read. Set coach in LANTERN_FEATURES instead.');
let revision: string | undefined;
try { revision = JSON.parse(readFileSync('release.json', 'utf8')).sha; } catch { /* Local builds need no release stamp. */ }
const logging = createLogging(loggingEnvironment, revision, process.env);
const reportError = (operation: string) => { void logging?.emit('server.exception', operation); };
const database = createDatabase(connectionString);
database.on('error', () => reportError('database.idle_connection'));
try {
  await assertSchemaReady(database);
  await assertRuntimePrivileges(database);
} catch {
  await database.end();
  throw new Error('Database schema or runtime privileges are not ready. Check the scoped database setup before startup.');
}
let localUserId: string | undefined;
try {
  localUserId = localAccess ? await localAccount(database) : undefined;
  if (environment === 'local' && localUserId) await seedLocalInitiatives(database, localUserId);
}
catch (error) { await database.end(); throw error; }
const github = localUserId ? { ownerId: localUserId, source: localGitHubApp(localUserId, origin, resolve(homedir(), '.local/state/lantern', 'github-' + createHash('sha256').update(process.cwd()).digest('hex').slice(0, 16) + '.json')) } : undefined;
const slack = slackConfig ? {workspaceId:slackConfig.workspaceId,appId:slackConfig.appId,signingSecret:slackConfig.signingSecret,teamFeeds:slackConfig.teamFeeds,client:createSlackClient(slackConfig),digest:createDigestSelector(slackConfig.digest),goalCoaching:{memberIds:slackConfig.goalCoachingMemberIds,assess:createGoalAssessor(slackConfig.digest)}} : undefined;
const model = coach ? createCoachProvider(coach) : undefined;
const production = process.argv.includes('--production') || process.env.NODE_ENV === 'production';
const whatsNew = production ? undefined : { directory: 'whats-new', entries: buildCatalogue };
const app = createApp(database, { whatsNew, logging, slack, ...(changelogApp && changelogGitHub(changelogApp)), github, flagOwnerEmail, ownerApi, coach:model, writeChangelog:model ? context => model.primaryOnly(draftingPrompt, context) : undefined, features, origin, hostingOnly, localUserId, provider: clientId ? jesusFilmProvider(clientId, origin) : undefined }, hosted ? { revision, deployment: process.env.RAILWAY_DEPLOYMENT_ID, canonicalRedirect: environment === 'production' } : undefined);
const server = createServer(app);
let closeFrontend: (() => Promise<void>) | undefined;

if (production) {
  app.use(express.static(resolve('dist/client')));
} else {
  const { createServer: createViteServer } = await import('vite');
  const vite = await createViteServer({
    server: { middlewareMode: { server }, hmr: { server } },
    appType: 'spa',
  });
  app.use(vite.middlewares);
  closeFrontend = () => vite.close();
}

let stopSlack: (()=>Promise<void>) | undefined;
server.listen(port, host, () => {
  if (slack) stopSlack = startSlackScheduler(
    createSlackBot({db:database,connection:slack,origin,ownerEmail:flagOwnerEmail,features,onOperationError:reportError}),
    failures => console.warn(`Slack scheduling: ${failures} operation(s) need attention.`),
    () => reportError('slack.scheduler'),
  );
  console.log(`Lantern: http://${host}:${port}`);
});
server.on('error', async () => {
  console.error('The web server could not start. Check the host and whether the port is in use.');
  await closeFrontend?.();
  await database.end();
  process.exitCode = 1;
});

let shuttingDown = false;
async function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  const deadline = setTimeout(() => process.exit(1), 10000);
  deadline.unref();
  await stopSlack?.();
  await closeFrontend?.();
  await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
  await database.end();
  clearTimeout(deadline);
}

process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
