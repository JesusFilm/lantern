import {resolveSlackConfig} from './slack-config.js';
import { createPrivateKey } from 'node:crypto';
import {resolveCoachConfig} from './coach-provider.js';
import {resolveFeatureConfig} from './features.js';
import {normalizeEmail} from './admission.js';
import type { OwnerApiConfig } from './owner-api-http.js';
export type LanternEnvironment = 'local' | 'stage' | 'production';
export function lanternEnvironment(environment: string | undefined): LanternEnvironment {
  if (environment === undefined) return 'production';
  if (environment === 'local' || environment === 'stage' || environment === 'production') return environment;
  throw new Error('LANTERN_ENV must be local, stage or production.');
}

function changelogCredentials(env: NodeJS.ProcessEnv) {
  const { CHANGELOG_GITHUB_APP_ID: appId, CHANGELOG_GITHUB_INSTALLATION_ID: installationId,
    CHANGELOG_GITHUB_PRIVATE_KEY: privateKey } = env;
  if ([appId, installationId, privateKey].every(value => value === undefined)) return undefined;
  try {
    if (!appId || !installationId || !privateKey || ![appId, installationId].every(id => /^[1-9]\d*$/.test(id))
      || createPrivateKey(privateKey).asymmetricKeyType !== 'rsa') throw new Error();
  } catch { throw new Error('Invalid changelog GitHub App credentials. Configure both IDs and an RSA private key.'); }
  return { appId, installationId, privateKey };
}

export function resolveRuntime(env: NodeJS.ProcessEnv = process.env) {
  const environment = lanternEnvironment(env.LANTERN_ENV);
  const hosted = env.LANTERN_ENV === 'stage' || env.LANTERN_ENV === 'production' || env.NODE_ENV === 'production';
  if (hosted && env.NODE_ENV !== 'production') throw new Error('Hosted environments require NODE_ENV=production.');
  const connectionString = env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required.');
  const port = Number(env.PORT ?? 4391);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid PORT.');
  const host = env.HOST ?? (hosted ? '0.0.0.0' : '127.0.0.1');
  if (env.LOCAL_ACCESS && !['0', '1'].includes(env.LOCAL_ACCESS)) throw new Error('Invalid LOCAL_ACCESS.');
  const localAccess = env.LOCAL_ACCESS === '1';
  if (localAccess && (hosted || !['127.0.0.1', 'localhost', '::1'].includes(host))) throw new Error('LOCAL_ACCESS requires a loopback host and a non-production environment.');
  const origin = env.APP_ORIGIN ?? (hosted ? '' : `http://${host}:${port}`);
  let parsed: URL;
  try { parsed = new URL(origin); } catch { throw new Error('Invalid APP_ORIGIN.'); }
  if (parsed.origin !== origin || (parsed.protocol !== 'https:' && (hosted || parsed.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(parsed.hostname)))) throw new Error('APP_ORIGIN must be HTTPS when hosted, or HTTP loopback locally.');
  const clientId = env.AUTH_CLIENT_ID;
  if (env.LANTERN_HOSTING_ONLY && !['0', '1'].includes(env.LANTERN_HOSTING_ONLY)) throw new Error('Invalid LANTERN_HOSTING_ONLY.');
  const hostingOnly = env.LANTERN_HOSTING_ONLY === '1';
  if (hostingOnly && (environment !== 'stage' || clientId)) throw new Error('Hosting-only mode requires stage without identity provider credentials.');
  if ((hosted && !hostingOnly && !clientId) || (clientId !== undefined && clientId !== '' && (!clientId.trim() || /\s/.test(clientId) || clientId.length > 200))) throw new Error('Set a valid Jesus Film Auth client ID.');
  const coach = resolveCoachConfig(env), features = resolveFeatureConfig(env, environment);
  // Asking for the coach explicitly must not leave members without it; an unset coach is simply unavailable without providers.
  if (/(^|,)\s*coach=(preview|on)\s*(,|$)/.test(env.LANTERN_FEATURES ?? '') && !coach) throw new Error('LANTERN_FEATURES sets coach to preview or on, but its providers are not configured.');
  let flagOwnerEmail: string | undefined;
  if (env.LANTERN_FLAG_OWNER_EMAIL) {
    try {
      flagOwnerEmail = normalizeEmail(env.LANTERN_FLAG_OWNER_EMAIL);
      if (!/^[a-z0-9!#$%&'+\/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'+\/=?^_`{|}~-]+)*@/.test(flagOwnerEmail)) throw new Error();
    }
    catch { throw new Error('LANTERN_FLAG_OWNER_EMAIL must be one valid email address.'); }
  }
  let ownerApi: OwnerApiConfig | undefined;
  const ownerEnabled = features.states.get('owner-api') !== 'off';
  if (env.LANTERN_ENV !== undefined && !hostingOnly && (ownerEnabled || features.states.get('member-focus-mcp') !== 'off')) {
    const setting = ownerEnabled && env.LANTERN_ADMIN_API_OWNER_EMAILS?.trim();
    try {
      ownerApi = {
        environment: environment === 'stage' ? 'staging' : environment,
        ownerEmails: new Set(setting ? setting.split(',').map(normalizeEmail) : []),
      };
    } catch { throw new Error('LANTERN_ADMIN_API_OWNER_EMAILS must list exact email addresses, separated by commas.'); }
    if (ownerEnabled && (env.LANTERN_OWNER_REQUESTS_PER_MINUTE || env.LANTERN_OWNER_GLOBAL_REQUESTS_PER_MINUTE)) {
      const perOwner=Number(env.LANTERN_OWNER_REQUESTS_PER_MINUTE ?? 60);
      const overall=Number(env.LANTERN_OWNER_GLOBAL_REQUESTS_PER_MINUTE ?? 240);
      if (![perOwner,overall].every(n=>Number.isSafeInteger(n) && n>=1 && n<2147483647))
        throw new Error('Owner request limits must be positive integer counts per minute.');
      ownerApi.limits={perOwner,overall};
    }
  }
  const loggingEnvironment: LanternEnvironment = hosted ? environment : 'local';
  return { loggingEnvironment, slack: resolveSlackConfig(env), changelogApp: changelogCredentials(env), coach, features, flagOwnerEmail, ownerApi, environment, hosted, connectionString, port, host, localAccess, origin, clientId, hostingOnly };
}
