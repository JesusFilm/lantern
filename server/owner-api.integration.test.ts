import { randomUUID } from 'node:crypto';
import { linkedOwner } from './owner-administration.js';
import { resolveFeatureConfig } from './features.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generateKeyPair, type JWTPayload } from 'jose';
import { approveEmail, revokeEmail } from './admission.js';
import { archivedId, departmentId, departments, fixture, issuer, mcpRequest, rpc } from './mcp-test-support.js';

interface DepartmentView { id: string; name: string; status: 'active' | 'archived'; revision: number }
interface ToolResult<T> { result: { isError?: boolean; structuredContent: T; _meta: { requestRef: string } } }
const readJson = async <T>(response: Response): Promise<T> => await response.json() as T;

const bearer = (token: string) => ({ Authorization: 'Bearer ' + token });
const ownerSettings = { LANTERN_FEATURES: 'owner-api=on,member-focus-mcp=off', LANTERN_ADMIN_API_OWNER_EMAILS: ' Other@Example.test, OWNER@example.test ' };

test('a linked owner without browser approval or membership can list only active department IDs and names through REST', async t => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  await revokeEmail(f.db.admin, 'owner@example.test');

  const response = await f.request('/api/v1/departments', { headers: bearer(await f.sign()) });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { departments });
  assert.equal(f.jwksRequests(), 1);
});

test('MCP guides a signed-out client to JFP One and exposes the shared read to the linked owner', async t => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');

  const initialize = rpc('initialize', {
    protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'fixture', version: '1' },
  });
  const anonymous = await f.request('/mcp', mcpRequest(initialize));
  assert.equal(anonymous.status, 401);
  const challenge = `Bearer resource_metadata="${f.appOrigin}/.well-known/oauth-protected-resource", scope="lantern:admin"`;
  assert.equal(anonymous.headers.get('www-authenticate'), challenge);
  assert.equal((await f.request('/api/v1/departments')).headers.get('www-authenticate'), challenge);
  const metadata = await f.request('/.well-known/oauth-protected-resource');
  assert.equal(metadata.status, 200);
  assert.deepEqual(await metadata.json(), {
    resource: f.appOrigin + '/mcp', authorization_servers: [issuer],
    scopes_supported: ['lantern:admin'], bearer_methods_supported: ['header'],
  });
  assert.equal(f.jwksRequests(), 0);

  const token = bearer(await f.sign());
  const send = (body: unknown) => f.request('/mcp', mcpRequest(body, token));
  const initial = await send(initialize);
  assert.equal(initial.status, 200);
  assert.deepEqual(await initial.json(), {
    jsonrpc: '2.0', id: 1,
    result: { protocolVersion: '2025-11-25', capabilities: { tools: {} }, serverInfo: { name: 'lantern', version: '0.1.0' } },
  });
  const ready = await send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(ready.status, 202);
  assert.equal(await ready.text(), '');
  const tools = await send(rpc('tools/list', undefined, 'catalogue'));
  assert.equal(tools.status, 200);
  const listing = await tools.json() as {
    id: string;
    result: { tools: { name: string; annotations: { readOnlyHint: boolean } }[] };
  };
  assert.equal(listing.id, 'catalogue');
  assert.deepEqual(listing.result.tools.map(tool => tool.name), ['departments.list','departments.get','departments.create','departments.rename','departments.archive','departments.restore','departments.delete','accounts.suspend','accounts.reinstate','accounts.find','careerLeads.get','careerLeads.assign','careerLeads.replace','careerLeads.demote','approvals.list','approvals.check','approvals.add']);
  assert.equal(listing.result.tools[0]?.annotations.readOnlyHint, true);

  const result = await send(rpc('tools/call', { name: 'departments.list', arguments: {} }, 0));
  assert.equal(result.status, 200);
  const message = await result.json() as {
    id: number;
    result: { structuredContent: unknown; content: [{ text: string }] };
  };
  assert.equal(message.id, 0);
  assert.deepEqual(message.result.structuredContent, { departments });
  assert.deepEqual(JSON.parse(message.result.content[0].text), { departments });
  assert.equal(f.jwksRequests(), 1, 'the published key set is reused between requests');
});

test('production exposes the department tools to a linked owner with a production token', async t => {
  const f = await fixture('production', ownerSettings);
  t.after(f.close);
  await f.signIn('member');
  await f.signIn('owner');

  const metadata = await f.request('/.well-known/oauth-protected-resource');
  assert.equal(metadata.status, 200);
  assert.deepEqual(await metadata.json(), {
    resource: f.appOrigin + '/mcp', authorization_servers: [issuer],
    scopes_supported: ['lantern:admin'], bearer_methods_supported: ['header'],
  });

  const production = { 'https://jesusfilm.org/claims/environment': 'production' };
  const member = bearer(await f.sign({ ...production, sub: 'member' }));
  const initialize = rpc('initialize', { protocolVersion: '2025-11-25' });
  for (const response of [
    await f.request('/mcp', mcpRequest(initialize, member)),
    await f.request('/api/v1/departments', { headers: member }),
  ]) {
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'Lantern owner access is required.', code:'owner_required', requestRef:response.headers.get('X-Lantern-Request-Ref') });
  }
  for (const claims of [
    { 'https://jesusfilm.org/claims/environment': 'staging' },
    { ...production, aud: 'https://staging.example.test/mcp' },
  ]) {
    const token = bearer(await f.sign(claims));
    assert.equal((await f.request('/mcp', mcpRequest(initialize, token))).status, 401);
    assert.equal((await f.request('/api/v1/departments', { headers: token })).status, 401);
  }

  const owner = bearer(await f.sign(production));
  const call = (method: string, params?: unknown) => f.request('/mcp', mcpRequest(rpc(method, params), owner));
  const tools = await call('tools/list');
  assert.equal(tools.status, 200);
  const catalogue = await tools.json() as { result: { tools: { name: string }[] } };
  assert.deepEqual(catalogue.result.tools.map(tool => tool.name), ['departments.list','departments.get','departments.create','departments.rename','departments.archive','departments.restore','departments.delete','accounts.suspend','accounts.reinstate','accounts.find','careerLeads.get','careerLeads.assign','careerLeads.replace','careerLeads.demote','approvals.list','approvals.check','approvals.add']);
  const read = await call('tools/call', { name: 'departments.list' });
  assert.equal(read.status, 200);
  const message = await read.json() as { result: { structuredContent: unknown } };
  assert.deepEqual(message.result.structuredContent, { departments });
  const rest = await f.request('/api/v1/departments', { headers: owner });
  assert.equal(rest.status, 200);
  assert.deepEqual(await rest.json(), { departments });

  const create = await f.request('/api/v1/departments', {
    method: 'POST', headers: { ...owner, Origin: f.appOrigin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Missing retry key' }),
  });
  assert.equal(create.status, 400);
  const refused = await call('tools/call', { name: 'departments.create', arguments: { name: 'Missing retry key' } });
  assert.equal((await readJson<ToolResult<{code:string}>>(refused)).result.structuredContent.code, 'invalid_input');
});

test('both owner adapters accept the Lantern resource alone or paired only with JFP One UserInfo', async t => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  const resource = f.appOrigin + '/mcp';
  const userInfo = issuer + '/oauth2/userinfo';
  for (const aud of [resource, [resource], [resource, userInfo], [userInfo, resource]]) {
    const headers = bearer(await f.sign({ aud }));
    const rest = await f.request('/api/v1/departments', { headers });
    const mcp = await f.request('/mcp', mcpRequest(rpc('tools/call', { name: 'departments.list' }), headers));
    assert.equal(rest.status, 200);
    assert.deepEqual(await rest.json(), { departments });
    assert.equal(mcp.status, 200);
    const result = await mcp.json() as { result: { structuredContent: unknown } };
    assert.deepEqual(result.result.structuredContent, { departments });
  }
  for (const aud of [
    userInfo, [userInfo, 'https://other.example.test/mcp'],
    [resource, resource], [resource, userInfo, 'https://other.example.test/mcp'],
    [resource, userInfo + '/'], [resource, 'https://other.example.test/api/auth/oauth2/userinfo'],
  ]) {
    const headers = bearer(await f.sign({ aud }));
    for (const result of [
      await f.request('/api/v1/departments', { headers }),
      await f.request('/mcp', mcpRequest(rpc('tools/list'), headers)),
    ]) {
      assert.equal(result.status, 401);
      assert.deepEqual(await result.json(), { error: 'A valid JFP One access token is required.', code:'invalid_token', requestRef:result.headers.get('X-Lantern-Request-Ref') });
    }
  }
});

test('owner endpoints refuse invalid tokens and accounts without exposing departments', async t => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  await f.signIn('member');
  await f.db.admin.query("INSERT INTO users(id,google_sub,email,name) VALUES(gen_random_uuid(),'legacy','other@example.test','Legacy account')");

  const { privateKey: wrongKey } = await generateKeyPair('EdDSA');
  const cases: { label: string; claims?: JWTPayload; key?: typeof wrongKey; status?: number }[] = [
    { label: 'wrong signature', key: wrongKey },
    { label: 'wrong issuer', claims: { iss: 'https://other.example.test' } },
    { label: 'wrong audience', claims: { aud: f.appOrigin + '/api/v1' } },
    { label: 'multiple audiences', claims: { aud: [f.appOrigin + '/mcp', 'https://other.example.test/mcp'] } },
    { label: 'expired', claims: { exp: 1 } },
    { label: 'missing expiry', claims: { exp: undefined } },
    { label: 'missing scope', claims: { scope: undefined }, status: 403 },
    { label: 'similar scope', claims: { scope: 'openid lantern:admin:read' }, status: 403 },
    { label: 'member scope on owner-only endpoint', claims: { scope: 'lantern:focus:read' }, status: 403 },
    { label: 'wrong environment', claims: { 'https://jesusfilm.org/claims/environment': 'local' } },
    { label: 'wrong app', claims: { 'https://jesusfilm.org/claims/app': 'admin-mcp' } },
    { label: 'missing app', claims: { 'https://jesusfilm.org/claims/app': undefined } },
    { label: 'missing subject', claims: { sub: undefined } },
    { label: 'unknown subject with owner email claim', claims: { sub: 'unknown', email: 'owner@example.test', email_verified: true }, status: 403 },
    { label: 'legacy account without namespaced subject', claims: { sub: 'legacy' }, status: 403 },
    { label: 'linked non-owner', claims: { sub: 'member', email: 'owner@example.test', email_verified: true }, status: 403 },
  ];
  for (const { label, claims, key, status = 401 } of cases) {
    const headers = bearer(await f.sign(claims, key));
    const rest = await f.request('/api/v1/departments', { headers });
    const mcp = await f.request('/mcp', mcpRequest(rpc('tools/call', { name: 'departments.list' }), headers));
    for (const response of [rest, mcp]) {
      assert.equal(response.status, status, label);
      const body = await response.json();
      assert.ok(body && typeof body === 'object', label);
      assert.deepEqual(Object.keys(body).sort(), ['code','error','requestRef'], label);
      if (status === 401) assert.match(response.headers.get('www-authenticate') ?? '', /resource_metadata=/, label);
    }
  }
});

test('signed malformed subjects are rejected before querying linked accounts', async t => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  // A lookup would fail with 503 while the account table is unavailable.
  await f.db.migration.query('ALTER TABLE users RENAME TO unavailable_users');
  for (const sub of [42, true, ['owner'], { id: 'owner' }, '', '  ']) {
    const headers = bearer(await f.sign({ sub }));
    const rest = await f.request('/api/v1/departments', { headers });
    const mcp = await f.request('/mcp', mcpRequest(rpc('tools/list'), headers));
    for (const result of [rest, mcp]) {
      assert.equal(result.status, 401);
      assert.match(result.headers.get('www-authenticate') ?? '', /resource_metadata=/);
      assert.deepEqual(await result.json(), { error: 'A valid JFP One access token is required.', code:'invalid_token', requestRef:result.headers.get('X-Lantern-Request-Ref') });
    }
  }
});

test('an empty API owner list grants nobody access, independently of the feature-flag page owner', async t => {
  const f = await fixture('stage', { LANTERN_FEATURES: 'owner-api=on', LANTERN_FLAG_OWNER_EMAIL: 'owner@example.test' });
  t.after(f.close);
  await f.signIn('owner');
  const headers = bearer(await f.sign());
  assert.equal((await f.request('/api/v1/departments', { headers })).status, 403);
  assert.equal((await f.request('/mcp', mcpRequest(rpc('tools/list'), headers))).status, 403);
});

test('the MCP endpoint validates origins, protocol versions and tool requests', async t => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  const token = bearer(await f.sign());

  for (const headers of [{ ...token, Origin: 'https://foreign.example.test' }, { ...token, Host: 'foreign.example.test' }]) {
    assert.equal((await f.request('/mcp', mcpRequest(rpc('tools/list'), headers))).status, 403);
  }
  assert.equal(f.jwksRequests(), 0);
  const stream = await f.request('/mcp', { headers: token });
  assert.equal(stream.status, 405);
  assert.equal(stream.headers.get('allow'), 'POST');

  const unsupported = await f.request('/mcp', mcpRequest(rpc('tools/list'), { ...token, 'MCP-Protocol-Version': '1900-01-01' }));
  assert.equal(unsupported.status, 400);
  const malformed = await f.request('/mcp', { ...mcpRequest({}, token), body: '{' });
  assert.equal(malformed.status, 400);
  assert.equal((await malformed.json() as { error: { code: number } }).error.code, -32700);
  const batch = await f.request('/mcp', mcpRequest([rpc('tools/list')], token));
  assert.equal(batch.status, 400);
  assert.equal((await batch.json() as { error: { code: number } }).error.code, -32600);

  const refused = await f.request('/mcp', mcpRequest(rpc('tools/call', { name: 'departments.create' }), token));
  assert.equal((await readJson<ToolResult<{code:string}>>(refused)).result.structuredContent.code, 'invalid_input');

  const invalidList = await f.request('/mcp', mcpRequest(rpc('tools/call', {
    name: 'departments.list', arguments: { owner: true },
  }), token));
  const { error } = await readJson<{ error: { code: number; data: { requestRef: string } } }>(invalidList);
  assert.equal(error.code, -32602);
  assert.equal(error.data.requestRef, invalidList.headers.get('X-Lantern-Request-Ref'));
});

