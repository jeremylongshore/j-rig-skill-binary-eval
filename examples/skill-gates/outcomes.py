#!/usr/bin/env python3
"""Summarize explicitly selected private Claude pilot logs without emitting their contents."""

import argparse
import json
import os
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

EVENTS = {
    "begin",
    "read",
    "run",
    "report",
    "Stop",
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
}


def summarize(paths):
    groups = defaultdict(Counter)
    seen = set()
    for path in paths:
        previous_unmet_mode = None
        with path.open(encoding="utf-8") as handle:
            stat = os.fstat(handle.fileno())
            identity = (stat.st_dev, stat.st_ino)
            if identity in seen:
                raise ValueError("duplicate log")
            seen.add(identity)
            for number, line in enumerate(handle, 1):
                try:
                    entry = json.loads(line)
                    at = datetime.fromisoformat(entry["at"])
                    mode = entry["mode"]
                    event = entry["event"]
                    findings = entry["findings"]
                    if (
                        at.utcoffset() is None
                        or mode not in ("observe", "enforce")
                        or event not in EVENTS
                        or not isinstance(findings, list)
                        or any(not isinstance(finding, str) for finding in findings)
                        or type(entry["blocked"]) is not bool
                    ):
                        raise ValueError
                except (KeyError, TypeError, ValueError):
                    raise ValueError(f"invalid log record at line {number}") from None
                if event == "begin":
                    previous_unmet_mode = None
                elif event != "Stop":
                    continue
                week = at.astimezone(timezone.utc).strftime("%G-W%V")
                group = groups[week, mode]
                if event == "begin":
                    group["begins"] += 1
                    continue
                group["stops"] += 1
                group["unmet"] += bool(findings)
                group["blocked"] += entry["blocked"]
                if previous_unmet_mode == mode:
                    group["retries"] += 1
                    group["recovered"] += not findings
                previous_unmet_mode = mode if findings else None
    results = []
    for (week, mode), counts in sorted(groups.items()):
        row = {
            name: counts[name]
            for name in ("begins", "stops", "unmet", "blocked", "retries", "recovered")
        }
        row.update(
            week_utc=week,
            mode=mode,
            unmet_rate=counts["unmet"] / counts["stops"] if counts["stops"] else None,
            retry_pass_rate=counts["recovered"] / counts["retries"]
            if counts["retries"]
            else None,
        )
        results.append(row)
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "logs", nargs="+", type=Path, help="one gate.log per collection scope"
    )
    args = parser.parse_args()
    try:
        summary = summarize(args.logs)
    except (OSError, ValueError) as error:
        parser.exit(1, f"Cannot summarize logs ({error}).\n")
    print(json.dumps(summary, indent=2))
