import type { AvailabilityEvidence, AvailabilityNotice, TeamWorkday } from '../shared/availability.js';

type SourceNotice = Omit<AvailabilityNotice, 'evidence'>;
type WorkdayLookup = (memberId: string, date: string) => TeamWorkday;
const allDay = (notice: SourceNotice) => !notice.startTime && !notice.endTime && !notice.partialDuration;
function evidence(notice: SourceNotice): AvailabilityEvidence {
  const { source, kind, startDate, endDate, startTime, endTime, sourceUrl, observedAt, partialDuration } = notice;
  return { source, kind, startDate, endDate, startTime, endTime, sourceUrl, observedAt, partialDuration };
}

function matchesRange(calendar: SourceNotice, payroll: SourceNotice[], workday: WorkdayLookup) {
  if (!payroll.length || payroll[0]!.startDate !== calendar.startDate) return false;
  let end = payroll[0]!.endDate;
  for (const record of payroll.slice(1)) {
    if (!consecutiveLeave(end, record, workday, calendar)) return false;
    if (record.endDate > end) end = record.endDate;
  }
  return end === calendar.endDate;
}

function consecutiveLeave(previousEnd: string, next: SourceNotice, workday: WorkdayLookup, calendar?: SourceNotice) {
  const end = Date.parse(next.startDate);
  for (let day = Date.parse(previousEnd) + 86400_000; day < end; day += 86400_000) {
    const date = new Date(day);
    const schedule = workday(next.memberId, date.toISOString().slice(0, 10));
    if (schedule.status === 'non-working') continue;
    // Preserve explicit weekend calendar coverage only when there is no schedule.
    if (calendar && schedule.source === null && [0, 6].includes(date.getUTCDay())) continue;
    return false;
  }
  return true;
}

// Join after calendar reconciliation so matching individual events keep their links.
function groupLeave(notices: AvailabilityNotice[], workday: WorkdayLookup) {
  const leave = notices.filter(n => n.source === 'ipayroll' && n.kind === 'leave' && allDay(n))
    .sort((a, b) => a.memberId.localeCompare(b.memberId) || a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate));
  const absorbed = new Set<AvailabilityNotice>();
  let current: AvailabilityNotice | undefined;
  for (const next of leave) {
    if (!current || current.memberId !== next.memberId || !consecutiveLeave(current.endDate, next, workday)) {
      current = next;
      continue;
    }
    if (next.endDate > current.endDate) current.endDate = next.endDate;
    current.evidence.push(...next.evidence);
    absorbed.add(next);
  }
  return notices.filter(notice => !absorbed.has(notice));
}

export function reconcileAvailability(records: SourceNotice[], workday: WorkdayLookup): AvailabilityNotice[] {
  const used = new Set<SourceNotice>();
  const merged: AvailabilityNotice[] = [];
  for (const calendar of records.filter(record => record.source === 'google-calendar' && record.kind === 'out-of-office' && allDay(record))) {
    const payroll = records.filter(record => !used.has(record) && record.source === 'ipayroll' && record.kind === 'leave'
      && record.memberId === calendar.memberId && allDay(record)
      && record.startDate >= calendar.startDate && record.endDate <= calendar.endDate)
      .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate) || a.sourceId.localeCompare(b.sourceId));
    if (!matchesRange(calendar, payroll, workday)) continue;
    const primary = payroll[0]!;
    merged.push({ ...primary, startDate: calendar.startDate, endDate: calendar.endDate,
      evidence: [...payroll, calendar].map(evidence) });
    used.add(calendar);
    payroll.forEach(record => used.add(record));
  }
  const standalone = records.filter(record => !used.has(record)).map(record => ({ ...record, evidence: [evidence(record)] }));
  return groupLeave([...standalone, ...merged], workday);
}
