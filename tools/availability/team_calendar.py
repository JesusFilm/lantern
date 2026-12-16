#!/usr/bin/python3
"""Plan and verify payroll publishing through Codex's connected Calendar tools."""
import argparse
from contextlib import contextmanager
import datetime as dt
import fcntl
import hashlib
import json
import math
from pathlib import Path
import re
import secrets
import signal
import subprocess
import sys
from zoneinfo import ZoneInfo

CALENDAR_ID = 'cru.org_98fjl9d7p3nsa4j3jc762dkvt4@group.calendar.google.com'
HEADER = 'Approved iPayroll leave. Managed by Lantern.'
MARKER = re.compile(re.escape(HEADER) + r'\nLantern payroll key: ([0-9a-f]{64})\nPayroll observed: (.+)')


def observation(value):
    result = dt.datetime.fromisoformat(value.replace('Z', '+00:00'))
    if result.tzinfo is None:
        raise ValueError('A payroll observation needs a timezone.')
    return result


def validate(snapshot, subjects, now):
    if snapshot.get('source') != 'ipayroll' or snapshot.get('complete') is not True:
        raise ValueError('A complete verified payroll snapshot is required.')
    age = now - observation(snapshot['observedAt'])
    if not -dt.timedelta(minutes=5) <= age <= dt.timedelta(hours=36):
        raise ValueError('The verified payroll snapshot is stale.')
    first, last = (dt.date.fromisoformat(snapshot[key]) for key in ('coverageStart', 'coverageEnd'))
    if last < first or (last - first).days > 366:
        raise ValueError('Invalid payroll coverage.')
    schedules = [record['externalPersonId'] for record in snapshot['records'] if record['kind'] == 'work-schedule']
    if not subjects or len(schedules) != len(subjects) or set(schedules) != set(subjects):
        raise ValueError('The snapshot must cover every explicitly mapped payroll member.')


def desired(snapshot, subjects):
    result = {}
    for record in snapshot['records']:
        if record['kind'] == 'work-schedule':
            continue
        if record['kind'] != 'leave':
            raise ValueError('Unexpected payroll kind.')
        first, last = (dt.date.fromisoformat(record[field]) for field in ('startDate', 'endDate'))
        if last < first or record['startDate'] > snapshot['coverageEnd'] or record['endDate'] < snapshot['coverageStart']:
            raise ValueError('Invalid payroll leave range.')
        key = hashlib.sha256((record['externalPersonId'] + '\0' + record['sourceId']).encode()).hexdigest()
        name = subjects[record['externalPersonId']]
        if key in result or not isinstance(name, str) or not name.strip():
            raise ValueError('Duplicate or unmapped payroll leave.')
        title = name + ' Out'
        if 'partialDuration' in record:
            partial = record['partialDuration']
            amount = partial['amount']
            if isinstance(amount, bool) or not isinstance(amount, (int, float)) or not math.isfinite(amount) or amount <= 0 or partial['unit'] not in {'hours', 'days'}:
                raise ValueError('Unknown partial leave duration.')
            title += f' ({partial["amount"]:g} {partial["unit"]}, part-day)'
        result[key] = {'title': title,
                       'start_date': record['startDate'],
                       'end_date': str(dt.date.fromisoformat(record['endDate']) + dt.timedelta(days=1)),
                       'description': HEADER + '\nLantern payroll key: ' + key + '\nPayroll observed: ' + snapshot['observedAt'],
                       'transparency': 'transparent'}
    return result


def validate_managed_event(event):
    if event.get('recurring_event_id') or event.get('recurrence') or event.get('locked') or event.get('status') != 'confirmed':
        raise ValueError('A managed event was manually changed; review it before writing.')
    start, end = event.get('start_date'), event.get('end_date')
    if (event.get('end_time_unspecified') is True
            or not start or not end or event.get('start') not in (None, '', start)
            or event.get('end') not in (None, '', end)
            or str(dt.date.fromisoformat(start)) != start or str(dt.date.fromisoformat(end)) != end
            or end <= start):
        raise ValueError('Managed event bounds require review before planning or verification.')


