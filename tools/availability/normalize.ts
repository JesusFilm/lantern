import type {SourceCollection, AvailabilityRecord, Snapshot} from './contracts.ts';
import {day, plusDays, dates, instant, nzParts, requireValue, readLimited, emit, mainModule} from './runtime.ts';
export const HEADER = 'Approved iPayroll leave. Managed by Lantern.';
const MARKER = /^Approved iPayroll leave\. Managed by Lantern\.\nLantern payroll key: ([0-9a-f]{64})\nPayroll observed: ([^\n]+)$/;
export const marker = (event: {description?: string | null}) => MARKER.exec(event.description ?? '');

function calendarRecords(payload: SourceCollection): AvailabilityRecord[] {
  requireValue(payload.subjects && payload.events);
  const aliases = new Map<string, string>();
  for (const subject of payload.subjects) { requireValue(subject.aliases); for (const alias of subject.aliases) {
    const key = alias.trim().toLocaleLowerCase('en');
    requireValue(key && !aliases.has(key)); aliases.set(key, subject.externalPersonId);
  }}
  const records: AvailabilityRecord[] = [];
  for (const event of payload.events) {
    if (event.status !== 'confirmed') continue;
    requireValue(Object.hasOwn(event, 'description') && (event.description === null || typeof event.description === 'string'), 'Authoritative Calendar description required.');
    if (marker(event)) continue;
    const title = (event.summary ?? '').trim().toLocaleLowerCase('en');
    const birthday = /^birthday - (.+)$/.exec(title);
    const out = /^(.+?) out(?:$| \([^()]+\)$| on .+)/.exec(title);
    const alias = (birthday?.[1] ?? out?.[1])?.trim();
    if (!alias || !aliases.has(alias)) continue;
    const kind = birthday ? 'birthday' : 'out-of-office';
    const person = aliases.get(alias); requireValue(person && event.id);
    const record: AvailabilityRecord = {sourceId: event.id, externalPersonId: person, kind};
    requireValue(event.end_time_unspecified !== true);
    if (event.start_date && event.end_date) {
      requireValue(day(event.end_date) > day(event.start_date));
      Object.assign(record, {startDate: event.start_date, endDate: plusDays(event.end_date, -1)});
    } else {
      const first = instant(event.start), last = instant(event.end);
      requireValue(last > first);
      const start = nzParts(first), end = nzParts(last);
      const exactMidnight = end.time === '00:00' && end.second === '00' && !/\.\d*[1-9]\d*(?:Z|[+-])/.test(event.end!);
      Object.assign(record, {startDate: start.date, endDate: exactMidnight ? plusDays(end.date, -1) : end.date, startTime: start.time});
      if (!exactMidnight) record.endTime = end.time;
    }
    requireValue(record.startDate && record.endDate);
    requireValue(!birthday || record.startDate === record.endDate && !record.startTime);
    if (record.startDate > payload.coverageEnd || record.endDate < payload.coverageStart) continue;
    const link = event.display_url || event.url;
    if (link) {
      const url = new URL(link);
      requireValue(url.protocol === 'https:' && ['www.google.com', 'calendar.google.com'].includes(url.host) && !url.username && !url.password && url.pathname === '/calendar/event' && url.searchParams.getAll('eid').length === 1);
      record.sourceUrl = 'https://calendar.google.com/calendar/event?' + new URLSearchParams({eid: url.searchParams.get('eid')!});
    }
    records.push(record);
  }
  return records;
}
function slackRecords(payload: SourceCollection): AvailabilityRecord[] {
  requireValue(payload.channelId === 'C02KWLU5DRT' && payload.subjects && payload.messages);
  const people = new Set(payload.subjects.map(subject => subject.externalPersonId));
  const records: AvailabilityRecord[] = [];
  const clock = '(\\d{1,2})(?::(\\d{2}))?\\s*(am|pm)';
  const minutes = ([hour, minute = '0', period]: (string | undefined)[]) => {
    requireValue(hour && period);
    requireValue(+hour >= 1 && +hour <= 12 && +minute <= 59);
    return (+hour % 12 + (period === 'pm' ? 12 : 0)) * 60 + +minute;
  };
  const clockText = (value: number) => `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
  for (const message of [...payload.messages].sort((a, b) => a.ts.localeCompare(b.ts))) {
    if (!people.has(message.user) || message.subtype || message.bot_id) continue;
    const text = (message.text ?? '').replaceAll('’', "'").toLowerCase();
    if (text.trimStart().startsWith('>')) continue;
    requireValue(/^\d+\.\d{6}$/.test(message.ts));
    const timestamp = Number(message.ts) * 1000, posted = nzParts(timestamp);
    const effective = plusDays(posted.date, text.includes('tomorrow') && !text.includes('today') ? 1 : 0);
    if (effective < payload.coverageStart || effective > payload.coverageEnd) continue;
    const base = {externalPersonId: message.user, startDate: effective, endDate: effective, sourceUrl: `https://jfp-digital.slack.com/archives/C02KWLU5DRT/p${message.ts.replace('.', '')}`};
    const remote = /\bi(?:'m| am|'ll be| will be) (?:wfh|working from home)\s+(today|tomorrow)\b/.test(text);
    if (remote) records.push({sourceId: message.ts + ':remote', ...base, kind: 'remote'});
    const interval = new RegExp("\\bi(?:'ll be| will be|'m| am) offline from\\s+" + clock + '\\s*(?:to|[–-])\\s*' + clock).exec(text);
    const relative = /\bi(?:'ll be| will be|'m| am) offline for the next\s+(\d{1,2})\s+hours?\b/.exec(text);
    if (interval) {
      const start = minutes(interval.slice(1, 4)), end = minutes(interval.slice(4));
      requireValue(end > start);
      records.push({sourceId: message.ts + ':offline', ...base, kind: 'offline', startTime: clockText(start), endTime: clockText(end)});
    } else if (relative && effective === posted.date && Number(relative[1]) > 0 && Number(relative[1]) <= 12) {
      const end = nzParts(timestamp + Number(relative[1]) * 3600000);
      records.push({sourceId: message.ts + ':offline', ...base, kind: 'offline', startTime: posted.time, endDate: end.date, endTime: end.time});
    } else requireValue(!text.includes('offline') && !((text.includes('wfh') || text.includes('working from home')) && !remote));
  }
  return records;
}
function payrollRecords(payload: SourceCollection): AvailabilityRecord[] {
  requireValue(payload.entries);
  const records: AvailabilityRecord[] = [], ids = new Set<string>();
  for (const entry of payload.entries) {
    requireValue(['processed', 'approved', 'pending', 'declined', 'cancelled'].includes(entry.status));
    if (entry.publicHoliday || ['pending', 'declined', 'cancelled'].includes(entry.status)) continue;
    requireValue(day(entry.endDate) >= day(entry.startDate));
    if (entry.startDate > payload.coverageEnd || entry.endDate < payload.coverageStart) continue;
    requireValue(['hours', 'days'].includes(entry.unit));
    const expected = entry[entry.unit === 'hours' ? 'workingHours' : 'workingDays'];
    requireValue([entry.amount, expected].every(value => typeof value === 'number' && Number.isFinite(value) && value > 0) && entry.amount <= expected && !ids.has(entry.id));
    ids.add(entry.id);
    const record: AvailabilityRecord = {sourceId: entry.id, externalPersonId: entry.employeeId, kind: 'leave', startDate: entry.startDate, endDate: entry.endDate};
    if (entry.amount < expected) record.partialDuration = {amount: entry.amount, unit: entry.unit};
    records.push(record);
  }
  const people = new Set();
  for (const schedule of payload.schedules ?? []) {
    const person = schedule.externalPersonId;
    requireValue(typeof person === 'string' && person && person.length <= 180 && !people.has(person) && schedule.startDate >= payload.coverageStart && schedule.endDate <= payload.coverageEnd && Array.isArray(schedule.days) && schedule.days.length === dates(schedule.startDate, schedule.endDate).length);
    people.add(person);
    for (const {workingHours: hours, workingDays: count} of schedule.days) requireValue([hours, count].every(value => typeof value === 'number' && Number.isFinite(value)) && hours >= 0 && hours <= 24 && count >= 0 && count <= 1 && (hours === 0) === (count === 0));
    records.push({sourceId: 'work-schedule:' + person, externalPersonId: person, kind: 'work-schedule', startDate: schedule.startDate, endDate: schedule.endDate, days: schedule.days.map(({workingHours, workingDays}) => ({workingHours, workingDays}))});
  }
  return records;
}
export function normalize(payload: SourceCollection): Snapshot {
  requireValue(payload.complete === true && !payload.next_page_token);
  dates(payload.coverageStart, payload.coverageEnd);
  const readers: Record<string, (input: SourceCollection) => AvailabilityRecord[]> = {'google-calendar': calendarRecords, slack: slackRecords, ipayroll: payrollRecords};
  const reader = readers[payload.source];
  requireValue(Object.hasOwn(readers, payload.source) && reader);
  return {source: payload.source, complete: true, observedAt: payload.observedAt, coverageStart: payload.coverageStart, coverageEnd: payload.coverageEnd, records: reader(payload)};
}
if (mainModule(import.meta.url)) {
  try { emit(normalize(JSON.parse(await readLimited(process.stdin)))); }
  catch { console.error('Collection could not be normalized. Verify complete pagination, explicit aliases and source dates. Nothing was imported.'); process.exitCode = 1; }
}
