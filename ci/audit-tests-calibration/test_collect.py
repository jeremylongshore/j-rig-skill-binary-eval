import json
import unittest
from hashlib import sha256

from collect import CASES, GRADER, PROFILE, SKILL, SOURCE, SPEC, collect


def statement():
    return {
        "_type": "https://in-toto.io/Statement/v1",
        "predicateType": "https://evals.intentsolutions.io/gate-result/v1",
        "subject": [
            {"name": "j-rig:local:audit-tests.MiniMax-M3", "digest": {"sha256": SKILL}}
        ],
        "predicate": {
            "commit_sha": SOURCE,
            "policy_hash": SPEC,
            "gate_name": "rollout",
            "gate_decision": "advisory",
            "metadata": {
                "commit_sha_source": "git:skill-dir-HEAD",
                "ground_truth": True,
                "provider": "minimax",
                "model": "MiniMax-M3",
                "skill": {"snapshot_sha256": "sha256:" + SKILL},
                "execution_capability_profile": PROFILE,
                "selected_grader": {"grader_snapshot_sha256": GRADER},
                "aggregation": {"samples_default": 5},
                "total_criteria": 5,
                "trigger": {
                    "status": "complete",
                    "metrics": {"errors": 0},
                    "cases": [
                        {"test_case_id": case, "selected_skill": "audit-tests"}
                        for case in CASES
                    ],
                },
                "criteria": [
                    {
                        "test_case_id": case,
                        "criterion_id": criterion,
                        "sample_verdicts": ["yes"] * 5,
                        "samples": 5,
                        "verdict": "yes",
                    }
                    for case, criteria in CASES.items()
                    for criterion in criteria
                ],
            },
        },
    }


class CalibrationTests(unittest.TestCase):
    def setUp(self):
        self.row = statement()
        self.result = {
            "MiniMax-M3": {
                "ground_truth": True,
                "model": "MiniMax-M3",
                "provider": "minimax",
                "execution_capability_profile": PROFILE,
                "criterion_results": [
                    {
                        key: row[key]
                        for key in ("test_case_id", "criterion_id", "verdict")
                    }
                    for row in self.row["predicate"]["metadata"]["criteria"]
                ],
                "private_output": "unpublished",
                "cost": {
                    "total": {"calls": 29, "input_tokens": 100, "output_tokens": 50},
                    "unknown_calls": 0,
                    "usage_complete": True,
                    "estimated_usd": 0.01,
                },
            }
        }

    def collect(self):
        return collect(json.dumps([self.row]).encode(), self.result)

    def test_only_numeric_usage_and_exact_statement_hash_leave_private_directory(self):
        receipt = self.collect()
        self.assertEqual(
            receipt["statement_sha256"],
            sha256(json.dumps([self.row]).encode()).hexdigest(),
        )
        self.assertEqual(
            receipt["usage"],
            {
                "calls": 29,
                "input_tokens": 100,
                "output_tokens": 50,
                "estimated_usd": 0.01,
            },
        )
        self.assertNotIn("unpublished", json.dumps(receipt))

    def test_rejects_shadowed_fields_before_preserving_original_bytes(self):
        with self.assertRaisesRegex(ValueError, "duplicate JSON field"):
            collect(b'[{"model":"private content","model":"MiniMax-M3"}]', self.result)

    def test_accepts_three_binary_votes_with_two_abstentions(self):
        self.row["predicate"]["metadata"]["criteria"][0]["sample_verdicts"] = [
            "yes"
        ] * 3 + ["unsure"] * 2
        self.assertEqual(self.collect()["samples"], 5)

    def test_rejects_free_text_and_unknown_fields(self):
        for key, value in [
            ("gate_reasons", ["private output"]),
            ("model_output", "yes"),
        ]:
            with self.subTest(key=key):
                self.row["predicate"][key] = value
                with self.assertRaises(ValueError):
                    self.collect()
                del self.row["predicate"][key]

    def test_rejects_incomplete_votes_duplicate_pairs_and_substituted_provenance(self):
        meta = self.row["predicate"]["metadata"]
        meta["criteria"][0]["sample_verdicts"] = ["yes"] * 4
        with self.assertRaisesRegex(ValueError, "vote"):
            self.collect()
        meta["criteria"][0] = meta["criteria"][1]
        with self.assertRaisesRegex(ValueError, "coverage"):
            self.collect()
        self.row["predicate"]["commit_sha"] = "a" * 40
        with self.assertRaisesRegex(ValueError, "source"):
            self.collect()
