import assert from 'node:assert/strict';
import {test} from 'node:test';
import {chromium,expect} from '@playwright/test';
import {createServer} from 'vite';
import {coachingFixture,draft} from './coach-test-support.js';

test('member links a weekly goal to a confirmed SMART goal and reviews a suggested progress change before saving',async t=>{
 const f=await coachingFixture();t.after(()=>f.close());
 const focus=await(await f.request('member','/api/focuses','POST',draft)).json();
 await f.request('member','/api/coach/focuses/'+focus.id+'/request','POST',{version:focus.version});
 await f.request('lead','/api/coach/focuses/'+focus.id+'/confirm','POST',{version:focus.version});
 const vite=await createServer({server:{middlewareMode:true,hmr:false},appType:'spa'});t.after(()=>vite.close());f.app.use(vite.middlewares);
 const browser=await chromium.launch();t.after(()=>browser.close());const context=await browser.newContext();
 await context.addCookies([{name:'lantern-session',value:'member',url:f.origin}]);const page=await context.newPage();page.setDefaultTimeout(5000);
 await page.goto(f.origin+'/?page=week&week=2026-11-23');await page.getByRole('tab', { name: 'Goals', exact: true }).click();await page.getByRole('textbox',{name:'Weekly goal 1',exact:true}).fill('Run smoke tests');
 await page.getByRole('button',{name:'Visibility for goal 1: Team',exact:true}).click();
 await page.getByRole('menuitemradio',{name:'Me and my career lead',exact:true}).click();
 await page.getByRole('button',{name:'Actions for goal 1',exact:true}).click();await page.getByRole('menuitem',{name:'Add link',exact:true}).click();
 await page.getByRole('button',{name:new RegExp(draft.title)}).click();await page.getByLabel('Link to',{exact:true}).selectOption('goal:0:0');
 await page.getByRole('dialog').getByRole('button',{name:'Add link',exact:true}).click();
 await expect.poll(async()=>(await(await f.request('member','/api/weeks/2026-11-23')).json()).plans.at(-1)?.goals[0]?.links[0]?.target?.goal).toBe(0);
 const saved=await(await f.request('member','/api/weeks/2026-11-23')).json();
 await f.request('member','/api/weeks/2026-11-23/updates','POST',{date:'2026-11-23',body:'Finished',planVersion:saved.plans.at(-1).version,goalStatuses:[{goalId:saved.plans.at(-1).goals[0].id,status:'done'}]});
 await page.goto(f.origin+'/?focus='+focus.id);
 const linkedWork=page.getByRole('region',{name:'Linked weekly work'});
 await expect(linkedWork).toContainText('Run smoke tests');
 // The panel should have the same breathing room and readable heading as nearby cards.
 const layout=await linkedWork.evaluate(element=>{const panel=element.getBoundingClientRect(),heading=element.querySelector('h2')!;return {inset:heading.getBoundingClientRect().left-panel.left,headingSize:parseFloat(heading.ownerDocument.defaultView!.getComputedStyle(heading).fontSize)};});
 assert.ok(layout.inset>=16,`Panel heading needs an inner inset; got ${layout.inset}px`);
 assert.ok(layout.headingSize>=18,`Panel heading needs a section-sized font; got ${layout.headingSize}px`);
 await page.setViewportSize({width:320,height:700});
 await expect(linkedWork.getByRole('button',{name:'Review suggested progress'})).toBeVisible();
 assert.ok(await linkedWork.evaluate(element=>element.scrollWidth<=element.clientWidth),'Linked work should fit a narrow screen');
 await page.setViewportSize({width:1280,height:720});
 const progress=async()=>await(await f.request('member','/api/focuses/'+focus.id+'/progress')).json();
 assert.deepEqual((await progress()).statuses,[]);
 await page.getByRole('button',{name:'Review suggested progress',exact:true}).click();
 await expect(page.getByLabel('Status',{exact:true})).toHaveValue('achieved');assert.deepEqual((await progress()).statuses,[]);
 await page.getByRole('button',{name:'Cancel',exact:true}).click();assert.deepEqual((await progress()).statuses,[]);
 await page.getByRole('button',{name:'Review suggested progress',exact:true}).click();await page.getByRole('button',{name:'Save progress',exact:true}).click();
 await expect.poll(async()=>(await progress()).statuses[0]?.status).toBe('achieved');
 await page.reload();await expect(page.getByRole('region',{name:'Linked weekly work'})).toContainText('Run smoke tests');
 await page.goto(f.origin+'/?page=week&week=2026-11-23');await page.getByRole('tab', { name: 'Goals', exact: true }).click();
 await expect(page.getByRole('button',{name:'Visibility for goal 1: Me and my career lead',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Edit work link 1 for goal 1',exact:true}).click();await expect(page.getByLabel('Link to',{exact:true})).toHaveValue('goal:0:0');
});

test('lead sees whole-focus draft backlinks in department and review views only while weekly focus links are enabled',async t=>{
 const {resolveFeatureConfig}=await import('./features.js');const config=resolveFeatureConfig({},'local'),states=new Map(config.states);
 const f=await coachingFixture(undefined,{...config,states});t.after(()=>f.close());
 const focus=await(await f.request('member','/api/focuses','POST',{...draft,goalDateChanges:[{section:0,goal:0,targetDate:null}]})).json();
 await f.request('member','/api/coach/focuses/'+focus.id+'/request','POST',{version:focus.version});
 await f.request('member','/api/weeks/2026-11-23/plans','POST',{version:0,goals:[{text:'Draft weekly support',links:[{kind:'focus',focusId:focus.id}]}]});
 const vite=await createServer({server:{middlewareMode:true,hmr:false},appType:'spa'});t.after(()=>vite.close());f.app.use(vite.middlewares);
 const browser=await chromium.launch();t.after(()=>browser.close());const context=await browser.newContext();await context.addCookies([{name:'lantern-session',value:'lead',url:f.origin}]);const page=await context.newPage();page.setDefaultTimeout(5000);
 await page.goto(f.origin+'/?page=department&member='+f.ids.member+'&memberFocus='+focus.id);await expect(page.getByRole('region',{name:'Linked weekly work'})).toContainText('Draft weekly support');
 await page.goto(f.origin+'/?page=reviews');await page.getByRole('button',{name:'Review focus',exact:true}).click();await expect(page.getByRole('region',{name:'Linked weekly work'})).toContainText('Draft weekly support');
 states.set('weekly-focus-links','off');await page.reload();await expect(page.getByRole('heading',{name:draft.title,exact:true})).toBeVisible();await expect(page.getByRole('region',{name:'Linked weekly work'})).toHaveCount(0);
 assert.equal((await f.request('lead','/api/focuses/'+focus.id+'/weekly-work')).status,404);
 await page.goto(f.origin+'/?page=department&member='+f.ids.member+'&memberFocus='+focus.id);await expect(page.getByRole('heading',{name:draft.title,exact:true})).toBeVisible();await expect(page.getByRole('region',{name:'Linked weekly work'})).toHaveCount(0);
});

test("an emptied draft keeps its discussion and whole-focus links; an empty weekly panel disappears after retry", async t => {
  const f = await coachingFixture();
  t.after(() => f.close());
  const created = await f.request("member", "/api/focuses", "POST", draft);
  assert.equal(created.status, 201);
  const focus = await created.json();
  const review = "/api/coach/focuses/" + focus.id;
  assert.equal((await f.request("member", review + "/request", "POST", { version: focus.version, note: "Review the onboarding plan" })).status, 200);
  const vite = await createServer({ server: { middlewareMode: true, hmr: false, ws: false }, appType: "spa" });
  t.after(() => vite.close());
  f.app.use(vite.middlewares);
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  await page.context().addCookies([{ name: "lantern-session", value: "member", url: f.origin }]);
  await page.route("**/weekly-work", route => route.fulfill({ status: 503, json: { error: "Could not load linked work." } }));
  await page.goto(f.origin + "/?focus=" + focus.id);
  const panel = page.getByRole("region", { name: "Linked weekly work" });
  const retry = panel.getByRole("button", { name: "Try again" });
  await expect(retry).toBeVisible();
  await page.unroute("**/weekly-work");
  const loaded = page.waitForResponse(response => response.url().endsWith("/weekly-work") && response.ok());
  await retry.click();
  await (await loaded).finished();
  await expect(panel).toHaveCount(0);
  const plan = await f.request("member", "/api/weeks/2026-11-23/plans", "POST", {
    version: 0, goals: [{ text: "Try the onboarding plan", links: [{ kind: "focus", focusId: focus.id }] }],
  });
  assert.ok(plan.ok);
  await page.reload();
  await expect(panel).toContainText("Try the onboarding plan");
  await page.getByRole("button", { name: "Remove", exact: true }).first().click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByRole("heading", { name: "A blank position focus" })).toBeVisible();
  await expect(page.getByText("Changes not sent", { exact: true })).toBeVisible();
  await expect(panel).toContainText("Try the onboarding plan");
  await expect(page.getByRole("button", { name: /Add objective/i })).toHaveCount(1);
  await page.getByRole("button", { name: "Review & discussion" }).click();
  const send = page.getByRole("button", { name: "Send changes for review" });
  const note = page.getByLabel("Note to career lead · optional");
  for (const control of [send, note]) {
    await expect(control).toBeDisabled();
    await expect(control).toHaveAccessibleDescription("Add a Contribution objective with at least one SMART goal before requesting review.");
  }
  await page.getByRole("button", { name: "Review discussion", exact: true }).click();
  await expect(page.getByText("Review the onboarding plan", { exact: true })).toBeVisible();
});
