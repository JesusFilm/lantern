import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { createServer } from 'vite';
import { coachingFixture } from './coach-test-support.js';
import { resolveFeatureConfig } from './features.js';

test('member prepares an entry, retries verification and reads the published entry after reload', async (t) => {
  let available = false;
  let searches = 0, searchAvailable = false;
  const pickedURL = 'https://github.com/JesusFilm/library/pull/11';
  const flags = resolveFeatureConfig({}, 'local'),
    states = new Map(flags.states);
  const f = await coachingFixture(
    undefined,
    { ...flags, states },
    {
      discoverPullRequests: async () => {
        searches++;
        if (!searchAvailable) throw new Error('GitHub offline');
        return { status: 'partial', links: [{ title: 'Update captions', url: pickedURL }] };
      },
      pullRequest: async (_repository, number) => {
        if (!available) throw Error('unavailable');
        if (number === '99') return null;
        return {
          title: number === '11' ? 'Update captions' : 'Improve captions',
          merged: true,
          base: 'main',
          defaultBranch: 'main',
        };
      },
    },
  );
  t.after(() => f.close());
  const vite = await createServer({
    server: { middlewareMode: true, hmr: false },
    appType: 'spa',
  });
  t.after(() => vite.close());
  f.app.use(vite.middlewares);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const context = await browser.newContext();
  await context.addCookies([
    { name: 'lantern-session', value: 'member', url: f.origin },
  ]);
  await f.request('member', '/api/integrations/github/profile', 'PATCH', { username: 'caption-editor' });
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  await page.goto(f.origin);
  await page.getByRole('link', { name: 'Changelog', exact: true }).click();
  await expect(page.getByText('No entries for this week.')).toBeVisible();
  assert.equal(searches, 0);
  await page.getByRole('button', {name:'Draft with AI'}).click();
  await expect(page.getByText('PR discovery is unavailable.')).toBeVisible();
  await page.getByRole('button', {name:'Discard all'}).click();
  const selectedWeek = (await page.getByText(/^Week of /).innerText()).slice(8);
  const goal = 'Prepare captions for review';
  const description = 'Review the captions with the translation team before Friday. '.repeat(100).trim();
  const guideUrl = 'https://example.org/caption-guide';
  const plansPath = '/api/weeks/' + selectedWeek + '/plans';
  const initialPlan = await f.request('member', plansPath, 'POST', {
    version: 0, goals: [{ text: goal, description: description + '\n\n[Caption guide](' + guideUrl + ')', visibility: 'private', links: [] }],
  });
  assert.equal(initialPlan.status, 201);
  const [savedGoal] = (await initialPlan.json()).plans[0].goals;
  await page.getByRole('button', { name: 'Write an entry' }).click();
  const choice = page.getByRole('checkbox', { name: goal });
  await choice.check();
  await page.getByLabel('Week starting').fill('2020-01-06');
  await expect(choice).toHaveCount(0);
  await page.getByLabel('Week starting').fill(selectedWeek);
  await expect(choice).not.toBeChecked();
  await choice.check();
  await expect(page.getByText(/PR search is unavailable/)).toBeVisible();
  await page.getByLabel('Pull request links').fill('https://github.com/JesusFilm/library/pull/12');
  searchAvailable = true;
  await page.getByRole('button', { name: 'Retry PR search' }).click();
  await expect(page.getByText(/Some pull requests could not be checked/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Update captions' })).toHaveAttribute('href', pickedURL);
  await page.getByRole('button', { name: 'Add Update captions' }).click();
  await expect(page.getByLabel('Pull request links')).toHaveValue('https://github.com/JesusFilm/library/pull/12\n' + pickedURL);
  await page.getByRole('button', { name: 'Add product' }).click();
  await page.getByLabel('Product name').fill('Film library');
  await page.getByRole('dialog').getByRole('button', { name: 'Add' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByLabel('Title', { exact: true }).fill('Clearer captions');
  await page.getByLabel('What changed').fill('Larger caption text');
  await page.getByLabel('Why it helps').fill('Easier reading');
  const publish = page.getByRole('button', { name: 'Publish' });
  await publish.click();
  await expect(page.getByRole('alert')).toContainText(
    'verification is unavailable',
  );
  await expect(page.getByLabel('Title', { exact: true })).toHaveValue(
    'Clearer captions',
  );
  const week = await page.getByLabel('Week starting').inputValue();
  available = true;
  const links = page.getByLabel('Pull request links');
  const originalLinks = await links.inputValue();
  await links.fill(originalLinks + '\nhttps://github.com/JesusFilm/library/pull/99');
  await publish.click();
  await expect(page.getByRole('alert')).toContainText(/check the link/i);
  await links.fill(originalLinks);
  await f.migration.query(
    'ALTER TABLE changelog_entries ADD CONSTRAINT simulate_save_failure CHECK(false)',
  );
  await publish.click();
  await expect(page.getByRole('alert')).toContainText(
    'temporarily unavailable',
  );
  await expect(page.getByLabel('Why it helps')).toHaveValue('Easier reading');
  const saved = await f.request('peer', '/api/changelog?week=' + week);
  assert.deepEqual((await saved.json()).entries, []);
  await f.migration.query(
    'ALTER TABLE changelog_entries DROP CONSTRAINT simulate_save_failure',
  );
  const entriesPath = '**/api/changelog/entries';
  await page.route(entriesPath, async (route) => {
    const committed = await route.fetch();
    assert.equal(committed.status(), 201);
    await route.abort('failed');
  }, { times: 1 });
  await publish.click();
  await expect(page.getByRole('alert')).toBeVisible();
  available = false;
  await publish.click();
  await expect(page.getByRole('heading', { name: 'Changelog' })).toBeVisible();
  assert.equal((await (await f.request('peer', '/api/changelog?week=' + week)).json()).entries.length, 1);
  await expect(
    page.getByRole('link', { name: 'Improve captions' }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByRole('link', { name: 'Update captions' })).toBeVisible();
  await expect(
    page.getByRole('heading', { name: 'Clearer captions' }),
  ).toBeVisible();
  const snippet = page.getByRole('button', { name: new RegExp(goal) });
  await page.setViewportSize({ width:320, height:568 });
  await snippet.focus();
  await snippet.press('Enter');
  const panel = page.getByRole('dialog', { name: 'Linked weekly goal' });
  await expect(panel.getByText(description)).toBeVisible();
  await expect(panel.getByRole('link', { name: 'Caption guide' })).toHaveAttribute('href', guideUrl);
  await expect(panel.getByText('Only you can see this goal link.')).toBeVisible();
  await page.keyboard.press('End');
  await expect.poll(() => panel.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(snippet).toBeFocused();
  await page.setViewportSize({ width:1280, height:720 });
  await page.getByRole('button', { name: 'Previous week' }).click();
  await expect(
    page.getByRole('heading', { name: 'Clearer captions' }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Next week' }).click();
  const newGoal = 'Check caption timing';
  assert.equal((await f.request('member', plansPath, 'POST', {
    version: 1, goals: [{ ...savedGoal, text: 'Revised caption goal' }, { text: newGoal, links: [] }],
  })).status, 201);
  await page.getByRole('button', { name: 'Edit entry' }).click();
  await expect(page.getByRole('checkbox', { name: newGoal })).toBeVisible();
  await expect(choice).toBeChecked();
  await expect(page.getByLabel('Why it helps')).toHaveValue('Easier reading');
  available = true;
  const other = await context.newPage();
  await other.goto(page.url());
  await other.getByRole('button', { name: 'Edit entry' }).click();
  await other.getByRole('checkbox', { name: goal }).uncheck();
  await other.getByLabel('Title', { exact: true }).fill('Revised captions');
  await other.getByRole('button', { name: 'Save changes' }).click();
  await expect(other.getByRole('heading', { name: 'Revised captions' })).toBeVisible();
  await page.getByLabel('Why it helps').fill('Benefit from the second tab');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('alert')).toContainText('newer version');
  await expect(page.getByLabel('Why it helps')).toHaveValue('Benefit from the second tab');
  await other.reload();
  await expect(other.getByRole('heading', { name: 'Revised captions' })).toBeVisible();
  await expect(other.getByRole('button', { name: new RegExp(goal) })).toHaveCount(0);
  await expect(other.getByText('Easier reading', { exact: true })).toBeVisible();
  available = false;
  await context.addCookies([
    { name: 'lantern-session', value: 'peer', url: f.origin },
  ]);
  await page.reload();
  await expect(
    page.getByRole('link', { name: 'Improve captions' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Edit entry' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Mine', exact: true }).click();
  await expect(page.getByText('No entries for this week.')).toBeVisible();
  states.set('changelog', 'off');
  await page.goto(f.origin + '/?page=changelog');
  await expect(page.getByRole('link', { name: 'My week' })).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Changelog', exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Write an entry' }),
  ).toHaveCount(0);
});

test('member saves a username, reviews grouped drafts and publishes linked goals together', async t => {
  const links = [11,12,13].map(n=>({url:'https://github.com/JesusFilm/library/pull/'+n,title:'Caption change '+n}));
  const browserErrors: string[] = [];
  let searches=0, writes=0, verificationAvailable=false;
  const f = await coachingFixture(undefined,undefined,{
    logging:{async emit(name, operation){ if (name === 'browser.exception') browserErrors.push(operation); }},
    discoverPullRequests:async username => {
      searches++;
      if (searches===2) return {status:'unavailable',links:[]};
      return {status:writes?'complete':'partial',links:username==='caption-editor'?(writes?links:links.slice(0,2)):[]};
    },
    pullContext:async()=>({body:'Caption work',project:'Library',issues:[],partial:false}),
    writeChangelog:async()=>{writes++; if(writes===2) throw Error('Model unavailable'); return {entries:writes===1?[{title:'Clear captions',changed:'Improved contrast.',benefit:'Easier reading.',changeType:'Fix',links:links.slice(0,2).map(p=>p.url)}]:[
      {title:'Search translations',changed:'Added search.',benefit:'Find a language.',links:[links[2]!.url]}]};},
    pullRequest:async(_repo,number)=>{
      if(number==='13' && !verificationAvailable) throw Error('Unavailable');
      return {title:'Caption change '+number,merged:true,base:'main',defaultBranch:'main'};
    },
  });
  t.after(()=>f.close());
  await f.request('member','/api/changelog/products','POST',{name:'Library'});
  const vite=await createServer({server:{middlewareMode:true,hmr:false},appType:'spa'});
  t.after(()=>vite.close()); f.app.use(vite.middlewares);
  const browser=await chromium.launch(); t.after(()=>browser.close());
  const page=await browser.newPage(); page.setDefaultTimeout(5000);
  await page.context().addCookies([{name:'lantern-session',value:'member',url:f.origin}]);
  await page.goto(f.origin+'/?page=changelog');
  const week=(await page.getByText(/^Week of /).innerText()).slice(8);
  await f.request('member','/api/weeks/'+week+'/plans','POST',{version:0,goals:[{text:'My caption goal',visibility:'private',links:[]}]});
  await page.getByRole('button',{name:'Draft with AI'}).click();
  await page.getByLabel('GitHub username').fill('caption-editor');
  await page.getByRole('button',{name:'Save and continue'}).click();
  const first=page.getByRole('group',{name:'Clear captions',exact:true});
  await first.getByLabel('Product',{exact:true}).selectOption({label:'Library'});
  await first.getByRole('checkbox',{name:'My caption goal'}).check();
  const benefit = first.getByLabel('Why it helps');
  await benefit.fill('Edited benefit for reviewers.');
  await expect(first.getByRole('link')).toHaveCount(2);
  await expect(page.getByRole('status')).toContainText('could not be retrieved');
  await page.route('**/api/changelog/drafts', route => route.fulfill({contentType:'application/x-ndjson',body:'bad\n'}), {times:1});
  await page.getByRole('button',{name:'Retry drafting'}).click();
  await expect.poll(() => browserErrors.length).toBe(1);
  await page.getByRole('button',{name:'Retry drafting'}).click();
  await expect(page.getByRole('status').filter({hasText:'PR discovery is unavailable'})).toBeVisible();
  await expect(benefit).toHaveValue('Edited benefit for reviewers.');
  await expect(first.getByRole('checkbox',{name:'My caption goal'})).toBeChecked();
  await page.getByRole('button',{name:'Retry drafting'}).click();
  await expect(page.getByRole('alert')).toContainText('Drafting could not finish');
  await expect(page.getByRole('link',{name:'Caption change 13'})).toBeVisible();
  await page.context().route('https://github.com/JesusFilm/library/pull/*', route =>
    route.fulfill({contentType:'text/html',body:'Pull request details'}));
  for (const pr of [links[0]!, links[2]!]) {
    const [tab] = await Promise.all([
      page.waitForEvent('popup'),
      page.getByRole('link',{name:pr.title,exact:true}).click(),
    ]);
    await expect(tab).toHaveURL(pr.url);
    await tab.close();
    await expect(benefit).toHaveValue('Edited benefit for reviewers.');
    await expect(first.getByRole('checkbox',{name:'My caption goal'})).toBeChecked();
  }
  await expect(first.getByRole('checkbox',{name:'My caption goal'})).toBeChecked();
  await page.getByRole('button',{name:'Retry drafting'}).click();
  await page.getByRole('group',{name:'Search translations',exact:true}).getByLabel('Product',{exact:true}).selectOption({label:'Library'});
  await expect(benefit).toHaveValue('Edited benefit for reviewers.');
  await expect(first.getByRole('checkbox',{name:'My caption goal'})).toBeChecked();
  await page.getByRole('button',{name:'Publish all'}).click();
  await expect(page.getByRole('alert')).toContainText('verification is unavailable');
  assert.deepEqual((await (await f.request('member','/api/changelog?week='+week)).json()).entries,[]);
  await expect(first.getByRole('checkbox',{name:'My caption goal'})).toBeChecked();
  verificationAvailable=true;
  await page.getByRole('button',{name:'Publish all'}).click();
  await expect(page.getByRole('heading',{name:'Clear captions'})).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading',{name:'Search translations'})).toBeVisible();
  await expect(page.getByRole('button',{name:/My caption goal/})).toBeVisible();
  assert.equal(writes,3);
});


for (const regroup of [false, true, 'attach'] as const) test('retry regenerates incomplete drafts, preserves edits and retains drafts on failure (regroup=' + regroup + ')', async t => {
  const links = [21,22,23].map(n => ({url:'https://github.com/JesusFilm/library/pull/'+n,title:'Change '+n}));
  let phase = 0;
  const f = await coachingFixture(undefined, undefined, {
    discoverPullRequests: async () => ({status:'complete',links}),
    pullContext: async url => ({body:'Supported benefit',project:'Library',issues:[],partial:phase===0 && url===links[1]!.url}),
    writeChangelog: async raw => {
      const {pulls} = JSON.parse(raw);
      if (phase===1) throw Error('Unavailable');
      if (phase===2 && regroup === 'attach') return {entries:pulls.map((pr: {url:string}) => ({title:'Draft '+pr.url.split('/').at(-1),changed:'Updated change',benefit:'Supported benefit',groupIndex:2,links:[pr.url]}))};
      if (phase===2 && regroup === true) return {entries:[{title:'Draft 21',changed:'Updated change',benefit:'Supported benefit',links:pulls.map((pr: {url:string}) => pr.url)}]};
      return {entries:pulls.map((pr: {url:string}, i:number) => ({title:'Draft '+pr.url.split('/').at(-1),changed:phase?'Updated change':'Initial change',benefit:phase?'Supported benefit':i===0?'':'Initial benefit',links:[pr.url]}))};
    },
    pullRequest:async()=>({title:'Change',merged:true,base:'main',defaultBranch:'main'}),
  });
  t.after(()=>f.close());
  await f.request('member','/api/integrations/github/profile','PATCH',{username:'editor'});
  await f.request('member','/api/changelog/products','POST',{name:'Library'});
  const vite=await createServer({server:{middlewareMode:true,hmr:false},appType:'spa'});
  t.after(()=>vite.close()); f.app.use(vite.middlewares);
  const browser=await chromium.launch(); t.after(()=>browser.close());
  const page=await browser.newPage(); page.setDefaultTimeout(5000);
  await page.context().addCookies([{name:'lantern-session',value:'member',url:f.origin}]);
  await page.goto(f.origin+'/?page=changelog');
  const week=(await page.getByText(/^Week of /).innerText()).slice(8);
  await f.request('member','/api/weeks/'+week+'/plans','POST',{version:0,goals:[{text:'Keep my goal',visibility:'private',links:[]},{text:'Keep second goal',visibility:'private',links:[]}]});
  await page.getByRole('button',{name:'Draft with AI'}).click();
  const first=page.getByRole('group',{name:'Draft 21',exact:true});
  const second=page.getByRole('group',{name:'Draft 22',exact:true});
  const complete=page.getByRole('group',{name:'Draft 23',exact:true});
  await first.getByLabel('What changed').fill('My edited change');
  await first.getByLabel('Product',{exact:true}).selectOption({label:'Library'});
  await first.getByRole('checkbox',{name:'Keep my goal'}).check();
  await second.getByRole('checkbox',{name:'Keep second goal'}).check();
  phase=1;
  await page.getByRole('button',{name:'Retry drafting'}).click();
  await expect(page.getByRole('alert')).toContainText('Drafting could not finish');
  await expect(first.getByLabel('What changed')).toHaveValue('My edited change');
  await expect(first.getByLabel('Why it helps')).toHaveValue('');
  phase=2;
  await page.setViewportSize({width:390,height:844});
  await page.getByRole('button',{name:'Retry drafting'}).click();
  await expect(first.getByLabel('Why it helps')).toHaveValue('Supported benefit');
  await expect(first.getByLabel('What changed')).toHaveValue('My edited change');
  await expect(first.getByLabel('Product',{exact:true})).toHaveValue((await (await f.request('member','/api/changelog?week='+week)).json()).products[0].id);
  await expect(first.getByRole('checkbox',{name:'Keep my goal'})).toBeChecked();
  if (regroup === true) {
    await expect(second).toHaveCount(0);
    await expect(first.getByRole('checkbox',{name:'Keep second goal'})).toBeChecked();
  } else {
    await expect(second.getByLabel('What changed')).toHaveValue('Updated change');
    await expect(second.getByRole('checkbox',{name:'Keep second goal'})).toBeChecked();
  }
  await expect(complete.getByLabel('What changed')).toHaveValue('Initial change');
  await expect(complete.getByLabel('Pull request links')).toHaveValue(links[2]!.url);
  for (const link of links) await expect(page.getByRole('link', {name:link.title, exact:true})).toHaveCount(1);
  await expect(page.getByRole('button', {name:'Retry drafting'})).toHaveCount(0);
  await expect(page.locator('fieldset.read-section')).toHaveCount(regroup === true?2:3);
  await expect(page.getByText('Some pull requests or supporting context could not be retrieved.')).toHaveCount(0);
});
