import type {Workday, PayrollEntry, PayrollCredential, PayrollCollection, SourceLeave} from './contracts.ts';
import {createHash, createHmac} from 'node:crypto';
import {parseArgs, isDeepStrictEqual} from 'node:util';
import {normalize} from './normalize.ts';
import {keyring} from './keyring.ts';
import {day, dates, requireValue, boundedResponse, withLock, emit, mainModule} from './runtime.ts';
const BASE = 'https://secure2.ipayroll.co.nz';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const compact = (text: string) => text.trim().replace(/\s+/gu, ' ');
function quantity(value: unknown) {
  requireValue(typeof value === 'number' || typeof value === 'string' && value.trim() !== '');
  const result = Number(value); requireValue(Number.isFinite(result)); return result;
}
function sourceDate(value: string) {
  const match = /^(\d{2})-([A-Z][a-z]{2})-(\d{4})$/.exec(value); requireValue(match && MONTHS.includes(match[2]!));
  const result = `${match[3]}-${String(MONTHS.indexOf(match[2]!) + 1).padStart(2, '0')}-${match[1]}`;
  day(result); return result;
}
function displayDate(value: string) { day(value); return `${value.slice(8)}-${MONTHS[Number(value.slice(5, 7)) - 1]}-${value.slice(0, 4)}`; }
function unescape(text: string) {
  const names: Record<string, string> = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0'};
  return text.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (all: string, entity: string) => {
    if (entity.startsWith('#')) return String.fromCodePoint(parseInt(entity.slice(entity[1]?.toLowerCase() === 'x' ? 2 : 1), entity[1]?.toLowerCase() === 'x' ? 16 : 10));
    return names[entity.toLowerCase()] ?? all;
  });
}
// Extract only the source's forms and result-table cells. No scripts execute.
interface Cell {attrs: Record<string, string>; text: string; links: string[]; labels: Record<string, string>[]}
interface Form {action: string; inputs: Record<string, string>[]}
export class Page {
  raw: string;
  forms: Form[] = [];
  rows: Cell[][] = [];
  links: string[] = [];
  inputs: Record<string, string>[] = [];
  constructor(raw: string) {
    this.raw = raw; this.forms = []; this.rows = []; this.links = []; this.inputs = [];
    let form: Form | null = null, row: Cell[] | null = null, cell: Cell | null = null, rawText: string | null = null;
    let table = false, seenTable = false;
    const tokens = /<!--[\s\S]*?-->|<\/?([a-z][\w:-]*)\b((?:"[^"]*"|'[^']*'|[^'">])*)>|([^<]+)/gi;
    for (const token of raw.matchAll(tokens)) {
      if (rawText) {
        if (token[0].toLowerCase() === `</${rawText}>`) rawText = null;
        continue;
      }
      if (token[3] !== undefined) { if (cell) cell.text += unescape(token[3]); continue; }
      if (!token[1]) continue;
      const tag = token[1].toLowerCase(), ending = token[0].startsWith('</');
      if (!ending && ['script', 'style'].includes(tag)) {rawText = tag; continue;}
      if (ending) {
        if (tag === 'form') form = null;
        if (['td', 'th'].includes(tag) && table && cell) { requireValue(row); row.push(cell); cell = null; }
        if (tag === 'tr' && table && row) { this.rows.push(row); row = null; }
        if (tag === 'table') table = false;
        continue;
      }
      const attrs = Object.fromEntries([...(token[2] ?? "").matchAll(/([^\s=/'">]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)].map(a => [a[1]!.toLowerCase(), unescape(a[2] ?? a[3] ?? a[4] ?? '')]));
      if (tag === 'form') {form = {action: attrs.action ?? '', inputs: []}; this.forms.push(form);}
      if (tag === 'input') { this.inputs.push(attrs); form?.inputs.push(attrs); }
      if (tag === 'table' && attrs.id === 'results') {requireValue(!seenTable); table = true; seenTable = true;}
      if (table && tag === 'tr') row = [];
      if (table && ['td', 'th'].includes(tag)) cell = {attrs, text: '', links: [], labels: []};
      if (tag === 'a' && attrs.href) {this.links.push(attrs.href); cell?.links.push(attrs.href);}
      if (cell && tag === 'span' && attrs.class?.split(/\s+/).includes('leave-label')) cell.labels.push(attrs);
    }
  }
  hidden(form: Form): Record<string, string> { return Object.fromEntries(form.inputs.filter(i => i.type === 'hidden' && i.name).map(i => [i.name!, i.value ?? ''])); }
}
export function totp(secret: string, seconds: number) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const character of secret.replace(/\s|=/g, '').toUpperCase()) {const value = alphabet.indexOf(character); requireValue(value >= 0); bits += value.toString(2).padStart(5, '0');}
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map(value => parseInt(value, 2)));
  requireValue(key.length > 0);
  const counter = Buffer.alloc(8); counter.writeBigUInt64BE(BigInt(Math.floor(seconds / 30)));
  const digest = createHmac('sha1', key).update(counter).digest(), offset = digest.at(-1)! & 15;
  return String((digest.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, '0');
}
export class Client {
  origin: string;
  now: () => number;
  url: string;
  cookies = new Map<string, {value: string; path: string; secure: boolean; expires: number}>();
  organisation: string | null;
  hours = new Map<string, Workday>();
  employeeEntities = new Map<string, string>();
  closedRequests: Map<string, string> | null;
  constructor(origin = BASE, now = () => Date.now() / 1000) {
    const url = new URL(origin);
    requireValue(url.origin === origin && (url.protocol === 'https:' || url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)));
    this.origin = origin; this.now = now; this.url = origin + '/login';
    this.organisation = null; this.closedRequests = null;
  }
  async request(path: string | URL, data?: Record<string, string>): Promise<string> {
    let target = new URL(path, this.url), body = data;
    const signal = AbortSignal.timeout(30000);
    for (let redirects = 0; redirects <= 10; redirects++) {
      requireValue(target.origin === this.origin && !target.username && !target.password);
      if (body !== undefined) requireValue(['/j_spring_security_check', '/2fa/verify'].includes(target.pathname) || /^\/\d+\/reports\/leave\/calendar$/.test(target.pathname), 'Source writes prohibited.');
      const cookie = [...this.cookies.values()].filter(c => target.pathname.startsWith(c.path) && (!c.secure || target.protocol === 'https:') && c.expires > Date.now()).map(c => c.value).join('; ');
      const response = await fetch(target, {method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : new URLSearchParams(body).toString(), signal, redirect: 'manual', headers: {'User-Agent': 'Lantern local read-only availability collector', ...(body === undefined ? {} : {'Content-Type': 'application/x-www-form-urlencoded'}), ...(cookie ? {Cookie: cookie} : {})}});
      for (const header of response.headers.getSetCookie()) {
        const [value, ...attrs] = header.split(';').map(part => part.trim()); requireValue(value);
        const options = Object.fromEntries(attrs.map(a => {const i = a.indexOf('='); return i < 0 ? [a.toLowerCase(), true] : [a.slice(0, i).toLowerCase(), a.slice(i + 1)];}));
        requireValue(!options.domain || String(options.domain).replace(/^\./, '') === target.hostname);
        const path = options.path ?? (target.pathname.slice(0, target.pathname.lastIndexOf('/') + 1) || '/');
        const expires = options['max-age'] !== undefined ? Date.now() + Number(options['max-age']) * 1000 : options.expires ? Date.parse(options.expires) : Infinity;
        this.cookies.set(value.split('=')[0] + ':' + path, {value, path, secure: Boolean(options.secure), expires});
      }
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        requireValue(response.headers.has('location') && redirects < 10);
        const location = response.headers.get('location'); requireValue(location); target = new URL(location, target);
        if ([301, 302, 303].includes(response.status)) body = undefined;
        continue;
      }
      this.url = target.href;
      return boundedResponse(response);
    }
    throw new Error('Redirect limit.');
  }
  async page(path: string | URL, data?: Record<string, string>) { return new Page(await this.request(path, data)); }
  async login(credential: PayrollCredential) {
    let page = await this.page('/login');
    let form = page.forms.find(f => f.inputs.some(i => i.name === 'j_password')); requireValue(form);
    page = await this.page(new URL(form.action, this.url), {...page.hidden(form), j_username: credential.username, j_password: credential.password});
    if (new URL(this.url).pathname === '/2fa/checkCode') {
      form = page.forms.find(f => new URL(f.action, this.url).pathname === '/2fa/verify'); requireValue(form);
      await this.page(new URL(form.action, this.url), {...page.hidden(form), code: totp(credential.totp_key, this.now())});
    }
    this.organisation = /^\/(\d+)\/people\/requests$/.exec(new URL(this.url).pathname)?.[1] ?? null;
    requireValue(this.organisation || new URL(this.url).pathname === '/webkiosk/');
  }
  async schedule(employee: string, start: string, end: string, requestPath?: string): Promise<Workday> {
    const key = `${employee}:${start}:${end}`;
    if (!this.hours.has(key)) {
      if (!this.employeeEntities.has(employee)) {
        if (!requestPath) {
          if (!this.closedRequests) {
            this.closedRequests = new Map();
            const closed = await this.page(`/${this.organisation}/people/requests?filter=closed`);
            for (const link of closed.links) {const match = new RegExp(`^/${this.organisation}/approver/(\\d+)/leave/request/\\d+$`).exec(link); if (match && !this.closedRequests.has(match[1]!)) this.closedRequests.set(match[1]!, link);}
          }
          requestPath = this.closedRequests.get(employee);
        }
        const projection = !requestPath;
        if (projection) requestPath = `/${this.organisation}/people/${employee}/leave/project`;
        else requireValue(new RegExp(`^/${this.organisation}/approver/${employee}/leave/request/\\d+$`).test(requestPath!));
        requireValue(requestPath);
        const person = await this.page(requestPath);
        const ids = new Set(person.inputs.filter(i => i.id === 'EID' && /^\d+$/.test(i.value ?? '')).map(i => i.value));
        requireValue(ids.size === 1 && new URL(this.url).pathname === requestPath && (!projection || person.forms.some(f => f.action === requestPath)));
        this.employeeEntities.set(employee, [...ids][0]!);
      }
      const query = new URLSearchParams({eid: this.employeeEntities.get(employee)!, leaveFromDate: displayDate(start), leaveToDate: displayDate(end)});
      const result = JSON.parse(await this.request(`/${this.organisation}/approver/${employee}/leave/request/ajax/calculateDaysAndHours?${query}`));
      this.hours.set(key, {workingHours: quantity(result.numberOfWorkingHours), workingDays: quantity(result.numberOfWorkingDays)});
    }
    return this.hours.get(key)!;
  }
  async collectTeam(start: string, end: string): Promise<PayrollCollection> {
    requireValue(this.organisation); const expected = dates(start, end), org = this.organisation;
    const approvedRequests = async () => {const page = await this.page(`/${org}/people/requests?filter=approved`); requireValue(/<option\s+value="approved"\s+selected="selected"/.test(page.raw) && page.rows.length); return page;};
    const fingerprint = (page: Page) => page.rows.map(row => JSON.stringify([row.map(c => compact(c.text)), row.flatMap(c => c.links).filter(link => new RegExp(`^/${org}/approver/\\d+/leave/request/\\d+$`).test(link)).sort()])).sort();
    const before = await approvedRequests(), path = `/${org}/reports/leave/calendar`;
    const initial = await this.page(path), form = initial.forms.find(f => f.inputs.some(i => i.name === 'dateFrom')); requireValue(form);
    const calendar = await this.page(path, {...initial.hidden(form), dateFrom: displayDate(start), dateTo: displayDate(end)});
    const values = Object.fromEntries(calendar.forms.flatMap(f => f.inputs).map(i => [i.name, i.value]));
    requireValue(values.dateFrom === displayDate(start) && values.dateTo === displayDate(end) && values.filter === '0');
    const headers = calendar.rows.filter(row => row.some(c => Object.hasOwn(c.attrs, 'data-date'))); requireValue(headers.length === 1);
    const header = headers[0]!, headerIndex = calendar.rows.indexOf(header);
    const columns = header.flatMap((c, i) => Object.hasOwn(c.attrs, 'data-date') ? [i] : []);
    const months = calendar.rows.slice(0, headerIndex).flatMap(row => row.map(c => compact(c.text))).filter(text => /^[A-Z][a-z]+ \d{4}$/.test(text));
    const expectedMonths = [...new Set(expected.map(d => LONG_MONTHS[Number(d.slice(5, 7)) - 1] + ' ' + d.slice(0, 4)))];
    requireValue(columns.length === expected.length && columns[0] === 4 && isDeepStrictEqual(months, expectedMonths));
    requireValue(columns.every((index, offset) => header[index]!.text.trim() === String(Number(expected[offset]!.slice(8)))));
    let entries: PayrollEntry[] = []; const people: PayrollCollection['people'] = [];
    for (const row of calendar.rows.slice(headerIndex + 1)) {
      requireValue(row.length === header.length);
      const employee = row[0]!.text.trim(); requireValue(/^\d+$/.test(employee) && row[1]!.links.includes(`/${org}/approver/${employee}/leave/history`));
      people.push({externalPersonId: `${org}:${employee}`, name: compact(row[1]!.text)});
      for (const [offset, index] of columns.entries()) for (const label of row[index]!.labels) {
        if (label.class?.includes('highlight-public_holiday')) continue;
        const title = unescape(label.title ?? ''), match = /^.*\(Processed (.+)\)\s*<br\s*\/?>\s*(\d+(?:\.\d+)?)([hd])$/.exec(title);
        if (!match) {requireValue(/\b(?:Requested|Approved|Pending)\b/.test(title)); continue;}
        const [, category, amount, unit] = match, date = expected[offset]!; requireValue(category && amount && unit);
        const id = createHash('sha256').update(`${employee}:${date}:${category}:${amount}:${unit}`).digest('hex');
        entries.push({id: 'processed:' + id, employeeId: `${org}:${employee}`, status: 'processed', startDate: date, endDate: date, amount: Number(amount), unit: unit === 'h' ? 'hours' : 'days', _category: category.toLowerCase(), ...await this.schedule(employee, date, date)});
      }
    }
    requireValue(people.length && new Set(people.map(p => p.externalPersonId)).size === people.length);
    const approved = await approvedRequests(); requireValue(isDeepStrictEqual(fingerprint(before), fingerprint(approved)));
    const names = approved.rows[0]!.map(c => compact(c.text));
    const indices = Object.fromEntries(['Leave Type', 'Hours/Days', 'First Day', 'Last Day', 'Status'].map(name => {requireValue(names.includes(name)); return [name, names.indexOf(name)];}));
    const requests: PayrollEntry[] = [];
    for (const row of approved.rows.slice(1)) {
      requireValue(row.length === names.length && row[indices.Status!]!.text.trim() === 'Approved');
      const identities = row.flatMap(c => c.links).map(link => new RegExp(`^/${org}/approver/(\\d+)/leave/request/(\\d+)$`).exec(link)).filter(Boolean); requireValue(identities.length === 1);
      const [, employee, requestId] = identities[0]!; requireValue(employee && requestId);
      const first = sourceDate(row[indices['First Day']!]!.text.trim()), last = sourceDate(row[indices['Last Day']!]!.text.trim());
      if (first > end || last < start) continue;
      const quantity = /^(?:\d+(?:\.\d+)? of )?(\d+(?:\.\d+)?) (hr\(s\)|day\(s\))$/.exec(compact(row[indices['Hours/Days']!]!.text)); requireValue(quantity);
      requests.push({id: `request:${org}:${requestId}`, employeeId: `${org}:${employee}`, status: 'approved', startDate: first, endDate: last, amount: Number(quantity[1]), unit: quantity[2] === 'hr(s)' ? 'hours' : 'days', _category: row[indices['Leave Type']!]!.text.trim().toLowerCase(), ...await this.schedule(employee, first, last, identities[0]![0])});
    }
    entries = entries.filter(e => !requests.some(r => e.employeeId === r.employeeId && e._category === r._category && r.startDate <= e.startDate && e.startDate <= r.endDate));
    const schedules = [];
    for (const person of people) {
      const days = []; for (const date of expected) days.push(await this.schedule(person.externalPersonId.split(':')[1]!, date, date));
      schedules.push({externalPersonId: person.externalPersonId, startDate: start, endDate: end, days});
    }
    return {entries: [...entries, ...requests], people, schedules};
  }
  async personalRequests(): Promise<SourceLeave[]> {
    const requests: SourceLeave[] = [], seen = new Set<string>(); let total: number | undefined, pageCount: number | undefined;
    for (let pageNumber = 0; pageNumber < 100; pageNumber++) {
      const {page: info, content: records}: {page: {number: number; totalElements: number; totalPages: number}; content: SourceLeave[]} = JSON.parse(await this.request(`/api/v1/webkiosk/leaves?page=${pageNumber}&size=1000`));
      requireValue(Array.isArray(records) && info.number === pageNumber && Number.isInteger(info.totalPages) && Number.isInteger(info.totalElements));
      if (total === undefined) {total = info.totalElements; pageCount = info.totalPages;}
      requireValue(info.totalElements === total && info.totalPages === pageCount && pageCount <= 100 && total <= 10000 && total >= 0 && pageCount >= 0 && Boolean(total) === Boolean(pageCount));
      for (const record of records) {const id = String(record.requestId); requireValue(record.requestId !== undefined && !seen.has(id)); seen.add(id); requests.push(record);}
      if (pageNumber + 1 >= pageCount) {requireValue(seen.size === total); return requests;}
    }
    throw new Error('Personal pagination limit.');
  }
  async collectPersonal(start: string, end: string): Promise<PayrollCollection> {
    const expected = dates(start, end), settings = JSON.parse(await this.request('/api/v1/webkiosk'));
    const org = String(settings.organisation.organisationNumber), employee = String(settings.internalId); requireValue(/^\d+$/.test(org) && /^\d+$/.test(employee));
    const externalId = org + ':' + employee;
    const before = await this.personalRequests(), history: SourceLeave[] = JSON.parse(await this.request('/api/v1/webkiosk/leaves/history')), verified = await this.personalRequests();
    const canonical = (records: SourceLeave[]) => [...records].sort((a, b) => String(a.requestId).localeCompare(String(b.requestId)));
    requireValue(Array.isArray(history) && isDeepStrictEqual(canonical(before), canonical(verified)));
    const schedule = async (first: string, last: string) => {
      const key = `${externalId}:${first}:${last}`;
      if (!this.hours.has(key)) {const value = JSON.parse(await this.request(`/api/v1/webkiosk/leaves/calculateHoursFromDays/${displayDate(first)}/${displayDate(last)}`)); this.hours.set(key, {workingHours: quantity(value.numberOfWorkingHours), workingDays: quantity(value.numberOfWorkingDays)});}
      return this.hours.get(key)!;
    };
    let entries: PayrollEntry[] = []; const requests: PayrollEntry[] = [];
    for (const record of history) {
      const first = sourceDate(record.fromDate), last = sourceDate(record.toDate || record.fromDate);
      if (first > end || last < start || record.leaveBalanceType.leaveType === 'Public Holiday') continue;
      const category = record.payElementDescription.toLowerCase(), amount = quantity(record.taken), unit = record.leaveBalanceType.unit;
      // Keep processed source identities stable when a numeric source value is integral.
      const numberText = Number.isInteger(amount) ? amount.toFixed(1) : String(amount);
      const id = createHash('sha256').update(`${employee}:${first}:${last}:${category}:${numberText}:${unit}`).digest('hex');
      entries.push({id: 'personal-processed:' + id, employeeId: externalId, status: 'processed', startDate: first, endDate: last, amount, unit, _category: category, ...await schedule(first, last)});
    }
    for (const record of verified) {
      requireValue(['New', 'Requesting', 'Pending', 'Approved', 'Declined', 'Cancelled', 'Closed'].includes(record.status));
      if (record.status !== 'Approved' || record.leaveBalanceType.leaveType === 'Public Holiday') continue;
      const first = sourceDate(record.leaveFromDate), last = sourceDate(record.leaveToDate || record.leaveFromDate);
      if (first > end || last < start) continue;
      const unit = record.leaveBalanceType.unit; requireValue(['hours', 'days'].includes(unit));
      requests.push({id: `request:${org}:${record.requestId}`, employeeId: externalId, status: 'approved', startDate: first, endDate: last, amount: quantity(record[unit === 'hours' ? 'hours' : 'days']), unit, _category: record.payElement.toLowerCase(), ...await schedule(first, last)});
    }
    entries = entries.filter(e => !requests.some(r => e._category === r._category && r.startDate <= e.startDate && r.endDate >= e.endDate));
    const days = []; for (const date of expected) days.push(await schedule(date, date));
    return {entries: [...entries, ...requests], people: [{externalPersonId: externalId, name: 'Personal iPayroll account'}], schedules: [{externalPersonId: externalId, startDate: start, endDate: end, days}]};
  }
}
if (mainModule(import.meta.url)) {
  try {
    const {values} = parseArgs({options: {start: {type: 'string'}, end: {type: 'string'}, account: {type: 'string', default: 'both'}, inspect: {type: 'boolean', default: false}}});
    const {start, end} = values; requireValue(start && end);
    dates(start, end); requireValue(['team', 'personal', 'both'].includes(values.account));
    const result = await withLock('payroll.lock', async signal => {
      const entries: PayrollEntry[] = [], people: PayrollCollection['people'] = [], schedules: PayrollCollection['schedules'] = [], observedAt = new Date().toISOString();
      for (const account of values.account === 'both' ? ['team', 'personal'] : [values.account]) {
        signal.throwIfAborted();
        const client = new Client(); const credential = await keyring<PayrollCredential>('ipayroll', account); requireValue(credential); await client.login(credential);
        const collected = await (account === 'team' ? client.collectTeam(start, end) : client.collectPersonal(start, end));
        requireValue(collected.people.every(person => !people.some(existing => existing.externalPersonId === person.externalPersonId)));
        entries.push(...collected.entries); people.push(...collected.people); schedules.push(...collected.schedules);
      }
      signal.throwIfAborted();
      const snapshot = normalize({source: 'ipayroll', complete: true, observedAt, coverageStart: start, coverageEnd: end, entries, schedules});
      snapshot.records.sort((a, b) => a.sourceId!.localeCompare(b.sourceId!)); requireValue(snapshot.records.length <= 1000);
      return values.inspect ? {people, records: snapshot.records.length, partialRecords: snapshot.records.filter(r => r.partialDuration).length} : snapshot;
    });
    emit(result);
  } catch { console.error('iPayroll collection failed. No snapshot was produced.'); process.exitCode = 1; }
}
