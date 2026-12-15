import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromium, expect } from '@playwright/test';
import { createServer } from 'vite';
import { coachingFixture } from './coach-test-support.js';
import { resolveFeatureConfig } from './features.js';

test('team cards show current availability and members can inspect their own source records', async () => {
  const f = await coachingFixture();
  const created = await (await f.request('lead', '/api/availability-tokens', 'POST', { name: 'Browser collector' })).json();
  const observedAt = new Date().toISOString();
  for (const [source, externalPersonId, memberId, records] of [
    ['ipayroll', 'staff-001', f.ids.peer, [{ sourceId: 'leave-001', externalPersonId: 'staff-001', kind: 'leave', startDate: '2026-12-14', endDate: '2026-12-18' }]],
    ['slack', 'slack-member', f.ids.member, [
      { sourceId: 'message-001', externalPersonId: 'slack-member', kind: 'remote', startDate: '2026-12-14', endDate: '2026-12-14' },
      { sourceId: 'message-001-offline', externalPersonId: 'slack-member', kind: 'offline', startDate: '2026-12-14', endDate: '2026-12-14', startTime: '10:30', endTime: '13:00', sourceUrl: 'https://jfp-digital.slack.com/archives/C02KWLU5DRT/p1234567890123456' },
    ]],
    ['google-calendar', 'calendar-member', f.ids.member, [
      { sourceId: 'birthday-001', externalPersonId: 'calendar-member', kind: 'birthday', startDate: '2026-12-14', endDate: '2026-12-14' },
      { sourceId: 'absence-001', externalPersonId: 'calendar-member', kind: 'out-of-office', startDate: '2026-12-21', endDate: '2026-12-23' },
      { sourceId: 'absence-next-year', externalPersonId: 'calendar-member', kind: 'out-of-office', startDate: '2027-01-01', endDate: '2027-01-01' },
      { sourceId: 'absence-november', externalPersonId: 'calendar-member', kind: 'out-of-office', startDate: '2027-11-30', endDate: '2027-11-30' },
      { sourceId: 'absence-december', externalPersonId: 'calendar-member', kind: 'out-of-office', startDate: '2027-12-01', endDate: '2027-12-01' },
    ]],
  ] as const) {
    assert.equal((await f.request('lead', '/api/availability-mappings', 'PUT', { source, externalPersonId, memberId })).status, 200);
    assert.equal((await fetch(f.origin + '/api/v1/availability-imports', { method: 'POST', headers: { Authorization: 'Bearer ' + created.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ source, complete: true, observedAt, coverageStart: '2026-12-01', coverageEnd: '2027-12-01', records }) })).status, 201);
  }
  const vite = await createServer({ server: { middlewareMode: { server: f.server }, hmr: { server: f.server } }, appType: 'spa' });
  f.app.use(vite.middlewares);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({ timezoneId: 'Pacific/Auckland' });
    await context.clock.install({ time: new Date('2026-12-14T10:00:00+13:00') });
    await context.addCookies([{ name: 'lantern-session', value: 'member', url: f.origin }]);
    const page = await context.newPage(); page.setDefaultTimeout(5000);
    await page.goto(f.origin + '/?page=team');
    const peer = page.getByRole('article', { name: 'peer', exact: true });
    await expect(peer.getByText('On leave · 14 Dec–18 Dec', { exact: true })).toBeVisible();
    const member = page.getByRole('article', { name: 'member', exact: true });
    await expect(member.getByText('Working from home', { exact: true })).toBeVisible();
    await expect(member.getByText('Birthday today', { exact: true })).toBeVisible();
    await expect(member.getByText('Offline · 10:30 am–1 pm', { exact: true })).toBeVisible();
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 900 });
      assert.ok(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'));
    }
    await context.clock.fastForward(3 * 3600_000);
    await expect(member.getByText('Offline · 10:30 am–1 pm', { exact: true })).toHaveCount(0);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('link', { name: 'My availability', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'My availability', exact: true })).toBeVisible();
    await expect(page.getByText('Your imported leave, availability and birthdays, with their original sources.', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('list', { name: 'Import status', exact: true })).toHaveCount(0);
    await expect(page.getByText('Slack', { exact: true })).toHaveCount(0);
    await expect(page.getByText(/^Checked /)).toHaveCount(0);
    await expect(page.getByRole('img', { name: 'Google Calendar', exact: true })).toHaveCount(5);
    await expect(page.getByRole('link', { name: 'View source in Slack', exact: true })).toHaveAttribute('href', 'https://jfp-digital.slack.com/archives/C02KWLU5DRT/p1234567890123456');
    await expect(page.getByText('On leave · 14 Dec–18 Dec', { exact: true })).toHaveCount(0);
    await page.reload();
    await expect(page.getByText('Offline', { exact: true })).toBeVisible();
    await expect(page.getByText('10:30am - 1pm | 14 Dec', { exact: true })).toBeVisible();
    await expect(page.getByText('Birthday', { exact: true })).toBeVisible();
    await expect(page.getByText('Days off', { exact: true })).toHaveCount(1);
    await expect(page.getByText('Day off', { exact: true })).toHaveCount(3);
    await expect(page.getByText('21 Dec–23 Dec', { exact: true })).toHaveCount(1);
    await expect(page.getByText('1 Jan', { exact: true })).toBeVisible();
    await expect(page.getByText('30 Nov', { exact: true })).toBeVisible();
    await expect(page.getByText("1 Dec '27", { exact: true })).toBeVisible();
    await expect(page.getByText('A Slack or calendar notice does not approve payroll leave. To correct a record, update the original source or contact your career lead.', { exact: true })).toHaveCount(0);
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'personal availability fits the viewport');
      const offsets = await page.getByRole('list', { name: 'Your imported records' }).getByRole('listitem').evaluateAll(rows => rows.map(row => {
        const details = row.querySelector('.availability-dates')!.getBoundingClientRect(), title = row.querySelector('strong')!.getBoundingClientRect();
        return details.y >= title.bottom && Math.abs(details.x - title.x) <= 1;
      }));
      assert.ok(offsets.every(Boolean), 'dates and times sit below the title and align on the left');
    }
    await context.clock.setFixedTime(new Date('2026-12-31T11:30:00Z')); // Already January in New Zealand.
    await page.reload();
    await expect(page.getByText('1 Dec', { exact: true })).toBeVisible();
    await expect(page.getByText("14 Dec '26", { exact: true })).toHaveCount(2);
  } finally { await browser.close(); await vite.close(); await f.close(); }
});

