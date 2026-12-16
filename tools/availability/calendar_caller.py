#!/usr/bin/python3
"""Serial stdio bridge for connected Calendar tools; no credentials or network client."""
import argparse
from contextlib import contextmanager
import json
import signal
import sys
import termios

from team_calendar import MARKER, emit, held_session

LIMIT = 2_000_000


class ConnectorBridge:
    def __init__(self):
        self.sequence = 0

    def call(self, method, args):
        self.sequence += 1
        # The caller process itself holds the worker lock while awaiting tools.
        signal.alarm(120)
        emit({'id': self.sequence, 'method': method, 'args': args})
        raw = sys.stdin.readline(LIMIT + 1)
        if not raw or len(raw) > LIMIT:
            raise ValueError('Missing or oversized connector reply.')
        reply = json.loads(raw)
        if (type(reply.get('id')) is not int or reply['id'] != self.sequence or reply.get('ok') is not True or 'result' not in reply
                or not isinstance(reply['result'], dict)):
            raise ValueError('Failed or malformed connector reply.')
        result = reply['result']
        if result.get('isError') or result.get('error') or ('complete' in result and result['complete'] is not True):
            raise ValueError('Connector reported an error or incomplete result.')
        return result


def pages(bridge, args):
    events, tokens = [], set()
    for _ in range(1000):
        page = bridge.call('search', args)
        if not isinstance(page.get('events'), list) or any(not isinstance(event, dict) for event in page['events']):
            raise ValueError('Calendar page is missing its event array.')
        events.extend(page['events'])
        if len(events) > 10000:
            raise ValueError('Calendar collection exceeds the limit.')
        token = page.get('next_page_token')
        if token is None or token == '':
            return events
        if not isinstance(token, str) or token in tokens:
            raise ValueError('Invalid or repeated page token.')
        tokens.add(token)
        args = {**args, 'next_page_token': token}
    raise ValueError('Too many calendar pages.')


def collect(bridge, prepared, account):
    bounded = pages(bridge, {**account, 'time_min': prepared['timeMin'], 'time_max': prepared['timeMax'], 'max_results': 100})
    present = {match[1] for event in bounded
               if (match := MARKER.fullmatch(event.get('description') or '')) and event.get('status') != 'cancelled'}
    lookups = {}
    for key in prepared['identityKeys']:
        if key not in present:
            # Deliberately omit both date bounds; exhaust pagination before claiming completeness.
            found = pages(bridge, {**account, 'query': 'Lantern payroll key: ' + key, 'max_results': 100})
            lookups[key] = {'complete': True, 'events': found}
    collection = {'complete': True, 'coverageStart': prepared['coverageStart'], 'coverageEnd': prepared['coverageEnd'],
                  'events': bounded, 'identityLookups': lookups}
    if len(json.dumps(collection)) > LIMIT:
        raise ValueError('Calendar collection exceeds the limit.')
    return collection


def checked_source(bridge, prepared):
    source = bridge.call('payroll_observation', {'coverageStart': prepared['coverageStart'],
                                              'coverageEnd': prepared['coverageEnd']})
    if source.get('source') != 'ipayroll' or source.get('stale') is not False or source.get('observedAt') != prepared['observedAt']:
        raise ValueError('Fresh payroll observation does not match the session.')
    return source['observedAt']


def run(bridge, link_id, calendar_id):
    with held_session() as session:
        prepared = session.prepared
        if calendar_id != prepared['calendarId'] or not link_id or link_id.startswith('<'):
            raise ValueError('Bind the explicitly approved account and destination before running.')
        account = {'link_id': link_id, 'calendar_id': calendar_id}
        observed = checked_source(bridge, prepared)
        authority = {'sessionId': prepared['sessionId'], 'checkedObservedAt': observed}
        planned = session.request({'command': 'plan', **authority, 'collection': collect(bridge, prepared, account)})
        writes = 0
        # request('authorize') consumes the session's pending list; take a copy.
        for action in list(planned['actions']):
            request = {'command': 'authorize', **authority, 'action': action}
            if action['action'] != 'create':
                request['event'] = bridge.call('fetch', {**account, 'event_id': action['args']['event_id']})
            checked_source(bridge, prepared)
            authorized = session.request(request)['authorized']
            # No connector operation occurs between authorization and this write.
            result = bridge.call(authorized['action'] + '_event', {**authorized['args'], 'link_id': link_id})
            if authorized['action'] == 'delete':
                if 'result' not in result or result['result'] is not None:
                    raise ValueError('Deletion result is uncertain.')
            elif not result.get('id') or (authorized['action'] == 'update' and result['id'] != authorized['args']['event_id']):
                raise ValueError('Calendar write result is uncertain.')
            writes += 1
        readback = collect(bridge, prepared, account)
        checked_source(bridge, prepared)
        session.request({'command': 'verify', **authority, 'collection': readback})
    return {'status': 'passed', 'writes': writes}


@contextmanager
def terminal_input():
    """PTYs must neither echo private replies nor truncate lines at canonical limits."""
    previous = None
    if sys.stdin.isatty():
        previous = termios.tcgetattr(sys.stdin)
        changed = termios.tcgetattr(sys.stdin)
        changed[3] &= ~(termios.ECHO | termios.ICANON)
        changed[6][termios.VMIN], changed[6][termios.VTIME] = 1, 0
        termios.tcsetattr(sys.stdin, termios.TCSANOW, changed)
    try:
        yield
    finally:
        if previous is not None:
            termios.tcsetattr(sys.stdin, termios.TCSANOW, previous)


def interrupted(signum, frame):
    raise TimeoutError('Connector bridge stopped.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--link-id', required=True)
    parser.add_argument('--calendar-id', required=True)
    args = parser.parse_args()
    for sig in (signal.SIGALRM, signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(sig, interrupted)
    try:
        with terminal_input():
            result = run(ConnectorBridge(), args.link_id, args.calendar_id)
        emit(result)
        return 0
    except Exception:
        # Do not echo connector bodies, snapshots, exceptions or credentials.
        print('Calendar caller failed; no success recorded. Stop writes and restart with fresh collection.', file=sys.stderr)
        return 1
    finally:
        signal.alarm(0)


if __name__ == '__main__':
    sys.exit(main())
