import type {Snapshot, CalendarEvent, CalendarCollection, EventFields, Action, Mapping, Prepared, SessionPrepared, SessionRequest, PlanRequest, AuthorizeRequest, VerifyRequest, PlanReply, AuthorizeReply, VerifyReply, SessionReply} from './contracts.ts';
import {createHash, randomBytes} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {unlink} from 'node:fs/promises';
import {HEADER, marker} from './normalize.ts';
export {marker} from './normalize.ts';
import {dates, instant, day, plusDays, nzMidnight, requireValue, configDirectory, cacheDirectory, readJson, readLimited, savePrivate, withLock, emit, mainModule} from './runtime.ts';
import {JsonLines, signals} from './stdio.ts';

export const CALENDAR_ID = 'cru.org_98fjl9d7p3nsa4j3jc762dkvt4@group.calendar.google.com';
export function validate(snapshot: Snapshot, subjects: Record<string, string>, now = Date.now()) {
  requireValue(snapshot.source === 'ipayroll' && snapshot.complete === true);
  const age = now - instant(snapshot.observedAt);
  requireValue(age >= -300000 && age <= 36 * 3600000);
  dates(snapshot.coverageStart, snapshot.coverageEnd);
  const schedules = snapshot.records.filter(record => record.kind === 'work-schedule').map(record => record.externalPersonId);
  requireValue(Object.keys(subjects).length > 0 && schedules.length === Object.keys(subjects).length && new Set(schedules).size === schedules.length && schedules.every(person => Object.hasOwn(subjects, person)));
}
export function desired(snapshot: Snapshot, subjects: Record<string, string>) {
  const result = new Map<string, EventFields>();
  for (const record of snapshot.records) {
    if (record.kind === 'work-schedule') continue;
    requireValue(record.kind === 'leave' && record.startDate && record.endDate);
    requireValue(day(record.endDate) >= day(record.startDate) && record.startDate <= snapshot.coverageEnd && record.endDate >= snapshot.coverageStart);
    requireValue(typeof record.sourceId === 'string' && record.sourceId);
    const key = createHash('sha256').update(record.externalPersonId + '\0' + record.sourceId).digest('hex');
    const name = subjects[record.externalPersonId];
    requireValue(!result.has(key) && typeof name === 'string' && name.trim());
    let title = name + ' Out';
    if (record.partialDuration !== undefined) {
      const {amount, unit} = record.partialDuration;
      requireValue(typeof amount === 'number' && Number.isFinite(amount) && amount > 0 && ['hours', 'days'].includes(unit));
      title += ` (${amount} ${unit}, part-day)`;
    }
    result.set(key, {title, start_date: record.startDate, end_date: plusDays(record.endDate, 1), description: `${HEADER}\nLantern payroll key: ${key}\nPayroll observed: ${snapshot.observedAt}`, transparency: 'transparent'});
  }
  return result;
}
type ManagedEvent = CalendarEvent & {id: string; start_date: string; end_date: string};
export function validateManagedEvent(event: CalendarEvent): asserts event is ManagedEvent {
  requireValue(typeof event.id === 'string' && event.id);
  requireValue(!event.recurring_event_id && !(event.recurrence?.length) && !event.locked && event.status === 'confirmed', 'Managed event eligibility changed.');
  const start = event.start_date, end = event.end_date;
  requireValue(event.end_time_unspecified !== true && start && end && [undefined, null, '', start].includes(event.start) && [undefined, null, '', end].includes(event.end));
  requireValue(day(end) > day(start));
}
const precondition = (event: CalendarEvent) => Object.fromEntries((['id', 'etag', 'description', 'summary', 'start_date', 'end_date', 'status', 'transparency'] as const).map(key => [key, event[key] ?? null]));
export function plan(snapshot: Snapshot, subjects: Record<string, string>, collection: CalendarCollection, now = Date.now(), {verification = false} = {}) {
  validate(snapshot, subjects, now);
  requireValue(collection.complete === true && !collection.next_page_token && collection.coverageStart === snapshot.coverageStart && collection.coverageEnd === snapshot.coverageEnd);
  const wanted = desired(snapshot, subjects), events = [...collection.events];
  const present = new Set(events.filter(event => event.status !== 'cancelled').map(event => marker(event)?.[1]));
  for (const key of wanted.keys()) if (!present.has(key)) {
    const lookup = collection.identityLookups?.[key];
    requireValue(lookup?.complete === true && !lookup.next_page_token && Array.isArray(lookup.events), 'Complete all-date identity lookup required.');
    events.push(...lookup.events.filter(event => marker(event)?.[1] === key));
  }
  const existing = new Map<string, ManagedEvent>();
  for (const event of events) {
    const match = marker(event);
    if (!match || event.status === 'cancelled') continue;
    requireValue(match[1] && match[2]);
    validateManagedEvent(event);
    requireValue(!existing.has(match[1]) && instant(match[2]) <= instant(snapshot.observedAt));
    existing.set(match[1], event);
  }
  const actions: Action[] = [];
  for (const [key, event] of wanted) {
    const previous = existing.get(key);
    if (!previous) actions.push({action: 'create', args: {calendar_id: CALENDAR_ID, ...event, attendees: [], add_google_meet: false, event_type: 'default', notify: false, reminders: {use_default: false, overrides: []}}});
    else if ((['title', 'description', 'start_date', 'end_date', 'transparency'] as const).some(field => {
      // Omitted free/busy forces an explicit write during planning. Read-back
      // can verify only exposed fields; the receipt reports this limitation.
      if (verification && field === 'transparency' && previous.transparency == null) return false;
      return previous[field === 'title' ? 'summary' : field] !== event[field];
    })) actions.push({action: 'update', expected: precondition(previous), args: {calendar_id: CALENDAR_ID, event_id: previous.id, ...event, notify: false}});
  }
  for (const [key, previous] of existing) if (!wanted.has(key) && collection.coverageStart <= previous.start_date && previous.end_date <= plusDays(collection.coverageEnd, 1)) actions.push({action: 'delete', expected: precondition(previous), args: {calendar_id: CALENDAR_ID, event_id: previous.id, notify: false}});
  return actions;
}
export async function loadVerified(): Promise<[Snapshot, Record<string, string>]> {
  const mappings = await readJson<Mapping[]>(join(configDirectory(), 'verified-mappings.json'));
  const members = new Map((await readJson<{members: {id: string; name: string}[]}>(join(configDirectory(), 'production-setup.json'))).members.map(member => [member.id, member]));
  const subjects: Record<string, string> = Object.create(null);
  for (const item of mappings) if (item.source === 'ipayroll') {
    requireValue(!Object.hasOwn(subjects, item.externalPersonId));
    const member = members.get(item.memberId); requireValue(member);
    subjects[item.externalPersonId] = member.name;
  }
  const snapshot = await readJson<Snapshot>(join(cacheDirectory(), 'verified-payroll.json'));
  validate(snapshot, subjects);
  return [snapshot, subjects];
}
export function preparation(snapshot: Snapshot, subjects: Record<string, string>): Prepared {
  const keys = [...desired(snapshot, subjects).keys()];
  return {calendarId: CALENDAR_ID, observedAt: snapshot.observedAt, coverageStart: snapshot.coverageStart, coverageEnd: snapshot.coverageEnd, timeMin: nzMidnight(snapshot.coverageStart), timeMax: nzMidnight(plusDays(snapshot.coverageEnd, 1)), desiredCount: keys.length, identityKeys: keys};
}
interface SessionDependencies {
  signal?: AbortSignal;
  removeReceipt?: () => Promise<void>;
  load?: () => Promise<[Snapshot, Record<string, string>]>;
  save?: (name: string, value: unknown) => Promise<void>;
}
export class CalendarSession {
  snapshot: Snapshot;
  subjects: Record<string, string>;
  load: () => Promise<[Snapshot, Record<string, string>]>;
  save: (name: string, value: unknown) => Promise<void>;
  pending: Action[];
  planned = false;
  done: boolean;
  prepared: SessionPrepared;
  signal: AbortSignal;
  removeReceipt: () => Promise<void>;
  receiptAttempted = false;
  constructor(snapshot: Snapshot, subjects: Record<string, string>, {load = loadVerified, save, signal = new AbortController().signal, removeReceipt}: SessionDependencies = {}) {
    this.snapshot = structuredClone(snapshot); this.subjects = structuredClone(subjects);
    this.signal = signal;
    this.removeReceipt = removeReceipt ?? (async () => {
      const path = join(cacheDirectory(), 'last-payroll-calendar-run.json');
      const receipt = await readJson<{sessionId?: string}>(path).catch(error => {if (error.code !== 'ENOENT') throw error; return null;});
      if (receipt?.sessionId === this.prepared.sessionId) await unlink(path);
    });
    this.load = load; this.save = save ?? ((name, value) => savePrivate(name, value, undefined, this.signal)); this.pending = []; this.done = false;
    this.prepared = {...preparation(snapshot, subjects), sessionId: randomBytes(16).toString('hex')};
  }
  request(request: PlanRequest): Promise<PlanReply>;
  request(request: AuthorizeRequest): Promise<AuthorizeReply>;
  request(request: VerifyRequest): Promise<VerifyReply>;
  request(request: SessionRequest): Promise<SessionReply>;
  async request(request: SessionRequest): Promise<SessionReply> {
    this.signal.throwIfAborted();
    requireValue(!this.done);
    if (request.command === 'abort') { this.done = true; return null; }
    requireValue(request.sessionId === this.prepared.sessionId && request.checkedObservedAt === this.snapshot.observedAt);
    const [snapshot, subjects] = await this.load();
    this.signal.throwIfAborted();
    // JSON object prototypes differ between disk and injected synthetic fixtures.
    requireValue(isDeepStrictEqual(snapshot, this.snapshot) && isDeepStrictEqual({...subjects}, {...this.subjects}), 'Payroll authority changed.');
    validate(snapshot, subjects);
    const authority = {observedAt: snapshot.observedAt, sessionId: this.prepared.sessionId};
    if (request.command === 'plan') {
      requireValue(!this.planned, 'Session already planned.');
      this.pending = plan(snapshot, subjects, request.collection);
      this.planned = true;
      return {...authority, actions: structuredClone(this.pending)};
    }
    if (request.command === 'authorize') {
      requireValue(this.pending.length && isDeepStrictEqual(request.action, this.pending[0]));
      if (request.action.action !== 'create') {
        requireValue(request.event);
        validateManagedEvent(request.event);
        requireValue(isDeepStrictEqual(precondition(request.event), request.action.expected));
      }
      this.pending.shift();
      return {...authority, authorized: structuredClone(request.action)};
    }
    if (request.command === 'verify') {
      requireValue(this.planned && this.pending.length === 0, 'Planned actions remain unauthorized.');
      requireValue(plan(snapshot, subjects, request.collection, Date.now(), {verification: true}).length === 0);
      const wanted = desired(snapshot, subjects);
      const events = [...request.collection.events, ...Object.values(request.collection.identityLookups ?? {}).flatMap(lookup => lookup?.events ?? [])];
      const unverified = events.some(event => event.status !== 'cancelled' && wanted.has(marker(event)?.[1] ?? '') && event.transparency == null);
      const limitations = unverified ? {unverifiedFields: ['transparency']} : {};
      this.receiptAttempted = true;
      try {
        await this.save('last-payroll-calendar-run.json', {sessionId: this.prepared.sessionId, status: 'passed', checkedAt: new Date().toISOString(), observedAt: snapshot.observedAt, coverageStart: snapshot.coverageStart, coverageEnd: snapshot.coverageEnd, records: wanted.size, ...limitations});
        this.signal.throwIfAborted();
      } catch (error) {
        this.done = true;
        await this.removeReceipt();
        throw error;
      }
      this.done = true;
      return {status: 'passed', observedAt: snapshot.observedAt, ...limitations};
    }
    throw new Error('Unknown session command.');
  }
}
export async function heldSession<T>(operation: (current: CalendarSession, signal: AbortSignal) => Promise<T>, externalSignal = new AbortController().signal) {
  let current: CalendarSession | undefined;
  return withLock('run-payroll.lock', async lockSignal => {
    const signal = AbortSignal.any([lockSignal, externalSignal]);
    signal.throwIfAborted();
    current = new CalendarSession(...await loadVerified(), {signal});
    signal.throwIfAborted();
    try { const result = await operation(current, signal); signal.throwIfAborted(); return result; }
    finally { current.done = true; }
  }, undefined, async () => {if (current?.receiptAttempted) await current.removeReceipt();});
}
export async function checkReader(reader: string | URL) {
  const event = {id: 'projection', status: 'confirmed', summary: 'Example Out (2 hours, part-day)', start_date: '2026-12-18', end_date: '2026-12-19', description: `${HEADER}\nLantern payroll key: ${'a'.repeat(64)}\nPayroll observed: 2026-12-16T00:00:00Z`};
  const payload = {source: 'google-calendar', complete: true, observedAt: '2026-12-16T00:00:00Z', coverageStart: '2026-12-18', coverageEnd: '2026-12-18', subjects: [{externalPersonId: 'example', aliases: ['Example']}], events: [event, {...event, id: 'manual', summary: 'Example Out', description: ''}]};
  const child = spawn(process.execPath, [reader instanceof URL ? fileURLToPath(reader) : reader], {stdio: ['pipe', 'pipe', 'ignore'], timeout: 5000});
  const ended = new Promise<number | null>((resolve, reject) => {child.once('error', reject); child.once('close', resolve);});
  child.stdin.end(JSON.stringify(payload));
  const output = await readLimited(child.stdout);
  requireValue(await ended === 0 && isDeepStrictEqual(JSON.parse(output).records, [{sourceId: 'manual', externalPersonId: 'example', kind: 'out-of-office', startDate: '2026-12-18', endDate: '2026-12-18'}]));
}
if (mainModule(import.meta.url)) {
  try {
    const command = process.argv[2];
    if (command === 'check-reader') { requireValue(process.argv[3] === '--reader'); requireValue(process.argv[4]); await checkReader(process.argv[4]); console.log('Rollback reader compatibility passed on synthetic input.'); }
    else if (command === 'prepare') emit(preparation(...await loadVerified()));
    else {
      requireValue(command === 'session', 'Standalone plan/verify cannot authorize writes.');
      const interrupted = signals();
      try { await heldSession(async (session, lockSignal) => {
        const lines = new JsonLines(process.stdin, AbortSignal.any([lockSignal, interrupted.signal]));
        session.signal = lines.signal;
        try {
          emit(session.prepared);
          while (!session.done) { const result = await session.request(await lines.next(300000) as SessionRequest); if (result !== null) emit(result); }
        } finally { lines.close(); }
      }, interrupted.signal); } finally { interrupted.close(); }
    }
  } catch { console.error('Calendar planning or verification failed. No success was recorded.'); process.exitCode = 1; }
}
