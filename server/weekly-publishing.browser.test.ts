import { test } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { createServer } from 'vite';
import { coachingFixture } from './coach-test-support.js';
import { resolveFeatureConfig } from './features.js';
import { teamCalendarDay } from '../shared/team-points.js';

test('a member autosaves privately, posts, and explicitly publishes later changes', async t => {
  const events: string[] = [];
  const f=await coachingFixture(undefined,resolveFeatureConfig({},'local'),{logging:{async emit(event){events.push(event);}}});
  const vite=await createServer({server:{middlewareMode:{server:f.server},hmr:{server:f.server}},appType:'spa'});
  f.app.use(vite.middlewares);
  const browser=await chromium.launch(); t.after(async()=>{await browser.close();await vite.close();await f.close();});
  const context=await browser.newContext({timezoneId:'Pacific/Honolulu',viewport:{width:390,height:844}});
  await context.addCookies([{name:'lantern-session',value:'member',url:f.origin}]);
  const page=await context.newPage();
  await page.goto(f.origin+'/?page=week');
  await page.getByRole('tab',{name:'Goals',exact:true}).click();
  await page.getByRole('textbox',{name:'Weekly goal 1',exact:true}).fill('Publish the guide');
  await page.getByRole('tab',{name:'Updates',exact:true}).click();
  await page.route('**/drafts',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Please retry saving the draft.'})}));
  await page.getByRole('textbox',{name:'Daily update',exact:true}).fill('Draft for today');
  await expect(page.getByRole('alert')).toContainText('Please retry saving the draft.');
  await expect(page.getByRole('textbox',{name:'Daily update',exact:true})).toHaveValue('Draft for today');
  await page.unroute('**/drafts');
  await page.getByRole('button',{name:'Retry saving update',exact:true}).click();
  const post=page.getByRole('button',{name:'Post update',exact:true});
  await expect(post).toBeEnabled();
  const ring=page.getByRole('progressbar',{name:'Weekly points',exact:true});
  await expect(ring).toHaveAttribute('aria-valuenow','0');
  await expect(ring).toHaveAttribute('aria-valuemax','25');
  const card = page.locator('.week-daily-composer');
  const [cardBox,buttonBox] = await Promise.all([card.boundingBox(),post.boundingBox()]);
  expect(cardBox!.x + cardBox!.width - buttonBox!.x - buttonBox!.width).toBeLessThan(20);
  await expect(post).toHaveClass(/primary/);
  await expect(card.locator('footer')).toHaveCSS('border-top-style','solid');
  await expect(page.getByText('Drafts save privately. Post to share with your department and the team TV. The team day uses Pacific/Auckland.',{exact:true})).toHaveCount(0);
  await expect(page.getByText('Draft saved · unpublished changes',{exact:true})).toHaveCount(0);
  const team=()=>f.request('peer','/api/team-updates?date='+teamCalendarDay()).then(r=>r.json());
  await expect.poll(async()=>(await team()).members.find((m:{id:string})=>m.id===f.ids.member).update).toBeNull();
  await page.reload();
  await expect(page.getByRole('textbox',{name:'Daily update',exact:true})).toHaveValue('Draft for today');
  await post.click();
  await expect(page.getByRole('button',{name:'Update',exact:true})).toBeVisible();
  await expect(page.getByText('1st today · 5 points',{exact:true})).toHaveCount(0);
  await expect(page.getByRole('img',{name:'1st to post',exact:true})).toBeVisible();
  await expect(ring).toHaveAttribute('aria-valuenow','5');
  await page.getByRole('textbox',{name:'Daily update',exact:true}).fill('Revised update');
  const update=page.getByRole('button',{name:'Update',exact:true});
  await expect(update).toBeEnabled();
  await expect.poll(async()=>(await team()).members.find((m:{id:string})=>m.id===f.ids.member).update.body).toBe('Draft for today');
  await page.route('**/publish',route=>route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Please retry publishing.'})}));
  await update.click(); await expect(page.getByRole('alert')).toContainText('Please retry publishing.');
  await expect(page.getByRole('textbox',{name:'Daily update',exact:true})).toHaveValue('Revised update');
  await page.unroute('**/publish');
  await update.click();
  await expect.poll(async()=>(await team()).members.find((m:{id:string})=>m.id===f.ids.member).update.body).toBe('Revised update');
  await expect(ring).toHaveAttribute('aria-valuenow','5');
  if(process.env.LANTERN_UI_REVIEW) {
    for(const [width,height] of [[320,740],[390,844],[844,390],[768,1024],[1440,900]]) {
      await page.setViewportSize({width:width!,height:height!}); await page.waitForTimeout(350); await page.evaluate('window.scrollTo(0,0)');
      expect(await page.evaluate('document.documentElement.scrollWidth<=window.innerWidth')).toBe(true);
      await page.screenshot({path:`/tmp/lantern-publishing-${width}.png`});
    }
  }
  expect(events).toEqual([]);
  await page.getByRole('textbox',{name:'Daily update',exact:true}).fill('Second revision');
  await page.route('**/publish', async route => {
    const committed = await route.fetch();
    expect(committed.ok()).toBe(true);
    await route.fulfill({response:committed,body:'malformed reply'});
  }, {times:1});
  await update.click();
  await expect.poll(() => events).toEqual(['browser.exception']);
  await expect.poll(async()=>(await team()).members.find((m:{id:string})=>m.id===f.ids.member).update.body).toBe('Second revision');
  await page.goto(f.origin+'/?page=team');
  await expect(page.getByRole('article',{name:'member',exact:true}).getByRole('img',{name:'5 of 25 points this week',exact:true})).toBeVisible();
  if(process.env.LANTERN_UI_REVIEW) {
    await page.setViewportSize({width:390,height:844});await page.waitForTimeout(350);
    await page.screenshot({path:'/tmp/lantern-team-points-390.png'});
    await page.emulateMedia({colorScheme:'dark'});await page.screenshot({path:'/tmp/lantern-team-points-dark.png'});
  }
});

test('My team shows weekly circles and today’s first three posting crowns, then clears crowns the next day',async t=>{
  let now=new Date('2026-11-30T10:00:00+13:00');
  const config=resolveFeatureConfig({},'local'),states=new Map(config.states);
  const f=await coachingFixture(undefined,{...config,states},{now:()=>now});
  let cleanup:(()=>Promise<void>)|undefined;t.after(async()=>{await cleanup?.();await f.close();});
  await f.admin.query('UPDATE memberships SET department_id=(SELECT department_id FROM memberships WHERE user_id=$1) WHERE user_id=$2',[f.ids.member,f.ids.outsider]);
  const path='/api/weeks/2026-11-30';
  for(const actor of ['member','peer','lead','outsider']) {
    expect((await f.request(actor,path+'/plans','POST',{version:0,goals:[{text:'Make progress visible',links:[]}]})).status).toBe(201);
    const draft=await(await f.request(actor,path+'/drafts','POST',{date:'2026-11-30',body:actor+' progress',planVersion:1,goalStatuses:[]})).json();
    expect((await f.request(actor,path+'/publish','POST',{draftId:draft.drafts[0].id})).status).toBe(201);
  }
  const vite=await createServer({server:{middlewareMode:{server:f.server},hmr:{server:f.server}},appType:'spa'});f.app.use(vite.middlewares);
  const browser=await chromium.launch();cleanup=async()=>{await browser.close();await vite.close();};
  const context=await browser.newContext({timezoneId:'Pacific/Auckland'});await context.clock.setFixedTime(now);
  await context.addCookies([{name:'lantern-session',value:'member',url:f.origin}]);
  const page=await context.newPage();await page.goto(f.origin+'/?page=team');
  for(const [actor,points,crown] of [['member',5,'1st to post'],['peer',3,'2nd to post'],['lead',2,'3rd to post'],['outsider',1,undefined]] as const) {
    const card=page.getByRole('article',{name:actor,exact:true});
    const ring=card.getByRole('img',{name:`${points} of 25 points this week`,exact:true});
    await expect(ring).toBeVisible();
    await expect(ring).toHaveText(`${points}/25`);
    expect((await ring.boundingBox())!.width).toBeLessThanOrEqual(36);
    if(crown) await expect(card.getByRole('img',{name:crown,exact:true})).toBeVisible();
    else await expect(card.locator('.posting-place')).toHaveCount(0);
  }
  for(const [width,height] of [[320,740],[390,844],[844,390],[768,1024],[1440,900]] as const) {
    await page.setViewportSize({width,height});
    expect(await page.evaluate('document.documentElement.scrollWidth<=window.innerWidth')).toBe(true);
    const card=page.getByRole('article',{name:'member',exact:true});
    const [name,points]=await Promise.all([card.getByRole('heading').boundingBox(),card.locator('.team-points').boundingBox()]);
    expect(name!.x+name!.width).toBeLessThanOrEqual(points!.x);
    if(process.env.LANTERN_UI_REVIEW) await page.screenshot({path:`/tmp/lantern-team-crowns-${width}.png`});
  }
  now=new Date('2026-12-01T10:00:00+13:00');await context.clock.setFixedTime(now);await page.reload();
  await expect(page.getByRole('article',{name:'member',exact:true}).getByRole('img',{name:'5 of 25 points this week',exact:true})).toBeVisible();
  await expect(page.locator('.my-team .posting-place')).toHaveCount(0);
  states.set('weekly-publishing','off');await page.reload();
  await expect(page.getByRole('article',{name:'member',exact:true})).toBeVisible();
  await expect(page.locator('.my-team .weekly-points-ring')).toHaveCount(0);
});

test('re-enabling publishing shows the newer published text without offering to publish an older hidden draft',async t=>{
  const config=resolveFeatureConfig({},'local'),states=new Map(config.states);
  const f=await coachingFixture(undefined,{...config,states});
  const vite=await createServer({server:{middlewareMode:{server:f.server},hmr:{server:f.server}},appType:'spa'});f.app.use(vite.middlewares);
  const browser=await chromium.launch();t.after(async()=>{await browser.close();await vite.close();await f.close();});
  const today=teamCalendarDay(),start=new Date(today+'T12:00:00Z');start.setUTCDate(start.getUTCDate()-(start.getUTCDay()+6)%7);
  const path='/api/weeks/'+start.toISOString().slice(0,10);
  await f.request('member',path+'/plans','POST',{version:0,goals:[{text:'Keep published content current',links:[]}]});
  const payload={date:today,body:'An older private draft',planVersion:1,goalStatuses:[]};
  await f.request('member',path+'/drafts','POST',payload);
  states.set('weekly-publishing','off');
  await f.request('member',path+'/updates','POST',{...payload,body:'A newer published update'});
  states.set('weekly-publishing','on');
  const context=await browser.newContext();await context.addCookies([{name:'lantern-session',value:'member',url:f.origin}]);
  const page=await context.newPage();await page.goto(f.origin+'/?page=week');
  await expect(page.getByRole('textbox',{name:'Daily update',exact:true})).toHaveValue('A newer published update');
  await expect(page.getByRole('button',{name:'Update',exact:true})).toBeDisabled();
});

test('a dated My team link uses the Auckland day even when the browser is still on yesterday',async t=>{
  const now=new Date('2026-11-29T20:00:00Z');
  const f=await coachingFixture(undefined,resolveFeatureConfig({},'local'),{now:()=>now});
  const vite=await createServer({server:{middlewareMode:{server:f.server},hmr:{server:f.server}},appType:'spa'});f.app.use(vite.middlewares);
  const browser=await chromium.launch();t.after(async()=>{await browser.close();await vite.close();await f.close();});
  const context=await browser.newContext({timezoneId:'Pacific/Honolulu'});await context.clock.setFixedTime(now);
  await context.addCookies([{name:'lantern-session',value:'member',url:f.origin}]);
  const page=await context.newPage();await page.goto(f.origin+'/?page=team&date=2026-11-30');
  await expect(page.getByRole('button',{name:'Go to current week',exact:true})).toContainText('30 Nov');
  await f.admin.query(`INSERT INTO daily_update_points(user_id,department_id,update_date,rank,points)
    SELECT user_id,department_id,'2026-11-19',1,5 FROM memberships WHERE user_id=$1`,[f.ids.member]);
  await page.goto(f.origin+'/?page=team&date=2026-11-19');
  await expect(page.getByRole('article',{name:'member',exact:true}).getByRole('img',{name:'5 of 25 points this week',exact:true})).toBeVisible();
});

test('posting crowns show original daily places in this week’s history and beside today’s prompt',async t=>{
  let now = new Date('2026-11-30T10:00:00+13:00');
  let cleanup: (()=>Promise<void>) | undefined;
  const f = await coachingFixture(undefined,resolveFeatureConfig({},'local'),{now:()=>now});t.after(async()=>{await cleanup?.();await f.close();});
  const path='/api/weeks/2026-11-30';
  for(const actor of ['member','peer','lead']) await f.request(actor,path+'/plans','POST',{version:0,goals:[{text:'Ship the guide',links:[]}]});
  for(const [date,order] of [
    ['2026-11-30',['member','peer','lead']],
    ['2026-12-01',['peer','member','lead']],
    ['2026-12-02',['peer','lead','member']],
    ['2026-12-03',['peer','member','lead']],
  ] as const) {
    now=new Date(date+'T10:00:00+13:00');
    for(const actor of order) {
      const draft=await(await f.request(actor,path+'/drafts','POST',{date,body:actor+' progress on '+date,planVersion:1,goalStatuses:[]})).json();
      expect((await f.request(actor,path+'/publish','POST',{draftId:draft.drafts.find((entry:{date:string})=>entry.date===date).id})).status).toBe(201);
    }
  }
  const vite=await createServer({server:{middlewareMode:{server:f.server},hmr:{server:f.server}},appType:'spa'});f.app.use(vite.middlewares);
  const browser=await chromium.launch();cleanup=async()=>{await browser.close();await vite.close();};
  const context=await browser.newContext({timezoneId:'Pacific/Auckland',viewport:{width:390,height:844}});
  await context.clock.setFixedTime(now);await context.addCookies([{name:'lantern-session',value:'member',url:f.origin}]);
  const page=await context.newPage();await page.goto(f.origin+'/?page=week');
  const ring=page.getByRole('progressbar',{name:'Weekly points',exact:true});
  await expect(ring).toHaveAttribute('aria-valuenow','13');
  await expect(ring).toHaveAttribute('aria-valuemax','25');
  await expect(ring).toContainText('13/25');
  const today=page.getByRole('region',{name:'Daily update',exact:true});
  const crown=today.getByRole('img',{name:'2nd to post',exact:true});
  await expect(crown).toBeVisible();
  const [promptBox,crownBox]=await Promise.all([today.getByText('What moved forward today? Anything blocking you?',{exact:true}).boundingBox(),crown.boundingBox()]);
  expect(crownBox!.x).toBeGreaterThan(promptBox!.x+promptBox!.width);
  const history=page.getByRole('region',{name:'Saved daily updates',exact:true});
  for(const name of ['1st to post','2nd to post','3rd to post']) await expect(history.getByRole('img',{name,exact:true})).toBeVisible();
  await history.locator('summary').first().click();
  await expect(history.getByText('member progress on 2026-12-02',{exact:true})).toBeVisible();
  await page.reload();await expect(crown).toBeVisible();
  await expect(ring).toHaveAttribute('aria-valuenow','13');
});


test('weekly points ring counts Monday–Friday only and follows the selected week',async t=>{
  let now=new Date('2026-11-30T10:00:00+13:00');
  const f=await coachingFixture(undefined,resolveFeatureConfig({},'local'),{now:()=>now});
  let cleanup:(()=>Promise<void>)|undefined;t.after(async()=>{await cleanup?.();await f.close();});
  const path='/api/weeks/2026-11-30';
  await f.request('member',path+'/plans','POST',{version:0,goals:[{text:'Ship the guide',links:[]}]});
  for(const date of ['2026-11-30','2026-12-01','2026-12-02','2026-12-03','2026-12-04','2026-12-05','2026-12-06']) {
    now=new Date(date+'T10:00:00+13:00');
    const draft=await(await f.request('member',path+'/drafts','POST',{date,body:'Published progress',planVersion:1,goalStatuses:[]})).json();
    expect((await f.request('member',path+'/publish','POST',{draftId:draft.drafts.find((entry:{date:string})=>entry.date===date).id})).status).toBe(201);
  }
  const vite=await createServer({server:{middlewareMode:{server:f.server},hmr:{server:f.server}},appType:'spa'});f.app.use(vite.middlewares);
  const browser=await chromium.launch();cleanup=async()=>{await browser.close();await vite.close();};
  const context=await browser.newContext({timezoneId:'Pacific/Auckland'});await context.clock.setFixedTime(now);
  await context.addCookies([{name:'lantern-session',value:'member',url:f.origin}]);
  const page=await context.newPage();await page.goto(f.origin+'/?page=week');
  const ring=page.getByRole('progressbar',{name:'Weekly points',exact:true});
  await expect(ring).toHaveAttribute('aria-valuenow','25');
  await expect(ring).toHaveAttribute('aria-valuemax','25');
  await expect(ring).toContainText('25/25');
  await page.getByRole('button',{name:'Next week',exact:true}).click();
  await expect(ring).toHaveAttribute('aria-valuenow','0');
  await page.getByRole('button',{name:'Previous week',exact:true}).click();
  await expect(ring).toHaveAttribute('aria-valuenow','25');
});

test('a failed draft can be recovered privately after Auckland midnight without blocking today’s publication',async t=>{
  let now=new Date('2026-11-30T23:59:30+13:00');
  const f=await coachingFixture(undefined,resolveFeatureConfig({},'local'),{now:()=>now});
  let cleanup:(()=>Promise<void>)|undefined;t.after(async()=>{await cleanup?.();await f.close();});
  const path='/api/weeks/2026-11-30';
  await f.request('member',path+'/plans','POST',{version:0,goals:[{text:'Keep working',links:[]}]});
  const vite=await createServer({server:{middlewareMode:{server:f.server},hmr:{server:f.server}},appType:'spa'});f.app.use(vite.middlewares);
  const browser=await chromium.launch();cleanup=async()=>{await browser.close();await vite.close();};
  const context=await browser.newContext({timezoneId:'Pacific/Auckland'});await context.clock.install({time:new Date('2026-11-30T23:59:00+13:00')});
  await context.addCookies([{name:'lantern-session',value:'member',url:f.origin}]);
  const page=await context.newPage();await page.goto(f.origin+'/?page=week');
  await context.clock.pauseAt(now);
  await page.route('**/drafts',route=>route.fulfill({status:503,json:{error:'Temporarily unavailable.'}}));
  const text=page.getByRole('textbox',{name:'Daily update',exact:true});await text.fill('Monday’s retained draft');
  await context.clock.fastForward(1000);await expect(page.getByRole('alert')).toContainText('Temporarily unavailable.');
  now=new Date('2026-12-01T00:01:00+13:00');await context.clock.fastForward(90_000);
  const retained=page.getByRole('region',{name:'Unsaved previous updates',exact:true});
  await expect(retained).toContainText('Monday’s retained draft');await expect(text).toHaveValue('');
  await text.fill('Tuesday’s fresh draft');await page.unroute('**/drafts');
  await retained.getByRole('button',{name:'Retry saving update for Monday, 30 Nov',exact:true}).click();
  await expect(retained).toHaveCount(0);await expect(text).toHaveValue('Tuesday’s fresh draft');
  const saved=await(await f.request('member',path)).json();
  const recovered=saved.drafts.find((draft:{date:string})=>draft.date==='2026-11-30');
  expect(recovered.body).toBe('Monday’s retained draft');
  expect((await f.request('member',path+'/publish','POST',{draftId:recovered.id})).status).toBe(400);
  expect(saved.updates).toHaveLength(0);
  await context.clock.fastForward(1000);
  const post=page.getByRole('button',{name:'Post update',exact:true});await expect(post).toBeEnabled();await post.click();
  await expect(page.getByRole('progressbar',{name:'Weekly points',exact:true})).toHaveAttribute('aria-valuenow','5');
  await page.reload();await expect(text).toHaveValue('Tuesday’s fresh draft');
  const peer=await(await f.request('peer','/api/team-updates?date=2026-11-30')).json();
  expect(peer.members.find((member:{id:string})=>member.id===f.ids.member).update).toBeNull();
});
