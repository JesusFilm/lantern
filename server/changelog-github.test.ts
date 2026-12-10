import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import { changelogGitHub } from './changelog-github.js';

const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 })
  .privateKey.export({ type: 'pkcs8', format: 'pem' })
  .toString();
const config = { appId: '12', installationId: '34', privateKey };
const week = '2026-11-23';
const repository = 'https://api.github.com/repos/JesusFilm/video';
const searchPage = (numbers: number[]) => Response.json({
  items: numbers.map(number => ({ number, repository_url: repository })),
  total_count: numbers.length, incomplete_results: false,
});
const tokenReply = () => Response.json({ token: 'installation', expires_at: new Date(Date.now() + 3600000).toISOString() });
const pull = {
  title: 'Paired work', merged: true, merged_at: '2026-11-22T12:00:00Z', commits: 1,
  user: { login: 'alice' }, base: { ref: 'main', repo: { default_branch: 'main' } },
};

test('throttled discovery retains known matches and shares the cooldown with publication and other weeks', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  let throttled = true, calls = 0;
  const app = changelogGitHub(config, async input => {
    calls++;
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/access_tokens')) return tokenReply();
    if (path === '/search/issues') return searchPage(Array.from({ length: 20 }, (_, i) => i + 1));
    if (throttled && !path.endsWith('/1')) return new Response(null, { status: 429, headers: { 'retry-after': '30' } });
    return Response.json(pull);
  });
  let discoveryFailures = 0;
  const search = () => app.discoverPullRequests('alice', week, 'Pacific/Auckland', () => { discoveryFailures++; });
  const partial = await search();
  assert.equal(discoveryFailures, 1, 'one diagnostic for the impaired discovery operation');
  assert.equal(partial.status, 'partial');
  assert.equal(partial.links.length, 1);
  assert.ok(calls < 12, 'stop sending candidates after the in-flight batch');
  const before = calls;
  assert.deepEqual(await search(), partial);
  assert.equal((await app.discoverPullRequests('alice', '2026-11-30', 'UTC')).status, 'unavailable');
  t.mock.timers.tick(29999);
  await assert.rejects(app.pullRequest('video', '1'));
  assert.equal(calls, before);
  t.mock.timers.tick(1);
  throttled = false;
  assert.equal((await app.pullRequest('video', '1'))?.title, pull.title);
  assert.equal((await search()).links.length, 20);
});

