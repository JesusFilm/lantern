import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveRuntime } from './runtime.js';
const hosted = { NODE_ENV: 'production', DATABASE_URL: 'postgresql://unused', APP_ORIGIN: 'https://stage.example.test', AUTH_CLIENT_ID: 'test' };
test('hosting-only startup is explicit, credential-free and confined to stage', () => {
  const staging = { ...hosted, LANTERN_ENV: 'stage', LANTERN_HOSTING_ONLY: '1', AUTH_CLIENT_ID: '' };
  assert.equal(resolveRuntime(staging).hostingOnly, true);
  for (const patch of [{LANTERN_ENV:'production'}, {LANTERN_ENV:undefined}, {LANTERN_ENV:'local'}, {LANTERN_HOSTING_ONLY:'yes'}, {LANTERN_HOSTING_ONLY:'0'}, {AUTH_CLIENT_ID:'configured'}, {LOCAL_ACCESS:'1'}]) {
    assert.throws(() => resolveRuntime({...staging,...patch}));
  }
});
test('environment identity defaults restrictively and validates hosted configuration before connecting', () => {
  assert.equal(resolveRuntime(hosted).loggingEnvironment, 'production');
  assert.equal(resolveRuntime({DATABASE_URL:'unused'}).loggingEnvironment, 'local');
  assert.equal(resolveRuntime(hosted).environment, 'production');
  assert.equal(resolveRuntime({ ...hosted, LANTERN_ENV: 'stage' }).environment, 'stage');
  for (const patch of [{ LANTERN_ENV: 'staging' }, { LANTERN_ENV: 'stage', NODE_ENV: 'development' }, { LOCAL_ACCESS: '1' }, { APP_ORIGIN: 'http://localhost:4391' }, { AUTH_CLIENT_ID: '' }, { PORT: 'abc' }]) {
    assert.throws(() => resolveRuntime({ ...hosted, ...patch }));
  }
  assert.equal(resolveRuntime({ DATABASE_URL: 'postgresql://unused', LANTERN_ENV: 'local', LOCAL_ACCESS: '1' }).localAccess, true);
});

test('feature settings are checked at startup, before connecting', () => {
  assert.deepEqual(resolveRuntime({ ...hosted, LANTERN_FEATURES: 'retired-feature=on' }).features.unknown, ['retired-feature']);
  assert.throws(() => resolveRuntime({ ...hosted, LANTERN_FEATURES: 'retired-feature=maybe' }));
  assert.throws(() => resolveRuntime({ ...hosted, LANTERN_PREVIEW_EMAILS: 'not-an-email' }));
});

test('a coach set to preview or on needs its providers; shown by default it is simply unavailable without them', () => {
  const providers = { AI_GATEWAY_CHAT_API_KEY: 'primary', OPENROUTER_API_KEY: 'fallback', AI_GATEWAY_CHAT_BASE_URL: 'https://gateway.example.com' };
  assert.throws(() => resolveRuntime({ ...hosted, LANTERN_FEATURES: 'coach=on' }), /coach/);
  assert.throws(() => resolveRuntime({ ...hosted, LANTERN_FEATURES: ' coach=preview ', LANTERN_PREVIEW_EMAILS: 'owner@example.test' }), /coach/);
  assert.ok(resolveRuntime({ ...hosted, ...providers, LANTERN_FEATURES: 'coach=on' }).coach);
  assert.equal(resolveRuntime({ ...hosted, LANTERN_ENV: 'stage' }).coach, undefined);
  assert.equal(resolveRuntime({ ...hosted, LANTERN_FEATURES: 'coach=off' }).coach, undefined);
  // The retired COACH_ENABLED switch neither enables nor disables anything.
  assert.equal(resolveRuntime({ ...hosted, COACH_ENABLED: '1' }).coach, undefined);
  assert.ok(resolveRuntime({ ...hosted, ...providers, COACH_ENABLED: '0' }).coach);
});

test('application deployment never runs the privileged migration command', async () => {
  const { readFile } = await import('node:fs/promises');
  const config = JSON.parse(await readFile('railway.json','utf8'));
  assert.equal(config.deploy.preDeployCommand, undefined);
});