test('availability navigation, notices and management are absent while the feature is hidden', async () => {
  const f = await coachingFixture(undefined, resolveFeatureConfig({}, 'production'));
  const vite = await createServer({ server: { middlewareMode: { server: f.server }, hmr: { server: f.server } }, appType: 'spa' }); f.app.use(vite.middlewares);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext(); await context.addCookies([{ name: 'lantern-session', value: 'lead', url: f.origin }]);
    const page = await context.newPage(); await page.goto(f.origin + '/?page=team');
    await expect(page.getByRole('heading', { name: 'My team', exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'My availability', exact: true })).toHaveCount(0);
    await expect(page.locator('.team-availability')).toHaveCount(0);
    await page.goto(f.origin + '/?page=availability');
    await expect(page.getByRole('heading', { name: 'My availability', exact: true })).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Availability import settings', exact: true })).toHaveCount(0);
  } finally { await browser.close(); await vite.close(); await f.close(); }
});

test('career leads see their records without background import setup controls', async () => {
  const f = await coachingFixture();
  const vite = await createServer({ server: { middlewareMode: { server: f.server }, hmr: { server: f.server } }, appType: 'spa' });
  f.app.use(vite.middlewares);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    await context.addCookies([{ name: 'lantern-session', value: 'lead', url: f.origin }]);
    const page = await context.newPage();
    await page.goto(f.origin + '/?page=availability');
    await expect(page.getByRole('heading', { name: 'Your records', exact: true })).toBeVisible();
    await expect(page.getByText('No availability records have been imported for you.', { exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Availability import settings', exact: true })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Connected people', exact: true })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Import tokens', exact: true })).toHaveCount(0);
    await page.reload();
    await expect(page.getByRole('region', { name: 'Availability import settings', exact: true })).toHaveCount(0);
  } finally { await browser.close(); await vite.close(); await f.close(); }
});


