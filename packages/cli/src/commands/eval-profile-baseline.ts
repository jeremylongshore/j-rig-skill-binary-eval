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

/** True when the parsed file is an Evidence Bundle (in-toto Statement rows), not legacy rows. */
export function isStatementBundle(raw: unknown): raw is unknown[] {
  return (
    Array.isArray(raw) &&
    raw.length > 0 &&
    raw.every((row) => typeof row === "object" && row !== null && "predicateType" in row)
  );
}

const VERDICT_RANK = { no: 0, unsure: 1, yes: 2 } as const;
type BaselineVerdict = keyof typeof VERDICT_RANK;

/**
 * Read the bundle `j-rig eval --emit-bundle` writes (non-profiled) as a
 * criterion-level regression baseline. Exactly one valid, completed,
 * ground-truth rollout row with promotion metadata is accepted; anything else
 * fails closed. A criterion judged on several test cases folds to its weakest
 * verdict (any `no` → no, else any `unsure` → unsure, else yes), so a prior
 * `yes` always means the criterion passed on every case it was judged on.
 */
export function readEmittedBundleCriteria(
  raw: unknown[],
): Array<{ criterion_id: string; verdict: BaselineVerdict }> {
  const rows = raw.map((row, index) => {
    const read = readStatementRow(row);
    if (!read.statement)
      throw new Error(
        `--regression-baseline bundle row ${index} is ${read.status.replace("_", " ")}: ${describeStatementRead(read)}`,
      );
    return read.statement;
  });
  const rollout = rows.filter((s) => s.predicate.gate_name === "rollout");
  if (rollout.length !== 1)
    throw new Error(
      `--regression-baseline bundle must hold exactly one rollout row (found ${rollout.length}); ` +
        "emit the baseline for a single model",
    );
  const { predicate } = rollout[0]!;
  const meta = predicate.metadata;
  const criteria = meta?.criteria;
  if (
    predicate.gate_decision === "error" ||
    meta?.schema !== "j-rig/skill-promotion/v1" ||
    meta.ground_truth !== true ||
    !Array.isArray(criteria) ||
    criteria.length === 0 ||
    criteria.length !== meta.total_criteria
  )
    throw new Error(
      "--regression-baseline bundle row must be a completed ground-truth evaluation with its criteria",
    );
  const folded = new Map<string, BaselineVerdict>();
  criteria.forEach((row: unknown, i: number) => {
    const r = row as { criterion_id?: unknown; verdict?: unknown };
    if (typeof r?.criterion_id !== "string" || !(String(r.verdict) in VERDICT_RANK))
      throw new Error(`--regression-baseline bundle criterion ${i} is malformed`);
    const verdict = r.verdict as BaselineVerdict;
    const prior = folded.get(r.criterion_id);
    if (prior === undefined || VERDICT_RANK[verdict] < VERDICT_RANK[prior])
      folded.set(r.criterion_id, verdict);
  });
  return [...folded].map(([criterion_id, verdict]) => ({ criterion_id, verdict }));
}