def plan(snapshot, subjects, collection, now=None):
    validate(snapshot, subjects, now or dt.datetime.now(dt.timezone.utc))
    if collection.get('complete') is not True or collection.get('next_page_token') or any(collection[key] != snapshot[key] for key in ('coverageStart', 'coverageEnd')):
        raise ValueError('Finish every calendar page in the declared payroll window.')
    wanted = desired(snapshot, subjects)
    events = list(collection['events'])
    present = {match[1] for event in events
               if (match := MARKER.fullmatch(event.get('description') or '')) and event.get('status') != 'cancelled'}
    for key in wanted.keys() - present:
        lookup = collection.get('identityLookups', {}).get(key, {})
        if lookup.get('complete') is not True or lookup.get('next_page_token'):
            raise ValueError('Resolve missing payroll identities across all calendar dates before creating.')
        events.extend(event for event in lookup['events']
                      if (match := MARKER.fullmatch(event.get('description') or '')) and match[1] == key)
    existing = {}
    for event in events:
        match = MARKER.fullmatch(event.get('description') or '')
        if match and event.get('status') != 'cancelled':
            validate_managed_event(event)
            if match[1] in existing or observation(match[2]) > observation(snapshot['observedAt']):
                raise ValueError('Duplicate or newer managed events require reconciliation.')
            existing[match[1]] = event
    actions = []
    for key, event in wanted.items():
        if key not in existing:
            actions.append({'action': 'create', 'args': {
                'calendar_id': CALENDAR_ID, **event, 'attendees': [], 'add_google_meet': False,
                'event_type': 'default', 'notify': False, 'reminders': {'use_default': False, 'overrides': []}}})
        else:
            previous = existing[key]
            fields = {('summary' if field == 'title' else field): value for field, value in event.items()}
            if any(previous.get(field) != value for field, value in fields.items()):
                actions.append({'action': 'update', 'expected': precondition(previous),
                                'args': {'calendar_id': CALENDAR_ID, 'event_id': previous['id'], **event, 'notify': False}})
    for key, previous in existing.items():
        if key in wanted:
            continue
        start, end = previous.get('start_date'), previous.get('end_date')
        if start and end and collection['coverageStart'] <= start and end <= str(dt.date.fromisoformat(collection['coverageEnd']) + dt.timedelta(days=1)):
            actions.append({'action': 'delete', 'expected': precondition(previous),
                            'args': {'calendar_id': CALENDAR_ID, 'event_id': previous['id'], 'notify': False}})
    return actions


def precondition(event):
    return {key: event.get(key) for key in ('id', 'etag', 'description', 'summary', 'start_date', 'end_date', 'status', 'transparency')}


def load_verified():
    home = Path.home()
    directory = home / '.config/lantern-availability'
    mappings = json.loads((directory / 'verified-mappings.json').read_text())
    members = {member['id']: member for member in json.loads((directory / 'production-setup.json').read_text())['members']}
    subjects = {}
    for item in mappings:
        if item['source'] != 'ipayroll':
            continue
        if item['externalPersonId'] in subjects:
            raise ValueError('Duplicate payroll mapping.')
        subjects[item['externalPersonId']] = members[item['memberId']]['name']
    path = home / '.cache/lantern-availability/verified-payroll.json'
    if path.stat().st_size > 1_000_000:
        raise ValueError('Invalid cached snapshot size.')
    snapshot = json.loads(path.read_text())
    validate(snapshot, subjects, dt.datetime.now(dt.timezone.utc))
    return snapshot, subjects


def check_reader(reader):
    """Probe a rollback candidate using synthetic stdin only; never publish."""
    event = {'id': 'projection', 'status': 'confirmed', 'summary': 'Example Out (2 hours, part-day)',
             'start_date': '2026-12-18', 'end_date': '2026-12-19',
             'description': HEADER + '\nLantern payroll key: ' + 'a' * 64 + '\nPayroll observed: 2026-12-16T00:00:00Z'}
    payload = {'source': 'google-calendar', 'complete': True, 'observedAt': '2026-12-16T00:00:00Z',
               'coverageStart': '2026-12-18', 'coverageEnd': '2026-12-18',
               'subjects': [{'externalPersonId': 'example', 'aliases': ['Example']}],
               'events': [event, {**event, 'id': 'manual', 'summary': 'Example Out', 'description': ''}]}
    result = subprocess.run([sys.executable, '-B', str(Path(reader).resolve())], input=json.dumps(payload),
                            text=True, capture_output=True, timeout=5)
    expected = [{'sourceId': 'manual', 'externalPersonId': 'example', 'kind': 'out-of-office',
                 'startDate': '2026-12-18', 'endDate': '2026-12-18'}]
    if result.returncode or json.loads(result.stdout)['records'] != expected:
        raise ValueError('Rollback reader must exclude payroll projections and preserve manual absences.')


