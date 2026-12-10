import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { migrate } from './schema.js';
import { coachingFixture } from './coach-test-support.js';

const path = '/api/changelog';
const week = '2026-11-23';
test('members share a product catalogue within their active department', async (t) => {
  const f = await coachingFixture();
  t.after(() => f.close());
  const saved = await f.request('member', path + '/products', 'POST', {
    name: 'Lantern',
  });
  assert.equal(saved.status, 201);
  const product = await saved.json();
  const read = (role: string) =>
    f.request(role, path + '?week=' + week).then((r) => r.json());
  assert.deepEqual((await read('peer')).products, [product]);
  assert.deepEqual((await read('outsider')).products, []);
});

const url = 'https://github.com/JesusFilm/lantern/pull/17';
const input = {
  week,
  title: 'A clearer weekly plan',
  changed: 'Show the goal in context.',
  benefit: 'Members can find the next step.',
  links: [url],
};
test('only verified work can be published or edited, and the department retains its history', async (t) => {
  const f = await coachingFixture(undefined, undefined, {
    pullRequest: async (_repo: string, number: string) => {
      if (number === '99') throw new Error('unavailable');
      return {
        title: 'Show goal details',
        merged: number !== '18',
        base: number === '19' ? 'release' : 'main',
        defaultBranch: 'main',
      };
    },
  });
  t.after(() => f.close());
  const product = await (
    await f.request('member', path + '/products', 'POST', { name: 'Lantern' })
  ).json();
  const body = { ...input, productId: product.id };
  const save = (role: string, changes: object = {}, id?: string) =>
    f.request(
      role,
      path + '/entries' + (id ? '/' + id : ''),
      id ? 'PUT' : 'POST',
      { ...body, ...(id ? { revision: 1 } : { publicationKey: randomUUID() }), ...changes },
    );
  const read = async (role: string, query = '') =>
    (await (await f.request(role, path + '?week=' + week + query)).json())
      .entries;
  for (const changes of [
    { publicationKey: undefined },
    { publicationKey: 'invalid' },
    { benefit: ' ' },
    { changeType: 'Release' },
    { week: '2026-11-24' },
    { week: '0000-01-03' },
    { productId: '' },
    { authorId: f.ids.peer },
    { links: [] },
    { links: [url.replace('JesusFilm', 'another')] },
    { links: [url, url.replace('17', '18')] },
    { links: [url.replace('17', '19')] },
  ])
    assert.equal((await save('member', changes)).status, 400);
  assert.equal(
    (await save('member', { links: [url.replace('17', '99')] })).status,
    503,
  );
  assert.deepEqual(await read('member'), []);
  assert.equal((await save('outsider')).status, 400);
  const result = await save('member', {
    changeType: 'Fix',
    links: [url, url.replace('17', '20')],
  });
  assert.equal(result.status, 201);
  const { id } = await result.json();
  const [published] = await read('member', '&view=mine');
  assert.equal(published.product, 'Lantern');
  assert.equal(published.changeType, 'Fix');
  assert.equal(published.changed, input.changed);
  assert.equal(published.benefit, input.benefit);
  assert.deepEqual(
    published.links.map((pr: { url: string }) => pr.url),
    [url, url.replace('17', '20')],
  );
  assert.equal((await save('peer', {}, id)).status, 404);
  assert.equal((await save('outsider', {}, id)).status, 404);
  assert.equal((await save('member', { title: 'Revised' }, id)).status, 200);
  assert.equal(
    (await save('member', { links: [url.replace('17', '99')], revision: published.revision + 1 }, id)).status,
    503,
  );
  assert.deepEqual(await read('peer', '&view=mine'), []);
  assert.deepEqual(await read('outsider'), []);
  await f.admin.query(
    'UPDATE memberships SET deleted_at=now() WHERE user_id=$1',
    [f.ids.member],
  );
  assert.equal((await f.request('member', path + '?week=' + week)).status, 403);
  const [entry] = await read('peer');
  assert.equal(entry.title, 'Revised');
  assert.equal(entry.author, 'member');
  assert.deepEqual(entry.links, [{ title: 'Show goal details', url }]);
});

