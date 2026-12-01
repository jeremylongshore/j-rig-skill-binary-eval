"""Publish exact, screened rollout bytes and numeric cost evidence for one fixed calibration."""

import hashlib
import json
import math
import os
import re
from pathlib import Path

SOURCE = "a9dd5c02a3793412ed35525efd460b399554be13"
SKILL = "aeb76ce683432ff44c6718db23a75afca65fd5bbd843615788203a98395c2eef"
SPEC_FILE = "903555ec7e0e7d80db9f18076b50b8b9184a2f0a2b438859d15c9f8757428220"
SPEC = "sha256:1b8a8d14f85e8acd22eb4164a6e3b9d4ee49d2b3c624e917c941299e6ce4ff22"
PROFILE = {
    "id": "text-only-v1",
    "sha256": "sha256:d3e6e3e8a9ca463c6108025dfe75f49ca240d899a3e8f17b4259f339b1ee205f",
}
GRADER = "sha256:71af6fceebdf49d3889dadbdf2bc0c1d490da4d33cad098acd8858ebe0ae4d98"
CASES = {
    "full-sweep-request": {
        "triggers-on-test-audit-request",
        "stays-diagnostic-only",
        "maps-seven-layer-taxonomy",
    },
    "wire-hooks-to-home-claude": {
        "triggers-on-test-audit-request",
        "harness-travels-with-code",
    },
}

# Reject new or free-text fields before publishing the original bytes. Numeric
# values and the following public tokens cover this single pinned CLI contract.
FIELDS = set("""
_type advisory_severity aggregation agreement baseline baseline_sha256 blocker blocker_failures blocker_quorum
cases ceiling ceiling_source commit_sha commit_sha_source comparison_count confidence_interval_95 confidence_level
count coverage criteria criterion_id denominator_rule digest dimensions_evaluated dimensions_skipped enabled
endpoint_sha256 errors eval_run_id eval_spec evaluated_at execution_capability_profile execution_target expected
failed failure_mode false_negative_rate false_negatives false_positive_rate false_positives gate_decision gate_id gate_name
gate_reasons gate_version grader_id grader_snapshot_sha256 grader_version ground_truth headroom id identity_kind
input_hash judge_endpoint_sha256 lower metadata method metrics min_blocker_agreement model name observed_pass_rate
outcome pass_rate passed policy_hash policy_ref precision predicate predicateType profile_sha256 promotion_eligible
promotion_reasons provider recall regression replay_fidelity_level required required_pass_rate result rollout_decision
rule run_ids runner sacred_count sample_latencies_ms sample_verdicts samples samples_default schema selected_grader
selected_skill sha256 sibling_confusions skill skill_version_id snapshot_sha256 stability status storage_run_id
storage_run_ids subject test_case_id thresholds total_cases total_criteria trials trigger true_negatives true_positives
unstable_blocker_failures unsure upper value_addition_count verdict version
""".split())
TOKENS = (
    set("""
https://in-toto.io/Statement/v1 https://evals.intentsolutions.io/gate-result/v1 functional behavioral trigger
regression baseline rollout j-rig@0.5.1 0.5.1 1.0 7.2.0 RF-1 pass fail advisory warn ship block info
majority-vote errored-samples-count-as-unsure not-run git:skill-dir-HEAD judge yes no audit-tests
j-rig:skill-profile:audit-tests j-rig-skill-profile text-only-v1 MiniMax-M3 minimax default near_ceiling
headroom saturated complete should_trigger correct_trigger false_negative unsure jrig-trigger-evidence/v1
j-rig/skill-promotion/v1 j-rig-binary-criteria
""".split())
    | set(CASES)
    | set.union(*CASES.values())
    | {
        "thresholds passed",
        "thresholds did not pass",
        "regression comparison was not run",
        "rollout decision is warn",
        "rollout decision is block",
        "j-rig:local:audit-tests.MiniMax-M3",
        "j-rig:skill-version:" + SKILL,
        SPEC + ":eval-spec.yaml",
    }
)
PUBLIC_STRING = re.compile(
    r"(?:sha256:)?[a-f0-9]{64}|[a-f0-9]{40}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|"
    r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z|[1-5] (?:non-)?blocker criterion evaluation\(s\) failed"
)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def check_public(value):
    if isinstance(value, dict):
        require(value.keys() <= FIELDS, "unexpected Statement field")
        for child in value.values():
            check_public(child)
    elif isinstance(value, list):
        for child in value:
            check_public(child)
    elif isinstance(value, str):
        require(
            value in TOKENS or PUBLIC_STRING.fullmatch(value),
            "unexpected Statement string",
        )
    elif value is not None:
        require(
            isinstance(value, (int, float)) and math.isfinite(value),
            "unexpected scalar",
        )