test('feature operations owner is optional, normalized and validated', () => {
  assert.equal(resolveRuntime(hosted).flagOwnerEmail, undefined);
  assert.equal(resolveRuntime({ ...hosted, LANTERN_FLAG_OWNER_EMAIL: ' Owner@Example.test ' }).flagOwnerEmail, 'owner@example.test');
  assert.equal(resolveRuntime({ ...hosted, LANTERN_FLAG_OWNER_EMAIL: ' First.Last+flags@Example.test ' }).flagOwnerEmail, 'first.last+flags@example.test');
  for (const value of ['not-an-email', 'one@example.test,two@example.test', 'alice,bob@example.test', 'alice;bob@example.test', '.alice@example.test', 'alice..bob@example.test', '  ']) {
    assert.throws(() => resolveRuntime({ ...hosted, LANTERN_FLAG_OWNER_EMAIL: value }));
  }
});

test('hosted changelog credentials must be complete and parseable', async () => {
  const { generateKeyPairSync } = await import('node:crypto');
  const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
  const settings = { CHANGELOG_GITHUB_APP_ID: '12', CHANGELOG_GITHUB_INSTALLATION_ID: '34', CHANGELOG_GITHUB_PRIVATE_KEY: key };
  assert.throws(() => resolveRuntime({ ...hosted, CHANGELOG_GITHUB_APP_ID: '12' }), /changelog/i);
  assert.throws(() => resolveRuntime({ ...hosted, ...settings, CHANGELOG_GITHUB_PRIVATE_KEY: 'invalid' }), /changelog/i);
  assert.equal(resolveRuntime(hosted).changelogApp, undefined);
  assert.equal(resolveRuntime({ ...hosted, ...settings }).changelogApp?.installationId, '34');
});

test('owner API requires an explicit environment and opt-in and stays hidden in hosting-only stage', () => {
  const stage = { ...hosted, LANTERN_ENV: 'stage' };
  const settings = { LANTERN_FEATURES: 'owner-api=on', LANTERN_ADMIN_API_OWNER_EMAILS: ' Owner@Example.test, second@example.test ' };
  assert.equal(resolveRuntime(stage).features.states.get('owner-api'), 'off');
  assert.deepEqual(resolveRuntime(stage).ownerApi?.ownerEmails, new Set());
  assert.equal(resolveRuntime({ ...hosted, ...settings }).ownerApi, undefined);
  assert.equal(resolveRuntime({ ...stage, ...settings, LANTERN_HOSTING_ONLY: '1', AUTH_CLIENT_ID: '' }).ownerApi, undefined);
  assert.deepEqual(resolveRuntime({ ...stage, ...settings }).ownerApi, {
    environment: 'staging', ownerEmails: new Set(['owner@example.test', 'second@example.test']),
  });
  assert.equal(resolveRuntime({ ...settings, LANTERN_ENV: 'local', DATABASE_URL: 'postgresql://unused' }).ownerApi?.environment, 'local');
  for (const invalid of ['*@example.test', 'owner@example.test,,second@example.test']) {
    assert.throws(() => resolveRuntime({ ...stage, ...settings, LANTERN_ADMIN_API_OWNER_EMAILS: invalid }), /LANTERN_ADMIN_API_OWNER_EMAILS/);
    assert.deepEqual(resolveRuntime({ ...stage, LANTERN_ADMIN_API_OWNER_EMAILS: invalid }).ownerApi?.ownerEmails, new Set());
  }
});

test('Slack runtime credentials are complete, private and require a dedicated HTTPS digest gateway',()=>{
 assert.equal(resolveRuntime(hosted).slack,undefined);
 const settings={SLACK_BOT_TOKEN:'xoxb-fixture',SLACK_WORKSPACE_ID:'TWORK',SLACK_APP_ID:'AWORK',SLACK_SIGNING_SECRET:'a'.repeat(32),SLACK_DIGEST_BASE_URL:'https://gateway.example.test',SLACK_DIGEST_API_KEY:'digest-fixture',SLACK_DIGEST_MODEL:'coding'};
 assert.equal(resolveRuntime({...hosted,...settings}).slack?.workspaceId,'TWORK');
 for(const patch of [{SLACK_BOT_TOKEN:''},{SLACK_WORKSPACE_ID:'other'},{SLACK_SIGNING_SECRET:'bad'},{SLACK_DIGEST_BASE_URL:'http://gateway.example.test'},{SLACK_DIGEST_BASE_URL:'https://user:password@gateway.example.test'},{SLACK_DIGEST_API_KEY:''}]) {
  assert.throws(()=>resolveRuntime({...hosted,...settings,...patch}),/Slack configuration/i);
 }
 assert.throws(()=>resolveRuntime({...hosted,SLACK_BOT_TOKEN:'xoxb-fixture'}),/Slack configuration/i);
});