test('hidden routes return 404 and a missing hosted verifier prevents publication', async (t) => {
  const { resolveFeatureConfig } = await import('./features.js');
  const flags = resolveFeatureConfig({}, 'local'),
    states = new Map(flags.states);
  const f = await coachingFixture(undefined, { ...flags, states });
  t.after(() => f.close());
  const product = await (
    await f.request('member', path + '/products', 'POST', { name: 'Video' })
  ).json();
  const draft = { ...input, publicationKey: randomUUID(), productId: product.id };
  assert.equal(
    (await f.request('member', path + '/entries', 'POST', draft)).status,
    503,
  );
  assert.deepEqual(
    (await (await f.request('member', path + '?week=' + week)).json()).entries,
    [],
  );
  states.set('changelog', 'off');
  for (const [suffix, method, body] of [
    ['?week=' + week, 'GET', undefined],
    ['/products', 'POST', { name: 'Hidden' }],
    ['/pull-requests?week=' + week, 'GET', undefined],
    ['/entries', 'POST', draft],
    ['/drafts', 'POST', {week,timeZone:'UTC'}],
    ['/batches', 'POST', {entries:[draft]}],
    ['/entries/' + product.id, 'PUT', draft],
  ] as const)
    assert.equal(
      (await f.request('member', path + suffix, method, body)).status,
      404,
    );
});

test('ending membership while GitHub is verifying prevents the pending publication', async (t) => {
  let signalStarted!: () => void, resume!: () => void;
  const started = new Promise<void>(resolve => { signalStarted=resolve; });
  const waiting = new Promise<void>(resolve => { resume=resolve; });
  const f = await coachingFixture(undefined, undefined, {
    pullRequest: async () => {
      signalStarted();
      await waiting;
      return {
        title: 'Verified change',
        merged: true,
        defaultBranch: 'main',
        base: 'main',
      };
    },
  });
  t.after(() => f.close());
  const product = await (
    await f.request('peer', path + '/products', 'POST', { name: 'Lantern' })
  ).json();
  const pending = f.request('member', path + '/entries', 'POST', {
    ...input,
    publicationKey: randomUUID(),
    productId: product.id,
  });
  await started;
  try {
    await f.admin.query(
      'UPDATE memberships SET deleted_at=now() WHERE user_id=$1',
      [f.ids.member],
    );
  } finally {
    resume();
  }
  assert.equal((await pending).status, 403);
  assert.deepEqual(
    (await (await f.request('peer', path + '?week=' + week)).json()).entries,
    [],
  );
});

const verified = { title: 'Verified change', merged: true, base: 'main', defaultBranch: 'main' };

test('overlapping publications share one result within an author and department', { timeout: 15000 }, async (t) => {
  let release!: () => void;
  const bothVerifying = new Promise<void>((resolve) => { release = resolve; });
  let calls = 0;
  const f = await coachingFixture(undefined, undefined, {
    pullRequest: async () => {
      if (++calls === 2) release();
      await bothVerifying;
      return verified;
    },
  });
  t.after(() => f.close());
  const products = async (role: string) =>
    (await (await f.request(role, path + '/products', 'POST', { name: 'Lantern' })).json()).id;
  const body = { ...input, productId: await products('member'), publicationKey: randomUUID() };
  const publish = (role: string, changes = {}) =>
    f.request(role, path + '/entries', 'POST', { ...body, ...changes });
  const [a, b] = await Promise.all([publish('member'), publish('member')]);
  assert.equal(a.status, 201);
  assert.equal(b.status, 201);
  const original = await a.json();
  assert.deepEqual(await b.json(), original);
  assert.equal((await publish('member', { title: 'Changed draft' })).status, 409);
  for (const response of [
    await publish('member', { publicationKey: randomUUID() }),
    await publish('peer'),
    await publish('outsider', { productId: await products('outsider') }),
  ]) {
    assert.equal(response.status, 201);
    assert.notEqual((await response.json()).id, original.id);
  }
  const entries = async (role: string) =>
    (await (await f.request(role, path + '?week=' + week)).json()).entries;
  assert.equal((await entries('peer')).length, 3);
  assert.equal((await entries('outsider')).length, 1);
});