test('flag-off requests on the canonical host return 404 before JWKS, origin checks or body parsing', async t => {
  const off = { LANTERN_FEATURES: 'owner-api=off,member-focus-mcp=off', LANTERN_ADMIN_API_OWNER_EMAILS: 'owner@example.test' };
  for (const [environment, settings, name] of [
    ['production', {}, 'production default'],
    ['production', off, 'production rollback with owner list retained'],
    ['stage', off, 'staging off'],
  ] as const) {
    const f = await fixture(environment, settings, environment === 'stage');
    await t.test(name, async check => {
      check.after(f.close);
      const health = await f.request('/health');
      assert.equal(health.status, 200);
      assert.equal(health.headers.get('x-lantern-schema'), '36');
      const claim = environment === 'production' ? 'production' : 'staging';
      for (const headers of [{}, bearer(await f.sign({ 'https://jesusfilm.org/claims/environment': claim }))]) {
        const attempts = [
          await f.request('/api/v1/departments', { headers }),
          ...await Promise.all(['GET','PATCH','DELETE'].map(method=>f.request('/api/v1/departments/'+departmentId,{method,headers}))),
          await f.request('/api/v1/departments',{method:'POST',headers}),
          await f.request('/mcp', { ...mcpRequest({}, headers), body: '{' }),
          await f.request('/mcp', { headers }),
          await f.request('/.well-known/oauth-protected-resource', { headers }),
        ];
        for (const response of attempts) {
          assert.equal(response.status, 404);
          assert.equal(response.headers.get('www-authenticate'), null);
          assert.deepEqual(await response.json(), { error: 'Not found.' });
        }
      }
      if (environment === 'production') {
        const alias = { Host: 'alternate.example.test' };
        for (const path of ['/api/v1/departments', '/mcp', '/.well-known/oauth-protected-resource']) {
          const response = await f.request(path + '?probe=1', path === '/mcp'
            ? { ...mcpRequest({}, alias), body: '{' }
            : { headers: alias });
          assert.equal(response.status, 308);
          assert.equal(response.headers.get('location'), f.appOrigin + path + '?probe=1');
        }
      }
      assert.equal(f.jwksRequests(), 0);
    });
  }
});

test('browser admission and origin checks, feature-report ownership and team bearer routes hold with the owner flag on or off', async t => {
  for (const enabled of [false, true]) {
    const f = await fixture(enabled ? 'stage' : 'production', {
      ...(enabled ? ownerSettings : {}),
      LANTERN_FEATURES: 'team-api=on,owner-api=' + (enabled ? 'on' : 'off'),
      LANTERN_FLAG_OWNER_EMAIL: 'member@example.test',
    });
    await t.test(enabled ? 'stage on' : 'production off', async check => {
      check.after(f.close);
      const document = await f.request('/');
      assert.equal(document.status, 302);
      assert.equal(document.headers.get('location'), '/auth/jesusfilm');
      const owner = await f.signIn('owner');
      const member = await f.signIn('member');
      await f.db.admin.query(
        "INSERT INTO memberships(user_id,department_id,role) SELECT id,$1,'member' FROM users WHERE google_sub='jesusfilm:member'",
        [departmentId],
      );
      const session = { Cookie: member };
      const jfp = bearer(await f.sign());
      const apiOwnerRead = await f.request('/api/v1/departments', { headers: { Cookie: owner } });
      assert.equal(apiOwnerRead.status, enabled ? 401 : 404);
      const sessionRead = await f.request('/api/session', { headers: session });
      assert.equal(sessionRead.status, 200);
      const sessionData = await sessionRead.json() as { user: { email: string } };
      assert.equal(sessionData.user.email, 'member@example.test');
      assert.equal((await f.request('/ops/feature-flags', { headers: { Cookie: owner } })).status, 403);
      const report = await f.request('/ops/feature-flags', { headers: session });
      assert.equal(report.status, 200);
      assert.match(await report.text(), new RegExp('<th scope="row">owner-api</th><td>' + (enabled ? 'on' : 'off') + '</td>'));

      const patch = (headers: Record<string, string>) => f.request('/api/account', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json', ...session, ...headers }, body: '{"name":"Changed"}',
      });
      assert.equal((await patch({ Origin: 'https://foreign.example.test' })).status, 403);
      assert.equal((await patch({ Origin: f.appOrigin, ...jfp })).status, 401);
      assert.equal((await patch({ Origin: f.appOrigin })).status, 200);

      const create = await f.request('/api/team-api-tokens', {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...session, Origin: f.appOrigin }, body: '{"name":"Synthetic TV"}',
      });
      assert.equal(create.status, 201);
      const created = await create.json() as { token: string };
      const tv = bearer(created.token);
      const team = '/api/v1/team-updates?date=2026-11-19';
      assert.equal((await f.request(team, { headers: tv })).status, 200);
      for (const path of [team, '/api/v1/github-avatars/octocat']) {
        const refused = await f.request(path, { headers: { ...session, ...jfp } });
        assert.equal(refused.status, 401);
        assert.equal(refused.headers.get('www-authenticate'), 'Bearer realm="Lantern team API"');
      }
      assert.equal((await patch({ Origin: f.appOrigin, ...tv })).status, 401);
      assert.equal((await f.request('/api/guide', { headers: { ...session, ...jfp } })).status, 401);
      assert.equal((await f.request('/ops/feature-flags', { headers: { ...session, ...jfp } })).status, 401);
      for (const response of [
        await f.request('/api/v1/departments', { headers: { Cookie: owner, ...tv } }),
        await f.request('/mcp', mcpRequest(rpc('tools/list'), { Cookie: owner, ...tv })),
      ]) assert.equal(response.status, enabled ? 401 : 404);

      await revokeEmail(f.db.admin, 'member@example.test');
      assert.equal((await f.request('/ops/feature-flags', { headers: session })).status, 401);
      assert.equal((await f.request(team, { headers: tv })).status, 401);
      assert.equal(f.jwksRequests(), 0, 'the legacy routes and opaque team token never contact JFP One JWKS');
    });
  }
});

test('MCP returns a sanitized 415 for unsupported encoding or charset', async t => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  const token = bearer(await f.sign());
  for (const headers of [
    { ...token, 'Content-Encoding': 'x-private-encoding' },
    { ...token, 'Content-Type': 'application/json; charset=x-private-charset' },
  ]) {
    const result = await f.request('/mcp', mcpRequest(rpc('tools/list'), headers));
    assert.equal(result.status, 415);
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await result.json(), { error: 'Unsupported MCP request encoding or charset.' });
  }
});

test('both owner adapters refuse an ambiguous normalized email while identity recovery is pending', async t => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  const headers = bearer(await f.sign());
  const browse = () => Promise.all([
    f.request('/api/v1/departments', { headers }),
    f.request('/mcp', mcpRequest(rpc('tools/call', { name: 'departments.list' }), headers)),
  ]);
  const expectDenied = async () => {
    for (const result of await browse()) {
      assert.equal(result.status, 403);
      assert.deepEqual(await result.json(), { error: 'Lantern owner access is required.', code:'owner_required', requestRef:result.headers.get('X-Lantern-Request-Ref') });
    }
  };

  await f.db.admin.query(`INSERT INTO auth_identity_candidates(subject,email,verified_at)
    VALUES ('jesusfilm:owner','owner@example.test',now()),
           ('jesusfilm:other-subject','owner@example.test',now()-interval '2 days')`);
  for (const result of await browse()) assert.equal(result.status, 200);
  await f.db.admin.query("UPDATE auth_identity_candidates SET verified_at=now() WHERE subject='jesusfilm:other-subject'");
  await expectDenied();
  await f.db.admin.query("DELETE FROM auth_identity_candidates WHERE subject='jesusfilm:other-subject'");

  await f.db.admin.query(`INSERT INTO users(id,google_sub,email,name)
    VALUES(gen_random_uuid(),'jesusfilm:duplicate',' OWNER@Example.test ','Synthetic duplicate')`);
  await expectDenied();
});

test('owner API preview requires both owner and preview allowlists across REST and MCP', async t => {
  const f = await fixture('stage', {
    LANTERN_FEATURES: 'owner-api=preview',
    LANTERN_ADMIN_API_OWNER_EMAILS: 'owner@example.test, other@example.test',
    LANTERN_PREVIEW_EMAILS: ' OWNER@Example.test, member@example.test ',
  });
  t.after(f.close);
  for (const account of ['owner', 'other', 'member'] as const) await f.signIn(account);
  assert.equal((await f.request('/.well-known/oauth-protected-resource')).status, 200);
  for (const [sub, status] of [['owner', 200], ['other', 404], ['member', 403]] as const) {
    const headers = bearer(await f.sign({ sub }));
    const rest = await f.request('/api/v1/departments', { headers });
    const mcp = await f.request('/mcp', mcpRequest(rpc('tools/call', { name: 'departments.list' }), headers));
    assert.equal(rest.status, status);
    assert.equal(mcp.status, status);
    if (status === 200) {
      assert.deepEqual(await rest.json(), { departments });
      const body = await mcp.json() as { result: { structuredContent: unknown } };
      assert.deepEqual(body.result.structuredContent, { departments });
    } else {
      const error = status === 404 ? 'Not found.' : 'Lantern owner access is required.';
      for (const response of [rest, mcp]) assert.deepEqual(await response.json(), { error,code:status===404?'not_found':'owner_required',requestRef:response.headers.get('X-Lantern-Request-Ref') });
    }
  }
});

test('MCP negotiates only supported versions and refuses the legacy batching version header', async t => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  const token = bearer(await f.sign());
  for (const [requested, selected] of [
    ['2025-03-26', '2025-11-25'],
    ['2025-06-18', '2025-06-18'],
    ['2025-11-25', '2025-11-25'],
  ] as const) {
    const response = await f.request('/mcp', mcpRequest(rpc('initialize', { protocolVersion: requested }), token));
    assert.equal(response.status, 200);
    const body = await response.json() as { result: { protocolVersion: string } };
    assert.equal(body.result.protocolVersion, selected);
    const listing = await f.request('/mcp', mcpRequest(rpc('tools/list'), { ...token, 'MCP-Protocol-Version': selected }));
    assert.equal(listing.status, 200);
  }
  const legacy = await f.request('/mcp', mcpRequest(rpc('tools/list'), { ...token, 'MCP-Protocol-Version': '2025-03-26' }));
  assert.equal(legacy.status, 400);
  assert.deepEqual(await legacy.json(), { error: 'Unsupported MCP protocol version.' });
});


test('the shared server error handler logs one safe owner API failure', async t => {
  const records: string[][] = [];
  const f = await fixture('stage', ownerSettings, false, {
    async emit(name, operation) { records.push([name, operation]); },
  });
  t.after(f.close);
  await f.signIn('owner');
  await f.db.migration.query('ALTER TABLE departments RENAME TO synthetic_unavailable');
  const response = await f.request('/api/v1/departments', { headers: bearer(await f.sign()) });
  assert.equal(response.status, 503);
  assert.deepEqual(records, [['server.exception', 'GET /api/v1/departments']]);
});

test('department lifecycle reads one department by stable ID', async (t) => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  const headers = bearer(await f.sign());
  const response = await f.request('/api/v1/departments/' + departmentId, { headers });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    id: departmentId,
    name: 'Synthetic Engineering',
    status: 'active',
    revision: 1,
  });
});

test('department lifecycle preserves identity through retries, archive and restore and purges only archived work', async (t) => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  const headers = { ...bearer(await f.sign()), 'Content-Type': 'application/json' };
  const path = '/api/v1/departments';
  const call = (method: string, suffix: string, body?: unknown) =>
    f.request(path + suffix, {
      method,
      headers: body
        ? { ...headers, 'Content-Length': String(Buffer.byteLength(JSON.stringify(body))) }
        : headers,
      body: JSON.stringify(body),
    });
  const create = (name: string) => call('POST', '', { name, idempotencyKey: 'test-creation' });
  const created = await create(' New group ');
  assert.equal(created.status, 201);
  const { id, revision } = await readJson<DepartmentView>(created);
  assert.equal(revision, 1);
  assert.equal((await readJson<DepartmentView>(await create('New group'))).id, id);
  assert.equal((await create('Changed input')).status, 409);
  const target = '/' + id;
  const change = async (body: object) => readJson<DepartmentView>(await call('PATCH', target, body));
  assert.equal((await change({ name: 'Renamed', revision })).revision, 2);
  const conflict = await call('DELETE', target, { revision: 2 });
  assert.equal(conflict.status, 409);
  assert.equal((await readJson<{ code: string }>(conflict)).code, 'department_active');
  assert.equal((await change({ status: 'archived', revision: 2 })).revision, 3);
  assert.ok(
    (await readJson<{ departments: DepartmentView[] }>(await call('GET', '?status=archived'))).departments.some(
      (d: { id: string }) => d.id === id,
    ),
  );
  assert.equal((await change({ status: 'active', revision: 3 })).revision, 4);
  assert.equal((await change({ status: 'archived', revision: 4 })).revision, 5);
  for (const [method, fields] of [
    ['PATCH', { name: 'Unexpected rename' }],
    ['PATCH', { status: 'archived' }],
    ['PATCH', { status: 'active' }],
    ['DELETE', {}],
  ] as const) {
    const stale = await call(method, target, { ...fields, revision: 3 });
    assert.equal(stale.status, 409);
    assert.equal((await readJson<{ code: string }>(stale)).code, 'stale_revision');
    assert.deepEqual(await readJson<DepartmentView>(await call('GET', target)),
      { id, name: 'Renamed', status: 'archived', revision: 5 });
  }
  assert.equal((await call('DELETE', target, { revision: 5 })).status, 204);
  assert.equal((await call('GET', target)).status, 404);
  assert.equal((await call('GET', '/' + departmentId)).status, 200);
});

test('department lifecycle through MCP returns tool errors and request references', async (t) => {
  const f = await fixture('production', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  const headers = bearer(await f.sign({ 'https://jesusfilm.org/claims/environment': 'production' }));
  async function call(action: string, args: object) {
    const response = await f.request(
      '/mcp',
      mcpRequest(rpc('tools/call', { name: 'departments.' + action, arguments: args }), headers),
    );
    const { result } = await readJson<ToolResult<DepartmentView & { code?: string }>>(response);
    assert.ok(result);
    assert.ok(result._meta.requestRef);
    assert.equal(result._meta.requestRef, response.headers.get('X-Lantern-Request-Ref'));
    return result.structuredContent;
  }
  const { id } = await call('create', { name: 'Synthetic MCP', idempotencyKey: 'mcp-test' });
  assert.equal((await call('get', { id })).name, 'Synthetic MCP');
  assert.equal((await call('delete', { id, revision: 1 })).code, 'department_active');
  assert.equal((await call('rename', { id, name: 'Other name', revision: 1 })).revision, 2);
  assert.equal((await call('archive', { id, revision: 2 })).revision, 3);
  assert.equal((await call('restore', { id, revision: 3 })).revision, 4);
  assert.equal((await call('archive', { id, revision: 4 })).revision, 5);
  await call('delete', { id, revision: 5 });
  assert.equal((await call('get', { id })).code, 'department_not_found');
});

test('department lifecycle audits and limits attempts across REST and MCP', async (t) => {
  const f = await fixture('stage', { ...ownerSettings, LANTERN_OWNER_REQUESTS_PER_MINUTE: '2' });
  t.after(f.close);
  await f.signIn('owner');
  const headers = bearer(await f.sign());
  const path = '/api/v1/departments';
  const read = await f.request(path, { headers });
  assert.equal(read.status, 200);
  const attempt = await f.request(
    '/mcp',
    mcpRequest(
      rpc('tools/call', { name: 'departments.delete', arguments: { id: departmentId, revision: 1 } }),
      headers,
    ),
  );
  assert.equal(
    (await readJson<ToolResult<{ code: string }>>(attempt)).result.structuredContent.code,
    'department_active',
  );
  const limited = await f.request(path, { headers });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('Retry-After')) > 0);
  const receipts = await f.db.admin.query('SELECT request_ref,outcome FROM owner_audit');
  for (const [response, outcome] of [
    [read, 'success'],
    [attempt, 'department_active'],
    [limited, 'rate_limited'],
  ] as const) {
    assert.equal(
      receipts.rows.find((r) => r.request_ref === response.headers.get('X-Lantern-Request-Ref'))?.outcome,
      outcome,
    );
  }
});

