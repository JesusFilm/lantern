import { useEffect, useState } from 'react';
import type { AvailabilityView } from '../../shared/availability.js';
import { api } from './api.js';
import { AvailabilityNotice } from './AvailabilityNotice.js';

export function MyAvailability() {
  const [view, setView] = useState<AvailabilityView>(), [error, setError] = useState(''), [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController(); setView(undefined); setError('');
    void api<AvailabilityView>('/api/my-availability', 'GET', undefined, controller.signal).then(value => {
      if (!controller.signal.aborted) setView(value);
    }).catch(error => { if (!controller.signal.aborted) setError((error as Error).message); });
    return () => controller.abort();
  }, [retry]);
  return <div className="my-availability">
    <header className="week-header"><div><h1>My availability</h1></div></header>
    {error ? <p role="alert">{error} <button onClick={() => setRetry(value => value + 1)}>Retry</button></p>
      : !view ? <p role="status">Loading your availability…</p>
      : <>
        <h2 className="availability-records-heading">Your records</h2>
        {!view.notices.length ? <p className="availability-empty">No availability records have been imported for you.</p> : <ul className="availability-records" aria-label="Your imported records">
          {[...view.notices].sort((a, b) => a.startDate.localeCompare(b.startDate) || a.source.localeCompare(b.source) || a.sourceId.localeCompare(b.sourceId)).map(notice =>
            <li key={notice.source + ':' + notice.sourceId}><AvailabilityNotice notice={notice} detail /></li>)}
        </ul>}
      </>}
  </div>;
}
