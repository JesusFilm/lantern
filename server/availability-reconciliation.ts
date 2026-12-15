import type { AvailabilityEvidence, AvailabilityNotice } from '../shared/availability.js';

type SourceNotice = Omit<AvailabilityNotice, 'evidence'>;
const allDay = (notice: SourceNotice) => !notice.startTime && !notice.endTime && !notice.partialDuration;
function evidence(notice: SourceNotice): AvailabilityEvidence {
  const { source, kind, startDate, endDate, startTime, endTime, sourceUrl, observedAt, partialDuration } = notice;
  return { source, kind, startDate, endDate, startTime, endTime, sourceUrl, observedAt, partialDuration };
}

// Only an explicit calendar range can bridge payroll days. Never infer a weekday
// off or extend payroll's outer dates from a calendar entry.
function matchesRange(calendar: SourceNotice, payroll: SourceNotice[]) {
  if (!payroll.length || payroll[0]!.startDate !== calendar.startDate) return false;
  let end = payroll[0]!.endDate;
  for (const record of payroll.slice(1)) {
    const gap = (Date.parse(record.startDate) - Date.parse(end)) / 86400_000 - 1;
    if (gap > 2) return false;
    for (let day = 1; day <= gap; day++) {
      const weekday = new Date(Date.parse(end) + day * 86400_000).getUTCDay();
      if (weekday !== 0 && weekday !== 6) return false;
    }
    if (record.endDate > end) end = record.endDate;
  }
  return end === calendar.endDate;
}

export function reconcileAvailability(records: SourceNotice[]): AvailabilityNotice[] {
  const used = new Set<SourceNotice>();
  const merged: AvailabilityNotice[] = [];
  for (const calendar of records.filter(record => record.source === 'google-calendar' && record.kind === 'out-of-office' && allDay(record))) {
    const payroll = records.filter(record => !used.has(record) && record.source === 'ipayroll' && record.kind === 'leave'
      && record.memberId === calendar.memberId && allDay(record)
      && record.startDate >= calendar.startDate && record.endDate <= calendar.endDate)
      .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate) || a.sourceId.localeCompare(b.sourceId));
    if (!matchesRange(calendar, payroll)) continue;
    const primary = payroll[0]!;
    merged.push({ ...primary, startDate: calendar.startDate, endDate: calendar.endDate,
      evidence: [...payroll, calendar].map(evidence) });
    used.add(calendar);
    payroll.forEach(record => used.add(record));
  }
  return [...records.filter(record => !used.has(record)).map(record => ({ ...record, evidence: [evidence(record)] })), ...merged];
}