test('a reconciled absence is one record with both source icons', async () => {
  const f = await coachingFixture();
  const importer = await (await f.request('lead', '/api/availability-tokens', 'POST', { name: 'Collector' })).json();
  for (const source of ['ipayroll', 'google-calendar']) {
    await f.request('lead', '/api/availability-mappings', 'PUT', { source, externalPersonId: 'synthetic-person', memberId: f.ids.member });
    assert.equal((await fetch(f.origin + '/api/v1/availability-imports', { method: 'POST', headers: { Authorization: 'Bearer ' + importer.token, 'Content-Type': 'application/json' }, body: JSON.stringify({
      source, complete: true, observedAt: new Date().toISOString(), coverageStart: '2026-12-01', coverageEnd: '2026-12-31', records: [{
        sourceId: 'synthetic-' + source, externalPersonId: 'synthetic-person', kind: source === 'ipayroll' ? 'leave' : 'out-of-office', startDate: '2026-12-11', endDate: '2026-12-14',
        ...(source === 'google-calendar' ? { sourceUrl: 'https://calendar.google.com/calendar/event?eid=synthetic' } : {}),
      }],
    }) })).status, 201);
  }
  const vite = await createServer({ server: { middlewareMode: { server: f.server }, hmr: { server: f.server } }, appType: 'spa' });
  f.app.use(vite.middlewares);
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext();
    await context.addCookies([{ name: 'lantern-session', value: 'member', url: f.origin }]);
    const page = await context.newPage();
    await page.goto(f.origin + '/?page=availability');
    const records = page.getByRole('list', { name: 'Your imported records' });
    await expect(records.getByRole('listitem')).toHaveCount(1);
    await expect(records.getByText('On leave', { exact: true })).toBeVisible();
    await expect(records.getByRole('img', { name: 'iPayroll', exact: true })).toBeVisible();
    await expect(records.getByRole('link', { name: 'View source in Google Calendar', exact: true })).toBeVisible();
    for (const width of [1440, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      assert.ok(await page.evaluate('document.documentElement.scrollWidth <= innerWidth'));
    }
  } finally { await browser.close(); await vite.close(); await f.close(); }
});

test('half-day payroll leave displays its quantity on the member card and personal record without guessed times', async () => {
  const f = await coachingFixture();
  const importer = await (await f.request('lead','/api/availability-tokens','POST',{name:'Collector'})).json();
  await f.request('lead','/api/availability-mappings','PUT',{source:'ipayroll',externalPersonId:'member',memberId:f.ids.member});
  assert.equal((await fetch(f.origin+'/api/v1/availability-imports',{method:'POST',headers:{Authorization:'Bearer '+importer.token,'Content-Type':'application/json'},body:JSON.stringify({source:'ipayroll',complete:true,observedAt:new Date().toISOString(),coverageStart:'2026-12-01',coverageEnd:'2026-12-31',records:[{sourceId:'half-day',externalPersonId:'member',kind:'leave',startDate:'2026-12-14',endDate:'2026-12-14',partialDuration:{amount:0.5,unit:'days'}}]})})).status,201);
  const vite=await createServer({server:{middlewareMode:{server:f.server},hmr:{server:f.server}},appType:'spa'});f.app.use(vite.middlewares);
  const browser=await chromium.launch();
  try {
    const context=await browser.newContext({timezoneId:'Pacific/Auckland'});
    await context.clock.install({time:new Date('2026-12-14T10:00:00+13:00')});
    await context.addCookies([{name:'lantern-session',value:'member',url:f.origin}]);
    const page=await context.newPage();page.setDefaultTimeout(5000);
    await page.goto(f.origin+'/?page=team');
    await expect(page.getByRole('article',{name:'member',exact:true}).getByText('Part-day leave · 0.5 days · 14 Dec',{exact:true})).toBeVisible();
    await page.getByRole('link',{name:'My availability',exact:true}).click();
    await expect(page.getByText('Part-day leave',{exact:true})).toBeVisible();
    await expect(page.getByText('0.5 days | 14 Dec',{exact:true})).toBeVisible();
    await page.reload();
    await expect(page.getByText('0.5 days | 14 Dec',{exact:true})).toBeVisible();
  } finally {await browser.close();await vite.close();await f.close();}
});
