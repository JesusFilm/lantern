"""Synthetic connector-boundary tests; never reads the operator's credentials."""
import copy
import datetime as dt
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import threading
import unittest
from zoneinfo import ZoneInfo

from team_calendar import plan

NOW = dt.datetime(2026, 12, 16, tzinfo=dt.timezone.utc)


def run_calendar_cli(home, command, collection):
    script = str(Path(__file__).with_name('team_calendar.py'))
    env = {**os.environ, 'HOME': str(home)}
    if command == 'prepare':
        return subprocess.run([sys.executable, '-B', script, command], text=True, capture_output=True, env=env, timeout=5)
    with subprocess.Popen([sys.executable, '-B', script, 'session'], stdin=subprocess.PIPE,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, env=env) as process:
        prepared = json.loads(process.stdout.readline())
        request = {'command': command, 'checkedObservedAt': prepared['observedAt'],
                   'sessionId': prepared['sessionId'], 'collection': collection}
        output, error = process.communicate(json.dumps(request) + '\n' + json.dumps({'command': 'abort'}) + '\n', timeout=5)
        return subprocess.CompletedProcess(process.args, process.returncode, output, error)


class ConnectorBoundary(unittest.TestCase):
    def setUp(self):
        self.subjects = {'staff-1': 'Sam Example'}
        self.leave = {'kind': 'leave', 'externalPersonId': 'staff-1', 'sourceId': 'approved-1',
                      'startDate': '2026-12-18', 'endDate': '2026-12-20'}
        self.snapshot = {'source': 'ipayroll', 'complete': True, 'observedAt': NOW.isoformat(),
                         'coverageStart': '2026-12-09', 'coverageEnd': '2027-02-14',
                         'records': [self.leave, {'kind': 'work-schedule', 'externalPersonId': 'staff-1'}]}
        self.collection = {'complete': True, 'coverageStart': '2026-12-09', 'coverageEnd': '2027-02-14', 'events': []}
        self.key = 'cc82e9f8b40f288d958866bbcd8e36505fd48679ca11696fee75432e38f78273'
        self.collection['identityLookups'] = {self.key: {'complete': True, 'events': []}}

    def planned(self, snapshot=None, collection=None):
        return plan(snapshot or self.snapshot, self.subjects, collection or self.collection, now=NOW)

    def apply(self, actions):
        """Emulate the connected tool's public response fields and generated IDs."""
        for action in actions:
            args = action['args']
            if action['action'] == 'delete':
                self.collection['events'] = [event for event in self.collection['events'] if event['id'] != args['event_id']]
                continue
            if action['action'] == 'create':
                event = {'id': 'google-generated-' + str(len(self.collection['events'])), 'status': 'confirmed', 'etag': 'opaque-version'}
                self.collection['events'].append(event)
            else:
                event = next(event for event in self.collection['events'] if event['id'] == args['event_id'])
            event.update({('summary' if key == 'title' else key): value for key, value in args.items() if key in {'title', 'description', 'start_date', 'end_date', 'transparency'}})

    def test_approved_leave_creates_once_with_exclusive_end_and_no_payroll_details(self):
        self.leave['reason'] = 'Do not publish this explanation'
        actions = self.planned()
        self.assertEqual(len(actions), 1)
        self.assertEqual(actions[0]['action'], 'create')
        args = actions[0]['args']
        self.assertEqual(args['title'], 'Sam Example Out')
        self.assertEqual(args['start_date'], '2026-12-18')
        self.assertEqual(args['end_date'], '2026-12-21')
        self.assertEqual(args['transparency'], 'transparent')
        self.assertFalse(args['notify'])
        self.assertFalse(args['add_google_meet'])
        self.assertNotIn('staff-1', json.dumps(actions))
        self.assertNotIn('Do not publish', json.dumps(actions))
        self.apply(actions)
        self.assertEqual(self.planned(), [])

    def test_corrections_and_cancellations_preserve_manual_events_and_uncovered_history(self):
        self.apply(self.planned())
        original = self.collection['events'][0]['id']
        self.leave['endDate'] = '2026-12-21'
        corrected = self.planned()
        self.assertEqual(corrected[0]['action'], 'update')
        self.assertEqual(corrected[0]['args']['event_id'], original)
        self.assertEqual(corrected[0]['expected']['etag'], 'opaque-version')
        self.apply(corrected)
        self.assertEqual(self.collection['events'][0]['end_date'], '2026-12-22')
        manual = {'id': 'manual', 'summary': 'Birthday - Sam', 'start_date': '2026-12-18', 'end_date': '2026-12-19'}
        old = {**copy.deepcopy(self.collection['events'][0]), 'id': 'older', 'start_date': '2026-11-01', 'end_date': '2026-11-02'}
        old['description'] = old['description'].replace('Lantern payroll key: ', 'Not a managed key: ')
        crossing = {**copy.deepcopy(self.collection['events'][0]), 'id': 'crossing', 'start_date': '2026-12-01'}
        crossing['description'] = crossing['description'].replace(re.search(r'key: ([a-f0-9]+)', crossing['description'])[1], 'a' * 64)
        self.collection['events'].extend([manual, old, crossing])
        self.snapshot['records'] = [self.snapshot['records'][1]]
        cancelled = self.planned()
        self.assertEqual([action['args']['event_id'] for action in cancelled], [original])
        self.apply(cancelled)
        self.assertEqual(self.collection['events'], [manual, old, crossing])

    def test_partial_leave_is_labelled_without_invented_times(self):
        self.leave['partialDuration'] = {'amount': 2, 'unit': 'hours'}
        args = self.planned()[0]['args']
        self.assertEqual(args['title'], 'Sam Example Out (2 hours, part-day)')
        self.assertNotIn('start_time', args)
        self.assertNotIn('end_time', args)

    def test_managed_bounds_must_be_provable_even_when_leave_is_withdrawn(self):
        self.apply(self.planned())
        event = self.collection['events'][0]
        self.snapshot['records'] = [self.snapshot['records'][1]]
        for bounds in ({'start_date': None}, {'end_date': None}, {'end_date': '2026-12-18'},
                       {'end_date': '2026-12-17'}, {'start_date': '20261218'},
                       {'start': '2026-12-18T09:00:00+13:00'}):
            with self.subTest(bounds=bounds), self.assertRaises(ValueError):
                self.planned(collection={**self.collection, 'events': [{**event, **bounds}]})

    def test_request_moved_into_window_updates_its_original_event(self):
        self.leave.update(startDate='2026-12-09', endDate='2026-12-09')
        self.apply(self.planned())
        old = copy.deepcopy(self.collection['events'][0])
        key = re.search(r'key: ([a-f0-9]+)', old['description'])[1]
        self.leave.update(startDate='2026-12-18', endDate='2026-12-18')
        later = NOW + dt.timedelta(days=2)
        self.snapshot.update(observedAt=later.isoformat(), coverageStart='2026-12-11', coverageEnd='2027-02-16')
        self.collection.update(coverageStart='2026-12-11', coverageEnd='2027-02-16', events=[],
                               identityLookups={key: {'complete': True, 'events': [old]}})
        actions = plan(self.snapshot, self.subjects, self.collection, now=later)
        self.assertEqual([action['action'] for action in actions], ['update'])
        self.assertEqual(actions[0]['args']['event_id'], old['id'])
        self.assertEqual(actions[0]['args']['end_date'], '2026-12-19')
        self.collection['events'] = [old]
        self.apply(actions)
        self.assertEqual(plan(self.snapshot, self.subjects, self.collection, now=later), [])

    def test_missing_identity_requires_complete_unambiguous_all_date_lookup(self):
        for lookup in (None, {}, {'complete': False, 'events': []},
                       {'complete': True, 'events': [], 'next_page_token': 'more'}):
            collection = {**self.collection, 'identityLookups': {self.key: lookup} if lookup is not None else {}}
            with self.subTest(lookup=lookup), self.assertRaises(ValueError):
                self.planned(collection=collection)
        self.apply(self.planned())
        old = self.collection['events'].pop()
        old.update(start_date='2026-11-01', end_date='2026-11-02')
        unrelated = {**old, 'id': 'unrelated', 'description': old['description'].replace(self.key, 'a' * 64)}
        self.collection['identityLookups'][self.key]['events'] = [old, unrelated]
        self.assertEqual([action['args']['event_id'] for action in self.planned()], [old['id']])
        for candidates in ([old, {**old, 'id': 'duplicate'}], [{**old, 'recurring_event_id': 'series'}],
                           [{**old, 'description': old['description'].replace(NOW.isoformat(), '2026-12-17T00:00:00Z')}]):
            self.collection['identityLookups'][self.key]['events'] = candidates
            with self.subTest(candidates=candidates), self.assertRaises(ValueError):
                self.planned()
        self.collection['identityLookups'][self.key]['events'] = [{**old, 'status': 'cancelled'}, unrelated]
        self.assertEqual([action['action'] for action in self.planned()], ['create'])
        # A history lookup must never expand cancellation authority.
        self.snapshot['records'] = [self.snapshot['records'][1]]
        self.collection['events'] = [old]
        self.assertEqual(self.planned(), [])

    def test_partial_stale_unmapped_or_ambiguous_inputs_withhold_all_actions(self):
        cases = [
            ({**self.snapshot, 'complete': False}, self.collection),
            ({**self.snapshot, 'source': 'slack'}, self.collection),
            ({**self.snapshot, 'observedAt': '2026-12-14T00:00:00Z'}, self.collection),
            ({**self.snapshot, 'records': [self.leave]}, self.collection),
            ({**self.snapshot, 'records': [*self.snapshot['records'], {**self.leave, 'externalPersonId': 'unknown'}]}, self.collection),
            ({**self.snapshot, 'records': [*self.snapshot['records'], copy.deepcopy(self.leave)]}, self.collection),
            (self.snapshot, {**self.collection, 'complete': False}),
            (self.snapshot, {**self.collection, 'next_page_token': 'unfinished'}),
            (self.snapshot, {**self.collection, 'coverageEnd': '2027-01-01'}),
            ({**self.snapshot, 'records': [{**self.leave, 'partialDuration': {'amount': -2, 'unit': 'hours'}}, self.snapshot['records'][1]]}, self.collection),
        ]
        for snapshot, collection in cases:
            with self.subTest(snapshot=snapshot, collection=collection), self.assertRaises((ValueError, KeyError)):
                self.planned(snapshot, collection)
        self.apply(self.planned())
        duplicate = {**self.collection, 'events': self.collection['events'] * 2}
        with self.assertRaises(ValueError):
            self.planned(collection=duplicate)
        newer = copy.deepcopy(self.collection)
        newer['events'][0]['description'] = newer['events'][0]['description'].replace(NOW.isoformat(), '2026-12-17T00:00:00Z')
        with self.assertRaises(ValueError):
            self.planned(collection=newer)
        recurring = copy.deepcopy(self.collection)
        recurring['events'][0]['recurring_event_id'] = 'manual-series'
        with self.assertRaises(ValueError):
            self.planned(collection=recurring)

    def test_reapproval_uses_connector_generated_ids_and_retries_find_the_marker(self):
        self.apply(self.planned())
        without_leave = {**self.snapshot, 'records': [self.snapshot['records'][1]]}
        self.apply(self.planned(snapshot=without_leave))
        self.assertEqual(self.collection['events'], [])
        self.apply(self.planned())
        self.assertEqual(len(self.collection['events']), 1)
        self.assertEqual(self.planned(), [])

    def test_cli_uses_verified_local_identities_and_requires_readback_before_success_receipt(self):
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory)
            config = home / '.config/lantern-availability'
            cache = home / '.cache/lantern-availability'
            config.mkdir(parents=True)
            cache.mkdir(parents=True)
            (config / 'verified-mappings.json').write_text(json.dumps([{'source': 'ipayroll', 'externalPersonId': 'staff-1', 'memberId': 'member-1'}]))
            (config / 'production-setup.json').write_text(json.dumps({'members': [{'id': 'member-1', 'name': 'Sam Example'}]}))
            fresh = {**self.snapshot, 'observedAt': dt.datetime.now(dt.timezone.utc).isoformat()}
            (cache / 'verified-payroll.json').write_text(json.dumps(fresh))
            def run(command):
                return run_calendar_cli(directory, command, self.collection)

            prepared = run('prepare')
            self.assertEqual(prepared.returncode, 0, prepared.stderr)
            self.assertEqual(json.loads(prepared.stdout)['desiredCount'], 1)
            self.assertEqual(json.loads(prepared.stdout)['identityKeys'], [self.key])
            pending = run('verify')
            self.assertEqual(pending.returncode, 1)
            receipt = cache / 'last-payroll-calendar-run.json'
            self.assertFalse(receipt.exists())
            self.apply(json.loads(run('plan').stdout)['actions'])
            verified = run('verify')
            self.assertEqual(verified.returncode, 0, verified.stderr)
            self.assertEqual(json.loads(receipt.read_text())['observedAt'], fresh['observedAt'])
            self.assertEqual(receipt.stat().st_mode & 0o777, 0o600)
            self.assertNotIn('Sam', receipt.read_text())