test('edits require the revision the author read and preserve the winning edit', { timeout: 15000 }, async (t) => {
  let signalVerification!: () => void;
  let finishVerification!: () => void;
  const verifying = new Promise<void>((resolve) => { signalVerification = resolve; });
  const resume = new Promise<void>((resolve) => { finishVerification = resolve; });
  const f = await coachingFixture(undefined, undefined, {
    pullRequest: async (_repo, number) => {
      if (number === '18') {
        signalVerification();
        await resume;
      }
      return verified;
    },
  });
  t.after(() => f.close());
  const product = await (await f.request('member', path + '/products', 'POST', { name: 'Lantern' })).json();
  const body = { ...input, productId: product.id };
  const published = await f.request('member', path + '/entries', 'POST', { ...body, publicationKey: randomUUID() });
  assert.equal(published.status, 201);
  const { id } = await published.json();
  const read = async () => (await (await f.request('member', path + '?week=' + week)).json()).entries[0];
  const first = await read();
  const second = await read();
  const edit = (changes: object) => f.request('member', path + '/entries/' + id, 'PUT', { ...body, ...changes });
  const pending = edit({ benefit: 'Stale draft', links: [url.replace('17', '18')], revision: second.revision });
  await verifying;
  try {
    assert.equal((await edit({ title: 'New title', revision: first.revision })).status, 200);
  } finally {
    finishVerification();
  }
  assert.equal((await pending).status, 409);
  const saved = await read();
  assert.equal(saved.title, 'New title');
  assert.equal(saved.benefit, input.benefit);
  assert.equal(saved.revision, first.revision + 1);
  for (const revision of [undefined, '1', 0, 1.5])
    assert.equal((await edit({ revision })).status, 400);
});

test('schema 20 preserves existing publications and lets their authors edit from revision one', async (t) => {
  const f = await coachingFixture(undefined, undefined, { pullRequest: async () => verified });
  t.after(() => f.close());
  await f.migration.query(`
    ALTER TABLE changelog_entries DROP COLUMN publication_key, DROP COLUMN publication_hash, DROP COLUMN revision;
    DELETE FROM schema_migrations WHERE version=20;
  `);
  const product = await (await f.request('member', path + '/products', 'POST', { name: 'Lantern' })).json();
  const legacyInsert = async (title: string) => {
    const id = randomUUID();
    await f.runtime.query(
      `INSERT INTO changelog_entries(id,department_id,author_id,week,product_id,title,changed,benefit,links)
       SELECT $1,department_id,user_id,$3,$4,$5,$6,$7,$8 FROM memberships WHERE user_id=$2`,
      [id, f.ids.member, week, product.id, title, input.changed, input.benefit, JSON.stringify([{ url, title: verified.title }])],
    );
    return id;
  };
  const oldId = await legacyInsert('Before migration');
  await migrate(f.migration, f.roles);
  await legacyInsert('While replacing the old app');
  const entries = async () => (await (await f.request('peer', path + '?week=' + week)).json()).entries;
  const before = await entries();
  assert.equal(before.length, 2);
  assert.ok(before.every((entry: {revision: number}) => entry.revision === 1));
  const saved = await f.request('member', path + '/entries/' + oldId, 'PUT', {
    ...input, productId: product.id, revision: 1, title: 'Edited after migration',
  });
  assert.equal(saved.status, 200);
  const edited = (await entries()).find((entry: {id: string}) => entry.id === oldId);
  assert.equal(edited.title, 'Edited after migration');
  assert.equal(edited.revision, 2);
});

