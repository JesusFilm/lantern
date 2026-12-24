import { createHash, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { availabilitySources, type AvailabilityMapping, type AvailabilityNotice, type AvailabilityRecord, type AvailabilityImportRecord, type AvailabilitySource, type AvailabilityView } from '../shared/availability.js';
import { AccessError, membershipWrite } from './membership.js';
import { availabilityDepartment, availabilityTokens } from './availability-tokens.js';
import { reconcileAvailability } from './availability-reconciliation.js';
import { loadWorkdayLookup } from './workdays.js';

const invalid = (message = 'Supply a valid, complete availability snapshot.') => new AccessError(400, message);
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const only = (value: Record<string, unknown>, keys: string[]) => Object.keys(value).every(key => keys.includes(key));
export const calendarDate = (value: unknown): value is string => typeof value === 'string' && /^[1-9]\d{3}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
const sourceName = (value: unknown): value is AvailabilitySource => availabilitySources.includes(value as AvailabilitySource);
const externalId = (value: unknown): value is string => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 200 && !/[\x00-\x1f]/.test(value);

function snapshot(value: unknown) {
  if (!object(value) || !only(value, ['source', 'complete', 'observedAt', 'coverageStart', 'coverageEnd', 'records']) || !sourceName(value.source)
    || value.complete !== true || typeof value.observedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.observedAt)
    || !Number.isFinite(Date.parse(value.observedAt)) || new Date(value.observedAt).toISOString() !== value.observedAt || Date.parse(value.observedAt) > Date.now() + 300_000
    || !calendarDate(value.coverageStart) || !calendarDate(value.coverageEnd) || value.coverageStart > value.coverageEnd
    || Date.parse(value.coverageEnd) - Date.parse(value.coverageStart) > 366 * 86400_000 || !Array.isArray(value.records) || value.records.length > 1000) throw invalid();
  const ids = new Set<string>();
  const schedulePeople = new Set<string>();
  const records: AvailabilityImportRecord[] = value.records.map((record: unknown) => {
    if (object(record) && record.kind === 'work-schedule') {
      if (value.source !== 'ipayroll' || !only(record, ['sourceId','externalPersonId','kind','startDate','endDate','days'])
        || !externalId(record.sourceId) || ids.has(record.sourceId) || !externalId(record.externalPersonId) || schedulePeople.has(record.externalPersonId)
        || !calendarDate(record.startDate) || !calendarDate(record.endDate) || record.startDate > record.endDate
        || record.startDate < String(value.coverageStart) || record.endDate > String(value.coverageEnd)
        || !Array.isArray(record.days) || record.days.length !== (Date.parse(record.endDate)-Date.parse(record.startDate))/86400_000+1
        || record.days.some(day => !object(day) || !only(day,['workingHours','workingDays'])
          || typeof day.workingHours !== 'number' || !Number.isFinite(day.workingHours) || day.workingHours < 0 || day.workingHours > 24
          || typeof day.workingDays !== 'number' || !Number.isFinite(day.workingDays) || day.workingDays < 0 || day.workingDays > 1
          || (day.workingHours === 0) !== (day.workingDays === 0))) throw invalid('Supply a complete dated payroll work schedule.');
      ids.add(record.sourceId); schedulePeople.add(record.externalPersonId);
      return record as unknown as AvailabilityImportRecord;
    }
    if (!object(record) || !only(record, ['sourceId', 'externalPersonId', 'kind', 'startDate', 'endDate', 'startTime', 'endTime', 'sourceUrl', 'partialDuration'])
      || !externalId(record.sourceId) || ids.has(record.sourceId) || !externalId(record.externalPersonId)
      || !calendarDate(record.startDate) || !calendarDate(record.endDate) || record.startDate > record.endDate
      || record.startDate > String(value.coverageEnd) || record.endDate < String(value.coverageStart)
      || (value.source === 'ipayroll' ? record.kind !== 'leave' : value.source === 'slack' ? !['remote', 'offline'].includes(String(record.kind)) : !['out-of-office', 'birthday'].includes(String(record.kind)))) throw invalid();
    ids.add(record.sourceId);
    const time = (input: unknown) => typeof input === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(input);
    if ((record.startTime !== undefined && !time(record.startTime))
      || (record.endTime !== undefined && (!time(record.endTime) || !time(record.startTime) || record.startDate === record.endDate && String(record.endTime) <= String(record.startTime)))
      || (record.kind === 'birthday' && (record.startDate !== record.endDate || record.startTime !== undefined))) throw invalid();
    if (record.partialDuration !== undefined) {
      const duration = record.partialDuration;
      const days = (Date.parse(record.endDate) - Date.parse(record.startDate)) / 86400_000 + 1;
      if (value.source !== 'ipayroll' || record.startTime !== undefined || record.endTime !== undefined
        || !object(duration) || !only(duration, ['amount', 'unit']) || typeof duration.amount !== 'number'
        || !Number.isFinite(duration.amount) || duration.amount <= 0 || !['hours', 'days'].includes(String(duration.unit))
        || duration.amount > days * (duration.unit === 'hours' ? 24 : 1)) throw invalid();
    }
    if (record.sourceUrl !== undefined) {
      if (typeof record.sourceUrl !== 'string' || record.sourceUrl.length > 1000) throw invalid();
      let url: URL;
      try { url = new URL(record.sourceUrl); } catch { throw invalid(); }
      if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash
        || (value.source === 'ipayroll')
        || (value.source === 'slack' && (url.hostname !== 'jfp-digital.slack.com' || !/^\/archives\/C02KWLU5DRT\/p\d+$/.test(url.pathname) || url.search))
        || (value.source === 'google-calendar' && (url.hostname !== 'calendar.google.com' || !/^\/calendar\//.test(url.pathname) || [...url.searchParams.keys()].some(key => !['eid', 'action'].includes(key))))) throw invalid('Supply a valid source link.');
    }
    return record as unknown as AvailabilityRecord;
  });
  return { source: value.source, complete: true, observedAt: value.observedAt, coverageStart: value.coverageStart, coverageEnd: value.coverageEnd, records };
}

export async function hasFullDayPayrollLeave(client: PoolClient, departmentId: string, memberId: string, date: string) {
  const result = await client.query<{ onLeave: boolean }>(`SELECT EXISTS (
    SELECT 1
    FROM (
      SELECT records FROM availability_imports
      WHERE department_id=$1 AND source='ipayroll' AND $3::date BETWEEN coverage_start AND coverage_end
      ORDER BY observed_at DESC LIMIT 1
    ) snapshot
    CROSS JOIN LATERAL jsonb_array_elements(snapshot.records) record
    JOIN availability_mappings mapping ON mapping.department_id=$1 AND mapping.source='ipayroll'
      AND mapping.user_id=$2 AND mapping.external_person_id=record->>'externalPersonId'
    WHERE record->>'memberId'=mapping.user_id::text AND record->>'kind'='leave'
      AND $3::date BETWEEN (record->>'startDate')::date AND (record->>'endDate')::date
      AND NOT (record ?| ARRAY['partialDuration', 'startTime', 'endTime'])
  ) AS "onLeave"`, [departmentId, memberId, date]);
  return result.rows[0]!.onLeave;
}

export function availabilityStore(db: Pool) {
  return {
    settings(userId: string) {
      return membershipWrite(db, async client => {
        const department = await availabilityDepartment(client, userId);
        const members = await client.query<{ id: string; name: string }>(`SELECT u.id,u.name FROM memberships m JOIN users u ON u.id=m.user_id
          WHERE m.department_id=$1 AND m.deleted_at IS NULL ORDER BY lower(u.name),u.id`, [department]);
        const mappings = await client.query<AvailabilityMapping>(`SELECT source,external_person_id AS "externalPersonId",user_id AS "memberId"
          FROM availability_mappings WHERE department_id=$1 ORDER BY source,external_person_id`, [department]);
        return { members: members.rows, mappings: mappings.rows };
      });
    },
    map(userId: string, body: unknown) {
      if (!object(body) || !only(body, ['source', 'externalPersonId', 'memberId']) || !sourceName(body.source) || !externalId(body.externalPersonId)
        || typeof body.memberId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.memberId)) throw invalid('Select a source identity and an active team member.');
      return membershipWrite(db, async client => {
        const department = await availabilityDepartment(client, userId);
        await availabilityDepartment(client, body.memberId as string, department, false);
        const old = await client.query('SELECT user_id FROM availability_mappings WHERE department_id=$1 AND source=$2 AND external_person_id=$3', [department, body.source, body.externalPersonId]);
        if (old.rows.length && old.rows[0].user_id !== body.memberId) throw new AccessError(409, 'This source identity already belongs to another member.');
        const existing = await client.query('SELECT external_person_id FROM availability_mappings WHERE department_id=$1 AND source=$2 AND user_id=$3', [department, body.source, body.memberId]);
        if (existing.rows.length && existing.rows[0].external_person_id !== body.externalPersonId) throw new AccessError(409, 'This member already has an identity for this source.');
        await client.query(`INSERT INTO availability_mappings(department_id,source,external_person_id,user_id) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [department, body.source, body.externalPersonId, body.memberId]);
        return body;
      });
    },
    import(credential: string, body: unknown, allowed: (email: string) => void) {
      return membershipWrite(db, async client => {
        const actor = await availabilityTokens(db).authenticate(client, credential);
        allowed(actor.email);
        const input = snapshot(body), hash = createHash('sha256').update(JSON.stringify(input)).digest('hex');
        const latest = await client.query<{ observedAt: Date; contentHash: string }>(`SELECT observed_at AS "observedAt",content_hash AS "contentHash" FROM availability_imports
          WHERE department_id=$1 AND source=$2 ORDER BY observed_at DESC LIMIT 1`, [actor.departmentId, input.source]);
        const previous = latest.rows[0];
        if (previous && previous.observedAt.toISOString() >= input.observedAt) {
          if (previous.observedAt.toISOString() === input.observedAt && previous.contentHash === hash) return { replay: true };
          throw new AccessError(409, 'A newer or different snapshot has already been imported.');
        }
        const mappings = await client.query<{ externalPersonId: string; memberId: string }>(`SELECT x.external_person_id AS "externalPersonId",x.user_id AS "memberId" FROM availability_mappings x
          JOIN memberships m ON m.user_id=x.user_id AND m.department_id=x.department_id AND m.deleted_at IS NULL
          WHERE x.department_id=$1 AND x.source=$2`, [actor.departmentId, input.source]);
        const people = new Map(mappings.rows.map(mapping => [mapping.externalPersonId, mapping.memberId]));
        const records = input.records.map(record => {
          const memberId = people.get(record.externalPersonId);
          if (!memberId) throw new AccessError(409, 'Map every source identity to an active member before importing.');
          return { ...record, memberId };
        });
        await client.query(`INSERT INTO availability_imports(id,department_id,source,observed_at,coverage_start,coverage_end,records,content_hash,imported_by)
          VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)`, [randomUUID(), actor.departmentId, input.source, input.observedAt, input.coverageStart, input.coverageEnd, JSON.stringify(records), hash, actor.id]);
        return { replay: false };
      });
    },
    read(userId: string, date: string, own = false, expectedDepartmentId?: string): Promise<AvailabilityView> {
      if (!calendarDate(date)) throw invalid('Choose a valid calendar date.');
      return membershipWrite(db, async client => {
        const department = await availabilityDepartment(client, userId, expectedDepartmentId, false);
        const imports = await client.query<{ source: AvailabilitySource; observedAt: Date; importedAt: Date; coversDate: boolean; records: Array<AvailabilityImportRecord & { memberId: string }> }>(`SELECT DISTINCT ON(source) source,observed_at AS "observedAt",imported_at AS "importedAt",records,
          (coverage_start <= $2::date AND coverage_end >= $2::date) AS "coversDate"
          FROM availability_imports WHERE department_id=$1 AND ($3 OR (coverage_start <= $2::date AND coverage_end >= $2::date)) ORDER BY source,observed_at DESC`, [department, date, own]);
        const active = await client.query<{ id: string }>('SELECT user_id AS id FROM memberships WHERE department_id=$1 AND deleted_at IS NULL', [department]);
        const members = new Set(active.rows.map(row => row.id));
        const workday = await loadWorkdayLookup(client, department);
        const workdays = [...members].filter(id => !own || id === userId).map(id => workday(id, date));
        const records = imports.rows.flatMap(run => run.records.filter((record): record is AvailabilityRecord & {memberId:string} => record.kind !== 'work-schedule').filter(record => members.has(record.memberId)
          && (!own || record.memberId === userId))
          .map(record => ({ ...record, source: run.source, observedAt: run.observedAt.toISOString(), importedAt: run.importedAt.toISOString() })));
        const notices: AvailabilityNotice[] = reconcileAvailability(records, workday).filter(notice => own || notice.startDate <= date && notice.endDate >= date);
        return { date, notices, workdays, sources: availabilitySources.map(source => {
          const run = imports.rows.find(row => row.source === source);
          return { source, observedAt: run?.observedAt.toISOString() ?? null, stale: !run || !run.coversDate || Date.now() - run.observedAt.getTime() > (source === 'ipayroll' ? 36 * 3600_000 : 2 * 3600_000) };
        }) };
      });
    },
  };
}
