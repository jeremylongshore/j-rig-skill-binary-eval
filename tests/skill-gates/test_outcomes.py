"""Exercise the operator-facing report as a subprocess on collector-shaped logs."""

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[2] / "examples/skill-gates/outcomes.py"


class OutcomeTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def write(self, name, events):
        path = self.root / name
        with path.open("w") as log:
            for day, mode, event, missing in events:
                print(
                    json.dumps(
                        {
                            "at": day + "T00:30:00+01:00",
                            "mode": mode,
                            "event": event,
                            "findings": ["private-detail"] if missing else [],
                            "blocked": mode == "enforce"
                            and event == "Stop"
                            and missing,
                        }
                    ),
                    file=log,
                )
        return path

    def report(self, *paths):
        return subprocess.run(
            [sys.executable, SCRIPT, *paths],
            capture_output=True,
            text=True,
            check=False,
        )

    def test_retries_do_not_cross_begins_or_files(self):
        day = "2026-12-02"
        path = self.write(
            "a",
            [
                (day, "enforce", e, f)
                for e, f in [
                    ("begin", False),
                    ("Stop", True),
                    ("PostToolUse", True),
                    ("Stop", True),
                    ("Stop", False),
                    ("Stop", True),
                    ("begin", False),
                    ("Stop", False),
                    ("Stop", True),
                ]
            ],
        )
        other = self.write("b", [(day, "enforce", "Stop", False)])
        report = self.report(path, other)
        self.assertEqual(report.returncode, 0, report.stderr)
        (row,) = json.loads(report.stdout)
        self.assertEqual(
            [
                row[k]
                for k in ("begins", "stops", "unmet", "blocked", "retries", "recovered")
            ],
            [2, 7, 4, 4, 2, 1],
        )
        self.assertEqual(row["retry_pass_rate"], 0.5)
        self.assertNotIn("private-detail", report.stdout)

    def test_utc_week_and_observation_denominators(self):
        path = self.write(
            "a",
            [
                ("2026-12-07", "observe", "Stop", True),
                ("2026-12-08", "observe", "Stop", False),
                ("2026-12-08", "enforce", "begin", False),
            ],
        )
        first, empty, following = json.loads(self.report(path).stdout)
        self.assertEqual(
            (first["week_utc"], first["unmet_rate"], first["blocked"]),
            ("2026-W49", 1, 0),
        )
        self.assertIsNone(first["retry_pass_rate"])
        self.assertIsNone(empty["unmet_rate"])
        self.assertEqual(
            (following["week_utc"], following["retry_pass_rate"]), ("2026-W50", 1)
        )

    def test_malformed_and_duplicate_logs_fail_without_partial_output(self):
        path = self.write("a", [])
        self.assertNotEqual(self.report(path, path).returncode, 0)
        path.write_text('{"private-detail":\n')
        report = self.report(path)
        self.assertNotEqual(report.returncode, 0)
        self.assertEqual(report.stdout, "")
        self.assertNotIn("private-detail", report.stderr)
