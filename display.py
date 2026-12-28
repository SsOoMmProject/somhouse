"""A read-only screen for a device at home that nobody signs in on, such as a Nest Hub.

It opens with its own key instead of a family sign-in. The key only opens GET /api/display, and visitors can see the
screen, so hospital visits, memos on records and account addresses are never part of the answer.
"""
import hmac
import json
import os
import secrets
from datetime import datetime, timedelta
from pathlib import Path

PAGES = {"display.html", "display.js"}
KEY_FILE = "display-key"
RECORD_FIELDS = ("type", "date", "end", "category", "amount")
RECORD_TYPES = ("feeding", "sleep", "diaper")
RECORD_DAYS, PLAN_DAYS = 8, 7


def issue_key(directory):
    """Make a new key; the one before stops working at once, without a restart."""
    path = Path(directory) / KEY_FILE
    temporary = path.with_name(KEY_FILE + ".new")
    temporary.unlink(missing_ok=True)
    with os.fdopen(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as file:
        file.write("display-" + secrets.token_urlsafe(32) + "\n")
    temporary.replace(path)
    return path


def revoke_key(directory):
    path = Path(directory) / KEY_FILE
    found = path.exists()
    path.unlink(missing_ok=True)
    return found


def key_matches(directory, authorization):
    try:
        key = (Path(directory) / KEY_FILE).read_text(encoding="utf-8").strip()
    except (OSError, UnicodeDecodeError):
        return False
    return len(key) >= 40 and hmac.compare_digest(("Bearer " + key).encode(), str(authorization or "").encode())


def payload(store, db, google=None, now=None):
    now = now or datetime.now()
    since, today = (now - timedelta(days=RECORD_DAYS)).strftime("%Y-%m-%dT%H:%M"), now.strftime("%Y-%m-%d")
    until = (now + timedelta(days=PLAN_DAYS)).strftime("%Y-%m-%d")
    current, latest, records = now.strftime("%Y-%m-%dT%H:%M"), {}, []
    for (body,) in db.execute("SELECT body FROM items WHERE kind='records'"):
        item = json.loads(body)
        if item.get("type") not in RECORD_TYPES or not item.get("date") or item["date"] > current:
            continue
        item = {key: item[key] for key in RECORD_FIELDS if item.get(key)}
        if item["date"] >= since:
            records.append(item)
        elif item["date"] > latest.get(item["type"], {}).get("date", ""):
            latest[item["type"]] = item
    # The last one of a kind stays visible however old it is, instead of reading as "no record".
    records += [item for kind, item in latest.items() if not any(x["type"] == kind for x in records)]
    plans = [{"date": item["date"], "title": item.get("title", "")} for item in
             (json.loads(body) for (body,) in db.execute("SELECT body FROM items WHERE kind='schedule'"))
             if today <= item.get("date", "")[:10] <= until]
    alarm = None
    if google is not None and google.calendar is not None:
        plans += [{"date": event["date"], "title": event["title"], "allDay": event["allDay"], "end": event["end"]}
                  for event in google.calendar.view_events(db)
                  if event["date"][:10] <= until and (event["end"] or event["date"])[:10] >= today]
        status = google.calendar.alarm.status(db)
        alarm = status.get("next") if status and status.get("enabled") else None
    note = store.settings(db)["handoff"]
    return {"now": now.strftime("%Y-%m-%dT%H:%M:%S"), "records": sorted(records, key=lambda x: x["date"]),
            "plans": sorted(plans, key=lambda x: x["date"]), "alarm": alarm,
            "note": note.get("text", "") if isinstance(note, dict) else ""}
