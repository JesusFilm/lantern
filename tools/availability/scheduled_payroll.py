#!/usr/bin/python3
"""Run the local payroll import without exposing source data or credentials."""
import datetime as dt
import fcntl
import json
import os
from pathlib import Path
import subprocess
import sys
from urllib.request import Request, build_opener
from zoneinfo import ZoneInfo

RELEASE = Path(__file__).resolve().parent
sys.path.insert(0, str(RELEASE))
from publish import NoRedirect
NZ = ZoneInfo('Pacific/Auckland')
ORIGIN = 'https://ds-lantern.jesusfilm.org'
CACHE = Path.home() / '.cache/lantern-availability'


def current(view, people, today):
    source = next((item for item in view['sources'] if item['source'] == 'ipayroll'), None)
    if not source or not source['observedAt'] or source['stale'] or not people:
        return False
    observed = dt.datetime.fromisoformat(source['observedAt'].replace('Z', '+00:00'))
    workdays = {item['memberId']: item for item in view.get('workdays', [])}
    return observed.astimezone(NZ).date() == today and all(
        (item := workdays.get(member)) and item['source'] == 'ipayroll'
        and not item['stale'] and item['status'] in {'working', 'non-working'}
        and item['observedAt'] == source['observedAt'] for member in people.values())


def verify(snapshot, people, read, today):
    views = {}

    def dated(day):
        if day not in views:
            views[day] = read(day)
        return views[day]

    observed = snapshot['observedAt']
    source = next(item for item in dated(str(today))['sources'] if item['source'] == 'ipayroll')
    if source['observedAt'] != observed or source['stale']:
        raise ValueError('Payroll observation was not read back.')
    schedules = [record for record in snapshot['records'] if record['kind'] == 'work-schedule']
    if not people or {record['externalPersonId'] for record in schedules} != set(people):
        raise ValueError('A mapped payroll schedule is missing.')
    for record in snapshot['records']:
        member = people[record['externalPersonId']]
        if record['kind'] == 'work-schedule':
            first = dt.date.fromisoformat(record['startDate'])
            last = dt.date.fromisoformat(record['endDate'])
            if len(record['days']) != (last-first).days+1:
                raise ValueError('Incomplete payroll schedule.')
            for offset, day in enumerate(record['days']):
                date = str(first+dt.timedelta(days=offset))
                work = next((item for item in dated(date).get('workdays', []) if item['memberId'] == member), None)
                expected = 'working' if day['workingHours'] > 0 else 'non-working'
                if not work or work['source'] != 'ipayroll' or work['stale'] or work['observedAt'] != observed or work['status'] != expected or work.get('scheduledHours') != day['workingHours']:
                    raise ValueError('Payroll workday was not read back.')
        elif record['kind'] == 'leave':
            found = any(notice['memberId'] == member and any(
                evidence['source'] == 'ipayroll' and evidence['startDate'] == record['startDate']
                and evidence['endDate'] == record['endDate']
                and evidence.get('partialDuration') == record.get('partialDuration')
                for evidence in notice['evidence']) for notice in dated(record['startDate'])['notices'])
            if not found:
                raise ValueError('Payroll leave was not read back.')
        else:
            raise ValueError('Unexpected payroll record kind.')
    return {'schedules': len(schedules), 'verifiedDates': len(views)}


def save_private(name, value):
    path = CACHE / name
    temporary = path.with_suffix('.tmp')
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, 'w') as stream:
        json.dump(value, stream)
    os.replace(temporary, path)


def state(status, **values):
    save_private('last-payroll-run.json', {'status': status, 'checkedAt': dt.datetime.now(dt.timezone.utc).isoformat(), **values})


def main():
    CACHE.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (CACHE / 'run-payroll.lock').open('a') as lock:
        os.chmod(lock.name, 0o600)
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print('Another payroll import is running; this run did not collect or publish.')
            return 0
        try:
            today = dt.datetime.now(NZ).date()
            token = (Path.home() / '.config/office-tv-controller/lantern-team-api-token').read_text().strip()
            mappings = json.loads((Path.home() / '.config/lantern-availability/verified-mappings.json').read_text())
            people = {item['externalPersonId']: item['memberId'] for item in mappings if item['source'] == 'ipayroll'}
            opener = build_opener(NoRedirect)

            def read(day):
                request = Request(ORIGIN + '/api/v1/team-availability?date=' + str(day), headers={
                    'Authorization': 'Bearer ' + token,
                    'User-Agent': 'Lantern-Availability-Importer/1.0',
                })
                with opener.open(request, timeout=30) as response:
                    if response.status != 200:
                        raise ValueError()
                    return json.load(response)

            view = read(today)
            cached_path = CACHE / 'verified-payroll.json'
            try:
                cached = json.loads(cached_path.read_text())
            except (OSError, ValueError):
                cached = None
            source = next((item for item in view['sources'] if item['source'] == 'ipayroll'), None)
            if current(view, people, today) and cached and cached.get('observedAt') == source['observedAt']:
                source = next(item for item in view['sources'] if item['source'] == 'ipayroll')
                state('already-current', observedAt=source['observedAt'])
                print('Payroll leave and workdays were already verified today; no duplicate collection was needed.')
                return 0
            first, last = today - dt.timedelta(days=7), today + dt.timedelta(days=60)
            collection = subprocess.run(['/usr/bin/python3', '-B', str(RELEASE / 'ipayroll.py'), '--start', str(first), '--end', str(last)],
                                        capture_output=True, timeout=1800)
            if collection.returncode or len(collection.stdout) > 1_000_000:
                raise ValueError()
            snapshot = json.loads(collection.stdout)
            if snapshot.get('source') != 'ipayroll' or snapshot.get('complete') is not True:
                raise ValueError()
            schedules = [record for record in snapshot['records'] if record['kind'] == 'work-schedule']
            if not people or {record['externalPersonId'] for record in schedules} != set(people):
                raise ValueError('A mapped payroll schedule is missing; snapshot withheld.')
            result = subprocess.run(['/usr/bin/python3', str(RELEASE / 'publish.py'), 'publish'],
                                    input=collection.stdout, capture_output=True, timeout=45)
            if result.returncode:
                raise ValueError()
            observed = snapshot['observedAt']
            verified = verify(snapshot, people, read, today)
            save_private('verified-payroll.json', snapshot)
            count = len(snapshot['records'])
            state('passed', observedAt=observed, records=count, coverageStart=str(first), coverageEnd=str(last), **verified)
            print(f'Payroll import and dated dashboard read-back passed: {count} records, {verified["schedules"]} schedules, {verified["verifiedDates"]} dates.')
            return 0
        except Exception as error:
            state('failed', failure=type(error).__name__)
            print('Payroll import or verification failed. No successful run was recorded; check source access, keyring and server availability.', file=sys.stderr)
            return 1


if __name__ == '__main__':
    sys.exit(main())