class WorkerBoundary(unittest.TestCase):
    def test_worker_exports_only_verified_snapshots_and_keeps_the_previous_export_on_source_failure(self):
        root = Path(__file__).resolve().parent
        with tempfile.TemporaryDirectory() as directory:
            home = Path(directory)
            config = home / '.config/lantern-availability'
            config.mkdir(parents=True)
            (config / 'verified-mappings.json').write_text(json.dumps([{'source': 'ipayroll', 'externalPersonId': 'staff', 'memberId': 'member'}]))
            tokens = home / '.config/office-tv-controller'
            tokens.mkdir()
            (tokens / 'lantern-team-api-token').write_text('synthetic-token')
            today = dt.datetime.now(ZoneInfo('Pacific/Auckland')).date().isoformat()
            observed = dt.datetime.now(dt.timezone.utc).isoformat()
            snapshot = {'source': 'ipayroll', 'complete': True, 'observedAt': observed, 'coverageStart': today, 'coverageEnd': today,
                        'records': [{'kind': 'work-schedule', 'externalPersonId': 'staff', 'startDate': today, 'endDate': today, 'days': [{'workingHours': 8, 'workingDays': 1}]}]}
            (home / 'snapshot.json').write_text(json.dumps(snapshot))
            (home / 'ipayroll.py').write_text("from pathlib import Path\nimport sys\np=Path(__file__).parent\nwith (p/'collections').open('a') as f: f.write('collected\\n')\nif (p/'fail-source').exists(): sys.exit(1)\nprint((p/'snapshot.json').read_text())\n")
            (home / 'publish.py').write_text("from pathlib import Path\nimport sys\nPath(__file__).with_name('published').write_text(sys.stdin.read())\n")
            known = True  # Existing same-day import has no exported snapshot yet.

            class Handler(BaseHTTPRequestHandler):
                def log_message(self, *args):
                    pass

                def do_GET(self):
                    view = {'sources': [{'source': 'ipayroll', 'observedAt': observed if known else None, 'stale': not known}], 'notices': [],
                            'workdays': [{'memberId': 'member', 'source': 'ipayroll', 'observedAt': observed, 'stale': False, 'status': 'working', 'scheduledHours': 8}] if known else []}
                    self.send_response(200)
                    self.end_headers()
                    self.wfile.write(json.dumps(view).encode())

            server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            command = [sys.executable, '-B', '-c', f"import sys; from pathlib import Path; sys.path.insert(0,{str(root)!r}); import scheduled_payroll as w; w.RELEASE=Path({directory!r}); w.ORIGIN='http://127.0.0.1:{server.server_port}'; sys.exit(w.main())"]

            def run():
                return subprocess.run(command, env={**os.environ, 'HOME': directory}, text=True, capture_output=True, timeout=5)

            try:
                result = run()
                self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
                cached = home / '.cache/lantern-availability/verified-payroll.json'
                self.assertEqual(json.loads(cached.read_text()), snapshot)
                self.assertEqual(cached.stat().st_mode & 0o777, 0o600)
                self.assertEqual(run().returncode, 0)
                self.assertEqual((home / 'collections').read_text(), 'collected\n')
                known = False
                (home / 'fail-source').touch()
                self.assertEqual(run().returncode, 1)
                self.assertEqual(json.loads(cached.read_text()), snapshot)
            finally:
                server.shutdown()
                server.server_close()
                thread.join()


if __name__ == '__main__':
    unittest.main()
