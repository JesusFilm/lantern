#!/usr/bin/python3
"""Read approved/processed iPayroll leave through its ordinary signed-in UI."""
import base64
import datetime as dt
import hashlib
import hmac
import json
import re
import struct
import time
from html import unescape
from html.parser import HTMLParser
from http.cookiejar import CookieJar
from urllib.parse import urlencode, urljoin, urlsplit
from urllib.request import Request, build_opener, HTTPCookieProcessor, HTTPRedirectHandler

BASE = 'https://secure2.ipayroll.co.nz'


def date(value):
    return dt.datetime.strptime(value, '%d-%b-%Y').date().isoformat()


def display_date(value):
    return dt.date.fromisoformat(value).strftime('%d-%b-%Y')


class Page(HTMLParser):
    def __init__(self, raw):
        super().__init__()
        self.raw = raw
        self.forms, self.rows, self.links, self.inputs = [], [], [], []
        self.form = self.row = self.cell = None
        self.table = False
        self.feed(raw)

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if tag == 'form':
            self.form = {'action': attrs.get('action', ''), 'inputs': []}
            self.forms.append(self.form)
        if tag == 'input':
            self.inputs.append(attrs)
        if tag == 'input' and self.form is not None:
            self.form['inputs'].append(attrs)
        if tag == 'table' and attrs.get('id') == 'results':
            if self.rows:
                raise ValueError('Duplicate source table.')
            self.table = True
        if self.table and tag == 'tr':
            self.row = []
        if self.table and tag in {'td', 'th'}:
            self.cell = {'attrs': attrs, 'text': '', 'links': [], 'labels': []}
        if tag == 'a' and attrs.get('href'):
            self.links.append(attrs['href'])
            if self.cell is not None:
                self.cell['links'].append(attrs['href'])
        if self.cell is not None and tag == 'span' and 'leave-label' in attrs.get('class', '').split():
            self.cell['labels'].append(attrs)

    def handle_endtag(self, tag):
        if tag == 'form':
            self.form = None
        if tag in {'td', 'th'} and self.table and self.cell is not None:
            self.row.append(self.cell)
            self.cell = None
        if tag == 'tr' and self.table and self.row is not None:
            self.rows.append(self.row)
            self.row = None
        if tag == 'table':
            self.table = False

    def handle_data(self, text):
        if self.cell is not None:
            self.cell['text'] += text

    def hidden(self, form):
        return {item['name']: item.get('value', '') for item in form['inputs'] if item.get('type') == 'hidden' and item.get('name')}


class BoundRedirect(HTTPRedirectHandler):
    def __init__(self, origin):
        self.origin = origin

    def redirect_request(self, request, fp, code, message, headers, target):
        if urlsplit(urljoin(request.full_url, target))[:2] != urlsplit(self.origin)[:2]:
            raise ValueError('Unexpected source redirect.')
        return super().redirect_request(request, fp, code, message, headers, target)


