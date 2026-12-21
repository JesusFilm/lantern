import assert from 'node:assert/strict';
import { test } from 'node:test';
import { coachingFixture } from './coach-test-support.js';
import { resolveFeatureConfig } from './features.js';
import type { TeamAvailabilityView } from '../shared/availability.js';

async function body(response: Response): Promise<TeamAvailabilityView> {
  return await response.json() as TeamAvailabilityView;
}

test('the office dashboard reads department availability without external person identifiers', async () => {
  const f = await coachingFixture();
  try {
    const imported = await (await f.request('lead', '/api/availability-tokens', 'POST', { name: 'Collector' })).json();
    await f.request('lead', '/api/availability-mappings', 'PUT', { source: 'ipayroll', externalPersonId: 'private-payroll-id', memberId: f.ids.peer });
    const observedAt = new Date().toISOString();
    const posted = await fetch(f.origin + '/api/v1/availability-imports', { method: 'POST', headers: {
      Authorization: 'Bearer ' + imported.token, 'Content-Type': 'application/json',
    }, body: JSON.stringify({ source: 'ipayroll', complete: true, observedAt, coverageStart: '2026-12-14', coverageEnd: '2026-12-18', records: [
      { sourceId: 'private-request-id', externalPersonId: 'private-payroll-id', kind: 'leave', startDate: '2026-12-14', endDate: '2026-12-18' },
    ] }) });
    assert.equal(posted.status, 201);
    async function read(role: string, date = '2026-12-15') {
      const created = await (await f.request(role, '/api/team-api-tokens', 'POST', { name: 'Office dashboard' })).json();
      return fetch(f.origin + '/api/v1/team-availability?date=' + date, { headers: { Authorization: 'Bearer ' + created.token } });
    }
    const response = await read('member');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const view = await body(response);
    assert.equal(view.date, '2026-12-15');
    assert.deepEqual(view.notices, [{ memberId: f.ids.peer, source: 'ipayroll', kind: 'leave', startDate: '2026-12-14', endDate: '2026-12-18', observedAt, evidence: [{ source: 'ipayroll', kind: 'leave', startDate: '2026-12-14', endDate: '2026-12-18', observedAt }] }]);
    assert.deepEqual(view.sources.find((source: { source: string }) => source.source === 'ipayroll'), { source: 'ipayroll', observedAt, stale: false });
    assert.equal(JSON.stringify(view).includes('private-'), false);
    assert.deepEqual((await body(await read('outsider'))).notices, []);
    assert.deepEqual((await body(await read('member', '2026-12-19'))).notices, []);
    await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1', [f.ids.peer]);
    assert.deepEqual((await body(await read('member'))).notices, []);
  } finally { await f.close(); }
});

