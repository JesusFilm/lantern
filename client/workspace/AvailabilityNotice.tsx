import { availabilitySourceLabels, type AvailabilityNotice as Notice } from '../../shared/availability.js';
import './availability.css';

export function availabilityDay(now = Date.now()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Auckland', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
function dateLabel(date: string) {
  const today = availabilityDay();
  const monthsAway = (Number(date.slice(0, 4)) - Number(today.slice(0, 4))) * 12
    + Number(date.slice(5, 7)) - Number(today.slice(5, 7));
  const label = new Date(date + 'T12:00:00Z').toLocaleDateString('en-NZ', { timeZone: 'UTC', day: 'numeric', month: 'short' });
  return monthsAway >= 0 && monthsAway < 12 ? label : `${label} '${date.slice(2, 4)}`;
}
function timeLabel(time: string) {
  const [hour, minute] = time.split(':').map(Number);
  return `${hour! % 12 || 12}${minute ? ':' + String(minute).padStart(2, '0') : ''} ${hour! < 12 ? 'am' : 'pm'}`;
}
export function currentAvailability(notice: Notice, now: number) {
  const day = availabilityDay(now);
  if (day < notice.startDate || day > notice.endDate) return false;
  const localTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Pacific/Auckland', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(now);
  return !notice.endTime || day !== notice.endDate || localTime < notice.endTime;
}
function SourceIndicator({ notice }: { notice: Pick<Notice, 'source' | 'sourceUrl'> }) {
  const name = availabilitySourceLabels[notice.source];
  const icon = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {notice.source === 'google-calendar' ? <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M7 3v4m10-4v4M3 11h18m-13 4h2m4 0h2m-8 3h2" /></>
      : notice.source === 'slack' ? <path d="M9 3 7 21M17 3l-2 18M3 9h18M3 15h18" />
      : <><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zm0 0v6h6M8 13h8M8 17h5" /></>}
  </svg>;
  return notice.sourceUrl
    ? <a className="availability-source-icon" href={notice.sourceUrl} target="_blank" rel="noreferrer" aria-label={`View source in ${name}`} title={name}>{icon}</a>
    : <span className="availability-source-icon" role="img" aria-label={name} title={name}>{icon}</span>;
}
export function AvailabilityNotice({ notice, detail = false }: { notice: Notice; detail?: boolean }) {
  const label = { leave: notice.partialDuration ? 'Part-day leave' : 'On leave', remote: 'Working from home', offline: 'Offline', 'out-of-office': notice.startDate === notice.endDate ? 'Day off' : 'Days off', birthday: detail ? 'Birthday' : 'Birthday today' }[notice.kind];
  const sources = [...new Map(notice.evidence.map(item => [item.source, item])).values()];
  const dates = dateLabel(notice.startDate) + (notice.startDate !== notice.endDate ? '–' + dateLabel(notice.endDate) : '');
  const times = notice.startTime ? notice.startDate !== notice.endDate
    ? `${dateLabel(notice.startDate)} ${timeLabel(notice.startTime)}–${dateLabel(notice.endDate)} ${notice.endTime ? timeLabel(notice.endTime) : '(end of day)'}`
    : notice.endTime ? `${timeLabel(notice.startTime)}–${timeLabel(notice.endTime)}` : `from ${timeLabel(notice.startTime)}` : '';
  const duration = notice.partialDuration ? `${notice.partialDuration.amount} ${notice.partialDuration.unit === 'days' ? notice.partialDuration.amount === 1 ? 'day' : 'days' : notice.partialDuration.amount === 1 ? 'hour' : 'hours'}` : '';
  const summary = label + (duration ? ' · ' + duration : '') + (times ? ' · ' + times : notice.kind === 'leave' || notice.kind === 'out-of-office' ? ' · ' + dates : '');
  const detailTimes = notice.startTime ? timeLabel(notice.startTime).replace(' ', '')
    + (notice.endTime ? ' - ' + timeLabel(notice.endTime).replace(' ', '') : ' onwards') : '';
  if (detail) return <div className={`availability-notice availability-${notice.kind} availability-detail`}>
    <div className="availability-detail-content">
      <strong>{label}</strong>
      <span className="availability-dates">{(detailTimes || duration) && `${detailTimes || duration} | `}{dates}</span>
    </div>
    <div className="availability-source-icons">{sources.map(source => <SourceIndicator key={source.source} notice={source} />)}</div>
  </div>;
  return <div className={`availability-notice availability-${notice.kind}`}>
    <div className="availability-notice-heading"><strong>{summary}</strong></div>
    <div className="availability-notice-meta">
      {sources.map(source => <span className="availability-source" key={source.source}>{availabilitySourceLabels[source.source]}{source.sourceUrl && <> · <a href={source.sourceUrl} target="_blank" rel="noreferrer">View source</a></>}</span>)}
    </div>
  </div>;
}