test('department lifecycle operator verifier checks both complete journeys and rejects substituted evidence', async (t) => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  const dir = await mkdtemp(join(tmpdir(), 'lantern-receipts-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const runs = [];
  const databaseTime = async () => (await f.db.admin.query<{ utc: string }>(
    `SELECT to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS utc`,
  )).rows[0]!.utc;
  let afterRestCreate = '';
  let beforeMcpDenial = '';
  await f.signIn('owner');
  await f.signIn('member');
  const earlierList = await f.request('/api/v1/departments', {
    headers: bearer(await f.sign({ client_id: 'fixture-client' })),
  });
  assert.equal(earlierList.status, 200);
  const earlierListRef = earlierList.headers.get('X-Lantern-Request-Ref');
  assert.ok(earlierListRef);
  const accounts = await f.db.admin.query('SELECT id,google_sub FROM users');
  const user = (name: string) => accounts.rows.find((r) => r.google_sub === 'jesusfilm:' + name).id;
  for (const adapter of ['rest', 'mcp']) {
    const refs: string[] = [];
    let id = '';
    const run = async (action: string, args: Record<string, unknown> = {}, denied = false) => {
      const auth = bearer(await f.sign({ sub: denied ? 'member' : 'owner', client_id: 'fixture-client' }));
      let res;
      if (adapter === 'mcp')
        res = await f.request(
          '/mcp',
          mcpRequest(
            denied ? rpc('initialize') : rpc('tools/call', { name: 'departments.' + action, arguments: args }),
            auth,
          ),
        );
      else {
        const { id: target, ...input } = args;
        const method =
          action === 'list' || action === 'get'
            ? 'GET'
            : action === 'create'
              ? 'POST'
              : action === 'delete'
                ? 'DELETE'
                : 'PATCH';
        const suffix = target ? '/' + target : input.status ? '?status=' + input.status : '';
        const body =
          method === 'GET'
            ? undefined
            : JSON.stringify(
                action === 'archive' || action === 'restore'
                  ? { revision: input.revision, status: action === 'archive' ? 'archived' : 'active' }
                  : input,
              );
        res = await f.request('/api/v1/departments' + suffix, {
          method,
          headers: {
            ...auth,
            'Content-Type': 'application/json',
            ...(body && { 'Content-Length': String(Buffer.byteLength(body)) }),
          },
          body,
        });
      }
      refs.push(res.headers.get('X-Lantern-Request-Ref')!);
      if (action === 'create') {
        id =
          adapter === 'mcp'
            ? (await readJson<ToolResult<DepartmentView>>(res)).result.structuredContent.id
            : (await readJson<DepartmentView>(res)).id;
      }
    };
    const creation = { name: 'Audit ' + adapter, idempotencyKey: adapter };
    const startedAt = await databaseTime();
    await run('create', creation);
    if (adapter === 'rest') afterRestCreate = await databaseTime();
    await run('create', creation);
    await run('list');
    await run('get', { id });
    await run('rename', { id, revision: 1, name: 'Renamed ' + adapter });
    await run('get', { id });
    await run('delete', { id, revision: 2 });
    await run('get', { id });
    await run('archive', { id, revision: 2 });
    await run('get', { id });
    await run('list');
    await run('list', { status: 'archived' });
    await run('restore', { id, revision: 3 });
    await run('get', { id });
    await run('list');
    await run('list', { status: 'archived' });
    await run('archive', { id, revision: 4 });
    await run('delete', { id, revision: 5 });
    await run('get', { id });
    await run('list');
    await run('list', { status: 'archived' });
    if (adapter === 'mcp') beforeMcpDenial = await databaseTime();
    await run('list', {}, true);
    runs.push({
      adapter,
      startedAt,
      finishedAt: await databaseTime(),
      id,
      owner: user('owner'),
      nonOwner: user('member'),
      client: 'fixture-client',
      deniedClient: 'fixture-client',
      refs,
    });
  }
  const path = join(dir, 'manifest.json');
  const verify = async (manifest: unknown) => {
    await writeFile(path, JSON.stringify(manifest));
    return promisify(execFile)(process.execPath, ['tools/database/verify-owner-audit.mjs', path], {
      env: {
        ...process.env,
        OWNER_AUDIT_DATABASE_URL: (f.db.admin.options as { connectionString: string }).connectionString,
      },
    });
  };
  const { stdout } = await verify(runs);
  assert.match(stdout, /PASS mcp 22 authenticate owner_required/);
  assert.match(stdout, /PASS mcp cleanup/);
  assert.ok(!stdout.includes(runs[0]!.id));
  const rest = runs[0]!;
  const mcp = runs[1]!;
  await assert.rejects(verify([{ ...rest, startedAt: afterRestCreate }, mcp]), {
    code: 1, stdout: /FAIL rest 1 create success/,
  });
  await assert.rejects(verify([rest, { ...mcp, finishedAt: beforeMcpDenial }]), {
    code: 1, stdout: /FAIL mcp 22 authenticate owner_required/,
  });
  await assert.rejects(verify([{ ...rest, startedAt: undefined }, mcp]), { code: 1 });
  const previousRunRefs = [...rest.refs];
  previousRunRefs[2] = earlierListRef;
  await assert.rejects(verify([{ ...rest, refs: previousRunRefs }, mcp]), {
    code: 1, stdout: /FAIL rest 3 list success/,
  });
  const swappedLists = [...mcp.refs];
  [swappedLists[10], swappedLists[11]] = [mcp.refs[11]!, mcp.refs[10]!];
  await assert.rejects(verify([rest, { ...mcp, refs: swappedLists }]), {
    code: 1, stdout: /FAIL mcp 12 list success/,
  });
  runs[0]!.refs[0] = runs[1]!.refs[0]!;
  await assert.rejects(verify(runs), { code: 1 });
});

test('a previously resolved owner must still have authority when a department mutation runs', async t => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  const owner = await linkedOwner(f.db.runtime, new Set(['owner@example.test']), 'owner',
    { ref: randomUUID(), adapter: 'rest', client: null }, { perOwner: 60, overall: 240 },
    resolveFeatureConfig(ownerSettings, 'stage'), true, 'delete', archivedId);
  await f.db.admin.query("UPDATE users SET email='former-owner@example.test' WHERE google_sub='jesusfilm:owner'");
  await assert.rejects(owner.run('delete', { id: archivedId, revision: 1 }), { code: 'owner_required' });
  assert.equal((await f.db.admin.query('SELECT id FROM departments WHERE id=$1', [archivedId])).rowCount, 1);
});

test('department reads recheck an owner whose linked account changed', async t => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  const owner = await linkedOwner(f.db.runtime, new Set(['owner@example.test']), 'owner',
    { ref: randomUUID(), adapter: 'mcp', client: null }, { perOwner: 60, overall: 240 },
    resolveFeatureConfig(ownerSettings, 'stage'), true, 'authenticate', null);
  await f.db.admin.query("UPDATE users SET email='former-owner@example.test' WHERE google_sub='jesusfilm:owner'");
  await assert.rejects(owner.run('list', {}), { code: 'owner_required' });
});

test('grant mutations recheck preview eligibility after resolving the owner', async t => {
  const settings = {
    ...memberSettings, LANTERN_FEATURES: 'owner-api=on,member-focus-mcp=preview',
    LANTERN_PREVIEW_EMAILS: 'owner@example.test',
  };
  const f = await fixture('stage', settings);
  t.after(f.close);
  await f.signIn('owner');
  await f.signIn('member');
  const { rows: [member] } = await f.db.admin.query("SELECT id FROM users WHERE google_sub='jesusfilm:member'");
  const ref = randomUUID();
  const owner = await linkedOwner(f.db.runtime, new Set(['owner@example.test', 'other@example.test']), 'owner',
    { ref, adapter: 'rest', client: null }, { perOwner: 60, overall: 240 },
    resolveFeatureConfig(settings, 'stage'), true, 'agentAccess.grantFocusRead', member.id);
  assert.equal(owner.visible('agentAccess.grantFocusRead'), true);
  await f.db.admin.query("UPDATE users SET email='other@example.test' WHERE google_sub='jesusfilm:owner'");
  await assert.rejects(owner.run('agentAccess.grantFocusRead', { id: member.id }), { code: 'not_found' });
  assert.equal((await f.db.admin.query('SELECT 1 FROM focus_read_grants')).rowCount, 0);
  const receipt = await f.db.admin.query('SELECT action,target_id,outcome FROM owner_audit WHERE request_ref=$1', [ref]);
  assert.deepEqual(receipt.rows, [{ action: 'agentAccess.grantFocusRead', target_id: member.id, outcome: 'not_found' }]);
});

test('MCP setup denial records the adapter for a trailing-slash endpoint', async (t) => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('member');
  const refused = await f.request('/mcp/', mcpRequest(rpc('initialize'), bearer(await f.sign({ sub: 'member' }))));
  assert.equal(refused.status, 403);
  const receipt = await f.db.admin.query(
    'SELECT adapter,action FROM owner_audit WHERE request_ref=$1',
    [refused.headers.get('X-Lantern-Request-Ref')],
  );
  assert.deepEqual(receipt.rows, [{ adapter: 'mcp', action: 'authenticate' }]);
});

test('department lifecycle returns a correlatable denial and rolls back a write whose receipt fails', async (t) => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  await f.signIn('member');
  const path = '/api/v1/departments';
  const refusal = await f.request(path, { headers: bearer(await f.sign({ sub: 'member' })) });
  assert.deepEqual(await refusal.json(), {
    code: 'owner_required',
    error: 'Lantern owner access is required.',
    requestRef: refusal.headers.get('X-Lantern-Request-Ref'),
  });
  await f.db.migration.query("ALTER TABLE owner_audit ADD CHECK (outcome <> 'success')");
  const create = await f.request(path, {
    method: 'POST',
    headers: { ...bearer(await f.sign()), 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Rollback sample', idempotencyKey: 'must-rollback' }),
  });
  assert.equal(create.status, 503);
  assert.equal(
    (await f.db.admin.query('SELECT id FROM departments WHERE name=$1', ['Rollback sample'])).rowCount,
    0,
  );
  assert.equal((await f.db.migration.query('SELECT * FROM department_creation_keys')).rowCount, 0);
});

test('department lifecycle isolates populated archives, preserves eligibility on restore and expires only old receipts', async (t) => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  const session = await f.signIn('member');
  await f.signIn('other');
  await f.db.admin.query(
    `INSERT INTO memberships(user_id,department_id,role)
    SELECT id,$1,CASE WHEN google_sub='jesusfilm:member' THEN 'career-lead' ELSE 'member' END FROM users WHERE google_sub<>'jesusfilm:owner'`,
    [departmentId],
  );
  await f.db.admin.query(
    `INSERT INTO weekly_plans(user_id,department_id,week_start,version,goals)
    SELECT id,$1,'2026-11-30',1,'[]' FROM users WHERE google_sub='jesusfilm:member'`,
    [departmentId],
  );
  await f.db.admin.query(
    "INSERT INTO department_direction(department_id,mission) VALUES($1,'Retained'),($2,'Independent')",
    [departmentId, archivedId],
  );
  const headers = bearer(await f.sign());
  const call = async (name: string, revision: number) =>
    f.request(
      '/mcp',
      mcpRequest(
        rpc('tools/call', { name: 'departments.' + name, arguments: { id: departmentId, revision } }),
        headers,
      ),
    );
  const team = () => f.request('/api/department', { headers: { Cookie: session } });
  assert.equal((await team()).status, 200);
  await call('archive', 1);
  assert.equal((await team()).status, 403);
  await f.db.admin.query("UPDATE memberships SET deleted_at=now() WHERE role='member'");
  await call('restore', 2);
  assert.equal((await team()).status, 200);
  assert.equal(
    (await f.db.admin.query('SELECT count(*) FROM memberships WHERE deleted_at IS NULL')).rows[0].count,
    '1',
  );
  assert.equal(
    (await f.db.admin.query('SELECT 1 FROM weekly_plans WHERE department_id=$1', [departmentId])).rowCount,
    1,
  );
  await call('archive', 3);
  await call('delete', 4);
  for (const table of ['departments', 'memberships', 'weekly_plans', 'department_direction']) {
    const key = table === 'departments' ? 'id' : 'department_id';
    assert.equal(
      (await f.db.admin.query(`SELECT 1 FROM ${table} WHERE ${key}=$1`, [departmentId])).rowCount,
      0,
    );
  }
  assert.equal(
    (await f.db.admin.query('SELECT 1 FROM department_direction WHERE department_id=$1', [archivedId]))
      .rowCount,
    1,
  );
  assert.equal((await f.db.admin.query('SELECT 1 FROM users')).rowCount, 3);
  await f.db.migration.query(
    "UPDATE owner_audit SET occurred_at=now()-interval '91 days' WHERE action='restore'",
  );
  await assert.rejects(f.db.runtime.query('SELECT expire_owner_receipts()'), { code: '42501' });
  await f.db.migration.query('SELECT expire_owner_receipts()');
  assert.equal((await f.db.admin.query("SELECT 1 FROM owner_audit WHERE action='restore'")).rowCount, 0);
  assert.equal(
    (await f.db.admin.query("SELECT 1 FROM owner_audit WHERE action='delete' AND outcome='success'")).rowCount,
    1,
  );
});

test('department lifecycle arbitrates concurrent normalized names and requires a current revision to purge', async (t) => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  const headers = { ...bearer(await f.sign()), 'Content-Type': 'application/json' };
  const path = '/api/v1/departments';
  const create = (name: string, idempotencyKey: string) =>
    f.request(path, { method: 'POST', headers, body: JSON.stringify({ name, idempotencyKey }) });
  for (const name of ['  ', 'x'.repeat(161)]) assert.equal((await create(name, 'invalid')).status, 400);
  const attempts = await Promise.all([create('Collision', 'key1'), create(' COLLISION ', 'key2')]);
  assert.deepEqual(attempts.map((r) => r.status).sort(), [201, 409]);
  const duplicate = attempts.find((r) => r.status === 409)!;
  assert.equal((await readJson<{ code: string }>(duplicate)).code, 'department_name_taken');
  const { id } = await readJson<DepartmentView>(attempts.find((r) => r.status === 201)!);
  async function update(target: string, body: object) {
    return f.request(path + '/' + target, { method: 'PATCH', headers, body: JSON.stringify(body) });
  }
  assert.equal((await update(id, { revision: 1, status: 'archived' })).status, 200);
  assert.equal((await create('Collision', 'replacement')).status, 201);
  assert.equal(
    (await readJson<{ code: string }>(await update(id, { revision: 2, status: 'active' }))).code,
    'department_name_taken',
  );
  assert.equal((await update(id, { revision: 2, name: 'Available' })).status, 200);
  const race = await Promise.all([
    update(id, { revision: 3, status: 'active' }),
    f.request(path + '/' + id, {
      method: 'DELETE',
      headers: { ...headers, 'Content-Length': '14' },
      body: '{"revision":3}',
    }),
  ]);
  assert.ok(
    (race[0]!.status === 200 && race[1]!.status === 409) ||
      (race[0]!.status === 404 && race[1]!.status === 204),
  );
});

