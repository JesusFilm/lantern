"""Run the production stdio caller against synthetic connector responses only."""
import copy
import datetime as dt
import fcntl
import json
import os
from pathlib import Path
import pty
import selectors
import signal
import subprocess
import sys
import tempfile
import unittest

from team_calendar import CALENDAR_ID

ROOT = Path(__file__).resolve().parent
KEY = 'cc82e9f8b40f288d958866bbcd8e36505fd48679ca11696fee75432e38f78273'


def fixture(home, leave=True):
    config = home / '.config/lantern-availability'
    cache = home / '.cache/lantern-availability'
    config.mkdir(parents=True)
    cache.mkdir(parents=True)
    (config / 'verified-mappings.json').write_text(json.dumps([
        {'source': 'ipayroll', 'externalPersonId': 'staff-1', 'memberId': 'member-1'}]))
    (config / 'production-setup.json').write_text(json.dumps({'members': [{'id': 'member-1', 'name': 'Example'}]}))
    snapshot = {'source': 'ipayroll', 'complete': True, 'observedAt': dt.datetime.now(dt.timezone.utc).isoformat(),
                'coverageStart': '2026-12-11', 'coverageEnd': '2027-02-16',
                'records': [{'kind': 'work-schedule', 'externalPersonId': 'staff-1'}]}
    if leave:
        snapshot['records'].append({'kind': 'leave', 'externalPersonId': 'staff-1', 'sourceId': 'approved-1',
                                    'startDate': '2026-12-18', 'endDate': '2026-12-18'})
    (cache / 'verified-payroll.json').write_text(json.dumps(snapshot))
    return snapshot


def event(key, identifier, first, end):
    return {'id': identifier, 'etag': 'version-1', 'status': 'confirmed', 'summary': 'Example Out',
            'description': 'Approved iPayroll leave. Managed by Lantern.\nLantern payroll key: ' + key
                           + '\nPayroll observed: 2026-12-16T00:00:00Z',
            'start_date': first, 'end_date': end, 'start': first, 'end': end, 'transparency': 'transparent'}


class SyntheticConnector:
    def __init__(self, snapshot):
        self.snapshot = snapshot
        self.events = [event(KEY, 'old-request', '2026-12-09', '2026-12-10')]
        self.calls = []

    def respond(self, method, args):
        self.calls.append((method, copy.deepcopy(args)))
        if method == 'payroll_observation':
            return {'source': 'ipayroll', 'observedAt': self.snapshot['observedAt'], 'stale': False}
        if method == 'search':
            if 'query' in args:
                # Search may return unrelated text matches; the exact marker is authoritative.
                records = [{'id': 'noise', 'summary': 'Unrelated text match'}, *[e for e in self.events if KEY in e.get('description', '')]]
            else:
                records = [e for e in self.events if e['start_date'] < args['time_max'][:10] and e['end_date'] > args['time_min'][:10]]
            offset = int(args.get('next_page_token', '0'))
            return {'events': copy.deepcopy(records[offset:offset+1]),
                    'next_page_token': str(offset+1) if offset+1 < len(records) else None}
        if method == 'fetch':
            return copy.deepcopy(next(e for e in self.events if e['id'] == args['event_id']))
        if method == 'delete_event':
            self.events = [e for e in self.events if e['id'] != args['event_id']]
            return {'result': None}
        if method in ('create_event', 'update_event'):
            if method == 'create_event':
                record = {'id': 'created', 'status': 'confirmed'}
                self.events.append(record)
            else:
                record = next(e for e in self.events if e['id'] == args['event_id'])
            record.update({('summary' if k == 'title' else k): v for k, v in args.items()
                           if k in {'title', 'description', 'start_date', 'end_date', 'transparency'}})
            record.update(start=record['start_date'], end=record['end_date'], etag='version-2')
            return {'id': record['id']}
        raise AssertionError('Unexpected connector operation')


