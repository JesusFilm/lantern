import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { createServer } from 'vite';
import { coachingFixture } from './coach-test-support.js';

test('Slack guidance links open the selected week in Goals so the member can edit and autosave', async () => {
  const f=await coachingFixture();
  const path='/api/weeks/2026-11-30';
  await f.request('member',path+'/plans','POST',{version:0,goals:[{text:'Domains',links:[]}]});
  const vite=await createServer({server:{middlewareMode:{server:f.server},hmr:{server:f.server}},appType:'spa'});
  f.app.use(vite.middlewares);
  const browser=await chromium.launch();
  try {
    const context=await browser.newContext({timezoneId:'Pacific/Auckland'});
    await context.clock.setFixedTime(new Date('2026-11-30T13:00:00+13:00'));
    await context.addCookies([{name:'lantern-session',value:'member',url:f.origin}]);
    const page=await context.newPage();
    for(const width of [390,1440]) {
      await page.setViewportSize({width,height:844});
      await page.goto(f.origin+'/?page=week&week=2026-11-30&view=goals');
      await expect(page.getByRole('tab',{name:'Goals',exact:true})).toHaveAttribute('aria-selected','true');
      const input=page.getByRole('textbox',{name:'Weekly goal 1',exact:true});
      await expect(input).toBeVisible();
      assert.equal(await page.evaluate('document.documentElement.scrollWidth>innerWidth'),false);
    }
    await page.getByRole('textbox',{name:'Weekly goal 1',exact:true}).fill('Make domain ownership clear');
    await expect.poll(async()=>(await(await f.request('member',path)).json()).plans.at(-1)?.goals[0]?.text).toBe('Make domain ownership clear');
    await page.reload();
    await expect(page.getByRole('textbox',{name:'Weekly goal 1',exact:true})).toHaveValue('Make domain ownership clear');
    await page.goto(f.origin+'/?page=week&week=2026-11-30');
    await expect(page.getByRole('tab',{name:'Updates',exact:true})).toHaveAttribute('aria-selected','true');
  } finally {await browser.close();await vite.close();await f.close();}
});

test('private outcome questions appear alongside matching goals, disappear during edits and survive reload',async()=>{
 const {createSlackBot}=await import('./slack-bot.js');
 const {resolveFeatureConfig}=await import('./features.js');
 const connection:import('./slack-bot.js').SlackConnection={workspaceId:'TWORK',appId:'AWORK',client:{
  lookupUserByEmail:async email=>({id:'UMEMBER',email,workspaceId:'TWORK'}),openView:async()=>{},postMessage:async()=>({channel:'DPRIVATE',ts:'1.1'}),
 }};
 const features=resolveFeatureConfig({LANTERN_FEATURES:'weekly-publishing=off'},'local');
 const states=new Map(features.states),shown={...features,states};
 const f=await coachingFixture(undefined,shown,{flagOwnerEmail:'member@example.test',slack:connection});
 await f.request('member','/api/slack/bot','PUT',{mode:'engineer',channelId:'CTEAM',engineerId:f.ids.member});
 await f.request('member','/api/weeks/2026-11-30/plans','POST',{version:0,goals:[{text:'Make a report',links:[]}]});
 await f.admin.query("UPDATE weekly_plans SET created_at='2026-11-30T06:50:00Z'");
 connection.goalCoaching={memberIds:new Set([f.ids.member]),assess:async input=>({questions:[{goalId:input.assessGoalIds[0],text:'What decision should this report help someone make?'}]})};
 await createSlackBot({db:f.runtime,connection,origin:f.origin,features:shown,now:()=>new Date('2026-11-30T07:00:00Z')}).tick();
 const vite=await createServer({server:{middlewareMode:{server:f.server},hmr:{server:f.server}},appType:'spa'});
 f.app.use(vite.middlewares);
 const browser=await chromium.launch();
 try {
  const context=await browser.newContext({timezoneId:'Pacific/Auckland'});
  await context.clock.setFixedTime(new Date('2026-11-30T13:00:00+13:00'));
  await context.addCookies([{name:'lantern-session',value:'member',url:f.origin}]);
  const page=await context.newPage();
  for(const [width,height] of [[320,844],[390,844],[844,390],[768,1024],[1440,900]] as const) {
   await page.setViewportSize({width,height});
   await page.goto(f.origin+'/?page=week&week=2026-11-30&view=goals');
   await expect(page.getByText('What decision should this report help someone make?',{exact:true})).toBeVisible();
   const guidance=page.getByRole('complementary',{name:'Private guidance for goal 1'});
   const questionBounds=await guidance.boundingBox();
   const inputBounds=await page.getByRole('textbox',{name:'Weekly goal 1',exact:true}).boundingBox();
   assert.ok(questionBounds&&inputBounds&&questionBounds.y>=inputBounds.y+inputBounds.height,'questions follow the goal instead of covering it');
   assert.equal(await page.evaluate('document.documentElement.scrollWidth>innerWidth'),false);
  }
  states.set('weekly-goal-guidance','off');
  await page.reload();
  await expect(page.getByRole('textbox',{name:'Weekly goal 1',exact:true})).toBeVisible();
  await expect(page.getByText('What decision should this report help someone make?',{exact:true})).toHaveCount(0);
  states.set('weekly-goal-guidance','on');
  await page.route('**/api/weeks/*/goal-guidance',route=>route.fulfill({status:503,json:{error:'Unavailable'}}));
  await page.reload();
  await expect(page.getByRole('button',{name:'Retry guidance',exact:true})).toBeVisible();
  await expect(page.getByRole('textbox',{name:'Weekly goal 1',exact:true})).toBeEditable();
  await page.unroute('**/api/weeks/*/goal-guidance');
  await page.getByRole('button',{name:'Retry guidance',exact:true}).click();
  await expect(page.getByText('What decision should this report help someone make?',{exact:true})).toBeVisible();
  await page.getByRole('textbox',{name:'Weekly goal 1',exact:true}).fill('Help the team choose which audience to serve');
  await expect(page.getByText('What decision should this report help someone make?',{exact:true})).toHaveCount(0);
  await expect.poll(async()=>(await(await f.request('member','/api/weeks/2026-11-30')).json()).plans.at(-1)?.version).toBe(2);
  await page.reload();
  await expect(page.getByRole('textbox',{name:'Weekly goal 1',exact:true})).toHaveValue('Help the team choose which audience to serve');
  await expect(page.getByText('What decision should this report help someone make?',{exact:true})).toHaveCount(0);
 } finally {await browser.close();await vite.close();await f.close();}
});