test('invalid collection arguments cannot assign an audit target', async t => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  const headers = bearer(await f.sign());
  const args = { id: departmentId };
  for (const response of [
    await f.request('/api/v1/departments', { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(args) }),
    await f.request('/mcp', mcpRequest(rpc('tools/call', { name: 'departments.list', arguments: args }), headers)),
  ]) {
    const receipts = await f.db.admin.query('SELECT target_id,outcome FROM owner_audit WHERE request_ref=$1',
      [response.headers.get('X-Lantern-Request-Ref')]);
    assert.deepEqual(receipts.rows, [{ target_id: null, outcome: 'invalid_input' }]);
  }
});

test('invalid REST edits retain the URL target in the receipt', async t => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  const body = JSON.stringify({ id: archivedId, revision: 1, name: 'Unexpected target' });
  for (const method of ['PATCH', 'DELETE']) {
    const result = await f.request('/api/v1/departments/' + departmentId, {
      method, headers: { ...bearer(await f.sign()), 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(body)) },
      body,
    });
    assert.equal(result.status, 400);
    const { rows } = await f.db.admin.query('SELECT target_id FROM owner_audit WHERE request_ref=$1',
      [result.headers.get('X-Lantern-Request-Ref')]);
    assert.deepEqual(rows, [{ target_id: departmentId }]);
  }
});

test('department lifecycle counts invalid PATCH attempts and shares global retry advice with MCP', async (t) => {
  const f = await fixture('stage', { ...ownerSettings, LANTERN_OWNER_GLOBAL_REQUESTS_PER_MINUTE: '1' });
  t.after(f.close);
  await f.signIn('owner');
  await f.signIn('other');
  const malformed = await f.request('/api/v1/departments/' + departmentId, {
    method: 'PATCH',
    headers: { ...bearer(await f.sign()), 'Content-Type': 'application/json' },
    body: '{"status":"unknown","revision":1}',
  });
  assert.equal(malformed.status, 400);
  const limited = await f.request(
    '/mcp',
    mcpRequest(rpc('tools/call', { name: 'departments.list' }), bearer(await f.sign({ sub: 'other' }))),
  );
  assert.equal(limited.status, 429);
  const body = await readJson<ToolResult<{ code: string; retryAfter: number }>>(limited);
  assert.equal(body.result.structuredContent.code, 'rate_limited');
  assert.equal(body.result.structuredContent.retryAfter, Number(limited.headers.get('Retry-After')));
});

test('department lifecycle charges a rejected REST document before the next owner write', async t=>{
  const f=await fixture('stage',{...ownerSettings,LANTERN_OWNER_REQUESTS_PER_MINUTE:'1'});
  t.after(f.close);
  await f.signIn('owner');
  const headers={...bearer(await f.sign()),'Content-Type':'application/json'};
  const write=(body:string)=>f.request('/api/v1/departments',{method:'POST',headers,body});
  const malformed=await write('{');
  assert.equal(malformed.status,400);
  assert.equal((await write(JSON.stringify({name:'Uncreated',idempotencyKey:'limited'}))).status,429);
  const receipt=await f.db.admin.query('SELECT action,outcome FROM owner_audit WHERE request_ref=$1',[malformed.headers.get('X-Lantern-Request-Ref')]);
  assert.deepEqual(receipt.rows,[{action:'create',outcome:'invalid_input'}]);
});

interface PeopleView {
  agentAccess?: { focusRead: boolean; guideRead: boolean; focusWrite: boolean; reviewRequest: boolean; leadRead: boolean; reviewDiscussion: boolean };
  departmentId: string | null;
  departmentArchived: boolean | null;
  id: string;
  code: string;
  revision: number;
  lead: { id: string };
  suspended: boolean;
}
const readSession = (f: Awaited<ReturnType<typeof fixture>>, cookie: string) =>
  f
    .request('/api/session', { headers: { Cookie: cookie } })
    .then(readJson<{ user: { id: string } | null; suspended?: boolean; department: { role: string } }>);

function peopleCaller(f: Awaited<ReturnType<typeof fixture>>, headers: Record<string, string>) {
  return async (name: string, args: Record<string, unknown>) => {
    const request = mcpRequest(rpc('tools/call', { name, arguments: args }), headers);
    return (await readJson<ToolResult<PeopleView>>(await f.request('/mcp', request))).result.structuredContent;
  };
}

test('owner people access approves one exact address before registration across both adapters', async (t) => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  const token = bearer(await f.sign());
  const approve = () =>
    f.request(
      '/mcp',
      mcpRequest(
        rpc('tools/call', {
          name: 'approvals.add',
          arguments: { email: ' New@Example.test ' },
        }),
        token,
      ),
    );
  for (let i = 0; i < 2; i++) {
    const reply = await readJson<ToolResult<{ email: string }>>(await approve());
    assert.equal(reply.result?.structuredContent.email, 'new@example.test');
  }
  const listed = await f.request('/api/v1/approved-emails', { headers: token });
  assert.equal(listed.status, 200);
  const check = await f.request('/api/v1/approved-emails/check?email=new%40example.test', { headers: token });
  assert.equal(check.status, 200);
  assert.equal((await readJson<{ approved: boolean }>(check)).approved, true);
  assert.ok((await readJson<{ emails: string[] }>(listed)).emails.includes('new@example.test'));
  assert.equal((await f.db.admin.query("SELECT id FROM users WHERE email='new@example.test'")).rowCount, 0);
});

test('owner people lookup and appointment refuse an email with a competing verified identity', async (t) => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  await f.signIn('member');
  const call = peopleCaller(f, bearer(await f.sign()));
  const email = 'member@example.test';
  const member = await call('accounts.find', { email });
  const vacancy = await call('careerLeads.get', { id: departmentId });
  await f.db.admin.query(
    'INSERT INTO auth_identity_candidates(subject,email,verified_at) VALUES($1,$2,now())',
    ['jesusfilm:competing', email],
  );
  assert.equal((await call('accounts.find', { email })).code, 'account_ambiguous');
  assert.equal((await call('careerLeads.assign', {
    id: departmentId, accountId: member.id, revision: vacancy.revision,
  })).code, 'account_ineligible');
  assert.equal((await call('careerLeads.get', { id: departmentId })).lead, null);
});

test('owner people career lead handover preserves ordinary membership and rejects stale replacements', async (t) => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  const memberCookie = await f.signIn('member');
  const otherCookie = await f.signIn('other');
  const token = bearer(await f.sign());
  const call = peopleCaller(f, token);
  const member = await call('accounts.find', { email: 'member@example.test' });
  assert.ok(member?.id);
  const other = await call('accounts.find', { email: 'other@example.test' });
  const read = () => call('careerLeads.get', { id: departmentId });
  const vacant = await read();
  assert.equal(vacant.lead, null);
  const assign = { id: departmentId, accountId: member.id, revision: vacant.revision };
  assert.equal((await call('careerLeads.assign', assign)).lead.id, member.id);
  const post = (path:string,cookie:string,body:object) => f.request(path,{
    method:'POST',headers:{Cookie:cookie,Origin:f.appOrigin,'Content-Type':'application/json'},body:JSON.stringify(body),
  });
  assert.equal((await post('/api/department/members',memberCookie,{userId:other.id})).status,204);
  const created=await post('/api/focuses',otherCookie,{title:'Handover history',goalDateChanges:[{section:0,goal:0,targetDate:null}],start:'2026-01-01',end:'2029-12-31',
    sections:[{kind:'normal',objective:'Improve QA',goals:['Publish the guide by June']}]});
  assert.equal(created.status,201);
  const focus=await readJson<{id:string;version:number}>(created);
  const detail='/api/department/members/'+other.id+'/focuses/'+focus.id;
  assert.equal((await post('/api/coach/focuses/'+focus.id+'/request',otherCookie,{version:focus.version})).status,200);
  assert.equal((await post(detail+'/confirm',memberCookie,{version:focus.version})).status,200);
  const current = await read();
  assert.equal(
    (await call('careerLeads.assign', { ...assign, accountId: other.id, revision: current.revision })).code,
    'lead_occupied',
  );
  const replacement = {
    id: departmentId,
    expectedLeadId: member.id,
    accountId: other.id,
    revision: current.revision,
  };
  assert.equal((await call('careerLeads.replace', { ...replacement, accountId: member.id.toUpperCase() })).code, 'invalid_input');
  assert.equal((await call('careerLeads.replace', { ...replacement, expectedLeadId: member.id.toUpperCase() })).lead.id, other.id);
  assert.equal((await call('careerLeads.replace', replacement)).code, 'stale_revision');
  assert.equal((await readSession(f, memberCookie)).department.role, 'member');
  assert.equal((await f.request(detail,{headers:{Cookie:memberCookie}})).status,403);
  const retained=await readJson<{focus:{confirmedBy:{id:string}}}>(await f.request(detail,{headers:{Cookie:otherCookie}}));
  assert.equal(retained.focus.confirmedBy.id,member.id);
  const revoke = await call('careerLeads.demote', {
    id: departmentId,
    expectedLeadId: other.id,
    revision: (await read()).revision,
  });
  assert.equal(revoke.lead, null);
});

test('owner people suspension enforces the handover prerequisite and restores membership without restoring old credentials', async (t) => {
  const f = await fixture('stage', { ...ownerSettings, LANTERN_FEATURES: 'owner-api=on,team-api=on' });
  t.after(f.close);
  await f.signIn('owner');
  const session = await f.signIn('member');
  const token = bearer(await f.sign());
  const call = peopleCaller(f, token);
  const { id, revision } = await call('accounts.find', { email: 'member@example.test' });
  const team = await call('careerLeads.assign', { id: departmentId, revision: 1, accountId: id });
  assert.equal((await call('accounts.suspend', { id, revision }))?.code, 'career_lead_required_handover');
  await call('careerLeads.demote', { id: departmentId, revision: team.revision, expectedLeadId: id });
  const issued = await f.request('/api/team-api-tokens', {
    method: 'POST',
    headers: { Cookie: session, Origin: f.appOrigin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Synthetic team feed' }),
  });
  assert.equal(issued.status, 201);
  const teamHeaders = bearer((await readJson<{ token: string }>(issued)).token);
  const readTeam = () => f.request('/api/v1/team-updates?date=2026-12-01', { headers: teamHeaders });
  assert.equal((await readTeam()).status, 200);
  assert.equal((await call('accounts.suspend', { id, revision })).suspended, true);
  assert.equal((await readTeam()).status, 401);
  assert.equal((await call('accounts.reinstate', { id, revision })).code, 'stale_revision');
  const restricted = await readSession(f, session);
  assert.equal(restricted.suspended, true);
  assert.equal(restricted.user, null);
  assert.equal((await f.request('/api/focuses', { headers: { Cookie: session } })).status, 403);
  assert.equal((await call('accounts.find', { email: 'member@example.test' })).suspended, true);
  assert.equal(
    (
      await call('careerLeads.assign', {
        id: departmentId,
        revision: (await call('careerLeads.get', { id: departmentId })).revision,
        accountId: id,
      })
    ).code,
    'account_ineligible',
  );
  const limited = await f.signIn('member');
  assert.equal((await readSession(f, limited)).suspended, true);
  assert.equal((await call('accounts.reinstate', { id, revision: revision + 1 })).suspended, false);
  assert.equal((await readSession(f, limited)).user, null);
  assert.equal((await readTeam()).status, 401);
  const fresh = await f.signIn('member');
  assert.equal((await readSession(f, fresh)).department.role, 'member');
  const unenrolled = await f.db.admin.query(
    "INSERT INTO users(id,google_sub,email,name) VALUES($1,'jesusfilm:new','new@example.test','New') RETURNING id",
    [randomUUID()],
  );
  const newId = unenrolled.rows[0].id;
  await approveEmail(f.db.admin, 'new@example.test');
  await call('accounts.suspend', { id: newId, revision: 1 });
  await call('careerLeads.assign', {
    id: departmentId,
    revision: (await call('careerLeads.get', { id: departmentId })).revision,
    accountId: id,
  });
  const enrollment = await f.request('/api/department/members', {
    method: 'POST',
    headers: { Cookie: fresh, Origin: f.appOrigin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ userId: newId }),
  });
  assert.equal(enrollment.status, 403);
  assert.equal((await call('accounts.find', { email: 'new@example.test' })).departmentId, null);
  const owner = await call('accounts.find', { email: 'owner@example.test' });
  assert.equal(
    (await call('accounts.suspend', { id: owner.id, revision: owner.revision })).code,
    'configured_owner',
  );
});

test('owner people REST rejects malformed input with an audited rate-limited attempt', async (t) => {
  const f = await fixture('stage', { ...ownerSettings, LANTERN_OWNER_REQUESTS_PER_MINUTE: '1' });
  t.after(f.close);
  await f.signIn('owner');
  const headers = { ...bearer(await f.sign()), 'Content-Type': 'application/json' };
  const bad = await f.request('/api/v1/approved-emails', { method: 'POST', headers, body: '{' });
  assert.equal(bad.status, 400);
  assert.equal((await f.request('/api/v1/approved-emails', { headers })).status, 429);
  const receipt = await f.db.admin.query('SELECT action,outcome FROM owner_audit WHERE request_ref=$1', [
    bad.headers.get('X-Lantern-Request-Ref'),
  ]);
  assert.deepEqual(receipt.rows, [{ action: 'approvals.add', outcome: 'invalid_input' }]);
});

test('owner people audit verifier correlates each staging action and rejects substituted handover evidence', async (t) => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  const dir = await mkdtemp(join(tmpdir(), 'lantern-people-audit-'));
  t.after(() => rm(dir, { force: true, recursive: true }));
  for (const who of ['owner', 'member', 'other'] as const) await f.signIn(who);
  const token = bearer(await f.sign());
  const refs: string[] = [];
  const time = async () => (await f.db.admin.query('SELECT clock_timestamp()::text AS utc')).rows[0].utc;
  const startedAt = await time();
  const call = async (name: string, args: Record<string, unknown>) => {
    const response = await f.request('/mcp', mcpRequest(rpc('tools/call', { name, arguments: args }), token));
    refs.push(response.headers.get('X-Lantern-Request-Ref')!);
    return (await readJson<ToolResult<PeopleView>>(response)).result.structuredContent;
  };
  const account = async (who: string) =>
    (await f.db.admin.query('SELECT id FROM users WHERE email=$1', [who + '@example.test'])).rows[0]
      .id as string;
  const b = await account('other');
  await call('approvals.list', {});
  const { id: approval } = await call('approvals.add', { email: 'new@example.test' });
  await call('approvals.check', { email: 'new@example.test' });
  const { id: a, revision: ar } = await call('accounts.find', { email: 'member@example.test' });
  const { revision: r } = await call('careerLeads.get', { id: departmentId });
  await call('careerLeads.assign', { id: departmentId, revision: r, accountId: a });
  await call('accounts.suspend', { id: a, revision: ar });
  const replace = { id: departmentId, revision: r + 1, accountId: b, expectedLeadId: a };
  await call('careerLeads.replace', replace);
  await call('careerLeads.replace', replace);
  await call('careerLeads.demote', { id: departmentId, revision: r + 2, expectedLeadId: b });
  await call('accounts.suspend', { id: a, revision: ar });
  await call('careerLeads.assign', { id: departmentId, revision: r + 3, accountId: a });
  await call('accounts.reinstate', { id: a, revision: ar + 1 });
  const denied = await f.request(
    '/mcp',
    mcpRequest(rpc('initialize', {}), bearer(await f.sign({ sub: 'member' }))),
  );
  assert.equal(denied.status, 403);
  refs.push(denied.headers.get('X-Lantern-Request-Ref')!);
  const manifest = {
    owner: await account('owner'),
    nonOwner: a,
    department: departmentId,
    approval,
    a,
    b,
    startedAt,
    finishedAt: await time(),
    refs,
  };
  const verify = async () => {
    const path = join(dir, 'manifest.json');
    await writeFile(path, JSON.stringify(manifest));
    return promisify(execFile)(process.execPath, ['tools/database/verify-people-audit.mjs', path], {
      env: {
        ...process.env,
        OWNER_AUDIT_DATABASE_URL: f.db.admin.options.connectionString,
      },
    });
  };
  assert.match((await verify()).stdout, /PASS authenticate owner_required/);
  manifest.refs = refs.map(ref => ref.toUpperCase());
  manifest.owner = manifest.owner.toUpperCase();
  assert.match((await verify()).stdout, /PASS authenticate owner_required/);
  [manifest.a, manifest.b] = [manifest.b, manifest.a];
  await assert.rejects(verify(), { code: 1 });
});

