import type { Criterion } from "../schemas/criterion.js";
import type { CheckResult } from "./types.js";

export interface JudgePromptCheckOptions {
  /** Report each finding as an `error` instead of a `warning`. */
  strict?: boolean;
}

/**
 * Flag the highest-severity judge criteria that carry no `judge_prompt`.
 *
 * Without a prompt the judge grades from the criterion description alone, and
 * a blocker graded that way can block a good skill on every trial (a real
 * 2026-12 run read "naming the skill" as prompt leakage). Only judge criteria
 * marked `blocker` or `regression_critical` (sacred) are flagged: those are the
 * ones whose verdict decides a release. Deterministic criteria never use a
 * prompt, and lower-severity judge criteria stay unflagged.
 */
export function checkJudgePrompts(
  criteria: readonly Criterion[],
  options: JudgePromptCheckOptions = {},
): CheckResult[] {
  const missing = criteria.filter(
    (c) =>
      c.method === "judge" &&
      (c.blocker || c.regression_critical) &&
      (c.judge_prompt === undefined || c.judge_prompt.trim().length === 0),
  );
  const description = "High-severity judge criteria define judge_prompt";
  if (missing.length === 0) {
    return [
      {
        id: "spec:judge-prompts",
        description,
        severity: "pass",
        message: "Every blocker or sacred judge criterion has a judge_prompt",
      },
    ];
  }
  return missing.map((c) => ({
    id: `spec:judge-prompt:${c.id}`,
    description,
    severity: options.strict ? "error" : "warning",
    message: `${c.blocker ? "Blocker" : "Sacred (regression_critical)"} judge criterion "${c.id}" has no judge_prompt`,
    details:
      "The judge will grade from the description alone. Add a judge_prompt that says what counts as yes and no.",
  }));
}
