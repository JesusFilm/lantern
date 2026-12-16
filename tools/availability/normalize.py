#!/usr/bin/python3
"""Normalize complete, explicitly mapped source collections on stdin."""

import datetime as dt
import json
import math
import re
import sys
from urllib.parse import parse_qs, urlencode, urlparse
from zoneinfo import ZoneInfo

NZ = ZoneInfo("Pacific/Auckland")


def slack_records(payload):
    if payload["channelId"] != "C02KWLU5DRT":
        raise ValueError("Only the configured team channel may supply notices.")
    people = {subject["externalPersonId"] for subject in payload["subjects"]}
    records = []
    uncertain = 0
    clock = r"(\d{1,2})(?::(\d{2}))?\s*(am|pm)"

    def minutes(groups):
        hour, minute, period = groups
        hour, minute = int(hour), int(minute or 0)
        if not 1 <= hour <= 12 or not 0 <= minute <= 59:
            raise ValueError("Invalid Slack clock time.")
        return (hour % 12 + (12 if period == "pm" else 0)) * 60 + minute

    def clock_text(value):
        return f"{value // 60:02d}:{value % 60:02d}"

    for message in sorted(payload["messages"], key=lambda message: message["ts"]):
        if message.get("user") not in people or message.get("subtype") or message.get("bot_id"):
            continue
        text = message.get("text", "").replace("’", "'").casefold()
        if text.lstrip().startswith(">"):
            continue
        timestamp = str(message["ts"])
        if not re.fullmatch(r"\d+\.\d{6}", timestamp):
            raise ValueError("Invalid Slack source timestamp.")
        posted = dt.datetime.fromtimestamp(float(timestamp), NZ)
        effective = posted.date() + dt.timedelta(days=1 if "tomorrow" in text and "today" not in text else 0)
        if not payload["coverageStart"] <= effective.isoformat() <= payload["coverageEnd"]:
            continue
        base = {"externalPersonId": message["user"], "startDate": effective.isoformat(), "endDate": effective.isoformat(),
                "sourceUrl": "https://jfp-digital.slack.com/archives/C02KWLU5DRT/p" + timestamp.replace(".", "")}
        remote = re.search(r"\bi(?:'m| am|'ll be| will be) (?:wfh|working from home)\s+(today|tomorrow)\b", text)
        if remote:
            records.append({"sourceId": timestamp + ":remote", **base, "kind": "remote"})
        interval = re.search(r"\bi(?:'ll be| will be|'m| am) offline from\s+" + clock + r"\s*(?:to|[–-])\s*" + clock, text)
        relative = re.search(r"\bi(?:'ll be| will be|'m| am) offline for the next\s+(\d{1,2})\s+hours?\b", text)
        if interval:
            start, end = minutes(interval.groups()[:3]), minutes(interval.groups()[3:])
            if end <= start:
                uncertain += 1
                continue
            records.append({"sourceId": timestamp + ":offline", **base, "kind": "offline", "startTime": clock_text(start), "endTime": clock_text(end)})
        elif relative and effective == posted.date() and 0 < int(relative.group(1)) <= 12:
            end = posted + dt.timedelta(hours=int(relative.group(1)))
            records.append({"sourceId": timestamp + ":offline", **base, "kind": "offline", "startTime": posted.strftime("%H:%M"), "endDate": end.date().isoformat(), "endTime": end.strftime("%H:%M")})
        elif "offline" in text or ("wfh" in text or "working from home" in text) and not remote:
            uncertain += 1
    if uncertain:
        print(f"{uncertain} ambiguous availability messages need review; this source snapshot was withheld.", file=sys.stderr)
        raise ValueError("Ambiguous source notices must be reviewed before reconciliation.")
    return records


def day(value):
    return dt.date.fromisoformat(value)


