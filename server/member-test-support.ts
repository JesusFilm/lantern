import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import type { PositionFocus } from '../shared/focus.js';
import { departmentId, fixture, mcpRequest, rpc } from './mcp-test-support.js';

export interface RpcResult<T> {
  result: { isError?: boolean; structuredContent: T };
}
export const read = 'lantern:focus:read';
export const write = 'lantern:focus:write';
export const author = read + ' ' + write;
export const period = { title: 'First thoughts', start: '2030-01-01', end: '2030-12-31' };

export async function draftFixture(
  t: TestContext,
  features = '',
  logging?: import('./logging.js').ApplicationLogging,
) {
  const f = await fixture(
    'stage',
    {
      LANTERN_FEATURES: 'owner-api=on,member-focus-mcp=on' + features,
      LANTERN_ADMIN_API_OWNER_EMAILS: 'owner@example.test',
      LANTERN_PREVIEW_EMAILS: 'owner@example.test',
    },
    false,
    logging,
  );
  t.after(f.close);
  async function connection(sub: string, scope: string) {
    const Authorization = 'Bearer ' + (await f.sign({ sub, scope }));
    const request = (method: string, params?: object) =>
      f.request('/mcp', mcpRequest(rpc(method, params), { Authorization }));
    const call = (name: string, args: object = {}) => request('tools/call', { name, arguments: args });
    return {
      call,
      async tools() {
        const body = (await (await request('tools/list')).json()) as {
          result: { tools: { name: string; description: string; annotations: { readOnlyHint: boolean } }[] };
        };
        return body.result.tools;
      },
      async run<T = PositionFocus>(name: string, args: object = {}): Promise<T> {
        const response = await call(name, args);
        const body = (await response.json()) as RpcResult<T>;
        assert.ok(response.ok && body.result && !body.result.isError, JSON.stringify(body));
        return body.result.structuredContent;
      },
      async error(name: string, args: object, code: string) {
        const body = (await (await call(name, args)).json()) as RpcResult<{ code: string }>;
        assert.equal(body.result?.isError, true, JSON.stringify(body));
        assert.equal(body.result.structuredContent.code, code);
      },
    };
  }
  const leadCookie = await f.signIn('owner');
  const cookie = await f.signIn('member');
  const admin = await connection('owner', 'lantern:admin');
  const account = (email: string) => admin.run<{ id: string }>('accounts.find', { email });
  const member = await account('member@example.test');
  const lead = await account('owner@example.test');
  await f.db.admin.query(
    "INSERT INTO memberships(user_id,department_id,role) VALUES($1,$3,'member'),($2,$3,'career-lead')",
    [member.id, lead.id, departmentId],
  );
  const grant = (capability: string, id = member.id) => admin.run('agentAccess.' + capability, { id });
  await grant('grantFocusRead');
  const client = await connection('member', author);
  const browser = (path: string, body: object, method = 'POST', Cookie = cookie) =>
    f.request(path, {
      method,
      headers: { Cookie, Origin: f.appOrigin, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  return { ...f, admin, member, lead, client, connection, grant, browser, cookie, leadCookie };
}

export async function workspacePage(
  t: TestContext,
  f: Awaited<ReturnType<typeof draftFixture>>,
  cookie: string,
  query: string,
) {
  const { chromium, expect } = await import('@playwright/test');
  const { createServer } = await import('vite');
  const vite = await createServer({ server: { host: '127.0.0.1', port: 0, hmr: false, ws: false } });
  t.after(() => vite.close());
  await vite.listen();
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(20000);
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const response = await f.request(url.pathname + url.search, {
      method: request.method(),
      headers: { Cookie: cookie, Origin: f.appOrigin, 'Content-Type': 'application/json' },
      body: request.postData() ?? undefined,
    });
    await route.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() });
  });
  await page.goto(vite.resolvedUrls!.local[0]! + query);
  return { page, expect };
}
