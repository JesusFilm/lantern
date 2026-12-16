import type {Snapshot, TeamView, Mapping, PublisherConfig} from './contracts.ts';
import {join, isAbsolute} from 'node:path';
import {readFile} from 'node:fs/promises';
import {isDeepStrictEqual} from 'node:util';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {configDirectory, cacheDirectory, savePrivate, readJson, withLock, instant, nzParts, plusDays, dates, requireValue, boundedResponse, mainModule} from './runtime.ts';
import {publish} from './publish.ts';
import {signals} from './stdio.ts';
import {keyring} from './keyring.ts';
const execute = promisify(execFile);
const ORIGIN = 'https://ds-lantern.jesusfilm.org';

export function current(view: TeamView, people: Record<string, string>, today: string) {
  const source = view.sources.find(item => item.source === 'ipayroll');
  if (!source?.observedAt || source.stale !== false || !Object.keys(people).length) return false;
  const workdays = new Map((view.workdays ?? []).map(item => [item.memberId, item]));
  return nzParts(instant(source.observedAt)).date === today && Object.values(people).every(member => {
    const item = workdays.get(member);
    return item?.source === 'ipayroll' && item.stale === false && ['working', 'non-working'].includes(item.status) && item.observedAt === source.observedAt;
  });
}
export async function verify(snapshot: Snapshot, people: Record<string, string>, read: (day: string) => Promise<TeamView>, today: string) {
  const views = new Map<string, TeamView>();
  const dated = async (date: string): Promise<TeamView> => {if (!views.has(date)) views.set(date, await read(date)); return views.get(date)!;};
  const observed = snapshot.observedAt;
  const source = (await dated(today)).sources.find(item => item.source === 'ipayroll');
  requireValue(source?.observedAt === observed && source.stale === false);
  const schedules = snapshot.records.filter(record => record.kind === 'work-schedule');
  requireValue(Object.keys(people).length && schedules.length === Object.keys(people).length && new Set(schedules.map(r => r.externalPersonId)).size === schedules.length && schedules.every(r => Object.hasOwn(people, r.externalPersonId)));
  for (const record of snapshot.records) {
    const member = people[record.externalPersonId]; requireValue(member);
    requireValue(record.startDate && record.endDate);
    if (record.kind === 'work-schedule') {
      requireValue(record.days);
      const days = dates(record.startDate, record.endDate); requireValue(record.days.length === days.length);
      for (const [offset, date] of days.entries()) {
        const work = (await dated(date)).workdays?.find(item => item.memberId === member), hours = record.days[offset]!.workingHours;
        requireValue(work?.source === 'ipayroll' && work.stale === false && work.observedAt === observed && work.status === (hours > 0 ? 'working' : 'non-working') && work.scheduledHours === hours);
      }
    } else if (record.kind === 'leave') {
      requireValue((await dated(record.startDate < snapshot.coverageStart ? snapshot.coverageStart : record.startDate)).notices.some(notice => notice.memberId === member && notice.evidence.some(evidence => evidence.source === 'ipayroll' && evidence.startDate === record.startDate && evidence.endDate === record.endDate && isDeepStrictEqual(evidence.partialDuration ?? null, record.partialDuration ?? null))));
    } else throw new Error('Unexpected payroll kind.');
  }
  return {schedules: schedules.length, verifiedDates: views.size};
}
/** Dependency boundary permits complete synthetic runs without live credentials. */
interface WorkerDependencies {
  people: Record<string, string>;
  read: (day: string) => Promise<TeamView>;
  collect: (first: string, last: string, signal: AbortSignal) => Promise<Snapshot>;
  send: (snapshot: Snapshot, signal: AbortSignal) => Promise<unknown>;
  today?: string;
  cache?: string;
  signal?: AbortSignal;
}
export async function runWorker({people, read, collect, send, today = nzParts(Date.now()).date, cache = cacheDirectory(), signal: externalSignal = new AbortController().signal}: WorkerDependencies) {
  const state = (status: string, values: Record<string, unknown> = {}, signal?: AbortSignal) => savePrivate('last-payroll-run.json', {status, checkedAt: new Date().toISOString(), ...values}, cache, signal);
  return withLock('run-payroll.lock', async lockSignal => {
    const signal = AbortSignal.any([lockSignal, externalSignal]);
    try {
      signal.throwIfAborted();
      const view = await read(today);
      signal.throwIfAborted();
      const cached = await readJson<Snapshot>(join(cache, 'verified-payroll.json')).catch(() => null);
      const source = view.sources.find(item => item.source === 'ipayroll');
      if (source && current(view, people, today) && cached?.observedAt === source.observedAt) {
        await state('already-current', {observedAt: source.observedAt}, signal); signal.throwIfAborted(); return {status: 'already-current'};
      }
      const first = plusDays(today, -7), last = plusDays(today, 60);
      const snapshot = await collect(first, last, signal);
      signal.throwIfAborted();
      requireValue(snapshot.source === 'ipayroll' && snapshot.complete === true);
      const schedules = snapshot.records.filter(record => record.kind === 'work-schedule');
      requireValue(Object.keys(people).length && schedules.length === Object.keys(people).length && new Set(schedules.map(r => r.externalPersonId)).size === schedules.length && schedules.every(r => Object.hasOwn(people, r.externalPersonId)));
      await send(snapshot, signal);
      const verified = await verify(snapshot, people, read, today);
      signal.throwIfAborted();
      await savePrivate('verified-payroll.json', snapshot, cache, signal);
      signal.throwIfAborted();
      await state('passed', {observedAt: snapshot.observedAt, records: snapshot.records.length, coverageStart: first, coverageEnd: last, ...verified}, signal);
      signal.throwIfAborted();
      return {status: 'passed', records: snapshot.records.length, ...verified};
    } catch {
      throw new Error('Payroll import or verification failed. No successful run recorded.');
    }
  }, cache, async () => {await state('failed');});
}
if (mainModule(import.meta.url)) {
  const interrupted = signals();
  try {
    const mappings = await readJson<Mapping[]>(join(configDirectory(), 'verified-mappings.json'));
    const payroll = mappings.filter(item => item.source === 'ipayroll');
    const people = Object.fromEntries(payroll.map(item => [item.externalPersonId, item.memberId]));
    requireValue(payroll.length === Object.keys(people).length);
    const tokenFile = process.env.LANTERN_TEAM_API_TOKEN_FILE;
    requireValue(tokenFile && isAbsolute(tokenFile), 'Bind the private Team API token file.');
    const token = (await readFile(tokenFile, 'utf8')).trim();
    requireValue(token);
    const result = await runWorker({people, signal: interrupted.signal,
      read: async date => JSON.parse(await boundedResponse(await fetch(ORIGIN + '/api/v1/team-availability?date=' + date, {redirect: 'manual', signal: AbortSignal.timeout(30000), headers: {Authorization: 'Bearer ' + token, 'User-Agent': 'Lantern-Availability-Importer/1.0'}}))),
      collect: async (first, last, signal) => {
        const {stdout} = await execute(process.execPath, [new URL('./ipayroll.ts', import.meta.url).pathname, '--start', first, '--end', last], {signal, timeout: 1800000, maxBuffer: 1000000}); return JSON.parse(stdout);
      },
      send: async (snapshot, signal) => {const config = await keyring<PublisherConfig>('availability-import'); requireValue(config); return publish(snapshot, config, fetch, signal);},
    });
    console.log(JSON.stringify(result));
  } catch { console.error('Payroll import or verification failed. No successful run was recorded.'); process.exitCode = 1; }
  finally {interrupted.close();}
}
