import {test} from 'node:test';
import {chromium,expect} from '@playwright/test';
import {createServer} from 'vite';
import {coachingFixture} from './coach-test-support.js';
import {resolveFeatureConfig} from './features.js';

for(const publishing of [true,false]) test(`Account saves personal Slack workdays and timezone, and My week uses that local date (publishing ${publishing})`,async()=>{
 const f=await coachingFixture(undefined,resolveFeatureConfig({LANTERN_FEATURES:publishing?'':'weekly-publishing=off'},'local'),{now:()=>new Date('2026-11-30T03:30:00Z')});
 const vite=await createServer({server:{middlewareMode:{server:f.server},hmr:{server:f.server}},appType:'spa'});f.app.use(vite.middlewares);
 const browser=await chromium.launch();
 try {
  const context=await browser.newContext();await context.addCookies([{name:'lantern-session',value:'member',url:f.origin}]);
  const page=await context.newPage();await page.clock.install({time:new Date('2026-11-30T03:30:00Z')});
  await page.goto(f.origin+'/?page=account');
  const panel=page.getByRole('region',{name:'Slack updates',exact:true});await expect(panel).toBeVisible();
  await expect(panel.getByRole('checkbox',{name:'Saturday',exact:true})).toHaveCount(0);
  await expect(panel.getByRole('checkbox',{name:'Sunday',exact:true})).toHaveCount(0);
  await expect(panel.getByText('Your Slack account connects automatically when the team bot is enabled.',{exact:true})).toHaveCount(0);
  await expect(panel.getByText('Select at least one weekday.',{exact:true})).toHaveCount(0);
  await expect(panel.getByRole('button',{name:'Save Slack settings',exact:true})).toHaveCount(0);
  await page.route('**/api/slack/preferences',async route=>{if(route.request().method()==='PUT')await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Settings are temporarily unavailable.'})});else await route.continue();});
  await panel.getByLabel('Timezone',{exact:true}).selectOption('America/Los_Angeles');
  await expect(panel.getByRole('alert')).toContainText('Settings are temporarily unavailable.');
  await expect(panel.getByLabel('Timezone',{exact:true})).toHaveValue('America/Los_Angeles');
  await page.unroute('**/api/slack/preferences');
  await page.route('**/api/session',route=>route.abort('failed'));
  await panel.getByRole('button',{name:'Retry',exact:true}).click();
  await expect(panel.getByRole('status')).toHaveText('Slack settings saved.');
  await expect(panel.getByLabel('Timezone',{exact:true})).toHaveValue('America/Los_Angeles');
  await page.unroute('**/api/session');
  await expect(panel.getByRole('checkbox',{name:'Receive update reminders',exact:true})).toHaveCount(0);
  await panel.getByRole('checkbox',{name:'Wednesday',exact:true}).uncheck();
  await expect(panel.getByRole('status')).toHaveText('Slack settings saved.');
  await page.reload();
  await expect(panel.getByLabel('Timezone',{exact:true})).toHaveValue('America/Los_Angeles');
  await expect(panel.getByRole('checkbox',{name:'Wednesday',exact:true})).not.toBeChecked();
  for(const day of ['Tuesday','Thursday','Friday'])await panel.getByRole('checkbox',{name:day,exact:true}).uncheck();
  await expect(panel.getByRole('checkbox',{name:'Monday',exact:true})).toBeChecked();
  await expect(panel.getByRole('checkbox',{name:'Monday',exact:true})).toBeDisabled();
  await expect(panel.getByRole('status')).toHaveText('Slack settings saved.');
  await page.reload();
  await expect(panel.getByRole('checkbox',{name:'Monday',exact:true})).toBeChecked();
  await expect(panel.getByRole('checkbox',{name:'Monday',exact:true})).toBeDisabled();
  await page.getByRole('link',{name:'My week',exact:true}).click();
  await expect(page.getByRole('button',{name:'Go to this week',exact:true})).toContainText('23 Nov');
  await expect(page.getByRole('heading',{name:'Today’s update',exact:true})).toBeVisible();
 } finally {await browser.close();await vite.close();await f.close();}
});

test('the owner can pause the bot, choose its digest channel and send a private test from Account',async()=>{
 const messages:string[]=[];
 const slack={workspaceId:'TWORK',appId:'AWORK',client:{lookupUserByEmail:async(email:string)=>({id:'UMEMBER',email,workspaceId:'TWORK'}),postMessage:async(message:{channel:string;text:string})=>{messages.push(message.channel);return{channel:'DENGINEER',ts:String(messages.length)};},openView:async()=>{}}};
 const f=await coachingFixture(undefined,undefined,{flagOwnerEmail:'member@example.test',slack});
 const vite=await createServer({server:{middlewareMode:{server:f.server},hmr:{server:f.server}},appType:'spa'});f.app.use(vite.middlewares);
 const browser=await chromium.launch();
 try {
  const context=await browser.newContext();await context.addCookies([{name:'lantern-session',value:'member',url:f.origin}]);const page=await context.newPage();
  await page.goto(f.origin+'/?page=account');const panel=page.getByRole('region',{name:'Slack bot control',exact:true});await expect(panel).toBeVisible();
  await panel.getByLabel('Delivery mode',{exact:true}).selectOption('team');
  await panel.getByLabel('Digest channel ID',{exact:true}).fill('CENGINEERING');
  await page.route('**/api/slack/bot',async route=>{if(route.request().method()==='PUT')await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Delivery settings are temporarily unavailable.'})});else await route.continue();});
  await panel.getByRole('button',{name:'Save bot settings',exact:true}).click();await expect(panel.getByRole('alert')).toContainText('Delivery settings are temporarily unavailable.');
  await expect(panel.getByLabel('Delivery mode',{exact:true})).toHaveValue('team');
  await expect(panel.getByLabel('Digest channel ID',{exact:true})).toHaveValue('CENGINEERING');
  await page.unroute('**/api/slack/bot');
  await panel.getByRole('button',{name:'Save bot settings',exact:true}).click();await expect(panel.getByRole('status')).toHaveText('Bot settings saved.');
  await panel.getByRole('button',{name:'Send test to me',exact:true}).click();await expect(panel.getByRole('status')).toHaveText('Test reminder and digest sent to your Slack DM.');
  expect(messages).toEqual(['UMEMBER','UMEMBER']);
  await panel.getByLabel('Delivery mode',{exact:true}).selectOption('off');await panel.getByRole('button',{name:'Save bot settings',exact:true}).click();
  await page.reload();await expect(panel.getByLabel('Delivery mode',{exact:true})).toHaveValue('off');
  for(const width of [320,390,768,1280]) {
   await page.setViewportSize({width,height:800});
   await expect(panel.getByRole('button',{name:'Save bot settings',exact:true})).toBeVisible();
   expect(await panel.evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
  }
  await context.addCookies([{name:'lantern-session',value:'peer',url:f.origin}]);await page.reload();
  await expect(page.getByRole('region',{name:'Slack updates',exact:true})).toBeVisible();
  await expect(panel).toHaveCount(0);
 } finally {await browser.close();await vite.close();await f.close();}
});

test('Account shows payroll workdays as managed and read-only while contractors retain manual selection',async()=>{
 const f=await coachingFixture(undefined,undefined,{now:()=>new Date('2026-12-16T00:00:00Z')});
 const vite=await createServer({server:{middlewareMode:{server:f.server},hmr:{server:f.server}},appType:'spa'});f.app.use(vite.middlewares);
 const browser=await chromium.launch();
 try {
  const importer=await (await f.request('lead','/api/availability-tokens','POST',{name:'Collector'})).json();
  await f.request('lead','/api/availability-mappings','PUT',{source:'ipayroll',externalPersonId:'fixture-employee',memberId:f.ids.member});
  const response=await fetch(f.origin+'/api/v1/availability-imports',{method:'POST',headers:{Authorization:'Bearer '+importer.token,'Content-Type':'application/json'},body:JSON.stringify({source:'ipayroll',complete:true,observedAt:new Date().toISOString(),coverageStart:'2026-12-14',coverageEnd:'2026-12-20',records:[{sourceId:'fixture-schedule',externalPersonId:'fixture-employee',kind:'work-schedule',startDate:'2026-12-14',endDate:'2026-12-20',days:[5,5,0,0,0,0,0].map(workingHours=>({workingHours,workingDays:workingHours?1:0}))}]})});
  expect(response.status).toBe(201);
  const context=await browser.newContext();await context.addCookies([{name:'lantern-session',value:'member',url:f.origin}]);
  const page=await context.newPage();await page.goto(f.origin+'/?page=account');
  const panel=page.getByRole('region',{name:'Slack updates',exact:true});
  await expect(panel.getByText(/Managed by iPayroll/)).toBeVisible();
  const workdays=panel.getByRole('group',{name:'Workdays',exact:true});
  const managed=workdays.getByText(/Managed by iPayroll/);
  await expect(managed).toHaveText('Managed by iPayroll.');
  expect(await managed.evaluate(element=>{
   const heading=element.parentElement!.querySelector('legend')!;
   const view=element.ownerDocument.defaultView!;
   return element.getBoundingClientRect().top>=heading.getBoundingClientRect().bottom
    &&parseFloat(view.getComputedStyle(element).fontSize)<parseFloat(view.getComputedStyle(heading).fontSize);
  })).toBe(true);
  await expect(panel.getByRole('checkbox',{name:'Monday',exact:true})).toBeChecked();
  await expect(panel.getByRole('checkbox',{name:'Wednesday',exact:true})).not.toBeChecked();
  for(const checkbox of await panel.getByRole('checkbox').all())await expect(checkbox).toBeDisabled();
  await expect(panel.getByLabel('Timezone',{exact:true})).toBeEnabled();
  await panel.getByLabel('Timezone',{exact:true}).selectOption('UTC');
  await expect(panel.getByRole('status')).toHaveText('Slack settings saved.');
  await page.reload();await expect(panel.getByText(/Managed by iPayroll/)).toBeVisible();
  for(const width of [320,390,768,1280]){
   await page.setViewportSize({width,height:800});
   expect(await panel.evaluate(element=>element.scrollWidth<=element.clientWidth)).toBe(true);
  }
  await context.addCookies([{name:'lantern-session',value:'peer',url:f.origin}]);await page.reload();
  await expect(panel.getByText(/Managed by iPayroll/)).toHaveCount(0);
  await panel.getByRole('checkbox',{name:'Wednesday',exact:true}).uncheck();
  await expect(panel.getByRole('status')).toHaveText('Slack settings saved.');
  await page.reload();await expect(panel.getByRole('checkbox',{name:'Wednesday',exact:true})).not.toBeChecked();
 }finally{await browser.close();await vite.close();await f.close();}
});