test('dashboard shows the entire leave period across consecutive dates and scheduled days off', async () => {
  const f = await coachingFixture();
  try {
    const importer = await (await f.request('lead', '/api/availability-tokens', 'POST', { name: 'Collector' })).json();
    const dashboard = await (await f.request('member', '/api/team-api-tokens', 'POST', { name: 'Dashboard' })).json();
    const externalPersonId = 'staff';
    await f.request('lead', '/api/availability-mappings', 'PUT', { source: 'ipayroll', externalPersonId, memberId: f.ids.peer });
    const dates = ['2026-12-23', '2026-12-24', '2026-12-29', '2026-12-30', '2026-12-31',
      '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08'];
    const leave = dates.map(date => ({ sourceId: date, externalPersonId, kind: 'leave', startDate: date, endDate: date }));
    const hours = [8,8,0,0,0,0,8,8,8,0,0,0,0,8,8,8,8];
    const schedule = { sourceId: 'schedule', externalPersonId, kind: 'work-schedule', startDate: '2026-12-23', endDate: '2027-01-08',
      days: hours.map(workingHours => ({ workingHours, workingDays: workingHours ? 1 : 0 })) };
    async function publish(records: unknown[], observedAt: string) {
      const response = await fetch(f.origin + '/api/v1/availability-imports', { method: 'POST',
        headers: { Authorization: 'Bearer ' + importer.token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'ipayroll', complete: true, observedAt, coverageStart: '2026-12-23', coverageEnd: '2027-01-11', records }) });
      assert.equal(response.status, 201);
    }
    const read = async (date: string) => body(await fetch(f.origin + '/api/v1/team-availability?date=' + date,
      { headers: { Authorization: 'Bearer ' + dashboard.token } }));
    const now = Date.now();
    await publish(leave, new Date(now - 40 * 3600_000).toISOString());
    assert.equal((await read('2026-12-23')).notices[0]!.endDate, '2026-12-24', 'adjacent leave needs no schedule');
    await publish([schedule, ...leave], new Date(now - 37 * 3600_000).toISOString());
    assert.deepEqual((await read('2026-12-28')).notices, [], 'stale hours cannot establish a day off');
    const reversed = leave.slice().reverse();
    await publish([schedule, ...reversed], new Date(now - 3000).toISOString());
    for (const day of ['2026-12-24', '2026-12-28', '2027-01-08']) {
      const view = await read(day);
      assert.deepEqual(view.notices.map(n => [n.memberId, n.startDate, n.endDate]), [[f.ids.peer, '2026-12-23', '2027-01-08']]);
      assert.deepEqual(view.notices[0]!.evidence.map(e => e.startDate), dates);
    }
    assert.deepEqual((await read('2027-01-11')).notices, []);
    const personal = await (await f.request('peer', '/api/my-availability')).json();
    assert.equal(personal.notices.length, 1);
    assert.equal(personal.notices[0].endDate, '2027-01-08');
    const team = await (await f.request('member', '/api/team-availability?date=2026-12-24')).json();
    assert.deepEqual(team.notices, personal.notices);
    await f.request('lead', '/api/availability-mappings', 'PUT', { source: 'google-calendar', externalPersonId, memberId: f.ids.peer });
    const calendar = await fetch(f.origin + '/api/v1/availability-imports', { method: 'POST',
      headers: { Authorization: 'Bearer ' + importer.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'google-calendar', complete: true, observedAt: new Date(now).toISOString(),
        coverageStart: '2026-12-23', coverageEnd: '2027-01-08',
        records: [{ sourceId: 'out', externalPersonId, kind: 'out-of-office', startDate: '2026-12-23', endDate: '2027-01-08' }] }) });
    assert.equal(calendar.status, 201);
    const matched = await read('2026-12-23');
    assert.equal(matched.notices.length, 1);
    assert.equal(matched.notices[0]!.evidence.at(-1)!.source, 'google-calendar');
    const workingSaturday = schedule.days.slice();
    workingSaturday[3] = { workingHours: 2, workingDays: 1 };
    await publish([{ ...schedule, days: workingSaturday }, ...leave], new Date(now - 2000).toISOString());
    assert.equal((await read('2026-12-23')).notices.find(n => n.kind === 'leave')!.endDate, '2026-12-24');
    assert.deepEqual((await read('2026-12-26')).notices.map(n => n.kind), ['out-of-office']);
    await publish([schedule, ...leave.filter(day => day.startDate !== '2026-12-30')], new Date(now - 1000).toISOString());
    const corrected = await read('2026-12-23');
    assert.equal(corrected.notices.find(n => n.kind === 'leave')!.endDate, '2026-12-29');
    assert.deepEqual((await read('2026-12-30')).notices.map(n => n.kind), ['out-of-office']);
    await publish([schedule, ...leave.map(day => day.startDate === '2026-12-30'
      ? { ...day, partialDuration: { amount: 2, unit: 'hours' } } : day)], new Date(now).toISOString());
    const partial = (await read('2026-12-30')).notices.find(n => n.kind === 'leave')!;
    assert.deepEqual([partial.startDate, partial.endDate, partial.partialDuration?.amount], ['2026-12-30', '2026-12-30', 2]);
  } finally { await f.close(); }
});