def unique_fields(pairs):
    fields = dict(pairs)
    require(len(fields) == len(pairs), "duplicate JSON field")
    return fields


def collect(raw, result):
    rows = json.loads(raw, object_pairs_hook=unique_fields)
    check_public(rows)
    require(isinstance(rows, list) and len(rows) == 1, "expected one rollout Statement")
    p = rows[0]["predicate"]
    m = p["metadata"]
    require(
        rows[0]["_type"] == "https://in-toto.io/Statement/v1"
        and rows[0]["predicateType"]
        == "https://evals.intentsolutions.io/gate-result/v1"
        and rows[0]["subject"]
        == [
            {"name": "j-rig:local:audit-tests.MiniMax-M3", "digest": {"sha256": SKILL}}
        ],
        "unexpected Statement subject",
    )
    require(
        p["commit_sha"] == SOURCE
        and m["commit_sha_source"] == "git:skill-dir-HEAD"
        and p["policy_hash"] == SPEC
        and p["gate_name"] == "rollout"
        and p["gate_decision"] in {"pass", "advisory", "fail"},
        "wrong source, spec or gate",
    )
    require(
        m["ground_truth"] is True
        and m["provider"] == "minimax"
        and m["model"] == "MiniMax-M3"
        and m["skill"]["snapshot_sha256"] == "sha256:" + SKILL
        and m["execution_capability_profile"] == PROFILE
        and m["selected_grader"]["grader_snapshot_sha256"] == GRADER
        and m["aggregation"]["samples_default"] == 5,
        "incompatible measured context",
    )
    trigger = m["trigger"]
    require(
        trigger["status"] == "complete"
        and trigger["metrics"]["errors"] == 0
        and len(trigger["cases"]) == len(CASES)
        and {row["test_case_id"] for row in trigger["cases"]} == set(CASES)
        and all(
            row["selected_skill"] in (None, "audit-tests") for row in trigger["cases"]
        ),
        "unexpected trigger evidence",
    )
    expected = {
        (case, criterion) for case, criteria in CASES.items() for criterion in criteria
    }
    criteria = m["criteria"]
    require(
        len(criteria) == m["total_criteria"] == len(expected)
        and {(row["test_case_id"], row["criterion_id"]) for row in criteria}
        == expected,
        "incomplete case coverage",
    )
    for row in criteria:
        votes = row["sample_verdicts"]
        require(
            row["samples"] == len(votes) == 5
            and set(votes) <= {"yes", "no", "unsure"}
            and row["verdict"] in {"yes", "no"}
            and votes.count(row["verdict"]) >= 3,
            "incomplete or inconsistent vote",
        )
    measured = result["MiniMax-M3"]
    require(
        measured["ground_truth"] is True
        and "evaluation_error" not in measured
        and measured["provider"] == m["provider"]
        and measured["model"] == m["model"]
        and measured["execution_capability_profile"] == PROFILE
        and measured["criterion_results"]
        == [
            {key: row[key] for key in ("test_case_id", "criterion_id", "verdict")}
            for row in criteria
        ],
        "result and Statement disagree",
    )
    cost = measured["cost"]
    totals = {k: cost["total"][k] for k in ("calls", "input_tokens", "output_tokens")}
    require(
        cost["usage_complete"] is True
        and cost["unknown_calls"] == 0
        and all(type(n) is int and n > 0 for n in totals.values()),
        "incomplete usage",
    )
    estimated = cost["estimated_usd"]
    require(
        type(estimated) in (float, int) and math.isfinite(estimated) and estimated >= 0,
        "invalid estimated cost",
    )
    return {
        "schema": "jrig/audit-tests-calibration/v1",
        "marketplace_commit": SOURCE,
        "skill_sha256": SKILL,
        "spec_file_sha256": SPEC_FILE,
        "statement_sha256": hashlib.sha256(raw).hexdigest(),
        "execution_capability_profile": PROFILE,
        "grader_sha256": GRADER,
        "max_output_tokens": 16384,
        "samples": 5,
        "provider": "minimax",
        "model": "MiniMax-M3",
        "plan_admission": True,
        "usage": {**totals, "estimated_usd": estimated},
    }


if __name__ == "__main__":
    tmp = Path(os.environ["RUNNER_TEMP"])
    private = tmp / "private-calibration"
    raw = (private / "prior.statements.json").read_bytes()
    receipt = collect(raw, json.loads((private / "result.json").read_bytes()))
    receipt.update(
        workflow_sha=os.environ["GITHUB_SHA"],
        run_id=os.environ["GITHUB_RUN_ID"],
        run_attempt=os.environ["GITHUB_RUN_ATTEMPT"],
    )
    public = tmp / "calibration"
    public.mkdir()
    (public / "prior.statements.json").write_bytes(raw)
    (public / "receipt.json").write_text(json.dumps(receipt, indent=2) + "\n")
