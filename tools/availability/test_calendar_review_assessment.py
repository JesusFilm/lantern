"""Regression tests for PR 419 architecture findings, using synthetic HOME only."""
import datetime as dt
import json
import os
from pathlib import Path
import subprocess
import signal
import sys
import tempfile
import unittest

from normalize import normalize
from test_team_calendar import run_calendar_cli

ROOT = Path(__file__).resolve().parents[2]
KEY = 'cc82e9f8b40f288d958866bbcd8e36505fd48679ca11696fee75432e38f78273'


class ArchitectureAssessment(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.home = Path(self.temporary.name)
        config = self.home / '.config/lantern-availability'
        config.mkdir(parents=True)
        self.cache = self.home / '.cache/lantern-availability'
        self.cache.mkdir(parents=True)
        (config / 'verified-mappings.json').write_text(json.dumps([
            {'source': 'ipayroll', 'externalPersonId': 'staff-1', 'memberId': 'member-1'}]))
        (config / 'production-setup.json').write_text(json.dumps({'members': [{'id': 'member-1', 'name': 'Sam Example'}]}))
        self.observed = dt.datetime.now(dt.timezone.utc)
        self.snapshot = {'source': 'ipayroll', 'complete': True, 'observedAt': self.observed.isoformat(),
                         'coverageStart': '2026-12-09', 'coverageEnd': '2027-02-14',
                         'records': [{'kind': 'work-schedule', 'externalPersonId': 'staff-1'},
                                     {'kind': 'leave', 'externalPersonId': 'staff-1', 'sourceId': 'approved-1',
                                      'startDate': '2026-12-18', 'endDate': '2026-12-18',
                                      'partialDuration': {'amount': 2, 'unit': 'hours'}}]}
        self.write_snapshot()
        self.collection = {'complete': True, 'coverageStart': '2026-12-09', 'coverageEnd': '2027-02-14',
                           'events': [], 'identityLookups': {KEY: {'complete': True, 'events': []}}}
        args = json.loads(self.run_cli('plan').stdout)['actions'][0]['args']
        self.event = {'id': 'synthetic-event', 'etag': 'same-version', 'status': 'confirmed',
                      **{('summary' if k == 'title' else k): v for k, v in args.items()
                         if k in {'title', 'description', 'start_date', 'end_date', 'transparency'}}}
        self.collection['events'] = [self.event]

    def write_snapshot(self):
        (self.cache / 'verified-payroll.json').write_text(json.dumps(self.snapshot))

    def run_cli(self, command):
        return run_calendar_cli(self.home, command, self.collection)

    def test_rollback_preflight_rejects_older_reader_and_accepts_retained_reader(self):
        payload = {'source': 'google-calendar', 'complete': True, 'observedAt': self.snapshot['observedAt'],
                   'coverageStart': '2026-12-09', 'coverageEnd': '2027-02-14',
                   'subjects': [{'externalPersonId': 'calendar-sam', 'aliases': ['Sam Example']}], 'events': [self.event]}
        # External executable fixture reproducing the historical reader's
        # observed behavior, without requiring Git history in shallow CI clones.
        old_reader = '''import json,sys
p=json.load(sys.stdin)
print(json.dumps({'records': [{'sourceId': e['id'], 'externalPersonId': 'calendar-sam',
 'kind': 'out-of-office', 'startDate': e['start_date'], 'endDate': e['start_date']}
 for e in p['events']]}))
'''
        old = subprocess.run([sys.executable, '-B', '-c', old_reader], input=json.dumps(payload),
                             text=True, capture_output=True, env={**os.environ, 'HOME': str(self.home)}, timeout=5)
        self.assertEqual(old.returncode, 0, old.stderr)
        self.assertEqual(json.loads(old.stdout)['records'], [
            {'sourceId': 'synthetic-event', 'externalPersonId': 'calendar-sam', 'kind': 'out-of-office',
             'startDate': '2026-12-18', 'endDate': '2026-12-18'}])
        self.assertEqual(normalize(payload)['records'], [])
        candidate = self.home / 'old-normalize.py'
        candidate.write_text(old_reader)
        def check(reader):
            return subprocess.run([sys.executable, '-B', str(ROOT / 'tools/availability/team_calendar.py'),
                                   'check-reader', '--reader', str(reader)],
                                  text=True, capture_output=True, env={**os.environ, 'HOME': str(self.home)}, timeout=5)
        rejected = check(candidate)
        self.assertEqual(rejected.returncode, 1, rejected.stderr)
        retained = check(ROOT / 'tools/availability/normalize.py')
        self.assertEqual(retained.returncode, 0, retained.stderr)
        candidate.write_text("import json; print(json.dumps({'records': []}))")
        self.assertEqual(check(candidate).returncode, 1, 'Dropping manual evidence is not compatible rollback')

    def test_session_binds_checked_observation_and_revokes_stale_actions(self):
        checked = json.loads(self.run_cli('prepare').stdout)['observedAt']
        self.snapshot.update(observedAt=(self.observed + dt.timedelta(seconds=1)).isoformat(),
                             records=[self.snapshot['records'][0]])
        self.write_snapshot()
        process, prepared = self.open_session()
        process.stdin.write(json.dumps({'command': 'plan', 'checkedObservedAt': checked,
                                        'sessionId': prepared['sessionId'], 'collection': self.collection}) + '\n')
        process.stdin.flush()
        output, error = process.communicate(timeout=5)
        self.assertEqual(process.returncode, 1, error)
        self.assertEqual(output, '')

        process, prepared = self.open_session()
        authority = {'checkedObservedAt': prepared['observedAt'], 'sessionId': prepared['sessionId']}
        process.stdin.write(json.dumps({'command': 'plan', **authority, 'collection': self.collection}) + '\n')
        process.stdin.flush()
        planned = json.loads(process.stdout.readline())
        self.assertEqual([action['action'] for action in planned['actions']], ['delete'])
        # The real worker uses this same lock before any collection/publication.
        contender = subprocess.run([sys.executable, '-B', '-c',
            'import fcntl,sys; f=open(sys.argv[1],"a"); fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)',
            str(self.cache / 'run-payroll.lock')], capture_output=True, timeout=5)
        self.assertNotEqual(contender.returncode, 0)
        self.assertIn(b'BlockingIOError', contender.stderr)
        # Even a non-cooperating cache replacement invalidates the old batch.
        self.snapshot['observedAt'] = (self.observed + dt.timedelta(seconds=2)).isoformat()
        self.write_snapshot()
        process.stdin.write(json.dumps({'command': 'authorize', **authority,
                                        'action': planned['actions'][0], 'event': self.event}) + '\n')
        process.stdin.flush()
        output, error = process.communicate(timeout=5)
        self.assertEqual(process.returncode, 1, error)
        self.assertEqual(output, '')
        self.assertFalse((self.cache / 'last-payroll-calendar-run.json').exists())

    def open_session(self):
        process = subprocess.Popen([sys.executable, '-B', str(ROOT / 'tools/availability/team_calendar.py'), 'session'],
                                   stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                                   env={**os.environ, 'HOME': str(self.home)})
        def cleanup():
            if process.poll() is None:
                process.kill()
            process.communicate(timeout=5)
        self.addCleanup(cleanup)
        line = process.stdout.readline()
        self.assertTrue(line, 'Session must return preparation while holding payroll authority')
        return process, json.loads(line)

    def test_obsolete_timed_managed_event_withholds_success(self):
        self.snapshot['records'] = [self.snapshot['records'][0]]
        self.write_snapshot()
        self.event.pop('start_date')
        self.event.pop('end_date')
        self.event.update(start='2026-12-18T09:00:00+13:00', end='2026-12-18T11:00:00+13:00')
        result = self.run_cli('verify')
        self.assertEqual(result.returncode, 1, result.stdout)
        self.assertFalse((self.cache / 'last-payroll-calendar-run.json').exists())
        self.assertEqual(self.collection['events'], [self.event])

    def test_explicitly_unknown_end_withholds_planning_and_verification(self):
        self.event['end_time_unspecified'] = True
        for withdrawn in (False, True):
            if withdrawn:
                self.snapshot['records'] = [self.snapshot['records'][0]]
                self.write_snapshot()
            for command in ('plan', 'verify'):
                with self.subTest(withdrawn=withdrawn, command=command):
                    (self.cache / 'last-payroll-calendar-run.json').unlink(missing_ok=True)
                    result = self.run_cli(command)
                    self.assertEqual(result.returncode, 1, result.stdout)
                    self.assertEqual(result.stdout, '')
                    self.assertFalse((self.cache / 'last-payroll-calendar-run.json').exists())

    def send(self, process, prepared, command, **values):
        process.stdin.write(json.dumps({'command': command, 'sessionId': prepared['sessionId'],
                                        'checkedObservedAt': prepared['observedAt'], **values}) + '\n')
        process.stdin.flush()
        return json.loads(process.stdout.readline())

    def test_held_session_authorizes_in_order_and_verifies_readback_before_releasing_worker(self):
        self.snapshot['records'] = [self.snapshot['records'][0]]
        self.write_snapshot()
        process, prepared = self.open_session()
        planned = self.send(process, prepared, 'plan', collection=self.collection)
        action = planned['actions'][0]
        authorized = self.send(process, prepared, 'authorize', action=action, event=self.event)
        self.assertEqual(authorized['authorized']['action'], 'delete')
        self.assertEqual(authorized['authorized']['args']['event_id'], 'synthetic-event')
        self.assertFalse((self.cache / 'last-payroll-calendar-run.json').exists())
        # Only the synthetic connector collection changes; no remote writes.
        self.collection['events'] = []
        verified = self.send(process, prepared, 'verify', collection=self.collection)
        self.assertEqual(verified['status'], 'passed')
        process.communicate(timeout=5)
        self.assertEqual(process.returncode, 0)
        self.assertEqual(json.loads((self.cache / 'last-payroll-calendar-run.json').read_text())['observedAt'], prepared['observedAt'])
        # A subsequent session can acquire the lock after verification.
        following, _ = self.open_session()
        following.communicate(json.dumps({'command': 'abort'}) + '\n', timeout=5)
        self.assertEqual(following.returncode, 0)

    def test_unsafe_legacy_commands_and_changed_calendar_versions_withhold_actions(self):
        for command in ('plan', 'verify'):
            result = subprocess.run([sys.executable, '-B', str(ROOT / 'tools/availability/team_calendar.py'), command],
                                    input=json.dumps(self.collection), text=True, capture_output=True,
                                    env={**os.environ, 'HOME': str(self.home)}, timeout=5)
            self.assertEqual(result.returncode, 1)
            self.assertEqual(result.stdout, '')
        self.snapshot['records'] = [self.snapshot['records'][0]]
        self.write_snapshot()
        for changed in ({'etag': 'new-version'}, {'summary': 'Manual correction'}):
            process, prepared = self.open_session()
            planned = self.send(process, prepared, 'plan', collection=self.collection)
            process.stdin.write(json.dumps({'command': 'authorize', 'sessionId': prepared['sessionId'],
                                            'checkedObservedAt': prepared['observedAt'], 'action': planned['actions'][0],
                                            'event': {**self.event, **changed}}) + '\n')
            process.stdin.flush()
            output, error = process.communicate(timeout=5)
            self.assertEqual(process.returncode, 1, error)
            self.assertEqual(output, '')
        self.assertFalse((self.cache / 'last-payroll-calendar-run.json').exists())

    def test_session_tokens_and_snapshot_content_prevent_replay_with_same_observation(self):
        self.snapshot['records'] = [self.snapshot['records'][0]]
        self.write_snapshot()
        process, prepared = self.open_session()
        planned = self.send(process, prepared, 'plan', collection=self.collection)
        process.communicate(json.dumps({'command': 'abort'}) + '\n', timeout=5)
        for invalidation in ('old-session', 'cache-content', 'mapping-name'):
            process, current = self.open_session()
            fresh = self.send(process, current, 'plan', collection=self.collection)
            if invalidation == 'cache-content':
                self.snapshot['coverageEnd'] = '2027-02-15'
                self.write_snapshot()
            elif invalidation == 'mapping-name':
                config = self.home / '.config/lantern-availability/production-setup.json'
                config.write_text(json.dumps({'members': [{'id': 'member-1', 'name': 'Changed Name'}]}))
            token = prepared['sessionId'] if invalidation == 'old-session' else current['sessionId']
            process.stdin.write(json.dumps({'command': 'authorize', 'sessionId': token,
                                            'checkedObservedAt': current['observedAt'],
                                            'action': fresh['actions'][0], 'event': self.event}) + '\n')
            process.stdin.flush()
            output, error = process.communicate(timeout=5)
            self.assertEqual(process.returncode, 1, error)
            self.assertEqual(output, '')
            self.snapshot['coverageEnd'] = '2027-02-14'
            self.write_snapshot()
        self.assertEqual(planned['actions'][0]['action'], 'delete')

    def test_session_end_and_idle_expiry_release_lock_without_success(self):
        for reason in ('eof', 'expiry'):
            process, _ = self.open_session()
            if reason == 'expiry':
                process.send_signal(signal.SIGALRM)
            process.communicate(timeout=5)
            self.assertNotEqual(process.returncode, 0)
            self.assertFalse((self.cache / 'last-payroll-calendar-run.json').exists())
            following, _ = self.open_session()
            following.communicate(json.dumps({'command': 'abort'}) + '\n', timeout=5)
            self.assertEqual(following.returncode, 0)

    def test_authorization_is_single_use_and_readback_still_required(self):
        self.collection['events'] = []
        process, prepared = self.open_session()
        action = self.send(process, prepared, 'plan', collection=self.collection)['actions'][0]
        self.assertEqual(action['action'], 'create')
        self.assertEqual(self.send(process, prepared, 'authorize', action=action)['authorized'], action)
        process.stdin.write(json.dumps({'command': 'authorize', 'sessionId': prepared['sessionId'],
                                        'checkedObservedAt': prepared['observedAt'], 'action': action}) + '\n')
        process.stdin.flush()
        output, error = process.communicate(timeout=5)
        self.assertEqual(process.returncode, 1, error)
        self.assertEqual(output, '')
        # An authorization is not evidence that a connector write happened.
        process, prepared = self.open_session()
        action = self.send(process, prepared, 'plan', collection=self.collection)['actions'][0]
        self.send(process, prepared, 'authorize', action=action)
        process.stdin.write(json.dumps({'command': 'verify', 'sessionId': prepared['sessionId'],
                                        'checkedObservedAt': prepared['observedAt'], 'collection': self.collection}) + '\n')
        process.stdin.flush()
        output, error = process.communicate(timeout=5)
        self.assertEqual(process.returncode, 1, error)
        self.assertEqual(output, '')
        self.assertFalse((self.cache / 'last-payroll-calendar-run.json').exists())


if __name__ == '__main__':
    unittest.main()