test('dashboard availability requires a current read-only token and validates the requested date', async () => {
  const f = await coachingFixture();
  try {
    const created = await (await f.request('member', '/api/team-api-tokens', 'POST', { name: 'Office dashboard' })).json();
    const read = (query = '?date=2026-12-15', credential = created.token) => fetch(f.origin + '/api/v1/team-availability' + query, {
      headers: { Authorization: 'Bearer ' + credential },
    });
    assert.equal((await fetch(f.origin + '/api/v1/team-availability?date=2026-12-15')).status, 401);
    assert.equal((await f.request('member', '/api/v1/team-availability?date=2026-12-15')).status, 401);
    const denied = await read('?date=2026-12-15', 'invalid');
    assert.equal(denied.status, 401);
    assert.match(denied.headers.get('www-authenticate') ?? '', /Bearer/);
    const importer = await (await f.request('lead', '/api/availability-tokens', 'POST', { name: 'Collector' })).json();
    assert.equal((await read('?date=2026-12-15', importer.token)).status, 401);
    for (const query of ['', '?date=2026-02-30', '?date=not-a-date', '?date=2026-12-15&date=2026-12-16', '?date=2026-12-15&memberId=other', '?date=2026-12-15&departmentId=other'])
      assert.equal((await read(query)).status, 400, query);
    assert.equal((await read()).status, 200);
    await f.admin.query('UPDATE team_api_tokens SET expires_at=now()-interval \'1 second\' WHERE id=$1', [created.id]);
    assert.equal((await read()).status, 401);
    await f.admin.query('UPDATE team_api_tokens SET expires_at=now()+interval \'1 day\' WHERE id=$1', [created.id]);
    await f.admin.query("DELETE FROM approved_emails WHERE email='member@example.test'");
    assert.equal((await read()).status, 401);
    await f.admin.query("INSERT INTO approved_emails VALUES('member@example.test')");
    await f.admin.query('UPDATE memberships SET deleted_at=now() WHERE user_id=$1', [f.ids.member]);
    assert.equal((await read()).status, 401);
    await f.admin.query('UPDATE memberships SET deleted_at=NULL,department_id=(SELECT department_id FROM memberships WHERE user_id=$2) WHERE user_id=$1', [f.ids.member, f.ids.outsider]);
    assert.equal((await read()).status, 401, 'a token cannot follow its issuer to another department');
    await f.admin.query('UPDATE memberships SET department_id=(SELECT department_id FROM memberships WHERE user_id=$2) WHERE user_id=$1', [f.ids.member, f.ids.peer]);
    assert.equal((await read()).status, 200);
    assert.equal((await f.request('member', '/api/team-api-tokens/' + created.id, 'DELETE')).status, 204);
    assert.equal((await read()).status, 401);
  } finally { await f.close(); }
});


test('dashboard availability honors both feature gates and account previews', async () => {
  for (const flags of ['team-api=off', 'team-availability=off', 'team-api=preview', 'team-availability=preview']) {
    const features = resolveFeatureConfig({ LANTERN_FEATURES: flags, LANTERN_PREVIEW_EMAILS: 'lead@example.test' }, 'local');
    const states = new Map(features.states);
    const f = await coachingFixture(undefined, { ...features, states });
    try {
      const created = await (await f.request('lead', '/api/team-api-tokens', 'POST', { name: 'Dashboard' })).json();
      // When team-api is off, no credential can be issued or used.
      const response = await fetch(f.origin + '/api/v1/team-availability?date=2026-12-15', { headers: { Authorization: 'Bearer ' + (created.token ?? 'invalid') } });
      assert.equal(response.status, flags.endsWith('=off') ? 404 : 200, flags);
      if (flags.endsWith('=preview')) {
        const state = states.get('team-api')!;
        states.set('team-api', 'on');
        const memberToken = (await (await f.request('member', '/api/team-api-tokens', 'POST', { name: 'Outside preview' })).json()).token;
        states.set('team-api', state);
        const memberRead = await fetch(f.origin + '/api/v1/team-availability?date=2026-12-15', { headers: { Authorization: 'Bearer ' + (memberToken ?? 'invalid') } });
        assert.equal(memberRead.status, 404);
      }
    } finally { await f.close(); }
  }
});

