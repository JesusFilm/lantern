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