def preparation(snapshot, subjects):
    zone = ZoneInfo('Pacific/Auckland')
    first = dt.date.fromisoformat(snapshot['coverageStart'])
    end = dt.date.fromisoformat(snapshot['coverageEnd']) + dt.timedelta(days=1)
    wanted = desired(snapshot, subjects)
    return {'calendarId': CALENDAR_ID, 'observedAt': snapshot['observedAt'],
            'coverageStart': str(first), 'coverageEnd': snapshot['coverageEnd'],
            'timeMin': dt.datetime.combine(first, dt.time(), zone).isoformat(),
            'timeMax': dt.datetime.combine(end, dt.time(), zone).isoformat(),
            'desiredCount': len(wanted), 'identityKeys': list(wanted)}


def emit(value):
    print(json.dumps(value), flush=True)


@contextmanager
def held_session():
    """Share one lock/authority lifecycle between the CLI and connected caller."""
    cache = Path.home() / '.cache/lantern-availability'
    cache.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (cache / 'run-payroll.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        current = CalendarSession(*load_verified())
        try:
            yield current
        finally:
            current.done = True


class CalendarSession:
    def __init__(self, snapshot, subjects):
        self.snapshot, self.subjects = snapshot, subjects
        self.prepared = {**preparation(snapshot, subjects), 'sessionId': secrets.token_hex(16)}
        self.pending = []
        self.done = False

    def request(self, request):
        if self.done:
            raise ValueError('Session has ended.')
        if request['command'] == 'abort':
            self.done = True
            return None
        snapshot, subjects = self.snapshot, self.subjects
        if (request.get('sessionId') != self.prepared['sessionId']
                or request.get('checkedObservedAt') != snapshot['observedAt']
                or load_verified() != (snapshot, subjects)):
            raise ValueError('Checked payroll authority changed; restart the session.')
        command = request['command']
        authority = {'observedAt': snapshot['observedAt'], 'sessionId': self.prepared['sessionId']}
        if command == 'plan':
            self.pending = plan(snapshot, subjects, request['collection'])
            return {**authority, 'actions': self.pending}
        if command == 'authorize':
            action = request['action']
            if not self.pending or action != self.pending[0]:
                raise ValueError('Only the next action from this session may be authorized.')
            if action['action'] != 'create':
                validate_managed_event(request['event'])
                if precondition(request['event']) != action['expected']:
                    raise ValueError('Calendar event changed; stop before writing.')
            self.pending.pop(0)
            return {**authority, 'authorized': action}
        if command == 'verify':
            if plan(snapshot, subjects, request['collection']):
                raise ValueError('Calendar read-back does not match the verified payroll snapshot.')
            from scheduled_payroll import save_private
            save_private('last-payroll-calendar-run.json', {
                'status': 'passed', 'checkedAt': dt.datetime.now(dt.timezone.utc).isoformat(),
                'observedAt': snapshot['observedAt'], 'coverageStart': snapshot['coverageStart'],
                'coverageEnd': snapshot['coverageEnd'], 'records': len(desired(snapshot, subjects))})
            self.done = True
            return {'status': 'passed', 'observedAt': snapshot['observedAt']}
        raise ValueError('Unknown session command.')


def session():
    with held_session() as current:
        signal.alarm(300)  # A lost caller must not hold the worker lock indefinitely.
        try:
            emit(current.prepared)
            while not current.done:
                raw = sys.stdin.readline(2_000_001)
                if not raw or len(raw) > 2_000_000:
                    raise ValueError('Session ended without verification or abort.')
                result = current.request(json.loads(raw))
                if result is not None:
                    emit(result)
                signal.alarm(300)
        finally:
            signal.alarm(0)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=('prepare', 'plan', 'verify', 'session', 'check-reader'))
    parser.add_argument('--reader')
    args = parser.parse_args()
    try:
        if args.command == 'check-reader':
            check_reader(args.reader)
            print('Rollback reader compatibility passed on synthetic input; no source was published.')
            return 0
        if args.command == 'session':
            session()
            return 0
        if args.command == 'prepare':
            emit(preparation(*load_verified()))
            return 0
        raise ValueError('Standalone plan/verify cannot authorize writes; use a held session.')
    except Exception:
        print('Calendar planning or verification failed. Check the fresh verified payroll cache, explicit mappings and complete calendar collection. No success was recorded.', file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