test('owner people conflicts serialize suspension against assignment and audit failure rolls back writes', async (t) => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  await f.signIn('member');
  const headers = { ...bearer(await f.sign()), 'Content-Type': 'application/json' };
  const { id, revision } = await readJson<PeopleView>(
    await f.request('/api/v1/accounts?email=member%40example.test', { headers }),
  );
  const put = (path: string, body: object) =>
    f.request(path, { method: 'PUT', headers, body: JSON.stringify(body) });
  const [assigned, paused] = await Promise.all([
    put('/api/v1/departments/' + departmentId + '/career-lead', { accountId: id, revision: 1 }),
    put('/api/v1/accounts/' + id + '/suspension', { revision }),
  ]);
  assert.deepEqual([assigned.status, paused.status].sort(), [200, 409]);
  const user = await readJson<PeopleView>(
    await f.request('/api/v1/accounts?email=member%40example.test', { headers }),
  );
  assert.equal(user.suspended, paused.status === 200);
  await f.db.migration.query("ALTER TABLE owner_audit ADD CHECK (outcome <> 'success') NOT VALID");
  const approval = await f.request('/api/v1/approved-emails', {
    method: 'POST',
    headers,
    body: JSON.stringify({ email: 'rollback@example.test' }),
  });
  assert.equal(approval.status, 503);
  assert.equal(
    (await f.db.admin.query("SELECT FROM approved_emails WHERE email='rollback@example.test'")).rowCount,
    0,
  );
});

test('owner can demote the retained lead of an archived department before suspending them', async t => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  await f.signIn('member');
  const call = peopleCaller(f, bearer(await f.sign()));
  const account = await call('accounts.find', {email:'member@example.test'});
  const dept = {id:departmentId};
  const appointed = await call('careerLeads.assign', {...dept, revision:1, accountId:account.id});
  const archived = await call('departments.archive', {...dept, revision:appointed.revision});
  const pause = () => call('accounts.suspend', {id:account.id, revision:account.revision});
  assert.equal((await pause()).code, 'career_lead_required_handover');
  const lookup = () => call('accounts.find', {email:'member@example.test'});
  assert.equal((await lookup()).departmentArchived, true);
  const retained = await call('careerLeads.get', dept);
  assert.equal(retained.lead?.id, account.id);
  const vacancy = await call('careerLeads.demote', {...dept, revision:archived.revision, expectedLeadId:account.id});
  assert.equal(vacancy.lead, null);
  assert.equal((await pause()).suspended, true);
  assert.equal((await call('careerLeads.assign', {...dept, revision:vacancy.revision, accountId:account.id})).code, 'department_unavailable');
  await call('departments.restore', {...dept, revision:vacancy.revision});
  const rest = await f.request('/api/v1/accounts?email=member%40example.test', {headers:bearer(await f.sign())});
  assert.equal((await readJson<PeopleView>(rest)).departmentArchived, false);
  assert.equal((await call('careerLeads.get', dept)).lead, null);
});

test('a linked suspended owner is denied with actor attribution in REST and MCP', async t => {
  const f = await fixture('stage', ownerSettings);
  t.after(f.close);
  await f.signIn('owner');
  const {rows:[owner]} = await f.db.migration.query("SELECT id FROM users WHERE email='owner@example.test'");
  // Represents an already suspended user subsequently added to the environment owner list.
  await f.db.migration.query('SELECT owner_set_suspension($1,true)', [owner.id]);
  const headers = bearer(await f.sign());
  for (const response of [
    await f.request('/api/v1/approved-emails', {headers}),
    await f.request('/mcp', mcpRequest(rpc('initialize', {}), headers)),
  ]) {
    assert.equal(response.status, 403);
    const {rows} = await f.db.admin.query('SELECT actor_id,outcome FROM owner_audit WHERE request_ref=$1',
      [response.headers.get('X-Lantern-Request-Ref')]);
    assert.deepEqual(rows, [{actor_id:owner.id, outcome:'owner_required'}]);
  }
});

const memberSettings = { ...ownerSettings, LANTERN_FEATURES: 'owner-api=on,member-focus-mcp=on' };

test('accounts.find reports independent active grants and reflects revocation on the next read', async t => {
  const f = await fixture('stage', memberSettings);
  t.after(f.close);
  await f.signIn('owner');
  await f.signIn('member');
  const headers = bearer(await f.sign());
  const call = peopleCaller(f, headers);
  const find = () => call('accounts.find', { email: ' Member@Example.test ' });
  assert.equal((await call('accounts.find', { email: 'other@example.test' })).code, 'account_not_found');
  const account = await find();
  assert.deepEqual(account.agentAccess, { focusRead: false, guideRead: false, focusWrite: false, reviewRequest: false, leadRead: false, reviewDiscussion: false });
  const { id } = account;
  await call('agentAccess.grantFocusRead', { id });
  assert.deepEqual((await find()).agentAccess, { focusRead: true, guideRead: false, focusWrite: false, reviewRequest: false, leadRead: false, reviewDiscussion: false });
  await call('agentAccess.grantGuideRead', { id });
  const response = await f.request('/api/v1/accounts?email=member%40example.test', { headers });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ...account, agentAccess: { focusRead: true, guideRead: true, focusWrite: false, reviewRequest: false, leadRead: false, reviewDiscussion: false } });
  await call('agentAccess.revokeFocusRead', { id });
  assert.deepEqual((await find()).agentAccess, { focusRead: false, guideRead: true, focusWrite: false, reviewRequest: false, leadRead: false, reviewDiscussion: false });
  await call('accounts.suspend', { id, revision: account.revision });
  const suspended = await find();
  assert.equal(suspended.suspended, true);
  assert.deepEqual(suspended.agentAccess, { focusRead: false, guideRead: true, focusWrite: false, reviewRequest: false, leadRead: false, reviewDiscussion: false });
});

const accountListPath = '/api/v1/agent-access/accounts';

test('accounts.list returns registered accounts with their own grants in email order through MCP and REST', async t => {
  const f = await fixture('stage', memberSettings);
  t.after(f.close);
  await f.signIn('owner');
  await f.signIn('member');
  const headers = bearer(await f.sign());
  const call = peopleCaller(f, headers);
  const owner = await call('accounts.find', { email: 'owner@example.test' });
  const member = await call('accounts.find', { email: 'member@example.test' });
  const vacancy = await call('careerLeads.get', { id: departmentId });
  await call('careerLeads.assign', { id: departmentId, accountId: member.id, revision: vacancy.revision });
  await call('agentAccess.grantGuideRead', { id: member.id });
  await call('agentAccess.grantFocusRead', { id: member.id });
  const tools = await readJson<ToolResultList>(await f.request('/mcp', mcpRequest(rpc('tools/list'), headers)));
  assert.equal(tools.result.tools.find(tool => tool.name === 'accounts.list')?.annotations.readOnlyHint, true);
  const expected = { accounts: [
    {
      id: member.id, name: 'member', email: 'member@example.test', approved: true, suspended: false, revision: 1,
      departmentId, departmentArchived: false, former: false, role: 'career-lead',
      agentAccess: { focusRead: true, guideRead: true, focusWrite: false, reviewRequest: false, leadRead: false, reviewDiscussion: false },
    },
    {
      id: owner.id, name: 'owner', email: 'owner@example.test', approved: true, suspended: false, revision: 1,
      departmentId: null, departmentArchived: null, former: false, role: null,
      agentAccess: { focusRead: false, guideRead: false, focusWrite: false, reviewRequest: false, leadRead: false, reviewDiscussion: false },
    },
  ] };
  // The approved but unregistered other@example.test has no account to audit.
  assert.deepEqual(await call('accounts.list', {}), expected);
  await call('agentAccess.revokeFocusRead', { id: member.id });
  expected.accounts[0]!.agentAccess.focusRead = false;
  assert.deepEqual(await call('accounts.list', {}), expected);
  const response = await f.request(accountListPath, { headers });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), expected);
});

test('accounts.list refuses non-owners, missing admin scope and unexpected arguments', async t => {
  const f = await fixture('stage', memberSettings);
  t.after(f.close);
  await f.signIn('owner');
  await f.signIn('member');
  for (const claims of [{ sub: 'member' }, { scope: 'openid' }]) {
    const headers = bearer(await f.sign(claims));
    const request = mcpRequest(rpc('tools/call', { name: 'accounts.list' }), headers);
    for (const response of [await f.request(accountListPath, { headers }), await f.request('/mcp', request)]) {
      assert.equal(response.status, 403);
      assert.doesNotMatch(await response.text(), /@example\.test|agentAccess/);
    }
  }
  const headers = bearer(await f.sign());
  const invalid = await peopleCaller(f, headers)('accounts.list', { departmentId });
  assert.equal(invalid.code, 'invalid_input');
  assert.equal((await f.request(accountListPath + '?email=member%40example.test', { headers })).status, 400);
  assert.equal((await f.request('/api/v1/accounts', { headers })).status, 400);
});

test('staging advertises member focus consent by default while production requires opt-in', async t => {
  for (const environment of ['stage', 'production'] as const) {
    const f = await fixture(environment, {});
    t.after(f.close);
    const metadata = await f.request('/.well-known/oauth-protected-resource');
    if (environment === 'stage') {
      assert.equal(metadata.status, 200);
      assert.deepEqual((await readJson<{scopes_supported: string[]}>(metadata)).scopes_supported, [focusScope, guideScope, writeScope, sendScope, leadScope, discussionScope]);
      assert.equal((await f.request('/api/v1/departments')).status, 404);
    } else {
      assert.equal(metadata.status, 404);
    }
  }
});
const focusScope = 'lantern:focus:read';

test('anonymous MCP challenges for member consent while an explicitly scoped admin client connects independently', async t => {
  const f = await fixture('stage', memberSettings);
  t.after(f.close);
  const anonymous = await f.request('/mcp', mcpRequest(rpc('initialize')));
  const metadataPath = '/.well-known/oauth-protected-resource';
  const challenge = `Bearer resource_metadata="${f.appOrigin}${metadataPath}"`;
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.headers.get('www-authenticate'), challenge + ', scope="lantern:focus:read"');
  const rest = await f.request('/api/v1/departments');
  assert.equal(rest.status, 401);
  assert.equal(rest.headers.get('www-authenticate'), challenge + ', scope="lantern:admin"');
  const metadata = await f.request(metadataPath);
  assert.equal(metadata.status, 200);
  assert.deepEqual(await metadata.json(), {
    resource: f.appOrigin + '/mcp', authorization_servers: [issuer],
    scopes_supported: [focusScope, guideScope, writeScope, sendScope, leadScope, discussionScope, 'lantern:admin'], bearer_methods_supported: ['header'],
  });
  assert.equal(f.jwksRequests(), 0);

  // The same person qualifies for both roles. Each client consents to one scope.
  await f.signIn('owner');
  const { rows: [owner] } = await f.db.admin.query("SELECT id FROM users WHERE google_sub='jesusfilm:owner'");
  await f.db.admin.query("INSERT INTO memberships(user_id,department_id,role) VALUES ($1,$2,'member')", [owner.id, departmentId]);
  const admin = bearer(await f.sign({ client_id: 'owner-client', scope: 'lantern:admin' }));
  const member = bearer(await f.sign({ client_id: 'member-client', scope: focusScope }));
  const connect = async (headers: Record<string, string>) => {
    assert.equal((await f.request('/mcp', mcpRequest(rpc('initialize'), headers))).status, 200);
    const catalogue = await f.request('/mcp', mcpRequest(rpc('tools/list'), headers));
    const { result } = await readJson<{ result: { tools: { name: string }[] } }>(catalogue);
    return result.tools.map(tool => tool.name);
  };
  const call = (headers: Record<string, string>, name: string, args = {}) =>
    f.request('/mcp', mcpRequest(rpc('tools/call', { name, arguments: args }), headers));
  const ownerTools = await connect(admin);
  assert.ok(ownerTools.includes('agentAccess.grantFocusRead'));
  const grant = await readJson<ToolResult<{ active: boolean }>>(await call(admin, 'agentAccess.grantFocusRead', { id: owner.id }));
  assert.equal(grant.result.structuredContent.active, true);
  assert.deepEqual(await connect(member), ['focuses.list', 'focuses.get']);
  const list = await readJson<ToolResult<{ focuses: unknown[] }>>(await call(member, 'focuses.list'));
  assert.deepEqual(list.result.structuredContent, { focuses: [] });
  assert.ok(!(await connect(admin)).some(name => name.startsWith('focuses.')));
  for (const denied of [
    await call(admin, 'focuses.list'), await call(member, 'agentAccess.listFocusRead'),
    await call(member, 'accounts.list'), await call(member, 'accounts.find', { email: 'owner@example.test' }),
  ]) {
    assert.deepEqual((await readJson<{ error: unknown }>(denied)).error, { code: -32602, message: 'Unknown MCP tool.' });
  }
});