test('publication honors primary reset and secondary cooldowns without treating ordinary 403s as throttles', async t => {
  const start = Date.parse('2026-11-23');
  t.mock.timers.enable({ apis: ['Date'], now: start });
  const responses = [
    new Response(null, { status: 403 }),
    Response.json({ message: 'rate limit exceeded' }, { status: 403, headers: {
      'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(start / 1000 + 90), 'retry-after': '15' } }),
    Response.json({ message: 'You have exceeded a secondary rate limit.' }, { status: 403 }),
    Response.json(pull),
  ];
  let calls = 0;
  const app = changelogGitHub(config, async input => String(input).endsWith('/access_tokens')
    ? tokenReply() : responses[calls++]!);
  const lookup = () => app.pullRequest('video', '1');
  await assert.rejects(lookup());
  await assert.rejects(lookup());
  t.mock.timers.tick(89999);
  await assert.rejects(lookup());
  assert.equal(calls, 2);
  t.mock.timers.tick(1);
  await assert.rejects(lookup());
  t.mock.timers.tick(59999);
  await assert.rejects(lookup());
  assert.equal(calls, 3);
  t.mock.timers.tick(1);
  assert.equal((await lookup())?.title, pull.title);
});

test('overlapping discovery and publication share a bounded number of GitHub requests', async () => {
  let active = 0, peak = 0;
  const app = changelogGitHub(config, async input => {
    if (String(input).endsWith('/access_tokens')) return tokenReply();
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, 10));
    active--;
    if (new URL(String(input)).pathname === '/search/issues') return searchPage([1, 2, 3, 4, 5]);
    return Response.json(pull);
  });
  const results = await Promise.all([
    app.discoverPullRequests('alice', week, 'Pacific/Auckland'),
    ...Array.from({ length: 8 }, (_, i) => app.pullRequest('video', String(i + 1))),
  ]);
  assert.ok(results.every(Boolean));
  assert.ok(peak <= 4, `observed ${peak} concurrent requests`);
});

test('members share weekly search, PR details and commit pages, with fresh publication verification', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const calls = { searches: 0, pulls: 0, commits: 0 };
  let title = pull.title;
  const transport: typeof fetch = async input => {
    const { pathname } = new URL(String(input));
    if (pathname.endsWith('/access_tokens')) return tokenReply();
    if (pathname === '/search/issues') { calls.searches++; return searchPage([1]); }
    if (pathname.endsWith('/commits')) {
      calls.commits++;
      return Response.json([{ author: { login: 'bob' }, committer: { login: 'casey' } }]);
    }
    calls.pulls++;
    return Response.json({ ...pull, title });
  };
  const app = changelogGitHub(config, transport);
  const search = (user: string, zone = 'Pacific/Auckland') => app.discoverPullRequests(user, week, zone);
  const results = await Promise.all(['alice', 'BOB', 'casey', 'outsider'].map(user => search(user)));
  assert.deepEqual(results.map(r => r.links.map(l => l.title)), [[title], [title], [title], []]);
  assert.deepEqual(calls, { searches: 1, pulls: 1, commits: 1 });
  assert.deepEqual(await search('bob', 'UTC'), { status: 'complete', links: [] });
  title = 'Renamed';
  assert.equal((await app.pullRequest('video', '1'))?.title, title);
  assert.equal((await search('bob')).links[0]?.title, pull.title);
  assert.deepEqual(calls, { searches: 1, pulls: 2, commits: 1 });
  const other = changelogGitHub({ ...config, installationId: '35' }, transport);
  assert.equal((await other.discoverPullRequests('bob', week, 'Pacific/Auckland')).links[0]?.title, title);
  t.mock.timers.tick(5 * 60000);
  assert.equal((await search('bob')).links[0]?.title, title);
  assert.deepEqual(calls, { searches: 3, pulls: 4, commits: 3 });
});

test('a missing PR can be corrected, while a missing installation is unavailable', async () => {
  const app = changelogGitHub(config, async url => String(url).endsWith('/access_tokens')
    ? Response.json({ token: 'installation', expires_at: new Date(Date.now() + 3600000).toISOString() })
    : new Response(null, { status: 404 }));
  assert.equal(await app.pullRequest('video', '99'), null);
  const missingInstallation = changelogGitHub(config, async () => new Response(null, { status: 404 }));
  await assert.rejects(missingInstallation.pullRequest('video', '99'));
});

test('the hosted app verifies merges and discovers authored and commit-contributed default-branch work', async () => {
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    assert.equal(url.origin, 'https://api.github.com');
    assert.equal(init?.redirect, 'error');
    if (url.pathname === '/app/installations/34/access_tokens') {
      assert.deepEqual(JSON.parse(String(init?.body)), {
        permissions: { pull_requests: 'read', metadata: 'read', issues: 'read' },
      });
      return Response.json({
        token: 'installation',
        expires_at: new Date(Date.now() + 3600000).toISOString(),
      });
    }
    assert.equal(
      new Headers(init?.headers).get('authorization'),
      'Bearer installation',
    );
    if (url.pathname === '/search/issues') {
      assert.match(
        url.searchParams.get('q')!,
        /org:JesusFilm.*merged:2026-11-22\.\.2026-11-30/,
      );
      const items = [1, 2, 3, 4, 5, 6, 7].map((number) => ({
        repository_url: 'https://api.github.com/repos/JesusFilm/video',
        number,
      }));
      return Response.json({
        items,
        total_count: items.length,
        incomplete_results: false,
      });
    }
    if (url.pathname.endsWith('/commits'))
      return Response.json([
        {
          author: { login: url.pathname.includes('/7/') ? 'member' : 'peer' },
          committer: {
            login: url.pathname.includes('/2/') ? 'MEMBER' : 'peer',
          },
        },
      ]);
    const number = Number(url.pathname.split('/').pop());
    if (number === 6) return new Response(null, { status: 403 });
    return Response.json({
      title: 'Change ' + number,
      merged: true,
      merged_at: number === 4 ? '2026-11-29T12:00:00Z' : '2026-11-22T12:00:00Z',
      user: { login: [1, 3, 4].includes(number) ? 'member' : 'peer' },
      commits: 1,
      base: {
        ref: number === 3 ? 'release' : 'main',
        repo: { default_branch: 'main' },
      },
    });
  };
  const app = changelogGitHub(config, transport);
  assert.deepEqual(await app.pullRequest('video', '4'), {
    title: 'Change 4',
    merged: true,
    base: 'main',
    defaultBranch: 'main',
  });
  assert.deepEqual(
    await app.discoverPullRequests('member', '2026-11-23', 'Pacific/Auckland'),
    {
      status: 'partial',
      links: [1, 2, 7].map((n) => ({
        title: 'Change ' + n,
        url: 'https://github.com/JesusFilm/video/pull/' + n,
      })),
    },
  );
});

