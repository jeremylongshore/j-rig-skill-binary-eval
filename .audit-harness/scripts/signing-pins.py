#!/usr/bin/env python3
"""
audit-harness signing-pins — refuse movable signing steps in GitHub Actions workflows.

Signed evidence is only as trustworthy as the toolchain that signs and verifies
it. A movable action tag (``@v3``) or an installer that picks its own cosign
version lets that toolchain change without review. This gate reads every
workflow under ``.github/workflows/`` and applies two rules to each step and
reusable-workflow job:

1. A signing action is pinned to a full 40-character commit SHA. Signing
   actions are anything under ``sigstore/`` or ``slsa-framework/``, and the
   ``actions/attest*`` family. Owner and repository names are compared
   case-insensitively, as GitHub resolves them.
2. ``sigstore/cosign-installer`` sets ``with.cosign-release`` to an exact
   ``vMAJOR.MINOR.PATCH`` version.

The harness has no runtime dependencies, so workflows are read with a small
line-oriented reader rather than a YAML library. It understands the block
style GitHub workflows use. Anything it cannot read with certainty (flow-style
mappings, aliases, a ``uses`` value on a continuation line) is reported as
unverifiable rather than passed.

Usage:
  audit-harness signing-pins [repo] [--json] [--strict]

The default is advisory: findings yield an ADVISORY row and exit 0. ``--strict``
turns every finding, including an unverifiable workflow, into FAIL/exit 1.
Exit 2 is a usage error (the repository path is not a directory).
"""

import argparse
import hashlib
import json
import os
import re
import subprocess
import sys
from datetime import datetime, timezone

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
POLICY = "signing-pins/v1:sha-pinned-signing-actions+exact-cosign-release"
GATE_ID = "audit-harness:ci:signing-pins"
SHA = re.compile(r"^[0-9a-f]{40}$")
EXACT_VERSION = re.compile(r"^v\d+\.\d+\.\d+$")
SIGNING_PREFIXES = ("sigstore/", "slsa-framework/", "actions/attest")
KEY = re.compile(r"""^(?P<indent>\s*)(?P<dash>-\s+)?["']?(?P<key>[A-Za-z0-9_.-]+)["']?\s*:(?:\s+(?P<value>.*?))?\s*$""")
BLOCK_SCALAR = re.compile(r"^[|>][-+0-9]*(\s+#.*)?$")
FLOW_USES = re.compile(r"""[{,]\s*["']?uses["']?\s*:""")


def strip_comment(value):
    """Drop a trailing YAML comment from a plain or quoted scalar."""
    if value[:1] in ("'", '"'):
        quote = value[0]
        end = value.find(quote, 1)
        return value[: end + 1] if end > 0 else value
    return re.split(r"\s+#", value, maxsplit=1)[0].strip()


def unquote(value):
    if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
        return value[1:-1]
    return value


def parse_lines(text):
    """Yield (line_no, key_column, key, value, has_dash) for block-style keys.

    Lines inside block scalars (``run: |``) are skipped, so a shell script that
    mentions ``uses:`` is never mistaken for a step. Returns the entries and a
    list of unverifiable constructs.
    """
    entries, problems = [], []
    skip_above = None
    for number, line in enumerate(text.splitlines(), 1):
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        indent = len(line) - len(line.lstrip(" "))
        if skip_above is not None:
            if indent > skip_above:
                continue
            skip_above = None
        if FLOW_USES.search(line):
            problems.append((number, "flow-style mapping with 'uses' cannot be read; use block style"))
            continue
        match = KEY.match(line)
        if not match:
            continue
        column = len(match["indent"]) + (len(match["dash"]) if match["dash"] else 0)
        value = strip_comment(match["value"] or "")
        if BLOCK_SCALAR.match(value):
            skip_above = column
            continue
        entries.append((number, column, match["key"], value, bool(match["dash"])))
    return entries, problems


def node_bounds(entries, index):
    """Return the slice of entries belonging to the mapping that holds entries[index]."""
    column = entries[index][1]
    start = index
    while start > 0:
        _, col, _, _, dash = entries[start]
        if col == column and dash:
            break
        prev_col = entries[start - 1][1]
        if prev_col < column:
            break
        start -= 1
    end = index + 1
    while end < len(entries):
        _, col, _, _, dash = entries[end]
        if col < column or (col == column and dash):
            break
        end += 1
    return start, end


