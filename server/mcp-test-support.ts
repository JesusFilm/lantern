import { createServer, request as httpRequest } from 'node:http';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { approveEmail } from './admission.js';
import { createApp } from './app.js';
import { grantApplicationPrivileges } from './database-privileges.js';
import type { IdentityProvider } from './identity.js';
import { privilegeFixture } from './privilege-test-support.js';
import { resolveRuntime } from './runtime.js';
import { migrate } from './schema.js';

export const issuer = 'https://auth.jesusfilm.org/api/auth';
export const departmentId = '66877b44-9fd7-48ec-862c-d39ecad6c3b1';
export const archivedId = 'de33218a-259c-46d6-b282-e8d33528c506';
export const departments = [{ id: departmentId, name: 'Synthetic Engineering' }];

export async function fixture(environment: 'stage' | 'production', settings: NodeJS.ProcessEnv, testDisabledVerifier = false, logging?:import('./logging.js').ApplicationLogging) {
  const db = await privilegeFixture();
  const server = createServer();
  async function close() {
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
    await db.close();
  }
  try {
    await migrate(db.migration);
    await grantApplicationPrivileges(db.migration, db.roles);
    await db.admin.query(
      "INSERT INTO departments(id,name,deleted_at) VALUES ($1,'Synthetic Engineering',NULL),($2,'Archived Design',now())",
      [departmentId, archivedId],
    );
    for (const person of ['owner', 'member', 'other']) await approveEmail(db.admin, person + '@example.test');
    const provider: IdentityProvider = {
      authorizationUrl: state => '/auth/jesusfilm/callback?' + new URLSearchParams({ state, code: nextAccount }),
      exchange: async code => ({ sub: 'jesusfilm:' + code, name: code, email: code + '@example.test' }),
    };
    let nextAccount = '';
    await once(server.listen(0, '127.0.0.1'), 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const origin = 'http://127.0.0.1:' + address.port;
    const appOrigin = 'https://lantern.example.test';
    const config = resolveRuntime({
      LANTERN_ENV: environment,
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://unused',
      APP_ORIGIN: appOrigin,
      AUTH_CLIENT_ID: 'synthetic-browser-client',
      ...settings,
    });
    const { privateKey, publicKey } = await generateKeyPair('EdDSA');
    const jwk = { ...await exportJWK(publicKey), kid: 'owner-api-test', alg: 'EdDSA' };
    let jwksRequests = 0, coachCalls = 0;
    const jwksFetch: typeof fetch = async url => {
      jwksRequests++;
      assert.equal(String(url), issuer + '/jwks');
      return Response.json({ keys: [jwk] });
    };
    const ownerApi = config.ownerApi ?? (testDisabledVerifier
      ? { environment: 'staging' as const, ownerEmails: new Set(['owner@example.test']) }
      : undefined);
    server.on('request', createApp(db.runtime, {
      origin: config.origin, logging,
      coach: { async suggest() { coachCalls++; throw new Error('Unexpected model call'); } },
      features: config.features,
      flagOwnerEmail: config.flagOwnerEmail,
      provider,
      ownerApi: ownerApi && { ...ownerApi, fetch: jwksFetch },
    }, { canonicalRedirect: environment === 'production' }));

    function request(path: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
      return new Promise<Response>((resolve, reject) => {
        const sent = httpRequest(origin + path, {
          method: init.method, headers: { Host: new URL(appOrigin).host, ...init.headers },
        }, incoming => {
          const chunks: Buffer[] = [];
          incoming.on('data', (chunk: Buffer) => chunks.push(chunk));
          incoming.on('error', reject);
          incoming.on('end', () => {
            const headers = new Headers();
            for (let i = 0; i < incoming.rawHeaders.length; i += 2) {
              headers.append(incoming.rawHeaders[i]!, incoming.rawHeaders[i + 1]!);
            }
            const status = incoming.statusCode!;
            resolve(new Response(status === 204 ? null : Buffer.concat(chunks).toString(), { status, headers }));
          });
        });
        sent.on('error', reject);
        sent.end(init.body);
      });
    }
    async function signIn(who: 'owner' | 'member' | 'other') {
      nextAccount = who;
      const start = await request('/auth/jesusfilm');
      assert.equal(start.status, 302);
      const login = start.headers.get('set-cookie')?.split(';')[0];
      assert.ok(login);
      const callback = await request(start.headers.get('location')!, { headers: { Cookie: login } });
      assert.equal(callback.headers.get('location'), '/');
      const session = callback.headers.getSetCookie().find(cookie => cookie.startsWith('__Host-lantern-session='))?.split(';')[0];
      assert.ok(session);
      return session;
    }
    function sign(claims: Record<string, unknown> = {}, key = privateKey) {
      return new SignJWT({
        iss: issuer,
        aud: [appOrigin + '/mcp', issuer + '/oauth2/userinfo'],
        sub: 'owner',
        exp: Math.floor(Date.now() / 1000) + 300,
        scope: 'openid lantern:admin',
        'https://jesusfilm.org/claims/environment': 'staging',
        'https://jesusfilm.org/claims/app': 'lantern-mcp',
        ...claims,
      }).setProtectedHeader({ alg: 'EdDSA', kid: 'owner-api-test' }).sign(key);
    }
    return { appOrigin, close, db, request, sign, signIn, coachCalls: () => coachCalls, jwksRequests: () => jwksRequests };
  } catch (error) {
    await close();
    throw error;
  }
}

export const rpc = (method: string, params?: unknown, id: number | string | undefined = 1) => ({
  jsonrpc: '2.0', id, method, params,
});

export function mcpRequest(body: unknown, headers: Record<string, string> = {}) {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
    body: JSON.stringify(body),
  };
}
