import { appendFile } from 'node:fs/promises';
import type { LanternEnvironment } from './runtime.js';

const catalog = {
  'focus.review_requested': ['info', 'Position Focus sent for review.'],
  'focus.confirmed': ['info', 'Position Focus confirmed.'],
  'server.exception': ['error', 'The server operation failed.'],
  'browser.exception': ['error', 'The application encountered a browser exception.'],
} as const;

type EventName = keyof typeof catalog;
export interface LogReferences { request_ref?: string; session_ref?: string; error_kind?: 'database' | 'application' }
export interface ApplicationLogging {
  emit(event: EventName, operation: string, refs?: LogReferences): Promise<void>;
}

export function createLogging(
  environment: LanternEnvironment, release: string | undefined,
  env: NodeJS.ProcessEnv, send: typeof fetch = fetch,
): ApplicationLogging | undefined {
  const enabled = env.LANTERN_LOG_ENABLED ?? '0';
  if (environment !== 'local' && !['0', '1'].includes(enabled))
    throw new Error('LANTERN_LOG_ENABLED must be 0 or 1.');
  const path = env.LANTERN_LOCAL_LOG_FILE;
  if (environment === 'local' ? !path : enabled !== '1') return;
  const minimum = env.LOG_LEVEL ?? 'error';
  if (!['info','error'].includes(minimum)) throw new Error('LOG_LEVEL must be info or error.');
  const write = environment === 'local'
    ? (body: string) => appendFile(path!, body + '\n', {mode:0o600})
    : datadogSink(env, send);
  let deliveryFailed = false;
  const name = environment === 'stage' ? 'staging' : environment;
  return {
    async emit(event, operation, refs = {}) {
      const [status, message] = catalog[event];
      if (minimum === 'error' && status === 'info') return;
      const body = JSON.stringify({
        timestamp: new Date().toISOString(), status, service: 'lantern', ddtags: 'env:' + name,
        environment: name, release: release ?? 'unknown', event, message, operation,
        error_kind: refs.error_kind, request_ref: refs.request_ref, session_ref: refs.session_ref,
      });
      try {
        await write(body);
        deliveryFailed = false;
      } catch {
        if (!deliveryFailed) console.warn('Lantern application log delivery failed. Check the configured destination.');
        deliveryFailed = true;
      }
    },
  };
}

function datadogSink(env: NodeJS.ProcessEnv, send: typeof fetch) {
  const site = env.DD_SITE;
  const key = env.DD_API_KEY;
  const sites = ['datadoghq.com','us3.datadoghq.com','us5.datadoghq.com','datadoghq.eu',
    'ap1.datadoghq.com','ap2.datadoghq.com','uk1.datadoghq.com','ddog-gov.com','us2.ddog-gov.com'];
  if (!site || !sites.includes(site) || !key?.trim()) throw new Error('Logging requires a supported DD_SITE and DD_API_KEY.');
  return async (body: string) => {
    const response = await send('https://http-intake.logs.' + site + '/api/v2/logs', {
      method: 'POST', redirect: 'error', headers: {'Content-Type':'application/json','DD-API-KEY':key},
      body, signal: AbortSignal.timeout(3000),
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error('Datadog intake rejected the record.');
  };
}
