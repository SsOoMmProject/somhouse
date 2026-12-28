"""A read-only screen for a device at home that nobody signs in on, such as a Nest Hub.

It opens with its own key instead of a family sign-in. The key only opens GET /api/display, and visitors can see the
screen, so hospital visits, memos on records and account addresses are never part of the answer.
"""
import hmac
import ipaddress
import json
import os
import re
import secrets
from datetime import datetime, timedelta
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, ProxyHandler, Request, build_opener

PAGES = {"display.html", "display.js"}
KEY_FILE = "display-key"
LAUNCH_FILE = "display-launch.json"
LAUNCH_TIMEOUT = 5
# Listed by hand: ipaddress.is_private also accepts link-local, test and reserved ranges.
HOME_NETWORKS = tuple(ipaddress.ip_network(net) for net in
                      ("127.0.0.0/8", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "::1/128", "fc00::/7"))
RECORD_FIELDS = ("type", "date", "end", "category", "amount")
RECORD_TYPES = ("feeding", "sleep", "diaper")
RECORD_DAYS, PLAN_DAYS = 8, 7


def write_private(path, text):
    temporary = path.with_name(path.name + ".new")
    temporary.unlink(missing_ok=True)
    with os.fdopen(os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as file:
        file.write(text)
    temporary.replace(path)
    return path


def issue_key(directory):
    """Make a new key; the one before stops working at once, without a restart."""
    return write_private(Path(directory) / KEY_FILE, "display-" + secrets.token_urlsafe(32) + "\n")


def check_launch(url, token):
    """Raise ValueError unless this is a home address. The message never repeats the address or the token."""
    problem = "이 맥(localhost)이나 집 안 사설 IP의 http(s) 주소만 쓸 수 있습니다."
    if not isinstance(url, str) or not re.fullmatch(r"[!-~]+", url):
        raise ValueError(problem)
    try:
        parts = urlsplit(url)
        parts.port  # an invalid port raises here
        home = parts.hostname == "localhost" or any(ipaddress.ip_address(parts.hostname or "") in net for net in HOME_NETWORKS)
    except ValueError:
        raise ValueError(problem) from None
    if not home or parts.scheme not in ("http", "https") or "@" in parts.netloc or parts.fragment:
        raise ValueError(problem)
    if not isinstance(token, str) or not re.fullmatch(r"[!-~]*", token):
        raise ValueError("토큰은 띄어쓰기 없는 영문, 숫자, 기호만 쓸 수 있습니다.")


def save_launch(directory, url, token=""):
    check_launch(url, token)
    return write_private(Path(directory) / LAUNCH_FILE, json.dumps({"url": url, "token": token}) + "\n")


def launch_saved(directory):
    return (Path(directory) / LAUNCH_FILE).exists()


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None  # urllib then raises HTTPError, so the token never reaches another address


def launch(directory):
    """Ask the bus alert server once to turn the screen on; any answer but 2xx raises."""
    path = Path(directory) / LAUNCH_FILE
    if path.stat().st_mode & 0o077:
        raise PermissionError(LAUNCH_FILE)
    config = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(config, dict):
        raise ValueError(LAUNCH_FILE)
    url, token = config.get("url"), config.get("token", "")
    check_launch(url, token)
    request = Request(url, data=b"", method="POST", headers={"Authorization": "Bearer " + token} if token else {})
    try:
        # A proxy set on this Mac must not see a home address or its token.
        with build_opener(ProxyHandler({}), NoRedirect).open(request, timeout=LAUNCH_TIMEOUT):
            pass
    except HTTPError as error:
        error.close()
        raise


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
