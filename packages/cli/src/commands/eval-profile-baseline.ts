import {
  describeStatementRead,
  isFunctionallyExecuted,
  readStatementRow,
  selectCriteriaForTestCase,
  type JudgmentResult,
} from "@j-rig/core";
import type { SkillEvalSpec } from "../lib/loaders.js";
import { TEXT_ONLY_PROFILE } from "../execution/text-only-profile.js";

export function readProfiledStatement(raw: unknown) {
  if (!Array.isArray(raw) || raw.length !== 1)
    throw new Error("--regression-baseline requires one reviewed profiled rollout Statement");
  // Per-row reader: the baseline is a reviewed Statement from an earlier run,
  // possibly written by a later CLI. Unknown predicate keys are dropped; every
  // known field and invariant is still enforced. A row with a value this kernel
  // does not know, or a statement of another predicate type, is not valid and
  // is never accepted as a baseline.
  const read = readStatementRow(raw[0]);
  if (!read.statement)
    throw new Error(
      `--regression-baseline Statement is ${read.status.replace("_", " ")}: ${describeStatementRead(read)}`,
    );
  const statement = read.statement;
  const predicate = statement.predicate;
  const meta = predicate.metadata;
  const identity = meta?.execution_capability_profile as
    { id?: unknown; sha256?: unknown } | undefined;
  if (identity?.id !== TEXT_ONLY_PROFILE.id || identity.sha256 !== TEXT_ONLY_PROFILE.sha256)
    throw new Error(
      "--regression-baseline requires the matching execution capability profile ID and digest",
    );
  const selected = meta?.selected_grader as { grader_snapshot_sha256?: unknown } | undefined;
  const priorSpec = meta?.eval_spec as { profile_sha256?: unknown } | undefined;
  if (
    predicate.gate_name !== "rollout" ||
    predicate.gate_decision === "error" ||
    meta?.ground_truth !== true ||
    meta.schema !== "j-rig/skill-promotion/v1" ||
    typeof meta.provider !== "string" ||
    typeof meta.model !== "string" ||
    priorSpec?.profile_sha256 !== predicate.policy_hash ||
    typeof selected?.grader_snapshot_sha256 !== "string" ||
    !/^sha256:[a-f0-9]{64}$/.test(selected.grader_snapshot_sha256) ||
    !Array.isArray(meta.criteria) ||
    !meta.criteria.length ||
    meta.criteria.length !== meta.total_criteria
  )
    throw new Error("--regression-baseline requires a complete profiled rollout Statement");
  return {
    provider: meta.provider,
    model: meta.model,
    specSha256: predicate.policy_hash,
    graderSha256: selected.grader_snapshot_sha256,
    criteria: meta.criteria,
  };
}

/** Check the spec's actual execution scope as well as the received baseline. */
export function assertProfiledCoverage(
  previous: JudgmentResult[],
  spec: SkillEvalSpec,
  selfTest: JudgmentResult | undefined,
) {
  const key = (testCase: string | undefined, criterion: string) =>
    JSON.stringify([testCase ?? null, criterion]);
  const expected = spec.test_cases
    .filter(isFunctionallyExecuted)
    .flatMap((tc) =>
      selectCriteriaForTestCase(spec.criteria, tc.criteria_ids).map((c) => key(tc.id, c.id)),
    );
  if (selfTest) expected.push(key(selfTest.test_case_id, selfTest.criterion_id));
  const supplied = new Set(previous.map((j) => key(j.test_case_id, j.criterion_id)));
  if (expected.length !== supplied.size || expected.some((k) => !supplied.has(k)))
    throw new Error(
      "--regression-baseline does not cover the declared test-case and criterion pairs",
    );
}
