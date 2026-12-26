"""처음 해낸 날: records of type 'milestone' (a day, a title and a memo)."""
import json
from pathlib import Path
import sys
import tempfile
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from google_records import task_title
from keep_sync import note_content
from server import FamilyServer, Problem, Store, validate_item


def first(**changes):
    return {"id": "m1", "type": "milestone", "date": "2026-11-08", "title": "뒤집기", "memo": "", **changes}


class MilestoneRecords(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="somhouse-milestone-")
        self.store = Store(self.temp.name)
        self.store.password("family1", "test-password-1")
        self.server = FamilyServer(("127.0.0.1", 0), self.store)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join()
        self.temp.cleanup()

    def request(self, path, method="GET", body=None, token=None):
        headers = {"Content-Type": "application/json"}
        if token:
            headers["Authorization"] = "Bearer " + token
        data = None if body is None else json.dumps(body).encode()
        try:
            with urlopen(Request(f"http://127.0.0.1:{self.server.server_port}{path}", data, headers, method=method)) as r:
                return r.status, json.loads(r.read())
        except HTTPError as error:
            with error:
                return error.code, error.read()

    def login(self):
        return self.request("/api/login", "POST", {"username": "family1", "password": "test-password-1"})[1]["token"]

    def test_a_first_is_saved_changed_and_removed_like_other_records(self):
        token = self.login()
        self.assertEqual(self.request("/api/items/records/m1", "PUT", first(), token)[0], 200)
        records = self.request("/api/data", token=token)[1]["data"]["records"]
        self.assertEqual([(x["type"], x["date"], x["title"]) for x in records], [("milestone", "2026-11-08", "뒤집기")])
        self.assertEqual(self.request("/api/items/records/m1", "PUT", first(date="2026-11-10"), token)[0], 200)
        self.assertEqual(self.request("/api/data", token=token)[1]["data"]["records"][0]["date"], "2026-11-10")
        self.assertEqual(self.request("/api/items/records/m1", "DELETE", token=token)[0], 200)
        self.assertEqual(self.request("/api/data", token=token)[1]["data"]["records"], [])

    def test_a_first_needs_a_title_and_a_plain_day(self):
        token = self.login()
        for bad in (first(title=" "), first(date="2026-11-08T09:00"), first(date=""), first(date="어제"),
                    first(date="2026-02-30"), first(date="2026-13-45"), first(date="0000-00-00"),
                    first(date="٢٠٢٦-١١-٠٨")):
            self.assertEqual(self.request("/api/items/records/m1", "PUT", bad, token)[0], 400, bad)
        self.assertEqual(self.request("/api/data", token=token)[1]["data"]["records"], [])

    def test_validation_and_copies_name_the_first(self):
        self.assertEqual(validate_item("records", first())["title"], "뒤집기")
        with self.assertRaises(Problem):
            validate_item("records", first(title=""))
        self.assertEqual(task_title("records", first()), "처음 해낸 날 · 뒤집기 2026-11-08")
        title, body = note_content("records", first(memo="거실에서"))
        self.assertEqual(title, "솜하우스 · 처음 해낸 날")
        self.assertIn("이름: 뒤집기", body)
        self.assertIn("메모: 거실에서", body)


if __name__ == "__main__":
    unittest.main()