class CallerFlow(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.home = Path(self.temporary.name)
        self.snapshot = fixture(self.home)
        self.connector = SyntheticConnector(self.snapshot)

    def run_flow(self, respond=None, terminal=False):
        command = [sys.executable, '-B', str(ROOT / 'calendar_caller.py'),
                   '--link-id', 'SYNTHETIC_WORK_LINK', '--calendar-id', CALENDAR_ID]
        master = slave = None
        if terminal:
            master, slave = pty.openpty()
        process = subprocess.Popen(command, stdin=slave if terminal else subprocess.PIPE,
                                   stdout=slave if terminal else subprocess.PIPE, stderr=subprocess.PIPE,
                                   text=True, env={**os.environ, 'HOME': str(self.home)})
        if terminal:
            os.close(slave)
            reader = os.fdopen(os.dup(master), 'r')
            writer = os.fdopen(master, 'w')
        else:
            reader, writer = process.stdout, process.stdin
        try:
            selector = selectors.DefaultSelector()
            self.addCleanup(selector.close)
            selector.register(reader, selectors.EVENT_READ)
            final = None
            while True:
                self.assertTrue(selector.select(5), 'Caller must yield a request or exit')
                try:
                    line = reader.readline()
                except OSError:  # A closed Linux PTY reports EIO instead of EOF.
                    break
                if not line:
                    break
                message = json.loads(line)
                if 'method' not in message:
                    self.assertEqual(set(message), {'status', 'writes'}, 'PTY must not echo connector replies')
                    final = message
                    continue
                # Assert the lock survives every outward connector call.
                with (self.home / '.cache/lantern-availability/run-payroll.lock').open('a') as lock:
                    with self.assertRaises(BlockingIOError):
                        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                try:
                    result = (respond or self.connector.respond)(message['method'], message['args'])
                    reply = {'id': message['id'], 'ok': True, 'result': result}
                except RuntimeError:
                    reply = {'id': message['id'], 'ok': False}
                writer.write(json.dumps(reply) + '\n')
                writer.flush()
            process.wait(timeout=5)
            error = process.stderr.read()
        finally:
            if process.poll() is None:
                process.kill()
            process.wait(timeout=5)
            reader.close()
            writer.close()
            process.stderr.close()
        with (self.home / '.cache/lantern-availability/run-payroll.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return process.returncode, final, error

    def test_moved_identity_is_found_on_later_all_date_page_and_updated_before_verified_readback(self):
        code, result, error = self.run_flow()
        self.assertEqual(code, 0, error)
        self.assertEqual(result, {'status': 'passed', 'writes': 1})
        writes = [(m, a) for m, a in self.connector.calls if m.endswith('_event')]
        self.assertEqual([m for m, _ in writes], ['update_event'])
        self.assertEqual(writes[0][1]['event_id'], 'old-request')
        self.assertEqual(self.connector.events[0]['start_date'], '2026-12-18')
        lookups = [a for m, a in self.connector.calls if m == 'search' and 'query' in a]
        self.assertEqual(len(lookups), 2)
        self.assertEqual(lookups[1]['next_page_token'], '1')
        self.assertTrue(all('time_min' not in a and 'time_max' not in a for a in lookups))
        receipt = self.home / '.cache/lantern-availability/last-payroll-calendar-run.json'
        self.assertEqual(json.loads(receipt.read_text())['status'], 'passed')

    def assert_failed(self, result):
        code, final, error = result
        self.assertEqual(code, 1, error)
        self.assertIsNone(final)
        self.assertFalse((self.home / '.cache/lantern-availability/last-payroll-calendar-run.json').exists())

    def test_complete_bounded_pagination_cancels_only_fully_covered_managed_events(self):
        manual = {**event('a' * 64, 'manual', '2026-12-18', '2026-12-19'), 'description': ''}
        crossing = event('b' * 64, 'crossing', '2026-12-01', '2026-12-19')
        outside = event('c' * 64, 'history', '2026-11-01', '2026-11-02')
        cancelled = event('d' * 64, 'withdrawn', '2026-12-20', '2026-12-21')
        self.connector.events.extend([manual, crossing, outside, cancelled])
        code, result, error = self.run_flow()
        self.assertEqual(code, 0, error)
        self.assertEqual(result['writes'], 2)
        writes = [(m, a.get('event_id')) for m, a in self.connector.calls if m.endswith('_event')]
        self.assertEqual(writes, [('update_event', 'old-request'), ('delete_event', 'withdrawn')])
        self.assertEqual({e['id'] for e in self.connector.events}, {'old-request', 'manual', 'crossing', 'history'})
        bounded_pages = [a for m, a in self.connector.calls if m == 'search' and 'query' not in a]
        self.assertTrue(any(a.get('next_page_token') == '2' for a in bounded_pages))

    def test_stale_observations_stop_initial_plan_each_write_and_success_receipt(self):
        for failure_at in (1, 2, 3):
            with self.subTest(failure_at=failure_at):
                self.connector = SyntheticConnector(self.snapshot)
                seen = 0
                def respond(method, args):
                    nonlocal seen
                    result = self.connector.respond(method, args)
                    if method == 'payroll_observation':
                        seen += 1
                        if seen == failure_at:
                            result['stale'] = True
                    return result
                self.assert_failed(self.run_flow(respond))
                writes = [m for m, _ in self.connector.calls if m.endswith('_event')]
                self.assertEqual(len(writes), 1 if failure_at == 3 else 0)

    def test_cache_replacement_after_source_check_is_rejected_immediately_before_write(self):
        seen = 0
        def respond(method, args):
            nonlocal seen
            result = self.connector.respond(method, args)
            if method == 'payroll_observation':
                seen += 1
                if seen == 2:
                    replacement = {**self.snapshot, 'records': [self.snapshot['records'][0]]}
                    (self.home / '.cache/lantern-availability/verified-payroll.json').write_text(json.dumps(replacement))
            return result
        self.assert_failed(self.run_flow(respond))
        self.assertFalse(any(m.endswith('_event') for m, _ in self.connector.calls))

    def test_fresh_recurring_or_locked_cancellation_without_etag_never_writes(self):
        for change in ({'recurrence': ['RRULE:FREQ=DAILY']},
                       {'recurring_event_id': 'synthetic-series'}, {'locked': True}):
            with self.subTest(change=change):
                self.connector = SyntheticConnector(self.snapshot)
                withdrawn = event('d' * 64, 'withdrawn', '2026-12-20', '2026-12-21')
                withdrawn.pop('etag')
                self.connector.events = [withdrawn]
                # No desired leave: the only proposed mutation is cancellation.
                self.snapshot['records'] = [self.snapshot['records'][0]]
                (self.home / '.cache/lantern-availability/verified-payroll.json').write_text(json.dumps(self.snapshot))
                def respond(method, args):
                    result = self.connector.respond(method, args)
                    if method == 'fetch':
                        result.update(change)
                    return result
                self.assert_failed(self.run_flow(respond))
                self.assertFalse(any(m.endswith('_event') for m, _ in self.connector.calls))
                self.assertEqual(self.connector.events, [withdrawn])

    def test_fresh_unknown_end_without_etag_blocks_updates_and_cancellations(self):
        for withdrawn in (False, True):
            with self.subTest(withdrawn=withdrawn):
                self.connector = SyntheticConnector(self.snapshot)
                if withdrawn:
                    self.snapshot['records'] = [self.snapshot['records'][0]]
                    (self.home / '.cache/lantern-availability/verified-payroll.json').write_text(json.dumps(self.snapshot))
                    self.connector.events = [event('d' * 64, 'withdrawn', '2026-12-20', '2026-12-21')]
                self.connector.events[0].pop('etag')
                original = copy.deepcopy(self.connector.events)
                def respond(method, args):
                    result = self.connector.respond(method, args)
                    if method == 'fetch':
                        result['end_time_unspecified'] = True
                    return result
                self.assert_failed(self.run_flow(respond))
                self.assertFalse(any(m.endswith('_event') for m, _ in self.connector.calls))
                self.assertEqual(self.connector.events, original)

    def test_failed_second_lookup_page_never_creates_a_duplicate(self):
        def respond(method, args):
            if method == 'search' and 'query' in args and args.get('next_page_token'):
                raise RuntimeError('Synthetic page failure')
            return self.connector.respond(method, args)
        self.assert_failed(self.run_flow(respond))
        self.assertFalse(any(m.endswith('_event') for m, _ in self.connector.calls))

    def test_missing_incomplete_and_repeated_page_results_fail_closed(self):
        for page in ({}, {'events': [], 'complete': False}, {'events': [], 'complete': None}, {'events': [], 'isError': True},
                     {'events': [], 'next_page_token': 'repeated'}, {'events': [], 'next_page_token': 3}):
            with self.subTest(page=page):
                self.connector = SyntheticConnector(self.snapshot)
                def respond(method, args):
                    return page if method == 'search' else self.connector.respond(method, args)
                self.assert_failed(self.run_flow(respond))
                self.assertFalse(any(m.endswith('_event') for m, _ in self.connector.calls))

    def test_uncertain_write_stops_before_cancellation_and_retry_converges(self):
        self.connector.events.append(event('d' * 64, 'withdrawn', '2026-12-20', '2026-12-21'))
        def respond(method, args):
            result = self.connector.respond(method, args)
            if method == 'update_event':
                raise RuntimeError('Write occurred but its response was lost')
            return result
        self.assert_failed(self.run_flow(respond))
        self.assertTrue(any(e['id'] == 'withdrawn' for e in self.connector.events))
        self.assertFalse(any(m == 'delete_event' for m, _ in self.connector.calls))
        code, result, error = self.run_flow()
        self.assertEqual(code, 0, error)
        self.assertEqual(result['writes'], 1)
        self.assertFalse(any(m == 'create_event' for m, _ in self.connector.calls))

    def test_cancelled_identity_can_be_reapproved_and_lost_create_response_does_not_duplicate_on_retry(self):
        self.connector.events[0]['status'] = 'cancelled'
        def respond(method, args):
            result = self.connector.respond(method, args)
            if method == 'create_event':
                raise RuntimeError('Create occurred but acknowledgment was lost')
            return result
        self.assert_failed(self.run_flow(respond))
        self.assertEqual(sum(e['status'] == 'confirmed' for e in self.connector.events), 1)
        code, result, error = self.run_flow()
        self.assertEqual(code, 0, error)
        self.assertEqual(result['writes'], 0)
        self.assertEqual(sum(m == 'create_event' for m, _ in self.connector.calls), 1)

    def test_readback_failure_and_changed_event_versions_withhold_success(self):
        for failure in ('fetch', 'readback', 'missing-write'):
            with self.subTest(failure=failure):
                self.connector = SyntheticConnector(self.snapshot)
                wrote = False
                def respond(method, args):
                    nonlocal wrote
                    if failure == 'readback' and wrote and method == 'search':
                        raise RuntimeError('Read-back unavailable')
                    if failure == 'missing-write' and method == 'update_event':
                        self.connector.calls.append((method, args))
                        return {'id': args['event_id']}  # Acknowledged, but data did not change.
                    result = self.connector.respond(method, args)
                    if method == 'fetch' and failure == 'fetch':
                        result['etag'] = 'changed'
                    if method == 'update_event':
                        wrote = True
                    return result
                self.assert_failed(self.run_flow(respond))

    def test_real_pty_preserves_session_and_large_replies_without_echo(self):
        padding = 'PRIVATE_SYNTHETIC_PAYLOAD_' * 600
        def respond(method, args):
            result = self.connector.respond(method, args)
            result['padding'] = padding  # Well over the PTY's 4096-byte canonical limit.
            return result
        code, result, error = self.run_flow(respond, terminal=True)
        self.assertEqual(code, 0, error)
        self.assertEqual(result, {'status': 'passed', 'writes': 1})
        self.assertNotIn(padding, error)

    def test_process_termination_releases_lock_without_orphan_helper_or_receipt(self):
        for sig in (None, signal.SIGTERM, signal.SIGKILL, signal.SIGALRM):
            command = [sys.executable, '-B', str(ROOT / 'calendar_caller.py'),
                       '--link-id', 'SYNTHETIC_WORK_LINK', '--calendar-id', CALENDAR_ID]
            with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                  text=True, env={**os.environ, 'HOME': str(self.home)}) as process:
                self.assertEqual(json.loads(process.stdout.readline())['method'], 'payroll_observation')
                if sig is not None:
                    process.send_signal(sig)
                process.communicate(timeout=5)
                self.assertNotEqual(process.returncode, 0)
            with (self.home / '.cache/lantern-availability/run-payroll.lock').open('a') as lock:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.assertFalse((self.home / '.cache/lantern-availability/last-payroll-calendar-run.json').exists())

    def test_malformed_relay_envelopes_stop_without_accepting_partial_data(self):
        for reply in ({'id': 99, 'ok': True, 'result': {}}, {'id': 1, 'ok': 'true', 'result': {}},
                      {'id': True, 'ok': True, 'result': {}}, {'id': 1, 'ok': True, 'result': []},
                      {'id': 1, 'ok': True}, {'id': 1, 'ok': False}):
            command = [sys.executable, '-B', str(ROOT / 'calendar_caller.py'),
                       '--link-id', 'SYNTHETIC_WORK_LINK', '--calendar-id', CALENDAR_ID]
            with subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                  text=True, env={**os.environ, 'HOME': str(self.home)}) as process:
                self.assertEqual(json.loads(process.stdout.readline())['id'], 1)
                output, error = process.communicate(json.dumps(reply) + '\n', timeout=5)
                self.assertEqual(process.returncode, 1, error)
                self.assertEqual(output, '')
            with (self.home / '.cache/lantern-availability/run-payroll.lock').open('a') as lock:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.assertFalse((self.home / '.cache/lantern-availability/last-payroll-calendar-run.json').exists())


if __name__ == '__main__':
    if sys.argv[1:] == ['--bridge-smoke']:
        # Safe host-tool compatibility journey: no credentials or real connectors.
        with tempfile.TemporaryDirectory() as directory:
            snapshot = fixture(Path(directory), leave=False)
            print(json.dumps({'synthetic_observation': snapshot['observedAt']}), flush=True)
            result = subprocess.run([sys.executable, '-B', str(ROOT / 'calendar_caller.py'),
                                     '--link-id', 'SYNTHETIC_WORK_LINK', '--calendar-id', CALENDAR_ID],
                                    env={**os.environ, 'HOME': directory})
            sys.exit(result.returncode)
    else:
        unittest.main()