test('dashboard availability preserves timed intervals, birthdays and source freshness without treating failures as empty data', async () => {
  const f = await coachingFixture();
  try {
    const importer = await (await f.request('lead', '/api/availability-tokens', 'POST', { name: 'Collector' })).json();
    const created = await (await f.request('member', '/api/team-api-tokens', 'POST', { name: 'Dashboard' })).json();
    const observedAt = new Date(Date.now() - 3 * 3600_000).toISOString();
    for (const [source, records] of [
      ['slack', [
        { sourceId: 'wfh', kind: 'remote', startDate: '2026-12-14', endDate: '2026-12-14' },
        { sourceId: 'offline', kind: 'offline', startDate: '2026-12-14', endDate: '2026-12-14', startTime: '10:30', endTime: '13:00', sourceUrl: 'https://jfp-digital.slack.com/archives/C02KWLU5DRT/p1797192654062839' },
      ]],
      ['google-calendar', [{ sourceId: 'birthday', kind: 'birthday', startDate: '2026-12-14', endDate: '2026-12-14' }]],
    ] as const) {
      assert.equal((await f.request('lead', '/api/availability-mappings', 'PUT', { source, externalPersonId: 'private-identity', memberId: f.ids.peer })).status, 200);
      assert.equal((await fetch(f.origin + '/api/v1/availability-imports', { method: 'POST', headers: { Authorization: 'Bearer ' + importer.token, 'Content-Type': 'application/json' }, body: JSON.stringify({
        source, complete: true, observedAt, coverageStart: '2026-12-14', coverageEnd: '2026-12-15', records: records.map(record => ({ ...record, externalPersonId: 'private-identity' })),
      }) })).status, 201);
    }
    const read = () => fetch(f.origin + '/api/v1/team-availability?date=2026-12-14', { headers: { Authorization: 'Bearer ' + created.token } });
    const view = await body(await read());
    assert.deepEqual(view.notices.map((notice: { kind: string }) => notice.kind).sort(), ['birthday', 'offline', 'remote']);
    assert.deepEqual(view.notices.find((notice: { kind: string }) => notice.kind === 'offline'), {
      memberId: f.ids.peer, source: 'slack', kind: 'offline', startDate: '2026-12-14', endDate: '2026-12-14',
      startTime: '10:30', endTime: '13:00', sourceUrl: 'https://jfp-digital.slack.com/archives/C02KWLU5DRT/p1797192654062839', observedAt,
      evidence: [{ source: 'slack', kind: 'offline', startDate: '2026-12-14', endDate: '2026-12-14', startTime: '10:30', endTime: '13:00', sourceUrl: 'https://jfp-digital.slack.com/archives/C02KWLU5DRT/p1797192654062839', observedAt }],
    });
    assert.ok(view.sources.every((source: { stale: boolean }) => source.stale));
    await f.migration.query('ALTER TABLE availability_imports RENAME TO unavailable_imports');
    try { assert.equal((await read()).status, 503); }
    finally { await f.migration.query('ALTER TABLE unavailable_imports RENAME TO availability_imports'); }
    assert.equal((await read()).status, 200);
  } finally { await f.close(); }
});

test('dashboard and personal reads reconcile matching calendar and payroll absence across a weekend with both sources', async () => {
  const f = await coachingFixture();
  try {
    const importer = await (await f.request('lead', '/api/availability-tokens', 'POST', { name: 'Collector' })).json();
    const created = await (await f.request('member', '/api/team-api-tokens', 'POST', { name: 'Dashboard' })).json();
    const observedAt = new Date(Date.now() - 10000).toISOString();
    const snapshots = [
      { source: 'ipayroll', records: [
        { sourceId: 'friday', kind: 'leave', startDate: '2026-12-11', endDate: '2026-12-11' },
        { sourceId: 'monday', kind: 'leave', startDate: '2026-12-14', endDate: '2026-12-14' },
      ] },
      { source: 'google-calendar', records: [{ sourceId: 'calendar-out', kind: 'out-of-office', startDate: '2026-12-11', endDate: '2026-12-14', sourceUrl: 'https://calendar.google.com/calendar/event?eid=synthetic' }] },
    ];
    async function publish(snapshot: typeof snapshots[number], timestamp = observedAt) {
      assert.equal((await fetch(f.origin + '/api/v1/availability-imports', { method: 'POST', headers: { Authorization: 'Bearer ' + importer.token, 'Content-Type': 'application/json' }, body: JSON.stringify({
        ...snapshot, complete: true, observedAt: timestamp, coverageStart: '2026-12-01', coverageEnd: '2026-12-31', records: snapshot.records.map(record => ({ ...record, externalPersonId: 'member-source-id' })),
      }) })).status, 201);
    }
    for (const snapshot of snapshots) {
      await f.request('lead', '/api/availability-mappings', 'PUT', { source: snapshot.source, externalPersonId: 'member-source-id', memberId: f.ids.member });
      await publish(snapshot);
    }
    const read = async (date: string) => body(await fetch(f.origin + '/api/v1/team-availability?date=' + date, { headers: { Authorization: 'Bearer ' + created.token } }));
    for (const date of ['2026-12-11', '2026-12-12', '2026-12-14']) {
      const view = await read(date);
      assert.equal(view.notices.length, 1);
      const notice = view.notices[0]!;
      assert.equal(notice.kind, 'leave');
      assert.equal(notice.startDate, '2026-12-11');
      assert.equal(notice.endDate, '2026-12-14');
      assert.equal(notice.evidence.length, 3);
      assert.deepEqual([...new Set(notice.evidence.map(item => item.source))].sort(), ['google-calendar', 'ipayroll']);
      assert.equal(JSON.stringify(view).includes('member-source-id'), false);
    }
    const own = await (await f.request('member', '/api/my-availability')).json();
    assert.equal(own.notices.length, 1);
    assert.equal(own.notices[0].evidence.length, 3);
    await publish({ source: 'ipayroll', records: [] }, new Date().toISOString());
    const corrected = await read('2026-12-14');
    assert.equal(corrected.notices.length, 1);
    assert.equal(corrected.notices[0]!.kind, 'out-of-office', 'a cancelled payroll record cannot leave an approved merged notice behind');
    assert.deepEqual(corrected.notices[0]!.evidence.map(item => item.source), ['google-calendar']);
  } finally { await f.close(); }
});