test('retry renews a rejected installation token and reports a complete empty week', async () => {
  let issued = 0;
  const reader = changelogGitHub(config, async (url, init) => {
    if (String(url).endsWith('/access_tokens')) {
      issued++;
      return Response.json({ token: 'token-' + issued, expires_at: new Date(Date.now() + 3600000).toISOString() });
    }
    if (new Headers(init?.headers).get('authorization') === 'Bearer token-1')
      return new Response(null, { status: 401 });
    return Response.json({ items: [], total_count: 0, incomplete_results: false });
  });
  const search = () => reader.discoverPullRequests('member', '2026-11-23', 'UTC');
  assert.deepEqual(await search(), { status: 'unavailable', links: [] });
  assert.deepEqual(await search(), { status: 'complete', links: [] });
});

test('draft context uses the discovered repository and reports unavailable linked issues', async () => {
  const app = changelogGitHub(config, async input => {
    const path = new URL(String(input)).pathname;
    if(path.endsWith('/access_tokens')) return tokenReply();
    if(path.endsWith('/pulls/1')) return Response.json({body:'Refs #12 and #13',base:{repo:{description:'Video library',private:false}}});
    if(path.endsWith('/issues/12')) return Response.json({title:'Caption search',body:'Find a translation'});
    return new Response(null,{status:403});
  });
  const details = await app.pullContext('https://github.com/JesusFilm/video/pull/1');
  assert.equal(details.project,'Video library');
  assert.deepEqual(details.issues,['Caption search\nFind a translation']);
  assert.equal(details.partial,true);
});

test('private repository drafting includes PR, project and linked issue context', async () => {
  const app = changelogGitHub(config, async input => {
    const path = new URL(String(input)).pathname;
    if(path.endsWith('/access_tokens')) return tokenReply();
    if(path.endsWith('/pulls/1')) return Response.json({body:'Order notes by recency. Refs #12',base:{repo:{private:true,description:'Office dashboard'}}});
    if(path.endsWith('/issues/12')) return Response.json({title:'Show recent updates first',body:'Help teammates find current work.'});
    throw Error('Unexpected request');
  });
  assert.deepEqual(await app.pullContext('https://github.com/JesusFilm/video/pull/1'),
    {body:'Order notes by recency. Refs #12',project:'Office dashboard',issues:['Show recent updates first\nHelp teammates find current work.'],partial:false});
});


test('installations awaiting Issues permission still retrieve private PR descriptions', async () => {
  let tokens = 0;
  const app = changelogGitHub(config, async (input, init) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/access_tokens')) {
      tokens++;
      const {permissions} = JSON.parse(String(init?.body));
      if (permissions.issues) return new Response(null, {status:422});
      return tokenReply();
    }
    if (path.endsWith('/pulls/1')) return Response.json({body:'Improved notes. Refs #12',base:{repo:{private:true,description:'Office dashboard'}}});
    return new Response(null, {status:403});
  });
  const result = await app.pullContext('https://github.com/JesusFilm/video/pull/1');
  assert.equal(tokens, 2);
  assert.equal(result.body, 'Improved notes. Refs #12');
  assert.equal(result.partial, true);
});