def calendar_records(payload):
    aliases = {}
    for subject in payload["subjects"]:
        for alias in subject["aliases"]:
            key = alias.strip().casefold()
            if not key or key in aliases:
                raise ValueError("Calendar aliases must be nonempty and unambiguous.")
            aliases[key] = subject["externalPersonId"]
    records = []
    for event in payload["events"]:
        if event.get("status") != "confirmed":
            continue
        # Published payroll events are a projection, never independent calendar
        # evidence. In particular, an all-day display of a partial quantity must
        # not become a full-day absence when imported back into Lantern.
        if (event.get('description') or '').startswith('Approved iPayroll leave. Managed by Lantern.'):
            continue
        title = event.get("summary", "").strip().casefold()
        if title.startswith("birthday - "):
            alias, kind = title[len("birthday - "):].strip(), "birthday"
        elif title.endswith(" out"):
            alias, kind = title[:-4].strip(), "out-of-office"
        elif re.fullmatch(r".+ out \([^()]+\)", title):
            alias, kind = title.split(" out (", 1)[0].strip(), "out-of-office"
        elif " out on " in title:
            alias, kind = title.split(" out on ", 1)[0].strip(), "out-of-office"
        else:
            continue
        person = aliases.get(alias)
        if person is None:
            continue  # This source also contains people outside the configured team.
        record = {"sourceId": event["id"], "externalPersonId": person, "kind": kind}
        if event.get("start_date") and event.get("end_date"):
            start = day(event["start_date"])
            end = day(event["end_date"]) - dt.timedelta(days=1)
            if end < start:
                raise ValueError("An all-day event has an invalid exclusive end date.")
            record.update(startDate=start.isoformat(), endDate=end.isoformat())
        else:
            start = dt.datetime.fromisoformat(event["start"])
            end = dt.datetime.fromisoformat(event["end"])
            if start.tzinfo is None or end.tzinfo is None or end <= start or event.get("end_time_unspecified"):
                raise ValueError("Timed calendar events need explicit offsets and a known end.")
            start, end = start.astimezone(NZ), end.astimezone(NZ)
            final_day = end.date() - dt.timedelta(days=1) if end.time() == dt.time() else end.date()
            record.update(startDate=start.date().isoformat(), endDate=final_day.isoformat(), startTime=start.strftime("%H:%M"))
            if end.time() != dt.time():
                record["endTime"] = end.strftime("%H:%M")
        if kind == "birthday" and (record["startDate"] != record["endDate"] or "startTime" in record):
            raise ValueError("Birthdays must be single all-day calendar occurrences.")
        if record["startDate"] > payload["coverageEnd"] or record["endDate"] < payload["coverageStart"]:
            continue
        link = event.get("display_url") or event.get("url")
        if link:
            url = urlparse(link)
            event_id = parse_qs(url.query).get("eid", [])
            if url.scheme != "https" or url.netloc not in {"www.google.com", "calendar.google.com"} or url.path != "/calendar/event" or len(event_id) != 1:
                raise ValueError("Unexpected calendar source URL.")
            record["sourceUrl"] = "https://calendar.google.com/calendar/event?" + urlencode({"eid": event_id[0]})
        records.append(record)
    return records


def payroll_records(payload):
    records = []
    ids = set()
    for entry in payload["entries"]:
        if entry["status"] not in {"processed", "approved", "pending", "declined", "cancelled"}:
            raise ValueError("Unknown payroll approval state.")
        if entry.get("publicHoliday") or entry["status"] in {"pending", "declined", "cancelled"}:
            continue
        start, end = day(entry["startDate"]), day(entry["endDate"])
        if end < start:
            raise ValueError("Invalid payroll interval.")
        if start.isoformat() > payload["coverageEnd"] or end.isoformat() < payload["coverageStart"]:
            continue
        unit = entry["unit"]
        if unit not in {"hours", "days"}:
            raise ValueError("Unknown payroll quantity unit.")
        amount = entry["amount"]
        expected = entry["workingHours" if unit == "hours" else "workingDays"]
        if any(isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) or value <= 0 for value in [amount, expected]) or amount > expected:
            raise ValueError("Payroll quantity needs a verified working schedule.")
        if entry["id"] in ids:
            raise ValueError("Duplicate payroll record.")
        ids.add(entry["id"])
        record = {"sourceId": entry["id"], "externalPersonId": entry["employeeId"], "kind": "leave",
                  "startDate": start.isoformat(), "endDate": end.isoformat()}
        if amount < expected:
            record["partialDuration"] = {"amount": amount, "unit": unit}
        records.append(record)
    return records


def normalize(payload):
    if payload.get("complete") is not True or payload.get("next_page_token"):
        raise ValueError("Finish every source page before normalizing a complete collection.")
    start, end = day(payload["coverageStart"]), day(payload["coverageEnd"])
    if end < start or (end - start).days > 366:
        raise ValueError("Use a valid collection window of at most 367 inclusive dates.")
    if payload["source"] not in {"google-calendar", "slack", "ipayroll"}:
        raise ValueError("Unsupported availability source.")
    records = {"google-calendar": calendar_records, "slack": slack_records, "ipayroll": payroll_records}[payload["source"]](payload)
    if payload['source'] == 'ipayroll':
        people = set()
        for schedule in payload.get('schedules', []):
            person = schedule['externalPersonId']
            first, last = day(schedule['startDate']), day(schedule['endDate'])
            days = schedule['days']
            if not isinstance(person, str) or not person or len(person) > 180 or person in people or first < start or last > end or last < first or not isinstance(days, list) or len(days) != (last-first).days+1:
                raise ValueError('Incomplete payroll schedule.')
            people.add(person)
            for entry in days:
                hours, count = entry['workingHours'], entry['workingDays']
                if any(isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value) for value in [hours, count]) or not 0 <= hours <= 24 or not 0 <= count <= 1 or (hours == 0) != (count == 0):
                    raise ValueError('Unknown payroll workday.')
            records.append({'sourceId': 'work-schedule:'+person, 'externalPersonId': person, 'kind': 'work-schedule',
                            'startDate': first.isoformat(), 'endDate': last.isoformat(),
                            'days': [{'workingHours': entry['workingHours'], 'workingDays': entry['workingDays']} for entry in days]})
    return {"source": payload["source"], "complete": True, "observedAt": payload["observedAt"],
            "coverageStart": start.isoformat(), "coverageEnd": end.isoformat(), "records": records}


def main():
    try:
        raw = sys.stdin.read(2_000_001)
        if len(raw) > 2_000_000:
            raise ValueError("Collection exceeds the input limit.")
        result = normalize(json.loads(raw))
    except (KeyError, TypeError, ValueError, OverflowError):
        print("Collection could not be normalized. Verify complete pagination, explicit person aliases and source dates. Nothing was imported.", file=sys.stderr)
        return 1
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())
