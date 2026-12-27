"""The home screen without a sign-in: what its key opens, what it never shows, and how it is taken back."""
import json
import os
import stat
import subprocess
import sys
import tempfile
import threading
import unittest
from datetime import datetime, timedelta
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import display
from server import FamilyServer, Store


class DisplayScreen(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="somhouse-display-")
        self.addCleanup(self.temp.cleanup)
        self.store = Store(self.temp.name)
        self.store.password("family1", "test-password-1")
        self.server = FamilyServer(("127.0.0.1", 0), self.store)
        thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(lambda: (self.server.shutdown(), self.server.server_close(), thread.join()))

    def get(self, path, key=None, method="GET", body=None):
        request = Request(f"http://127.0.0.1:{self.server.server_port}{path}", method=method,
                          headers={"Content-Type": "application/json", **({"Authorization": "Bearer " + key} if key else {})},
                          data=None if body is None else json.dumps(body).encode())
        try:
            response = urlopen(request, timeout=10)
        except HTTPError as error:
            response = error
        with response:
            raw = response.read()
        return response.status, json.loads(raw) if raw[:1] in (b"{", b"[") else raw

    def key(self):
        return display.issue_key(self.temp.name).read_text().strip()

    def put(self, kind, **item):
        with self.store.connect() as db:
            count = db.execute("SELECT COUNT(*) FROM items").fetchone()[0]
            db.execute("INSERT INTO items VALUES(?,?,?)", (kind, f"i{count}", json.dumps({"id": f"i{count}", **item})))

    @staticmethod
    def ago(**delta):
        return (datetime.now() - timedelta(**delta)).strftime("%Y-%m-%dT%H:%M")

    def test_only_the_current_key_opens_it_and_it_opens_nothing_else(self):
        self.assertEqual(self.get("/api/display")[0], 401)
        self.assertEqual(self.get("/api/display", "display-" + "a" * 43)[0], 401)
        first = self.key()
        self.assertEqual(self.get("/api/display", first)[0], 200)
        for path, method in (("/api/data", "GET"), ("/api/me", "GET"), ("/api/family", "GET"), ("/api/ai", "GET"),
                             ("/api/settings", "PUT"), ("/api/items/records", "POST"), ("/api/display", "POST")):
            self.assertEqual(self.get(path, first, method, None if method == "GET" else {})[0], 401, path)
        second = self.key()
        self.assertEqual([self.get("/api/display", k)[0] for k in (first, second)], [401, 200])
        self.assertTrue(display.revoke_key(self.temp.name))
        self.assertEqual(self.get("/api/display", second)[0], 401)
        _, login = self.get("/api/login", method="POST", body={"username": "family1", "password": "test-password-1"})
        self.assertEqual(self.get("/api/display", login["token"])[0], 401)

    def test_an_empty_or_broken_key_file_opens_nothing(self):
        for text in ("", "\n", "short"):
            (Path(self.temp.name) / display.KEY_FILE).write_text(text)
            self.assertEqual(self.get("/api/display", text.strip() or "x")[0], 401)
            self.assertFalse(display.key_matches(self.temp.name, "Bearer " + text.strip()))

    def test_visitors_never_see_hospital_visits_memos_or_addresses(self):
        self.put("records", type="feeding", date=self.ago(hours=1), category="분유", amount="120ml", memo="비밀 메모", heard="들린 말")
        self.put("records", type="hospital", date=self.ago(hours=2), hospital="비밀 병원", reason="비밀 사유")
        self.put("schedule", date=self.ago(days=-1), title="예방 모임", who="가족", place="비밀 장소", memo="비밀 메모")
        self.put("shopping", title="비밀 물건", quantity="1", done="no")
        with self.store.connect() as db:
            self.store.put_setting(db, "handoff", {"text": "분유 주문함", "by": "parent@example.com", "at": self.ago(hours=1)})
            self.store.put_setting(db, "children", ["비밀 이름"])
        status, data = self.get("/api/display", self.key())
        self.assertEqual(status, 200)
        text = json.dumps(data, ensure_ascii=False)
        for hidden in ("비밀", "들린 말", "parent@example.com", "hospital"):
            self.assertNotIn(hidden, text)
        self.assertEqual([x["amount"] for x in data["records"]], ["120ml"])
        self.assertEqual(([x["title"] for x in data["plans"]], data["note"]), (["예방 모임"], "분유 주문함"))

    def test_recent_records_and_the_last_one_of_each_kind(self):
        self.put("records", type="feeding", date=self.ago(days=20), category="분유", amount="80ml")
        self.put("records", type="feeding", date=self.ago(hours=3), category="분유", amount="100ml")
        self.put("records", type="feeding", date=self.ago(hours=-3), category="분유", amount="999ml")
        self.put("records", type="diaper", date=self.ago(days=30), category="소변")
        self.put("records", type="diaper", date=self.ago(days=12), category="대변")
        self.put("schedule", date=self.ago(days=1), title="지난 일정")
        self.put("schedule", date=self.ago(days=-30), title="먼 일정")
        data = self.get("/api/display", self.key())[1]
        self.assertEqual([x.get("amount") or x["category"] for x in data["records"]], ["대변", "100ml"])
        self.assertEqual((data["plans"], data["note"], data["alarm"]), ([], "", None))

    def test_the_page_is_served_and_the_commands_never_print_the_key(self):
        for name in ("display.html", "display.js"):
            status, body = self.get("/" + name)
            self.assertEqual((status, body), (200, (ROOT / name).read_bytes()))
        self.assertEqual(self.get("/display-key")[0], 404)
        run = lambda command: subprocess.run([sys.executable, str(ROOT / "server.py"), command, "--data-dir", self.temp.name],
                                             capture_output=True, text=True, check=True, timeout=30).stdout
        said, path = run("display-key"), Path(self.temp.name) / display.KEY_FILE
        self.assertNotIn(path.read_text().strip(), said)
        self.assertEqual(stat.S_IMODE(os.stat(path).st_mode), 0o600)
        self.assertEqual(self.get("/api/display", path.read_text().strip())[0], 200)
        self.assertIn("해제했습니다", run("display-off"))
        self.assertFalse(path.exists())


if __name__ == "__main__":
    unittest.main()