test('PR discovery uses the session member preference and active membership', async t => {
  const events: string[] = [];
  let outage: 'unavailable' | 'throw' | undefined;
  const f = await coachingFixture(undefined, undefined, {
    logging: {async emit(name, operation) { events.push(name + ' ' + operation); }},
    discoverPullRequests: async (username, selectedWeek) => {
      if (outage === 'throw') throw new Error('private upstream detail');
      if (outage) return {status:outage, links:[]};
      assert.equal(username, 'lantern-member');
      assert.equal(selectedWeek, week);
      return { status: 'partial', links: [{ title: 'Improve captions', url }] };
    },
  });
  t.after(() => f.close());
  const endpoint = path + '/pull-requests?week=' + week;
  assert.equal((await f.request('anonymous', endpoint)).status, 401);
  assert.deepEqual(await (await f.request('member', endpoint)).json(), { status: 'missing-username', links: [] });
  await f.admin.query('UPDATE users SET github_username=$2 WHERE id=$1', [f.ids.member, 'lantern-member']);
  assert.deepEqual(await (await f.request('member', endpoint)).json(), { status: 'partial', links: [{ title: 'Improve captions', url }] });
  assert.deepEqual(events, []);
  for (outage of ['unavailable', 'throw'] as const) {
    assert.deepEqual(await (await f.request('member', endpoint)).json(), {status:'unavailable', links:[]});
  }
  assert.deepEqual(events, Array(2).fill('server.exception changelog.discover'));
  assert.equal((await f.request('member', endpoint + '&username=someone')).status, 400);
  await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1', [f.ids.member]);
  assert.equal((await f.request('member', endpoint)).status, 403);
});

test('goal links preserve the linked revision and respect current privacy for every viewer', async t => {
  const f = await coachingFixture(undefined, undefined, { pullRequest: async () => verified });
  t.after(() => f.close());
  const plans = '/api/weeks/' + week + '/plans';
  const goals = ['team', 'private', 'lead'].map(visibility => ({
    text: visibility + ' goal', description: visibility + ' details', visibility, completed: true, links: [],
  }));
  const record = await (await f.request('member', plans, 'POST', { version: 0, goals })).json();
  const original = record.plans[0].goals as import('../shared/weekly.js').WeeklyGoal[];
  const goalIds = original.map(g => g.id);
  const { id: productId } = await (await f.request('member', path + '/products', 'POST', { name: 'Video' })).json();
  const body = { ...input, productId, goalIds };
  const publish = (actor: string, changes = {}) => f.request(actor, path + '/entries', 'POST', { ...body, ...changes, publicationKey: randomUUID() });
  assert.equal((await publish('peer')).status, 400);
  assert.equal((await publish('member', { week: '2026-11-30' })).status, 400);
  const result = await publish('member');
  assert.equal(result.status, 201);
  const { id } = await result.json();
  const entries = async (actor: string) => (await (await f.request(actor, path + '?week=' + week)).json()).entries;
  const links = async (actor: string) => (await entries(actor))[0].goals;
  const expected = original.map(g => ({ id:g.id, text:g.text, description:g.description, restricted:g.visibility !== 'team' }));
  assert.deepEqual(await links('member'), expected);
  for (const actor of ['lead', 'peer']) assert.deepEqual(await links(actor), expected.slice(0, 1));
  assert.deepEqual(await entries('outsider'), []);
  assert.deepEqual(await (await f.request('member', '/api/weeks/' + week)).json(), record);
  const revised = original.map(g => ({ ...g, visibility: g.visibility === 'team' ? 'private' : 'team' }));
  assert.equal((await f.request('member', plans, 'POST', { version: 1, goals: revised })).status, 201);
  const edit = (revision: number, ids: string[]) => f.request('member', path + '/entries/' + id, 'PUT', { ...body, revision, goalIds: ids });
  assert.equal((await edit(1, goalIds)).status, 200);
  for (const actor of ['lead', 'peer']) assert.deepEqual(await links(actor), []);
  assert.deepEqual(await links('member'), expected.map(g => ({ ...g, restricted: true })));
  // Removed goals keep their last recorded visibility in historical entries.
  assert.equal((await f.request('member', plans, 'POST', { version: 2, goals: [revised[1]] })).status, 201);
  assert.deepEqual(await links('member'), expected.map(g => ({ ...g, restricted: true })));
  assert.deepEqual(await links('lead'), []);
  assert.deepEqual(await links('peer'), []);
  assert.equal((await edit(2, [])).status, 200);
  assert.deepEqual(await links('member'), []);
});

