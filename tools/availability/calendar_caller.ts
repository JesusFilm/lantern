import type {Connector, ConnectorArgs, ConnectorResult, CalendarEvent, Prepared, CalendarCollection, AuthorizeRequest, RelayReply, CallerResult} from './contracts.ts';
import type {CalendarSession} from './team_calendar.ts';
import {parseArgs} from 'node:util';
import {heldSession, marker} from './team_calendar.ts';
import {requireValue, emit, mainModule} from './runtime.ts';
import {JsonLines, signals} from './stdio.ts';
const LIMIT = 2000000;

/** Serial bridge: request {id, method, args}; reply {id, ok:true, result:object}. */
export class ConnectorBridge implements Connector {
  sequence = 0;
  lines: JsonLines;
  signal: AbortSignal;
  constructor(lines: JsonLines, signal: AbortSignal) { this.lines = lines; this.signal = signal; this.sequence = 0; }
  async call(method: string, args: ConnectorArgs): Promise<ConnectorResult> {
    this.signal.throwIfAborted();
    this.lines.signal.throwIfAborted();
    const id = ++this.sequence;
    emit({id, method, args});
    const reply = await this.lines.next() as RelayReply;
    this.signal.throwIfAborted();
    requireValue(Number.isInteger(reply.id) && reply.id === id && reply.ok === true);
    const result = reply.result;
    requireValue(result && typeof result === 'object' && !Array.isArray(result) && !result.isError && !result.error && (!Object.hasOwn(result, 'complete') || result.complete === true));
    return result;
  }
}
export async function pages(bridge: Connector, args: ConnectorArgs): Promise<CalendarEvent[]> {
  const events: CalendarEvent[] = [], tokens = new Set();
  for (let pageNumber = 0; pageNumber < 1000; pageNumber++) {
    const page = await bridge.call('search', args);
    requireValue(Array.isArray(page.events) && page.events.every(e => e && typeof e === 'object' && !Array.isArray(e)));
    events.push(...page.events); requireValue(events.length <= 10000);
    const token = page.next_page_token;
    if (token === undefined || token === null || token === '') {
      // Search previews can omit descriptions even when the provider matched them.
      // Fetch every hit, including manual events and all-date lookup results.
      const details: CalendarEvent[] = [];
      for (const event of events) {
        requireValue(typeof event.id === 'string' && event.id);
        const full = await bridge.call('fetch', {link_id: args.link_id, calendar_id: args.calendar_id, event_id: event.id});
        requireValue(full.id === event.id && Object.hasOwn(full, 'description') && (full.description === null || typeof full.description === 'string'));
        details.push(full);
      }
      return details;
    }
    requireValue(typeof token === 'string' && !tokens.has(token)); tokens.add(token);
    args = {...args, next_page_token: token};
  }
  throw new Error('Too many calendar pages.');
}
export async function collect(bridge: Connector, prepared: Prepared, account: ConnectorArgs): Promise<CalendarCollection> {
  const events = await pages(bridge, {...account, time_min: prepared.timeMin, time_max: prepared.timeMax, max_results: 100});
  const present = new Set(events.filter(e => e.status !== 'cancelled').map(e => marker(e)?.[1]));
  const identityLookups: NonNullable<CalendarCollection["identityLookups"]> = {};
  for (const key of prepared.identityKeys) if (!present.has(key)) identityLookups[key] = {complete: true, events: await pages(bridge, {...account, query: 'Lantern payroll key: ' + key, max_results: 100})};
  const collection = {complete: true, coverageStart: prepared.coverageStart, coverageEnd: prepared.coverageEnd, events, identityLookups};
  requireValue(Buffer.byteLength(JSON.stringify(collection)) <= LIMIT);
  return collection;
}
async function checkedSource(bridge: Connector, prepared: Prepared) {
  const source = await bridge.call('payroll_observation', {coverageStart: prepared.coverageStart, coverageEnd: prepared.coverageEnd});
  requireValue(source.source === 'ipayroll' && source.stale === false && source.observedAt === prepared.observedAt);
  return source.observedAt;
}
export async function run(bridge: Connector, session: CalendarSession, linkId: string | undefined, calendarId: string | undefined, signal: AbortSignal): Promise<CallerResult> {
  session.signal = AbortSignal.any([session.signal, signal]);
  const prepared = session.prepared;
  requireValue(calendarId === prepared.calendarId && typeof linkId === 'string' && linkId && !linkId.startsWith('<'));
  const account = {link_id: linkId, calendar_id: calendarId};
  const observed = await checkedSource(bridge, prepared);
  const authority = {sessionId: prepared.sessionId, checkedObservedAt: observed};
  const planned = await session.request({command: 'plan', ...authority, collection: await collect(bridge, prepared, account)});
  let writes = 0;
  for (const action of planned.actions) {
    const request: AuthorizeRequest = {command: 'authorize', ...authority, action};
    if (action.action !== 'create') request.event = await bridge.call('fetch', {...account, event_id: action.args.event_id});
    await checkedSource(bridge, prepared);
    const {authorized} = await session.request(request);
    signal.throwIfAborted();
    const result = await bridge.call(authorized.action + '_event', {...authorized.args, link_id: linkId});
    if (authorized.action === 'delete') requireValue(Object.hasOwn(result, 'result') && result.result === null);
    else {
      requireValue(result.id && (authorized.action !== 'update' || result.id === authorized.args.event_id));
      requireValue(result.transparency === authorized.args.transparency, 'Write did not acknowledge the requested free/busy setting.');
    }
    writes++;
  }
  const readback = await collect(bridge, prepared, account);
  await checkedSource(bridge, prepared);
  signal.throwIfAborted();
  const verified = await session.request({command: 'verify', ...authority, collection: readback});
  signal.throwIfAborted();
  return {status: 'passed', writes, ...(verified.unverifiedFields ? {unverifiedFields: verified.unverifiedFields} : {})};
}
if (mainModule(import.meta.url)) {
  const interrupted = signals();
  try {
    const {values} = parseArgs({options: {'link-id': {type: 'string'}, 'calendar-id': {type: 'string'}}});
    const result = await heldSession(async (session, lockSignal) => {
      const signal = AbortSignal.any([lockSignal, interrupted.signal]);
      const lines = new JsonLines(process.stdin, signal);
      try { return await run(new ConnectorBridge(lines, lines.signal), session, values['link-id'], values['calendar-id'], lines.signal); }
      finally { lines.close(); }
    }, interrupted.signal);
    emit(result);
  } catch { console.error('Calendar caller failed; no success recorded. Stop writes and restart with fresh collection.'); process.exitCode = 1; }
  finally { interrupted.close(); }
}
