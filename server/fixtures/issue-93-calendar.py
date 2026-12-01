"""Independent calendar oracle for the fixed SMART goal HTTP batch."""
import json
from datetime import date, timedelta

periods = [
    ("past-week", "2025-06-02", "2025-06-08"),
    ("future-week", "2028-03-06", "2028-03-12"),
    ("single-day", "2026-06-15", "2026-06-15"),
    ("single-leap-day", "2024-02-29", "2024-02-29"),
    ("leap-february", "2028-02-01", "2028-02-29"),
    ("common-february", "2027-02-01", "2027-02-28"),
    ("month-end", "2026-04-28", "2026-05-03"),
    ("year-end", "2026-12-29", "2027-01-04"),
    ("nz-dst-end", "2026-03-30", "2026-04-05"),
    ("nz-dst-start", "2026-09-21", "2026-09-27"),
]

result = []
for name, start, end in periods:
    first, last = date.fromisoformat(start), date.fromisoformat(end)
    unpadded = next(day for day in (first, last) if day.month < 10 or day.day < 10)
    result.append(dict(name=name, start=start, end=end,
                       midpoint=(first + (last - first) // 2).isoformat(),
                       before=(first - timedelta(days=1)).isoformat(),
                       after=(last + timedelta(days=1)).isoformat(),
                       unpadded=f"{unpadded.year}-{unpadded.month}-{unpadded.day}"))
print(json.dumps(result))