test('an owner can grant, list and revoke account-level own-focus access through the admin API', async t => {
  const f = await fixture('stage', memberSettings);
  t.after(f.close);
  await f.signIn('owner');
  await f.signIn('member');
  await f.signIn('other');
  const { rows: [member] } = await f.db.admin.query("SELECT id FROM users WHERE google_sub='jesusfilm:member'");
  const { rows: [grantor] } = await f.db.admin.query("SELECT id FROM users WHERE google_sub='jesusfilm:owner'");
  const { rows: [revoker] } = await f.db.admin.query("SELECT id FROM users WHERE google_sub='jesusfilm:other'");
  const headers = bearer(await f.sign());
  const path = '/api/v1/agent-access/focus-read';
  type Grant = { accountId: string; grantedBy: string; grantedAt: string };
  const list = async () => (await readJson<{ grants: Grant[] }>(await f.request(path, { headers }))).grants;
  async function receipt(response: Response, adapter: 'rest' | 'mcp', action: string, actor: string): Promise<Date> {
    const ref = response.headers.get('X-Lantern-Request-Ref');
    assert.ok(ref);
    const { rows: [row] } = await f.db.admin.query(
      'SELECT occurred_at,adapter,action,actor_id,target_id,outcome FROM owner_audit WHERE request_ref=$1', [ref],
    );
    assert.ok(row);
    const { occurred_at, ...details } = row;
    assert.deepEqual(details, { adapter, action, actor_id: actor, target_id: member.id, outcome: 'success' });
    return occurred_at;
  }
  assert.deepEqual(await list(), []);
  const { rows: [start] } = await f.db.admin.query('SELECT clock_timestamp() AS time');
  const granted = await f.request(path + '/' + member.id.toUpperCase(), { method: 'PUT', headers });
  assert.equal(granted.status, 200);
  const grantReceiptAt = await receipt(granted, 'rest', 'agentAccess.grantFocusRead', grantor.id);
  const grants = await list();
  const grantedAt = new Date(grants[0]!.grantedAt);
  assert.ok(start.time <= grantedAt && grantedAt <= grantReceiptAt);
  assert.deepEqual(grants, [{ accountId: member.id, grantedBy: grantor.id, grantedAt: grantedAt.toISOString() }]);
  const other = bearer(await f.sign({ sub: 'other' }));
  const retry = await f.request(path + '/' + member.id, { method: 'PUT', headers: other });
  assert.equal(retry.status, 200);
  const retryAt = await receipt(retry, 'rest', 'agentAccess.grantFocusRead', revoker.id);
  assert.deepEqual(await list(), grants);
  const revoked = await f.request('/mcp', mcpRequest(rpc('tools/call', {
    name: 'agentAccess.revokeFocusRead', arguments: { id: member.id },
  }), other));
  const { result } = await readJson<ToolResult<{active:boolean}>>(revoked);
  assert.equal(result.structuredContent.active, false);
  assert.equal(result._meta.requestRef, revoked.headers.get('X-Lantern-Request-Ref'));
  const revokeReceiptAt = await receipt(revoked, 'mcp', 'agentAccess.revokeFocusRead', revoker.id);
  assert.deepEqual(await list(), []);
  const history = await f.db.admin.query(
    'SELECT granted_by,granted_at,revoked_by,revoked_at FROM focus_read_grants WHERE account_id=$1', [member.id],
  );
  assert.equal(history.rowCount, 1);
  const { granted_by, granted_at, revoked_by, revoked_at } = history.rows[0];
  assert.equal(granted_by, grantor.id);
  assert.deepEqual(granted_at, grantedAt);
  assert.equal(revoked_by, revoker.id);
  assert.ok(revoked_at instanceof Date && retryAt <= revoked_at && revoked_at <= revokeReceiptAt);
});

test('a focus read grant follows the account and only opens its work in the current department', async t => {
  const f = await fixture('stage', memberSettings);
  t.after(f.close);
  const memberSession = await f.signIn('member');
  const leadSession = await f.signIn('owner');
  const accountId = (await f.db.admin.query("SELECT id FROM users WHERE google_sub='jesusfilm:member'")).rows[0].id;
  const peerId = (await f.db.admin.query("SELECT id FROM users WHERE google_sub='jesusfilm:owner'")).rows[0].id;
  const nextDept = randomUUID();
  await f.db.admin.query("INSERT INTO departments(id,name) VALUES ($1,'Next team')", [nextDept]);
  await f.db.admin.query("INSERT INTO memberships(user_id,department_id,role) VALUES ($1,$2,'member'),($3,$2,'career-lead')", [accountId, departmentId, peerId]);
  async function focus(user: string, dept: string, year: number, id: string = randomUUID()) {
    await f.db.runtime.query(`INSERT INTO position_focuses(id,user_id,department_id,title,period_start,period_end,sections)
      VALUES($1,$2,$3,'Six-month plan',$4,$5,$6)`, [id,user,dept,year+'-01-01',year+'-06-30',
      JSON.stringify([{kind:'normal',objective:'Support members',goals:['Publish guide']}])]);
    return id;
  }
  const first = await focus(accountId,departmentId,2026,'b87d309a-2011-4760-8d78-b122828f908e');
  const second = await focus(accountId,departmentId,2027);
  const peer = await focus(peerId,departmentId,2027);
  const postVersion = (path: string, session: string) => f.request(path,{
    method:'POST', headers:{Cookie:session,Origin:f.appOrigin,'Content-Type':'application/json'},
    body:JSON.stringify({version:1}),
  });
  assert.equal((await postVersion('/api/coach/focuses/' + second + '/request', memberSession)).status,200);
  assert.equal((await postVersion('/api/department/members/' + accountId + '/focuses/' + second + '/confirm', leadSession)).status,200);
  const member = bearer(await f.sign({sub:'member',scope:focusScope}));
  const owner = bearer(await f.sign());
  const grantPath = '/api/v1/agent-access/focus-read/' + accountId;
  const request = (method: string, params: unknown = {}) => f.request('/mcp',mcpRequest(rpc(method,params),member));
  const call = (name: string, args: Record<string,unknown> = {}) => request('tools/call',{name,arguments:args});
  assert.equal((await call('focuses.list')).status,403);
  assert.equal((await f.request(grantPath,{method:'PUT',headers:owner})).status,200);
  assert.equal((await request('initialize')).status,200);
  const catalogue = (await readJson<{result:{tools:{name:string;annotations:{readOnlyHint:boolean}}[]}}>(await request('tools/list'))).result.tools;
  assert.deepEqual(catalogue.map((tool: { name: string })=>tool.name),['focuses.list','focuses.get']);
  assert.ok(catalogue.every((tool: { annotations: {readOnlyHint: boolean} })=>tool.annotations.readOnlyHint));
  type FocusSummary = {id:string;title:string;start:string;end:string;status:string};
  const list = async () => (await readJson<ToolResult<{focuses:FocusSummary[]}>>(await call('focuses.list'))).result.structuredContent.focuses;
  assert.deepEqual((await list()).map(({id,title,start,end,status})=>[id,title,start,end,status]),[
    [second,'Six-month plan','2027-01-01','2027-06-30','confirmed'],
    [first,'Six-month plan','2026-01-01','2026-06-30','draft'],
  ]);
  const selected = (await readJson<ToolResult<{id:string;version:number;submitted:boolean;sections:{objectiveNumber:number;numberedGoals:unknown[]}[]}>>(await call('focuses.get',{id:first.toUpperCase()}))).result.structuredContent;
  assert.equal(selected.id,first);
  assert.equal(selected.version,1);
  assert.equal(selected.submitted,false);
  assert.equal(selected.sections[0]!.objectiveNumber,1);
  assert.deepEqual(selected.sections[0]!.numberedGoals,[{goalNumber:1,wording:'Publish guide'}]);
  await t.test('submission belongs to the saved version and confirmed focuses retain their request history', async () => {
    type Submission = { status: string; version: number; latestRequestedVersion: number | null; submitted: boolean };
    async function submission(id: string): Promise<Submission> {
      const { result } = await readJson<ToolResult<Submission>>(await call('focuses.get', { id }));
      const { status, version, latestRequestedVersion, submitted } = result.structuredContent;
      return { status, version, latestRequestedVersion, submitted };
    }
    assert.deepEqual(await submission(first), { status: 'draft', version: 1, latestRequestedVersion: null, submitted: false });
    assert.equal((await postVersion('/api/coach/focuses/' + first + '/request', memberSession)).status, 200);
    assert.deepEqual(await submission(first), { status: 'draft', version: 1, latestRequestedVersion: 1, submitted: true });
    const edit = await f.request('/api/focuses/' + first, {
      method: 'PUT', headers: { Cookie: memberSession, Origin: f.appOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        version: 1, title: 'Revised plan', start: '2026-01-01', end: '2026-06-30',
        sections: [{ kind: 'normal', objective: 'Support members', goals: ['Publish guide'] }],
      }),
    });
    assert.equal(edit.status, 200);
    assert.deepEqual(await submission(first), { status: 'draft', version: 2, latestRequestedVersion: 1, submitted: false });
    assert.deepEqual(await submission(second), { status: 'confirmed', version: 2, latestRequestedVersion: 1, submitted: false });

    // Before confirmation required a request, a locked document could have no request history.
    const legacy = randomUUID();
    await f.db.runtime.query(`INSERT INTO position_focuses
      (id,user_id,department_id,title,period_start,period_end,sections,status,version,confirmed_at,confirmed_by)
      VALUES ($1,$2,$3,'Legacy plan','2025-01-01','2025-06-30','[]','confirmed',2,now(),$4)`,
    [legacy, accountId, departmentId, peerId]);
    assert.deepEqual(await submission(legacy), { status: 'confirmed', version: 2, latestRequestedVersion: null, submitted: false });
  });
  async function expectFocusNotFound(id: string) {
    const response = await call('focuses.get', { id });
    assert.equal(response.status, 200);
    const requestRef = response.headers.get('X-Lantern-Request-Ref');
    assert.ok(requestRef);
    const detail = { code: 'focus_not_found', error: 'Position focus not found.', requestRef };
    const { result } = await readJson<{ result: {
      isError: boolean; structuredContent: unknown; content: { type: string; text: string }[];
    } }>(response);
    assert.equal(result.isError, true);
    assert.deepEqual(result.structuredContent, detail);
    assert.deepEqual(result.content.map(item => ({ ...item, text: JSON.parse(item.text) })), [{ type: 'text', text: detail }]);
  }
  await expectFocusNotFound(peer);
  assert.ok((await readJson<{error:unknown}>(await call('agentAccess.grantFocusRead',{id:peerId}))).error);
  await f.db.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1',[accountId]);
  assert.equal((await call('focuses.list')).status,403);
  await f.db.admin.query('UPDATE memberships SET department_id=$2,deleted_at=NULL WHERE user_id=$1',[accountId,nextDept]);
  assert.deepEqual(await list(),[]);
  await expectFocusNotFound(first);
  await expectFocusNotFound(second);
  const moved = await focus(accountId,nextDept,2028);
  assert.deepEqual((await list()).map((row: {id:string})=>row.id),[moved]);
  const opened = await readJson<ToolResult<FocusSummary & { sections: { goals: string[] }[] }>>(
    await call('focuses.get', { id: moved }),
  );
  assert.equal(opened.result.structuredContent.id, moved);
  assert.equal(opened.result.structuredContent.start, '2028-01-01');
  assert.deepEqual(opened.result.structuredContent.sections[0]?.goals, ['Publish guide']);
  assert.equal((await f.request(grantPath,{method:'DELETE',headers:owner})).status,200);
  assert.equal((await call('focuses.get',{id:moved})).status,403);
});

test('member MCP discovery works independently of the owner API and requires current consent and admission', async t => {
  const f = await fixture('stage', { LANTERN_FEATURES: 'member-focus-mcp=on,owner-api=off' });
  t.after(f.close);
  await f.signIn('member');
  const { rows: [account] } = await f.db.admin.query("SELECT id FROM users WHERE google_sub='jesusfilm:member'");
  await f.db.admin.query("INSERT INTO memberships(user_id,department_id,role) VALUES($1,$2,'member')", [account.id, departmentId]);
  await f.db.runtime.query('INSERT INTO focus_read_grants(account_id,granted_by) VALUES ($1,$1)', [account.id]);
  const metadata = await readJson<{scopes_supported:string[]}>(await f.request('/.well-known/oauth-protected-resource'));
  assert.deepEqual(metadata.scopes_supported, [focusScope, guideScope, writeScope, sendScope, leadScope, discussionScope]);
  const initialize = rpc('initialize');
  const anonymous = await f.request('/mcp', mcpRequest(initialize));
  assert.equal(anonymous.status, 401);
  assert.equal(anonymous.headers.get('www-authenticate'),
    `Bearer resource_metadata="${f.appOrigin}/.well-known/oauth-protected-resource", scope="lantern:focus:read"`);
  assert.equal((await f.request('/mcp', mcpRequest(initialize, bearer(await f.sign({sub:'member'}))))).status,403);
  const member = bearer(await f.sign({sub:'member',scope:focusScope}));
  assert.equal((await f.request('/mcp', mcpRequest(initialize, member))).status,200);
  assert.equal((await f.request('/api/v1/departments',{headers:member})).status,404);
  await revokeEmail(f.db.admin,'member@example.test');
  assert.equal((await f.request('/mcp', mcpRequest(rpc('tools/list'), member))).status,403);
});

test('a member connecting without a Lantern scope can choose Guide or own-focus consent', async t => {
  const f = await fixture('stage', memberSettings);
  t.after(f.close);
  await f.signIn('member');
  const { rows: [member] } = await f.db.admin.query("SELECT id FROM users WHERE google_sub='jesusfilm:member'");
  await f.db.admin.query("INSERT INTO memberships(user_id,department_id,role) VALUES ($1,$2,'member')", [member.id, departmentId]);
  const headers = bearer(await f.sign({sub:'member',scope:'openid'}));
  const challenge = async (eligible?: string) => {
    const denied = await f.request('/mcp', mcpRequest(rpc('initialize'), headers));
    assert.equal(denied.status, 403);
    const header = denied.headers.get('www-authenticate')!;
    assert.ok(header.includes('error="insufficient_scope"'));
    const advertised = /scope="([^"]+)"/.exec(header)?.[1];
    assert.equal(advertised, eligible);
    const body = await readJson<{code: string; error: string}>(denied);
    assert.equal(body.code, 'insufficient_scope');
    assert.equal(body.error, 'Request lantern:guide:read for the Guide or lantern:focus:read for your focuses.');
    if (advertised) {
      const retry = bearer(await f.sign({sub:'member',scope:advertised}));
      const response = await f.request('/mcp', mcpRequest(rpc('tools/list'), retry));
      assert.equal(response.status, 200);
      const { result } = await readJson<ToolResultList>(response);
      assert.deepEqual(result.tools.map(tool => tool.name),
        advertised === guideScope ? ['guide.get'] : ['focuses.list','focuses.get']);
    }
  };
  await challenge();
  await f.db.runtime.query('INSERT INTO guide_read_grants(account_id,granted_by) VALUES ($1,$1)', [member.id]);
  await challenge(guideScope);
  await f.db.runtime.query('INSERT INTO focus_read_grants(account_id,granted_by) VALUES ($1,$1)', [member.id]);
  await challenge();
  await f.db.runtime.query('UPDATE guide_read_grants SET revoked_at=now(),revoked_by=$1 WHERE account_id=$1', [member.id]);
  await challenge(focusScope);
  await revokeEmail(f.db.admin,'member@example.test');
  await challenge();
});