test('reviewed batches roll back together and can be corrected and replayed', async t => {
  const f = await coachingFixture(undefined, undefined, {
    pullRequest: async () => ({title: 'Verified work', merged: true, base: 'main', defaultBranch: 'main'}),
  });
  t.after(() => f.close());
  const {id: productId} = await (await f.request('member', path+'/products', 'POST', {name:'Lantern'})).json();
  const first = {...input, productId, publicationKey: randomUUID()};
  const second = {...first, title: 'Another change', publicationKey: randomUUID()};
  const publish = (entries: object[]) => f.request('member', path+'/batches', 'POST', {entries});
  const entries = async () => (await (await f.request('peer', path+'?week='+week)).json()).entries;
  assert.equal((await publish([first,{...first, publicationKey:first.publicationKey.toUpperCase()}])).status,400);
  assert.equal((await publish([first, {...second, goalIds:[randomUUID()]}])).status, 400);
  assert.deepEqual(await entries(), []);
  assert.equal((await publish([first, second])).status, 201);
  assert.equal((await publish([first, second])).status, 201);
  assert.equal((await entries()).length, 2);
});

test('Qwen reassesses only omitted PRs and retains drafts when reassessment fails', async t => {
  const overlooked = {title:'Another team change', url:url.replace('17','18')};
  const contexts: string[] = [];
  const f = await coachingFixture(undefined, undefined, {
    discoverPullRequests: async () => ({status:'complete',links:[{url,title:'First change'},overlooked]}),
    writeChangelog: async context => {
      contexts.push(context);
      if (contexts.length > 1) throw Error('offline');
      return {entries:[{title:'First change',changed:'Updated weekly plans.',benefit:'Simpler planning.',links:[url]}]};
    },
  });
  t.after(() => f.close());
  await f.request('member','/api/integrations/github/profile','PATCH',{username:'member'});
  await f.request('member','/api/weeks/'+week+'/plans','POST',{version:0, goals:[{text:'Never send this goal',visibility:'private',links:[]}]});
  const response = await f.request('member',path+'/drafts','POST',{week,timeZone:'UTC'});
  assert.equal(response.status,200);
  const events = (await response.text()).trim().split('\n').map(s => JSON.parse(s));
  const result = events.at(-1);
  assert.equal(result.entries[0].title,'First change');
  assert.deepEqual(result.unassigned,[overlooked]);
  assert.equal(result.reassessmentFailed,true);
  assert.equal(contexts.length,2);
  assert.ok(!contexts.join('').includes('Never send this goal'));
  assert.ok(!contexts[1]!.includes('"'+url+'"'));
});

test('empty discovery skips the model and model errors leave the feed empty', async t => {
  const errors:string[]=[];
  let links: typeof input.links = [], calls=0;
  const f=await coachingFixture(undefined,undefined,{
    logging:{async emit(event){errors.push(event);}},
    discoverPullRequests:async()=>({status:'complete',links:links.map(url=>({title:'A change',url}))}),
    writeChangelog:async()=>{calls++;throw Error('offline');},
  });
  t.after(()=>f.close());
  const run=async()=>{
    const response=await f.request('member',path+'/drafts','POST',{week,timeZone:'UTC'});
    return (await response.text()).trim().split('\n').map(line=>JSON.parse(line));
  };
  assert.equal((await f.request('member',path+'/drafts','POST',{week,timeZone:'invalid'})).status,400);
  assert.equal((await run()).at(-1).status,'missing-username');
  await f.request('member','/api/integrations/github/profile','PATCH',{username:'member'});
  const empty=await run();
  assert.equal(empty.at(-1).status,'complete');
  assert.deepEqual(empty.at(-1).entries,[]);
  assert.equal(calls,0);
  links=[url];
  const failed=await run();
  assert.deepEqual(failed.map(event=>event.stage),['discovery','context','writing','result']);
  assert.equal(failed.at(-1).writingFailed,true);
  assert.deepEqual(errors,['server.exception']);
  assert.equal(failed.at(-1).unassigned[0].url,url);
  assert.equal(calls,1);
  assert.deepEqual((await (await f.request('member',path+'?week='+week)).json()).entries,[]);
});

