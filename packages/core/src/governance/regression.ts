import type { JudgmentResult } from "../judgment/types.js";
import type { Criterion } from "../schemas/criterion.js";
import type { Regression } from "./types.js";

/**
 * Compare two runs and detect regressions.
 *
 * A regression occurs when a criterion that previously passed now fails.
 * Sacred regressions (regression_critical criteria) block release.
 */
export function detectRegressions(
  previousResults: JudgmentResult[],
  currentResults: JudgmentResult[],
  criteria: Criterion[],
  comparison: "criterion" | "case-and-criterion" = "criterion",
): Regression[] {
  const regressions: Regression[] = [];
  const criteriaMap = new Map(criteria.map((c) => [c.id, c]));

  const key = (row: JudgmentResult) =>
    comparison === "case-and-criterion"
      ? JSON.stringify([row.test_case_id ?? null, row.criterion_id])
      : row.criterion_id;
  const prevMap = new Map(previousResults.map((r) => [key(r), r]));
  if (comparison === "case-and-criterion") {
    const currentKeys = new Set(currentResults.map(key));
    if (
      prevMap.size !== previousResults.length ||
      currentKeys.size !== currentResults.length ||
      currentKeys.size !== prevMap.size ||
      currentResults.some((row) => !prevMap.has(key(row)))
    ) {
      throw new Error(
        "Profiled regression requires identical unique test-case and criterion pairs",
      );
    }
  }

  for (const current of currentResults) {
    const prev = prevMap.get(key(current));
    if (!prev) continue;

    // Regression: was passing, now failing or unsure
    if (prev.verdict === "yes" && current.verdict !== "yes") {
      const criterion = criteriaMap.get(current.criterion_id);
      regressions.push({
        criterion_id: current.criterion_id,
        ...(comparison === "case-and-criterion" && current.test_case_id !== undefined
          ? { test_case_id: current.test_case_id }
          : {}),
        previous_verdict: "yes",
        current_verdict: current.verdict,
        is_sacred: criterion?.regression_critical ?? false,
      });
    }
  }

  return regressions;
}