test('member focus preview hides MCP before parsing and keeps grant and owner checks independent', async t => {
  for (const ownerState of ['off', 'on']) {
    await t.test('owner-api=' + ownerState, async t => {
      const f = await fixture('stage', {
        LANTERN_FEATURES: `member-focus-mcp=preview,owner-api=${ownerState}`,
        LANTERN_PREVIEW_EMAILS: 'other@example.test',
        LANTERN_ADMIN_API_OWNER_EMAILS: 'owner@example.test',
      });
      t.after(f.close);
      for (const person of ['member', 'other', 'owner'] as const) await f.signIn(person);
      await f.db.admin.query(`INSERT INTO memberships(user_id,department_id,role)
        SELECT id,$1,'member' FROM users WHERE google_sub IN ('jesusfilm:member','jesusfilm:other')`, [departmentId]);
      await f.db.runtime.query(`INSERT INTO focus_read_grants(account_id,granted_by)
        SELECT member.id,owner.id FROM users member CROSS JOIN users owner
        WHERE member.google_sub='jesusfilm:member' AND owner.google_sub='jesusfilm:owner'`);

      const excluded = bearer(await f.sign({ sub: 'member', scope: focusScope }));
      const initialize = mcpRequest(rpc('initialize'), excluded);
      for (const body of [initialize.body, '{']) {
        const hidden = await f.request('/mcp', { ...initialize, body });
        assert.equal(hidden.status, 404);
        assert.equal((await readJson<{ error: string }>(hidden)).error, 'Not found.');
      }
      const eligible = bearer(await f.sign({ sub: 'other', scope: focusScope }));
      const ungranted = await f.request('/mcp', mcpRequest(rpc('initialize'), eligible));
      assert.equal(ungranted.status, 403);
      assert.equal((await readJson<{ code: string }>(ungranted)).code, 'focus_access_required');

      if (ownerState === 'on') {
        const owner = bearer(await f.sign({ sub: 'owner', scope: 'lantern:admin ' + focusScope }));
        const listing = await f.request('/mcp', mcpRequest(rpc('tools/list'), owner));
        assert.equal(listing.status, 200);
        const { result } = await readJson<{ result: { tools: { name: string }[] } }>(listing);
        assert.ok(result.tools.some(tool => tool.name === 'departments.list'));
        assert.ok(!result.tools.some(tool => tool.name.startsWith('focuses.')));
        const response = await f.request('/mcp', mcpRequest(rpc('tools/call', { name: 'departments.list' }), owner));
        assert.deepEqual((await readJson<ToolResult<unknown>>(response)).result.structuredContent, { departments });
      }
    });
  }
});

test('focus grants require a linked target and an owner in the feature preview', async t => {
  const f = await fixture('stage', {
    ...ownerSettings, LANTERN_FEATURES: 'owner-api=on,member-focus-mcp=preview',
    LANTERN_PREVIEW_EMAILS: 'owner@example.test,member@example.test',
  });
  t.after(f.close);
  await f.signIn('owner');
  await f.signIn('other');
  const legacy = randomUUID();
  await f.db.admin.query("INSERT INTO users(id,google_sub,email,name) VALUES($1,'legacy','legacy@example.test','Legacy')",[legacy]);
  const path = '/api/v1/agent-access/focus-read/' + legacy;
  const other = bearer(await f.sign({ sub: 'other' }));
  const excluded = await f.request(path,{method:'PUT',headers:{...other,'content-type':'application/json'},body:'{'});
  assert.equal(excluded.status,404);
  const listing = await f.request('/mcp', mcpRequest(rpc('tools/list'), other));
  const { result } = await readJson<{ result: { tools: { name: string }[] } }>(listing);
  assert.ok(result.tools.some(tool => tool.name === 'departments.list'));
  assert.ok(!result.tools.some(tool => tool.name.startsWith('agentAccess.')));
  for (const name of ['agentAccess.listFocusRead', 'agentAccess.grantFocusRead', 'agentAccess.revokeFocusRead',
    'agentAccess.listGuideRead', 'agentAccess.grantGuideRead', 'agentAccess.revokeGuideRead']) {
    const response = await f.request('/mcp', mcpRequest(rpc('tools/call', { name }), other));
    assert.deepEqual((await readJson<{ error: unknown }>(response)).error, { code: -32602, message: 'Unknown MCP tool.' });
  }
  const response = await f.request(path,{method:'PUT',headers:bearer(await f.sign())});
  assert.equal(response.status,409);
  assert.deepEqual((await readJson<{grants:unknown[]}>(await f.request('/api/v1/agent-access/focus-read',{headers:bearer(await f.sign())}))).grants,[]);
});

test('member-only MCP runs with inactive owner configuration', async t => {
  const f = await fixture('stage',{
    LANTERN_FEATURES:'owner-api=off,member-focus-mcp=on',
    LANTERN_ADMIN_API_OWNER_EMAILS:'unused', LANTERN_OWNER_REQUESTS_PER_MINUTE:'unused',
  });
  t.after(f.close);
  assert.equal((await f.request('/.well-known/oauth-protected-resource')).status,200);
});

async function grantedGuideMember(f: Awaited<ReturnType<typeof fixture>>) {
  await f.signIn('member');
  const { rows: [member] } = await f.db.admin.query("SELECT id FROM users WHERE google_sub='jesusfilm:member'");
  await f.db.admin.query("INSERT INTO memberships(user_id,department_id,role) VALUES ($1,$2,'member')", [member.id, departmentId]);
  await f.db.runtime.query('INSERT INTO guide_read_grants(account_id,granted_by) VALUES ($1,$1)', [member.id]);
  return member;
}

for (const state of ['off','preview']) {
  for (const hidden of ['member-focus-mcp', 'owner-api']) {
    const ownerState = hidden === 'owner-api' ? state : 'on';
    const memberState = hidden === 'member-focus-mcp' ? state : 'on';
    test('Guide grant administration stays hidden with ' + hidden + '=' + state, async t => {
      const f = await fixture('stage', {
        ...ownerSettings, LANTERN_FEATURES: 'owner-api=' + ownerState + ',member-focus-mcp=' + memberState,
        LANTERN_PREVIEW_EMAILS: 'member@example.test',
      });
      t.after(f.close);
      await f.signIn('owner');
      const member = await grantedGuideMember(f);
      const { rows: [owner] } = await f.db.admin.query("SELECT id FROM users WHERE google_sub='jesusfilm:owner'");
      const headers = bearer(await f.sign());
      const path = '/api/v1/agent-access/guide-read';
      const grants = async () => (await f.db.runtime.query('SELECT * FROM guide_read_grants')).rows;
      const before = await grants();
      for (const scope of ['lantern:admin', 'openid', guideScope, focusScope]) {
        const credential = bearer(await f.sign({scope, email:'member@example.test', email_verified:true}));
        for (const method of ['GET','DELETE','PUT']) {
          const url = method === 'GET' ? path : path + '/' + (method === 'DELETE' ? member.id : owner.id);
          const response = await f.request(url, { method, headers: credential });
          assert.equal(response.status, 404, method + ' with ' + scope);
          assert.equal(response.headers.get('www-authenticate'), null);
          assert.equal((await readJson<{error: string}>(response)).error, 'Not found.');
          assert.deepEqual(await grants(), before);
        }
      }
      const adminTools = await f.request('/mcp', mcpRequest(rpc('tools/list'), headers));
      assert.equal(adminTools.status, ownerState === 'on' ? 200 : ownerState === 'off' ? 403 : 404);
      assert.doesNotMatch(await adminTools.text(), /agentAccess\.|accounts\.list/);
      assert.equal((await f.request(accountListPath, { headers })).status, 404);
      if (ownerState === 'on') {
        const hiddenList = await f.request('/mcp', mcpRequest(rpc('tools/call', { name: 'accounts.list' }), headers));
        assert.deepEqual((await readJson<{ error: unknown }>(hiddenList)).error, { code: -32602, message: 'Unknown MCP tool.' });
        const account = await peopleCaller(f, headers)('accounts.find', { email: 'member@example.test' });
        assert.equal(account.id, member.id);
        assert.ok(!Object.hasOwn(account, 'agentAccess'));
        const lookup = await f.request('/api/v1/accounts?email=member%40example.test', { headers });
        assert.deepEqual(await lookup.json(), account);
      }
      if (memberState !== 'off') {
        const reader = bearer(await f.sign({sub:'member', scope:guideScope}));
        const read = await f.request('/mcp', mcpRequest(rpc('tools/call', {name:'guide.get',arguments:{}}), reader));
        assert.equal(read.status, 200);
        assert.ok((await readJson<ToolResult<GuideResult>>(read)).result.structuredContent.lanternGuide);
      }
    });
  }

  for (const ownerState of ['on','off']) {
    test('a granted member cannot discover or read the Guide outside rollout (' + state + ', owner API ' + ownerState + ')', async t => {
      const f = await fixture('stage', {
        ...ownerSettings, LANTERN_FEATURES: 'owner-api=' + ownerState + ',member-focus-mcp=' + state,
        LANTERN_PREVIEW_EMAILS: 'owner@example.test',
      });
      t.after(f.close);
      await grantedGuideMember(f);
      for (const scope of [guideScope, 'openid', focusScope + ' ' + guideScope]) {
        const headers = bearer(await f.sign({sub:'member', scope}));
        for (const request of [rpc('tools/list'), rpc('tools/call', { name: 'guide.get', arguments: {} })]) {
          const denied = await f.request('/mcp', mcpRequest(request, headers));
          // With only the owner API enabled, the endpoint requires owner consent.
          assert.equal(denied.status, state === 'off' && ownerState === 'on' ? 403 : 404);
          assert.doesNotMatch(denied.headers.get('www-authenticate') ?? '', /lantern:(guide|focus):read/);
          assert.doesNotMatch(await denied.text(), /guide\.get|lanternGuide|departmentDirection|lantern:(guide|focus):read/);
        }
      }
    });
  }
}

for (const ownerState of ['on','off']) {
  test('unresolved member identities receive no preview consent advice with owner API ' + ownerState, async t => {
    const f = await fixture('stage', {
      ...ownerSettings, LANTERN_FEATURES: 'owner-api=' + ownerState + ',member-focus-mcp=preview',
      LANTERN_PREVIEW_EMAILS: 'owner@example.test',
    });
    t.after(f.close);
    await grantedGuideMember(f);
    await f.db.admin.query(`INSERT INTO auth_identity_candidates(subject,email,verified_at)
      VALUES ('jesusfilm:competing','member@example.test',now())`);
    for (const sub of ['member', 'unknown']) {
      for (const scope of ['openid', guideScope, focusScope, focusScope + ' ' + guideScope]) {
        const headers = bearer(await f.sign({sub,scope,email:'owner@example.test',email_verified:true}));
        const denied = await f.request('/mcp', mcpRequest(rpc('tools/list'), headers));
        assert.equal(denied.status, 403);
        assert.equal(denied.headers.get('www-authenticate'), null);
        assert.equal((await readJson<{error:string}>(denied)).error,'Access denied.');
      }
    }
  });
}

test('an owner grants and revokes Guide reads independently of focus reads, with receipts', async t => {
  const f = await fixture('stage', memberSettings);
  t.after(f.close);
  await f.signIn('owner');
  await f.signIn('member');
  const { rows: [member] } = await f.db.admin.query("SELECT id FROM users WHERE google_sub='jesusfilm:member'");
  const headers = bearer(await f.sign());
  const admin = (name: string, args = {}) =>
    f.request('/mcp', mcpRequest(rpc('tools/call', { name, arguments: args }), headers));
  const path = '/api/v1/agent-access/guide-read';
  const list = async (url: string) => {
    const response = await f.request(url, { headers });
    assert.equal(response.status, 200);
    return (await readJson<{ grants: { accountId: string }[] }>(response)).grants.map(g => g.accountId);
  };
  const consent = await f.request(path, {headers: bearer(await f.sign({scope: guideScope}))});
  assert.equal(consent.status, 403);
  assert.match(consent.headers.get('www-authenticate') ?? '', /scope="lantern:admin", error="insufficient_scope"/);
  assert.deepEqual(await list(path), []);
  const id = member.id;
  const change = async (name: string, active: boolean) => {
    const { result } = await readJson<ToolResult<unknown>>(await admin(name, { id }));
    assert.deepEqual(result.structuredContent, { id, active });
    const receipt = await f.db.admin.query('SELECT action,target_id,outcome FROM owner_audit WHERE request_ref=$1', [result._meta.requestRef]);
    assert.deepEqual(receipt.rows, [{ action: name, target_id: id, outcome: 'success' }]);
  };
  await change('agentAccess.grantGuideRead', true);
  await change('agentAccess.grantGuideRead', true);
  assert.deepEqual(await list(path), [id]);
  assert.deepEqual(await list('/api/v1/agent-access/focus-read'), []);
  await change('agentAccess.grantFocusRead', true);
  await change('agentAccess.revokeGuideRead', false);
  await change('agentAccess.revokeGuideRead', false);
  assert.deepEqual(await list(path), []);
  assert.deepEqual(await list('/api/v1/agent-access/focus-read'), [id]);
  const history = await f.db.admin.query('SELECT granted_by=revoked_by AS same_actor,revoked_at>=granted_at AS revoked FROM guide_read_grants WHERE account_id=$1', [id]);
  assert.deepEqual(history.rows, [{ same_actor: true, revoked: true }]);
});

const guideScope = 'lantern:guide:read';

test('Prepare my draft reads live Guide lessons and only current direction without reading or changing my draft', async t => {
  const f = await fixture('stage', memberSettings);
  t.after(f.close);
  const Cookie = await f.signIn('member');
  const lead = await f.signIn('owner');
  const { rows: [member] } = await f.db.admin.query("SELECT id FROM users WHERE google_sub='jesusfilm:member'");
  await f.db.admin.query(`INSERT INTO memberships(user_id,department_id,role)
    SELECT id,$1,CASE WHEN id=$2 THEN 'member' ELSE 'career-lead' END FROM users`, [departmentId, member.id]);
  const admin = bearer(await f.sign());
  const guide = bearer(await f.sign({ sub: 'member', scope: guideScope }));
  const read = (args = {}) => f.request('/mcp', mcpRequest(rpc('tools/call', { name: 'guide.get', arguments: args }), guide));
  const path = '/api/v1/agent-access/guide-read/' + member.id;
  assert.equal((await read()).status, 403);
  assert.equal((await f.request(path, { method: 'PUT', headers: admin })).status, 200);
  const tools = await f.request('/mcp', mcpRequest(rpc('tools/list'), guide));
  assert.equal(tools.status, 200);
  const { result } = await readJson<ToolResultList>(tools);
  assert.deepEqual(result.tools.map(tool => [tool.name, tool.annotations.readOnlyHint]), [['guide.get', true]]);
  const data = async () => {
    const response = await read();
    assert.equal(response.status, 200);
    const { result } = await readJson<ToolResult<GuideResult>>(response);
    assert.ok(!result.isError);
    return result.structuredContent;
  };
  assert.deepEqual((await data()).departmentDirection, { mission: null, initiatives: [] });
  const save = await f.request('/api/department/direction', {
    method: 'PUT', headers: { Cookie: lead, Origin: f.appOrigin, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mission: 'Remove onboarding barriers', version: 0, initiatives: [
      { name: 'First week', description: 'Help each new member complete setup.', archived: false },
      { name: 'Obsolete', description: 'Old guidance', archived: true },
    ] }),
  });
  assert.equal(save.status, 200);
  const direction = await readJson<import('../shared/direction.js').DepartmentDirection>(
    await f.request('/api/department/direction', { headers: { Cookie } }));
  const focusId = randomUUID();
  await f.db.runtime.query(`INSERT INTO position_focuses(id,user_id,department_id,title,period_start,period_end,sections)
    VALUES ($1,$2,$3,'My private draft','2026-01-01','2026-06-30',$4)`,
  [focusId, member.id, departmentId, JSON.stringify([{ kind:'normal', objective:'My own words', goals:['A goal'] }])]);
  const request = await f.request('/api/coach/focuses/' + focusId + '/request', {
    method: 'POST', headers: { Cookie, Origin: f.appOrigin, 'Content-Type': 'application/json' }, body: '{"version":1}',
  });
  assert.equal(request.status, 200);
  const state = async () => (await f.db.admin.query(`SELECT
    (SELECT jsonb_agg(f) FROM position_focuses f) AS focuses,
    (SELECT jsonb_agg(r) FROM focus_review_requests r) AS requests,
    (SELECT jsonb_agg(n) FROM focus_review_notes n) AS notes,
    (SELECT jsonb_agg(r) FROM focus_request_reads r) AS request_reads,
    (SELECT jsonb_agg(n) FROM focus_note_reads n) AS note_reads,
    (SELECT jsonb_agg(c) FROM coach_checkpoints c) AS checkpoints`)).rows;
  const before = await state();
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now });
  const content = await data();
  t.mock.timers.reset();
  assert.deepEqual(Object.keys(content).sort(), ['departmentDirection', 'lanternGuide']);
  assert.deepEqual(content.departmentDirection, {
    mission: direction.mission,
    initiatives: [{ id: direction.initiatives[0]!.id, name: 'First week', description: 'Help each new member complete setup.' }],
  });
  assert.doesNotMatch(JSON.stringify(content), /My own words|My private draft|Obsolete/);
  assert.deepEqual(await state(), before);
  assert.equal(f.coachCalls(), 0);
  await compareGuideInBrowser(f, Cookie, content.lanternGuide, now);
});