def check_workflow(text, label):
    """Return findings for one workflow's text."""
    entries, problems = parse_lines(text)
    findings = [f"{label}:{number}: {message}" for number, message in problems]
    for index, (number, column, key, value, _) in enumerate(entries):
        if key != "uses":
            continue
        where = f"{label}:{number}"
        if not value:
            findings.append(f"{where}: 'uses' has no inline value; cannot verify the pin")
            continue
        if value[:1] in ("*", "&", "!", "{", "["):
            findings.append(f"{where}: 'uses' value {value!r} cannot be read without a YAML parser")
            continue
        uses = unquote(value)
        if uses.startswith(("./", "docker://")):
            continue
        raw_action, _, ref = uses.partition("@")
        action = raw_action.lower()
        if not action.startswith(SIGNING_PREFIXES):
            continue
        if not SHA.match(ref):
            findings.append(f"{where}: {raw_action} is pinned to '{ref}', not a commit SHA")
        if action == "sigstore/cosign-installer":
            findings += check_cosign_release(entries, index, column, where)
    return findings


def check_cosign_release(entries, index, column, where):
    start, end = node_bounds(entries, index)
    release, readable = None, True
    in_with = False
    for _, col, key, value, _ in entries[start:end]:
        if col == column:
            in_with = key == "with"
            if in_with and value:
                readable = False
            continue
        if in_with and key == "cosign-release":
            release = unquote(value)
    if not readable:
        return [f"{where}: sigstore/cosign-installer 'with' is not a block mapping; cannot verify cosign-release"]
    if not release or not EXACT_VERSION.match(release):
        return [f"{where}: sigstore/cosign-installer has no exact cosign-release (got {release!r})"]
    return []


def workflows(repo):
    folder = os.path.join(repo, ".github", "workflows")
    if not os.path.isdir(folder):
        return []
    names = sorted(n for n in os.listdir(folder) if n.endswith((".yml", ".yaml")))
    return [os.path.join(folder, n) for n in names if os.path.isfile(os.path.join(folder, n))]


def version():
    try:
        with open(os.path.join(ROOT, "package.json"), encoding="utf-8") as handle:
            return json.load(handle).get("version", "unknown")
    except Exception:
        return "unknown"


def git_commit(repo):
    try:
        out = subprocess.run(["git", "-C", repo, "rev-parse", "HEAD"], capture_output=True, text=True, timeout=10)
        sha = out.stdout.strip()
        return sha if SHA.match(sha) else None
    except Exception:
        return None


def main(argv=None):
    parser = argparse.ArgumentParser(description="Refuse movable signing steps in GitHub Actions workflows")
    parser.add_argument("repo", nargs="?", default=".", help="repository root (default: .)")
    parser.add_argument("--json", action="store_true", help="emit one gate-result/v1 row as JSON")
    parser.add_argument("--strict", action="store_true", help="turn findings into FAIL/exit 1")
    args = parser.parse_args(argv)
    if not os.path.isdir(args.repo):
        print(f"signing-pins: {args.repo} is not a directory", file=sys.stderr)
        return 2

    findings, digest, scanned = [], hashlib.sha256(), 0
    for path in workflows(args.repo):
        label = os.path.relpath(path, args.repo)
        try:
            with open(path, "rb") as handle:
                raw = handle.read()
            text = raw.decode("utf-8")
        except (OSError, UnicodeDecodeError) as error:
            findings.append(f"{label}: cannot read workflow ({error.__class__.__name__})")
            continue
        scanned += 1
        digest.update(label.encode() + b"\0" + raw + b"\0")
        findings += check_workflow(text, label)

    result = "PASS" if not findings else ("FAIL" if args.strict else "ADVISORY")
    row = {
        "gate_id": GATE_ID,
        "result": result,
        "policy_hash": "sha256:" + hashlib.sha256(POLICY.encode()).hexdigest(),
        "input_hash": "sha256:" + digest.hexdigest(),
        "timestamp": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "runner": f"audit-harness@{version()}",
        "commit_sha": git_commit(args.repo),
        "metadata": {
            "validator": "audit-harness-signing-pins-v1",
            "workflows_scanned": scanned,
            "findings": findings[:50],
            "finding_count": len(findings),
        },
    }
    if findings:
        row["advisory_severity"] = "error"
        row["failure_mode"] = "signing-pins:unpinned-or-unverifiable"

    if args.json:
        print(json.dumps(row, indent=2, sort_keys=True))
    else:
        for finding in findings:
            print(f"::error::{finding}" if args.strict else f"::warning::{finding}")
        print(f"signing-pins: {result} — {scanned} workflow(s) scanned, {len(findings)} finding(s)")
    return 1 if result == "FAIL" else 0


if __name__ == "__main__":
    sys.exit(main())