test('reassessment updates the summary and type when a new capability joins a generated group', async t => {
  const links = ['Correct captions', 'Repair downloads', 'Search captions'].map((title, index) =>
    ({url:url.replace('/17','/'+(11+index)), title}));
  const entries = links.map(link=>({title:link.title,changed:'Change',benefit:'Benefit',changeType:'Fix',links:[link.url]}));
  const combined = { title:'Find and read captions', changed:'Corrected captions and added caption search.',
    benefit:'Viewers can find the scene they need.', changeType:'Feature' };
  const f=await coachingFixture(undefined,undefined,{
    discoverPullRequests:async()=>({status:'complete',links}),
    pullContext:async()=>({body:'',project:'Lantern',issues:[],partial:false}),
    writeChangelog:async raw=>{
      const {groups} = JSON.parse(raw);
      if (!groups.length) return {entries:entries.slice(0,2)};
      assert.deepEqual(groups[0], {index:0,title:'Correct captions',changed:'Change',benefit:'Benefit',changeType:'Fix'});
      return {entries:[{...combined,links:[links[2]!.url],groupIndex:0}]};
    },
  });
  t.after(()=>f.close());
  await f.request('member','/api/integrations/github/profile','PATCH',{username:'member'});
  const res=await f.request('member',path+'/drafts','POST',{week,timeZone:'UTC'});
  const result=JSON.parse((await res.text()).trim().split('\n').at(-1)!);
  assert.deepEqual(result.entries.map((entry:{links:string[]})=>entry.links),[[links[0]!.url,links[2]!.url],[links[1]!.url]]);
  const { title, changed, benefit, changeType } = result.entries[0];
  assert.deepEqual({title, changed, benefit, changeType}, combined);
  assert.deepEqual(result.unassigned,[]);
});

test('retry can attach supporting work to an edited group using only discovered titles as group context', async t => {
  const first={title:'Add caption search',url}, second={title:'Index captions for search',url:url.replace('17','18')};
  const f=await coachingFixture(undefined,undefined,{
    discoverPullRequests:async()=>({status:'complete',links:[first,second]}),
    pullContext:async()=>({project:'Library',body:'',issues:[],partial:false}),
    writeChangelog:async raw=>{
      assert.deepEqual(JSON.parse(raw).groups,[{index:0,titles:[first.title]}]);
      assert.ok(!raw.includes('private goal'));
      return {entries:[{title:'Caption search',changed:'Search captions.',benefit:'Find translations.',groupIndex:0,links:[second.url]}]};
    },
  });
  t.after(()=>f.close());
  await f.request('member','/api/integrations/github/profile','PATCH',{username:'caption-editor'});
  const response=await f.request('member',path+'/drafts','POST',{week,timeZone:'UTC',reviewed:[[url,'private goal']]});
  const result=JSON.parse((await response.text()).trim().split('\n').at(-1)!);
  assert.deepEqual(result.entries,[]);
  assert.deepEqual(result.attached,[[second.url]]);
  assert.deepEqual(result.unassigned,[]);
});

test('regenerating hints cannot fetch undiscovered PRs and require a URL list', async t => {
  const contexts: string[] = [];
  const unknown = url.replace('/17', '/999');
  const f = await coachingFixture(undefined, undefined, {
    discoverPullRequests: async () => ({status:'complete',links:[{title:'Caption search',url}]}),
    pullContext: async link => { contexts.push(link); return {project:'Library',body:'',issues:[],partial:false}; },
    writeChangelog: async () => ({entries:[{title:'Caption search',changed:'Search captions.',benefit:'Find translations.',links:[url]}]}),
  });
  t.after(() => f.close());
  await f.request('member','/api/integrations/github/profile','PATCH',{username:'caption-editor'});
  for (const regenerating of [null, url, [42], {}]) {
    assert.equal((await f.request('member',path+'/drafts','POST',{week,timeZone:'UTC',regenerating})).status,400);
  }
  assert.deepEqual(contexts,[]);
  const response = await f.request('member',path+'/drafts','POST',{week,timeZone:'UTC',regenerating:[url,unknown]});
  assert.equal(response.status,200);
  const result = JSON.parse((await response.text()).trim().split('\n').at(-1)!);
  assert.deepEqual(contexts,[url]);
  assert.deepEqual(result.entries[0].links,[url]);
  assert.deepEqual((await (await f.request('member',path+'?week='+week)).json()).entries,[]);
});