class Client:
    def __init__(self, origin=BASE, now=time.time):
        self.origin = origin.rstrip('/')
        self.now = now
        self.opener = build_opener(HTTPCookieProcessor(CookieJar()), BoundRedirect(origin))
        self.url = self.origin + '/login'
        self.organisation = None
        self.hours = {}
        self.employee_entities = {}
        self.closed_requests = None

    def request(self, path, data=None):
        target = urljoin(self.url, path)
        if urlsplit(target)[:2] != urlsplit(self.origin)[:2]:
            raise ValueError('Unexpected source destination.')
        if data is not None and not (urlsplit(target).path in {'/j_spring_security_check', '/2fa/verify'} or re.fullmatch(r'/\d+/reports/leave/calendar', urlsplit(target).path)):
            raise ValueError('Source writes are prohibited.')
        req = Request(target, data=urlencode(data).encode() if data is not None else None,
                      headers={'User-Agent': 'Lantern local read-only availability collector'})
        with self.opener.open(req, timeout=30) as response:
            self.url = response.url
            raw = response.read(2_000_001)
        if len(raw) > 2_000_000:
            raise ValueError('Source response exceeds its limit.')
        return raw.decode('utf-8')

    def page(self, path, data=None):
        return Page(self.request(path, data))

    def login(self, credential):
        page = self.page('/login')
        form = next(form for form in page.forms if any(item.get('name') == 'j_password' for item in form['inputs']))
        data = page.hidden(form)
        data.update(j_username=credential['username'], j_password=credential['password'])
        page = self.page(urljoin(self.url, form['action']), data)
        if urlsplit(self.url).path == '/2fa/checkCode':
            form = next(form for form in page.forms if urlsplit(urljoin(self.url, form['action'])).path == '/2fa/verify')
            key = ''.join(credential['totp_key'].split()).upper()
            key = base64.b32decode(key + '=' * (-len(key) % 8))
            digest = hmac.new(key, struct.pack('>Q', int(self.now()) // 30), hashlib.sha1).digest()
            offset = digest[-1] & 15
            code = str((struct.unpack('>I', digest[offset:offset+4])[0] & 0x7fffffff) % 1_000_000).zfill(6)
            data = page.hidden(form)
            data['code'] = code
            self.page(urljoin(self.url, form['action']), data)
        match = re.fullmatch(r'/(\d+)/people/requests', urlsplit(self.url).path)
        self.organisation = match[1] if match else None
        if not self.organisation and urlsplit(self.url).path != '/webkiosk/':
            raise ValueError('Source sign-in did not reach an authenticated account.')

    def schedule(self, employee, start, end, request_path=None):
        key = (employee, start, end)
        if key not in self.hours:
            if employee not in self.employee_entities:
                if request_path is None:
                    if self.closed_requests is None:
                        closed = self.page(f'/{self.organisation}/people/requests?filter=closed')
                        self.closed_requests = {}
                        for link in closed.links:
                            match = re.fullmatch(rf'/{self.organisation}/approver/(\d+)/leave/request/\d+', link)
                            if match:
                                self.closed_requests.setdefault(match[1], link)
                    request_path = self.closed_requests.get(employee)
                projection = request_path is None
                if projection:
                    # The source's read-only projection form exists even without a prior leave request.
                    request_path = f'/{self.organisation}/people/{employee}/leave/project'
                elif not re.fullmatch(rf'/{self.organisation}/approver/{employee}/leave/request/\d+', request_path):
                    raise ValueError('The source request did not match the payroll identity.')
                person = self.page(request_path)
                ids = {item.get('value') for item in person.inputs if item.get('id') == 'EID' and str(item.get('value', '')).isdigit()}
                if len(ids) != 1 or urlsplit(self.url).path != request_path or projection and not any(form['action'] == request_path for form in person.forms):
                    raise ValueError('The payroll schedule identity was not verified.')
                self.employee_entities[employee] = next(iter(ids))
            query = urlencode({'eid': self.employee_entities[employee], 'leaveFromDate': display_date(start), 'leaveToDate': display_date(end)})
            path = f'/{self.organisation}/approver/{employee}/leave/request/ajax/calculateDaysAndHours?{query}'
            result = json.loads(self.request(path))
            self.hours[key] = {'workingHours': float(result['numberOfWorkingHours']), 'workingDays': float(result['numberOfWorkingDays'])}
        return self.hours[key]

    def collect_team(self, start, end):
        if not self.organisation:
            raise ValueError('The team account is required.')
        if dt.date.fromisoformat(end) < dt.date.fromisoformat(start) or (dt.date.fromisoformat(end)-dt.date.fromisoformat(start)).days > 366:
            raise ValueError('Invalid collection window.')
        def approved_requests():
            page = self.page(f'/{self.organisation}/people/requests?filter=approved')
            if not re.search(r'<option\s+value="approved"\s+selected="selected"', page.raw) or not page.rows:
                raise ValueError('Approved request filter or table was not confirmed.')
            return page

        def fingerprint(page):
            rows = [([' '.join(cell['text'].split()) for cell in row],
                     sorted(link for cell in row for link in cell['links']
                            if re.fullmatch(rf'/{self.organisation}/approver/\d+/leave/request/\d+', link))) for row in page.rows]
            return sorted(rows, key=repr)

        approved_before = approved_requests()
        path = f'/{self.organisation}/reports/leave/calendar'
        initial = self.page(path)
        form = next(form for form in initial.forms if any(item.get('name') == 'dateFrom' for item in form['inputs']))
        data = initial.hidden(form)
        data.update(dateFrom=display_date(start), dateTo=display_date(end))
        calendar = self.page(path, data)
        values = {item.get('name'): item.get('value') for form in calendar.forms for item in form['inputs']}
        if values.get('dateFrom') != display_date(start) or values.get('dateTo') != display_date(end) or values.get('filter') != '0':
            raise ValueError('The source did not confirm the complete collection window.')
        headers = [row for row in calendar.rows if any('data-date' in cell['attrs'] for cell in row)]
        if len(headers) != 1:
            raise ValueError('Calendar date headers are missing.')
        header = headers[0]
        expected = [(dt.date.fromisoformat(start)+dt.timedelta(days=n)).isoformat() for n in range((dt.date.fromisoformat(end)-dt.date.fromisoformat(start)).days+1)]
        columns = [index for index, cell in enumerate(header) if 'data-date' in cell['attrs']]
        # iPayroll repeats the first month in data-date across month boundaries.
        # Trust only the echoed filter plus complete visible month/day headings.
        months = [' '.join(cell['text'].split()) for row in calendar.rows[:calendar.rows.index(header)] for cell in row
                  if re.fullmatch(r'[A-Z][a-z]+ \d{4}', ' '.join(cell['text'].split()))]
        expected_months = list(dict.fromkeys(dt.date.fromisoformat(day).strftime('%B %Y') for day in expected))
        if len(columns) != len(expected) or not columns or min(columns) != 4 or months != expected_months:
            raise ValueError('Calendar dates or month headings are incomplete.')
        dates = dict(zip(columns, expected))
        if any(header[index]['text'].strip() != str(dt.date.fromisoformat(day).day) for index, day in dates.items()):
            raise ValueError('Calendar day headings are incomplete.')
        entries, people = [], []
        for row in calendar.rows[calendar.rows.index(header)+1:]:
            if len(row) != len(header):
                raise ValueError('Calendar row is incomplete.')
            employee = row[0]['text'].strip()
            if not employee.isdigit() or f'/{self.organisation}/approver/{employee}/leave/history' not in row[1]['links']:
                raise ValueError('Calendar identity is ambiguous.')
            people.append({'externalPersonId': f'{self.organisation}:{employee}', 'name': ' '.join(row[1]['text'].split())})
            for index, day in dates.items():
                for label in row[index]['labels']:
                    if 'highlight-public_holiday' in label.get('class', ''):
                        continue
                    title = unescape(label.get('title', ''))
                    match = re.fullmatch(r'.*\(Processed (.+)\)\s*<br\s*/?>\s*(\d+(?:\.\d+)?)([hd])', title)
                    if not match:
                        if re.search(r'\b(?:Requested|Approved|Pending)\b', title):
                            continue  # Requests are collected with their explicit approval state below.
                        raise ValueError('Unknown calendar leave state or quantity.')
                    category, amount, unit = match.groups()
                    record_id = hashlib.sha256(f'{employee}:{day}:{category}:{amount}:{unit}'.encode()).hexdigest()
                    entries.append({'id': 'processed:'+record_id, 'employeeId': f'{self.organisation}:{employee}', 'status': 'processed',
                                    'startDate': day, 'endDate': day, 'amount': float(amount), 'unit': 'hours' if unit == 'h' else 'days',
                                    '_category': category.casefold(), **self.schedule(employee, day, day)})
        if not people or len({person['externalPersonId'] for person in people}) != len(people):
            raise ValueError('Calendar roster is incomplete or duplicated.')
        approved = approved_requests()
        if fingerprint(approved_before) != fingerprint(approved):
            raise ValueError('Approved requests changed during payroll collection. Retry the complete source.')
        header = [' '.join(cell['text'].split()) for cell in approved.rows[0]]
        columns = {name: header.index(name) for name in ['Leave Type', 'Hours/Days', 'First Day', 'Last Day', 'Status']}
        requests = []
        for row in approved.rows[1:]:
            if len(row) != len(header) or row[columns['Status']]['text'].strip() != 'Approved':
                raise ValueError('Approved request table contains an unexpected row.')
            links = [link for cell in row for link in cell['links']]
            identities = [re.fullmatch(rf'/{self.organisation}/approver/(\d+)/leave/request/(\d+)', link) for link in links]
            identities = [match for match in identities if match]
            if len(identities) != 1:
                raise ValueError('Approved request identity is ambiguous.')
            employee, request_id = identities[0].groups()
            first, last = date(row[columns['First Day']]['text'].strip()), date(row[columns['Last Day']]['text'].strip())
            if first > end or last < start:
                continue
            quantity_text = ' '.join(row[columns['Hours/Days']]['text'].split())
            quantity = re.fullmatch(r'(?:\d+(?:\.\d+)? of )?(\d+(?:\.\d+)?) (hr\(s\)|day\(s\))', quantity_text)
            if not quantity:
                raise ValueError('Approved request quantity is unknown.')
            category = row[columns['Leave Type']]['text'].strip().casefold()
            requests.append({'id': f'request:{self.organisation}:{request_id}', 'employeeId': f'{self.organisation}:{employee}', 'status': 'approved',
                             'startDate': first, 'endDate': last, 'amount': float(quantity[1]), 'unit': 'hours' if quantity[2] == 'hr(s)' else 'days',
                             '_category': category, **self.schedule(employee, first, last, identities[0].group(0))})
        entries = [entry for entry in entries if not any(entry['employeeId'] == request['employeeId'] and entry['_category'] == request['_category']
                   and request['startDate'] <= entry['startDate'] <= request['endDate'] for request in requests)]
        schedules = []
        for person in people:
            employee = person['externalPersonId'].split(':')[1]
            schedules.append({'externalPersonId': person['externalPersonId'], 'startDate': start, 'endDate': end,
                              'days': [self.schedule(employee, day, day) for day in expected]})
        return {'entries': entries+requests, 'people': people, 'schedules': schedules}

    def personal_requests(self):
        requests, seen = [], set()
        total, page_number, page_count = None, 0, None
        while True:
            page = json.loads(self.request(f'/api/v1/webkiosk/leaves?page={page_number}&size=1000'))
            info, records = page['page'], page['content']
            if not isinstance(records, list) or info['number'] != page_number or not isinstance(info['totalPages'], int) or not isinstance(info['totalElements'], int):
                raise ValueError('Personal request pagination is incomplete.')
            if total is None:
                total, page_count = info['totalElements'], info['totalPages']
            if info['totalElements'] != total or info['totalPages'] != page_count or page_count > 100 or total > 10000 or total < 0 or page_count < 0 or bool(total) != bool(page_count):
                raise ValueError('Personal request pagination changed or exceeded its limit.')
            for record in records:
                request_id = str(record['requestId'])
                if request_id in seen:
                    raise ValueError('Duplicate personal request page.')
                seen.add(request_id)
                requests.append(record)
            page_number += 1
            if page_number >= page_count:
                break
        if len(seen) != total:
            raise ValueError('Personal request pages did not contain every request.')
        return requests

    def collect_personal(self, start, end):
        if (dt.date.fromisoformat(end)-dt.date.fromisoformat(start)).days not in range(367):
            raise ValueError('Invalid collection window.')
        settings = json.loads(self.request('/api/v1/webkiosk'))
        organisation = str(settings['organisation']['organisationNumber'])
        employee = str(settings['internalId'])
        if not organisation.isdigit() or not employee.isdigit():
            raise ValueError('The personal payroll identity is missing.')
        external_id = organisation + ':' + employee
        people = [{'externalPersonId': external_id, 'name': 'Personal iPayroll account'}]
        requests_before = self.personal_requests()
        history = json.loads(self.request('/api/v1/webkiosk/leaves/history'))
        verified_requests = self.personal_requests()
        canonical = lambda records: sorted(json.dumps(record, sort_keys=True) for record in records)
        if canonical(requests_before) != canonical(verified_requests):
            raise ValueError('Personal requests changed during collection.')
        if not isinstance(history, list):
            raise ValueError('Personal payroll history is incomplete.')
        entries = []

        def schedule(first, last):
            key = (external_id, first, last)
            if key not in self.hours:
                path = '/api/v1/webkiosk/leaves/calculateHoursFromDays/' + display_date(first) + '/' + display_date(last)
                result = json.loads(self.request(path))
                self.hours[key] = {'workingHours': float(result['numberOfWorkingHours']), 'workingDays': float(result['numberOfWorkingDays'])}
            return self.hours[key]

        for record in history:
            first, last = date(record['fromDate']), date(record.get('toDate') or record['fromDate'])
            if first > end or last < start or record['leaveBalanceType']['leaveType'] == 'Public Holiday':
                continue
            category = record['payElementDescription'].casefold()
            amount, unit = float(record['taken']), record['leaveBalanceType']['unit']
            record_id = hashlib.sha256(f'{employee}:{first}:{last}:{category}:{amount}:{unit}'.encode()).hexdigest()
            entries.append({'id': 'personal-processed:'+record_id, 'employeeId': external_id, 'status': 'processed',
                            'startDate': first, 'endDate': last, 'amount': amount, 'unit': unit, '_category': category, **schedule(first, last)})
        requests = []
        for record in verified_requests:
            request_id = str(record['requestId'])
            status = record['status']
            if status not in {'New', 'Requesting', 'Pending', 'Approved', 'Declined', 'Cancelled', 'Closed'}:
                raise ValueError('Unknown personal request state.')
            if status != 'Approved' or record['leaveBalanceType'].get('leaveType') == 'Public Holiday':
                continue
            first, last = date(record['leaveFromDate']), date(record.get('leaveToDate') or record['leaveFromDate'])
            if first > end or last < start:
                continue
            unit = record['leaveBalanceType']['unit']
            if unit not in {'hours', 'days'}:
                raise ValueError('Unknown personal request quantity unit.')
            category = record['payElement'].casefold()
            requests.append({'id': f'request:{organisation}:{request_id}', 'employeeId': external_id, 'status': 'approved',
                             'startDate': first, 'endDate': last, 'amount': float(record['hours' if unit == 'hours' else 'days']), 'unit': unit,
                             '_category': category, **schedule(first, last)})
        entries = [entry for entry in entries if not any(entry['_category'] == request['_category']
                   and request['startDate'] <= entry['startDate'] and request['endDate'] >= entry['endDate'] for request in requests)]
        dates = [(dt.date.fromisoformat(start)+dt.timedelta(days=n)).isoformat()
                 for n in range((dt.date.fromisoformat(end)-dt.date.fromisoformat(start)).days+1)]
        schedules = [{'externalPersonId': external_id, 'startDate': start, 'endDate': end,
                      'days': [schedule(day, day) for day in dates]}]
        return {'entries': entries+requests, 'people': people, 'schedules': schedules}


def main():
    import argparse
    import fcntl
    import os
    import sys
    from pathlib import Path
    from normalize import normalize
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--start', required=True, help='Inclusive ISO date')
    parser.add_argument('--end', required=True, help='Inclusive ISO date')
    parser.add_argument('--account', choices=['team', 'personal', 'both'], default='both')
    parser.add_argument('--inspect', action='store_true', help='Show source identities and counts instead of an import snapshot')
    args = parser.parse_args()
    try:
        directory = Path.home() / '.cache' / 'lantern-availability'
        directory.mkdir(mode=0o700, parents=True, exist_ok=True)
        with (directory / 'payroll.lock').open('a') as lock:
            os.chmod(lock.name, 0o600)
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            import gi
            gi.require_version('Secret', '1')
            from gi.repository import Secret
            schema = Secret.Schema.new('org.lantern.iPayroll', Secret.SchemaFlags.NONE,
                                       {'application': Secret.SchemaAttributeType.STRING, 'service': Secret.SchemaAttributeType.STRING, 'account': Secret.SchemaAttributeType.STRING})
            entries, people, schedules = [], [], []
            accounts = ['team', 'personal'] if args.account == 'both' else [args.account]
            observed_at = dt.datetime.now(dt.timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
            for account in accounts:
                secret = Secret.password_lookup_sync(schema, {'application': 'lantern', 'service': 'ipayroll', 'account': account}, None)
                if not secret:
                    raise ValueError('Stored payroll credentials are unavailable.')
                client = Client()
                client.login(json.loads(secret))
                del secret
                result = client.collect_team(args.start, args.end) if account == 'team' else client.collect_personal(args.start, args.end)
                if set(person['externalPersonId'] for person in people) & set(person['externalPersonId'] for person in result['people']):
                    raise ValueError('Payroll accounts cover overlapping source identities.')
                entries.extend(result['entries'])
                people.extend(result['people'])
                schedules.extend(result['schedules'])
            snapshot = normalize({'source': 'ipayroll', 'complete': True, 'observedAt': observed_at,
                                  'coverageStart': args.start, 'coverageEnd': args.end, 'entries': entries, 'schedules': schedules})
            snapshot['records'].sort(key=lambda record: record['sourceId'])
            if len(snapshot['records']) > 1000:
                raise ValueError('Payroll collection exceeds the import limit.')
            result = {'people': people, 'records': len(snapshot['records']),
                      'partialRecords': sum('partialDuration' in record for record in snapshot['records'])} if args.inspect else snapshot
            print(json.dumps(result))
            return 0
    except Exception as error:
        print(f'iPayroll collection failed ({type(error).__name__}). No snapshot was produced.', file=sys.stderr)
        return 1


if __name__ == '__main__':
    import sys
    sys.exit(main())