interface ToolResultList {
  result: { tools: { name: string; annotations: { readOnlyHint: boolean } }[] };
}

type GuideResult = Awaited<ReturnType<typeof import('./member-guide.js').readMemberGuide>>;

async function compareGuideInBrowser(f: Awaited<ReturnType<typeof fixture>>, Cookie: string, guide: GuideResult['lanternGuide'], now: number) {
  const { chromium, expect } = await import('@playwright/test');
  const { createServer } = await import('vite');
  const vite = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false, ws: false } });
  const browser = await chromium.launch();
  try {
    await vite.listen();
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.clock.setFixedTime(new Date(now));
    // Serve the real workspace against the same signed-in member and restricted database.
    await page.route('**/api/**', async route => {
      const url = new URL(route.request().url());
      const response = await f.request(url.pathname + url.search, { headers: { Cookie } });
      await route.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() });
    });
    await page.goto(vite.resolvedUrls!.local[0]! + '?page=guide');
    await expect(page.locator('.start-guide')).toBeVisible();
    assert.ok(guide.startHere);
    assert.deepEqual(Object.keys(guide.startHere).sort(), ['draftVisibility', 'gettingStarted', 'initiatives', 'personalDevelopment']);
    for (const instruction of Object.values(guide.startHere))
      await expect(page.locator('.start-guide').getByText(instruction, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Objectives', exact: true }).click();
    assert.deepEqual(Object.values(guide.objectiveTypes).map(item => item.label),
      ['Contribution', 'Personal development (optional)', 'Leadership assignment (optional)']);
    for (const type of Object.values(guide.objectiveTypes)) {
      await expect(page.getByText(type.label, { exact: true })).toBeVisible();
      await expect(page.getByText(type.description, { exact: true })).toBeVisible();
    }
    for (const example of guide.objectiveTypeWorkshop.examples)
      await expect(page.getByText(example.question, { exact: true })).toBeVisible();
    for (const [topic, lessons] of [['Objectives', guide.objectives], ['SMART goals', guide.smartGoals]] as const) {
      await page.getByRole('button', { name: topic, exact: true }).click();
      const steps = page.getByLabel('Steps within ' + topic).getByRole('button');
      await expect(steps).toHaveCount(lessons.length);
      for (const [i, lesson] of lessons.entries()) {
        await steps.nth(i).click();
        await expect(page.locator('.lesson-card h2')).toHaveText(lesson.title);
        await expect(page.locator('.lesson-intro')).toHaveText(lesson.guidance);
        await expect(page.locator('.weak-example p')).toHaveText(lesson.weakExample);
        await expect(page.locator('.strong-example p')).toHaveText(lesson.strongExample);
        await expect(page.locator('.weak-example .example-reason')).toHaveText(lesson.weakReason);
        await expect(page.locator('.strong-example .example-reason')).toHaveText(lesson.strongReason);
        await expect(page.locator('.explanation p')).toHaveText(lesson.explanation);
      }
    }
    await page.getByRole('button', { name: 'Strategic initiatives', exact: true }).click();
    await expect(page.locator('.initiative-description')).toHaveText('Help each new member complete setup.');
  } finally {
    await browser.close();
    await vite.close();
  }
}

test('Guide discovery and calls require both grants and scopes independently, including for a lead who is an owner', async t => {
  const f = await fixture('stage', memberSettings);
  t.after(f.close);
  await f.signIn('owner');
  const { rows: [user] } = await f.db.admin.query("SELECT id FROM users WHERE google_sub='jesusfilm:owner'");
  await f.db.admin.query("INSERT INTO memberships(user_id,department_id,role) VALUES ($1,$2,'career-lead')", [user.id, departmentId]);
  const admin = bearer(await f.sign());
  const focus = bearer(await f.sign({ scope: focusScope }));
  const guide = bearer(await f.sign({ scope: guideScope }));
  const both = bearer(await f.sign({ scope: focusScope + ' ' + guideScope }));
  const call = (headers: typeof admin, name = 'guide.get', args = {}) =>
    f.request('/mcp', mcpRequest(rpc('tools/call', { name, arguments: args }), headers));
  const tools = async (headers: typeof admin) => {
    const response = await f.request('/mcp', mcpRequest(rpc('tools/list'), headers));
    return (await readJson<ToolResultList>(response)).result.tools.map(tool => tool.name);
  };
  const unavailable = async (response: Response) => {
    assert.deepEqual((await readJson<{error: unknown}>(response)).error, {code: -32602, message: 'Unknown MCP tool.'});
  };
  for (const [headers, code] of [[focus, 'focus_access_required'], [guide, 'guide_access_required'],
    [both, 'member_access_required']] as const) {
    const denied = await call(headers);
    assert.equal(denied.status, 403);
    assert.equal((await readJson<{code: string}>(denied)).code, code);
  }
  const path = '/api/v1/agent-access/guide-read/' + user.id;
  const grant = (name: string) => call(admin, name, {id: user.id});
  await grant('agentAccess.grantFocusRead');
  await unavailable(await call(both));
  const list = await readJson<ToolResult<{grants: unknown[]}>>(await call(admin, 'agentAccess.listGuideRead'));
  assert.deepEqual(list.result.structuredContent.grants, []);
  await grant('agentAccess.grantGuideRead');
  await unavailable(await call(admin));
  await unavailable(await call(focus));
  await unavailable(await call(guide,'focuses.list'));
  await unavailable(await call(guide,'agentAccess.grantGuideRead',{id:user.id}));
  assert.deepEqual(await tools(both), ['focuses.list', 'focuses.get', 'guide.get']);
  assert.ok((await readJson<ToolResult<GuideResult>>(await call(both))).result.structuredContent.lanternGuide);
  assert.equal((await f.request(path, {method:'DELETE',headers:admin})).status, 200);
  assert.equal((await call(guide)).status, 403);
  await unavailable(await call(both));
  assert.deepEqual(await tools(both), ['focuses.list', 'focuses.get']);
  await grant('agentAccess.grantGuideRead');
  await grant('agentAccess.revokeFocusRead');
  assert.deepEqual(await tools(both), ['guide.get']);
  await revokeEmail(f.db.admin,'owner@example.test');
  assert.equal((await call(guide)).status, 403);
});

test('Guide rejects selectors and rechecks active department, membership and suspension on every read', async t => {
  const f = await fixture('stage', { LANTERN_FEATURES: 'owner-api=off,member-focus-mcp=on' });
  t.after(f.close);
  await f.signIn('member');
  const { rows: [user] } = await f.db.admin.query("SELECT id FROM users WHERE google_sub='jesusfilm:member'");
  const next = randomUUID();
  await f.db.admin.query("INSERT INTO departments(id,name) VALUES ($1,'Second team')", [next]);
  await f.db.admin.query("INSERT INTO memberships(user_id,department_id,role) VALUES ($1,$2,'member')", [user.id, departmentId]);
  await f.db.runtime.query('INSERT INTO guide_read_grants(account_id,granted_by) VALUES ($1,$1)', [user.id]);
  await f.db.admin.query(`INSERT INTO department_direction(department_id,mission,initiatives,version)
    VALUES ($1,'First mission','[]',1), ($2,'','[{"id":"b87d309a-2011-4760-8d78-b122828f908e","name":"Second team only","description":"Internal","archived":false}]',1)`,
  [departmentId, next]);
  const headers = bearer(await f.sign({ sub: 'member', scope: guideScope }));
  const call = (args: unknown = {}) => f.request('/mcp', mcpRequest(rpc('tools/call', {
    name: 'guide.get', arguments: args,
  }), headers));
  const direction = async () => (await readJson<ToolResult<GuideResult>>(await call())).result.structuredContent.departmentDirection;
  assert.deepEqual(await direction(), { mission: 'First mission', initiatives: [] });
  for (const args of [{departmentId: next}, {userId: user.id}, {role:'career-lead'}, {focusId:randomUUID()}, null, []]) {
    const { result } = await readJson<ToolResult<{code:string}>>(await call(args));
    assert.equal(result.isError, true);
    assert.equal(result.structuredContent.code, 'invalid_input');
    assert.doesNotMatch(JSON.stringify(result), /First mission|Second team only|lanternGuide/);
  }
  await f.db.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1', [user.id]);
  assert.equal((await call()).status, 403);
  await f.db.admin.query('UPDATE memberships SET department_id=$2,deleted_at=NULL WHERE user_id=$1', [user.id,next]);
  const moved = await direction();
  assert.equal(moved.mission, null);
  assert.equal(moved.initiatives[0]?.name, 'Second team only');
  await f.db.admin.query('UPDATE departments SET deleted_at=now() WHERE id=$1', [next]);
  assert.equal((await call()).status, 403);
  await f.db.admin.query('UPDATE departments SET deleted_at=NULL WHERE id=$1', [next]);
  await f.db.admin.query('UPDATE users SET suspended_at=now() WHERE id=$1', [user.id]);
  assert.equal((await call()).status, 403);
});

const writeScope = 'lantern:focus:write';
const sendScope = 'lantern:review:request';
const leadScope = 'lantern:lead:read';
const discussionScope = 'lantern:review:discuss';
for (const [name, flag, scope, path, field, suffix] of [
  ['Draft', 'member-draft-mcp', writeScope, 'focus-write', 'focusWrite', 'FocusWrite'],
  ['Send', 'member-send-mcp', sendScope, 'review-request', 'reviewRequest', 'ReviewRequest'],
  ['Lead view', 'lead-read-mcp', leadScope, 'lead-read', 'leadRead', 'LeadRead'],
  ['Reply', 'review-discussion-mcp', discussionScope, 'review-discussion', 'reviewDiscussion', 'ReviewDiscussion'],
] as const) {
  const grant = 'agentAccess.grant' + suffix;
  const list = 'agentAccess.list' + suffix;
  const revoke = 'agentAccess.revoke' + suffix;
  const endpoint = '/api/v1/agent-access/' + path;

  test(name + ' MCP grants are opt-in, revocable and visible independently in both owner reports', async t => {
    const f = await fixture('stage', memberSettings);
    t.after(f.close);
    await f.signIn('owner');
    await f.signIn('member');
    const headers = bearer(await f.sign());
    const call = peopleCaller(f, headers);
    const find = () => call('accounts.find', { email: 'member@example.test' });
    const { id } = await find();
    await call('agentAccess.grantFocusRead', { id });
    await call('agentAccess.grantGuideRead', { id });
    const verify = async (active: boolean) => {
      const account = await find();
      assert.deepEqual(account.agentAccess, {
        focusRead: true, guideRead: true, focusWrite: false, reviewRequest: false, leadRead: false, reviewDiscussion: false, [field]: active,
      });
      const accounts = await readJson<{ accounts: PeopleView[] }>(await f.request(accountListPath, {headers}));
      assert.deepEqual(accounts.accounts.find(a => a.id === id), account);
      const result = await readJson<ToolResult<{ grants: { accountId: string }[] }>>(await f.request('/mcp',
        mcpRequest(rpc('tools/call', { name: list }), headers)));
      assert.deepEqual(result.result.structuredContent.grants.map(g => g.accountId), active ? [id] : []);
    };
    await verify(false);
    await call(grant, { id });
    await call(grant, { id });
    await verify(true);
    const response = await f.request(endpoint + '/' + id, { method: 'DELETE', headers });
    assert.equal(response.status, 200);
    await verify(false);
    const receipts = await f.db.admin.query(
      "SELECT action FROM owner_audit WHERE action LIKE $1 AND outcome='success' ORDER BY action", ['%' + suffix]);
    assert.deepEqual(receipts.rows.map(row => row.action), [grant, grant, list, list, list, revoke]);
  });

  test(name + ' MCP rollout hides registration and grant operations, retaining read administration', async t => {
    for (const state of ['off','preview']) {
      const f = await fixture('stage', { ...memberSettings, LANTERN_FEATURES: memberSettings.LANTERN_FEATURES + ',' + flag + '=' + state,
        LANTERN_PREVIEW_EMAILS:'other@example.test' });
      t.after(f.close);
      await f.signIn('owner');
      const headers = bearer(await f.sign());
      const tools = await readJson<ToolResultList>(await f.request('/mcp', mcpRequest(rpc('tools/list'), headers)));
      assert.ok(tools.result.tools.some(tool => tool.name === 'agentAccess.listFocusRead'));
      assert.ok(!tools.result.tools.some(tool => tool.name.endsWith(suffix)));
      assert.equal((await f.request(endpoint, {headers})).status,404);
      const metadata = await readJson<{ scopes_supported: string[] }>(await f.request('/.well-known/oauth-protected-resource'));
      assert.equal(metadata.scopes_supported.includes(scope), state === 'preview');
    }
  });
}

test('discussion-only consent hints require a matching granted read and a current role', async t => {
  const f = await fixture('stage', memberSettings);
  t.after(f.close);
  await f.signIn('owner');
  await f.signIn('member');
  const call = peopleCaller(f, bearer(await f.sign()));
  const { id } = await call('accounts.find', { email: 'member@example.test' });
  await f.db.admin.query("INSERT INTO memberships(user_id,department_id,role) VALUES($1,$2,'member')", [id, departmentId]);
  const headers = bearer(await f.sign({sub:'member', scope:discussionScope}));
  const challenge = async (read?: string) => {
    const denied = await f.request('/mcp', mcpRequest(rpc('initialize'), headers));
    assert.equal(denied.status, 403);
    const hint = /scope="([^"]+)"/.exec(denied.headers.get('www-authenticate')!)?.[1];
    assert.equal(hint, read ? read + ' ' + discussionScope : undefined);
    const body = await readJson<{code:string; error:string}>(denied);
    assert.equal(body.code, 'insufficient_scope');
    assert.doesNotMatch(body.error, /lantern:guide:read/);
  };
  await call('agentAccess.grantGuideRead', { id });
  await call('agentAccess.grantLeadRead', { id });
  await challenge();
  await call('agentAccess.grantReviewDiscussion', { id });
  await challenge();
  await call('agentAccess.grantFocusRead', { id });
  await challenge(focusScope);
  await f.db.admin.query("UPDATE memberships SET role='career-lead' WHERE user_id=$1", [id]);
  await challenge();
  await call('agentAccess.revokeFocusRead', { id });
  await challenge(leadScope);
  await call('agentAccess.revokeReviewDiscussion', { id });
  await challenge();
});