test('reconciliation preserves differing ranges, missing weekdays, partial days and other members', async () => {
  const f = await coachingFixture();
  try {
    const importer = await (await f.request('lead', '/api/availability-tokens', 'POST', { name: 'Collector' })).json();
    const created = await (await f.request('member', '/api/team-api-tokens', 'POST', { name: 'Dashboard' })).json();
    const observedAt = new Date().toISOString();
    for (const source of ['ipayroll', 'google-calendar']) {
      for (const role of ['member', 'peer'] as const)
        await f.request('lead', '/api/availability-mappings', 'PUT', { source, externalPersonId: role, memberId: f.ids[role] });
      const records = source === 'ipayroll' ? [
        { sourceId: 'short-payroll', externalPersonId: 'member', kind: 'leave', startDate: '2026-12-01', endDate: '2026-12-02' },
        { sourceId: 'gap-start', externalPersonId: 'member', kind: 'leave', startDate: '2026-12-07', endDate: '2026-12-07' },
        { sourceId: 'gap-end', externalPersonId: 'member', kind: 'leave', startDate: '2026-12-09', endDate: '2026-12-09' },
        { sourceId: 'half-day', externalPersonId: 'member', kind: 'leave', startDate: '2026-12-14', endDate: '2026-12-14', startTime: '09:00', endTime: '13:00' },
        { sourceId: 'other-person', externalPersonId: 'peer', kind: 'leave', startDate: '2026-12-21', endDate: '2026-12-21' },
      ] : [
        { sourceId: 'extended-calendar', externalPersonId: 'member', kind: 'out-of-office', startDate: '2026-12-01', endDate: '2026-12-03' },
        { sourceId: 'weekday-gap-calendar', externalPersonId: 'member', kind: 'out-of-office', startDate: '2026-12-07', endDate: '2026-12-09' },
        { sourceId: 'full-day-calendar', externalPersonId: 'member', kind: 'out-of-office', startDate: '2026-12-14', endDate: '2026-12-14' },
        { sourceId: 'member-calendar', externalPersonId: 'member', kind: 'out-of-office', startDate: '2026-12-21', endDate: '2026-12-21' },
      ];
      assert.equal((await fetch(f.origin + '/api/v1/availability-imports', { method: 'POST', headers: { Authorization: 'Bearer ' + importer.token, 'Content-Type': 'application/json' }, body: JSON.stringify({ source, complete: true, observedAt, coverageStart: '2026-12-01', coverageEnd: '2026-12-31', records }) })).status, 201);
    }
    for (const date of ['2026-12-01', '2026-12-07', '2026-12-14', '2026-12-21']) {
      const view = await body(await fetch(f.origin + '/api/v1/team-availability?date=' + date, { headers: { Authorization: 'Bearer ' + created.token } }));
      assert.equal(view.notices.length, 2, date);
      assert.ok(view.notices.every(notice => notice.evidence.length === 1), date);
    }
    const own = await (await f.request('member', '/api/my-availability')).json();
    assert.equal(own.notices.length, 8);
    assert.ok(own.notices.every((notice: { memberId: string }) => notice.memberId === f.ids.member));
  } finally { await f.close(); }
});
