import type {
  JudgeProvider,
  GoldenCase,
  CalibrationResult,
  CriterionCalibration,
} from "./types.js";
import { DEFAULT_JUDGE_TIMEOUT_MS } from "./engine.js";

/**
 * Run calibration against golden cases to measure judge accuracy.
 *
 * Golden cases are known-correct judgments that the judge should reproduce.
 * This catches judge drift, prompt regression, and model-specific biases.
 *
 * Results are reported per criterion only. Accuracy pooled across criteria
 * would let a judge that is reliable on easy criteria mask one that is not
 * (DR-103 C3), so no pooled figure exists. An empty golden set yields no
 * criteria, which proves nothing and satisfies no threshold.
 */
export async function runCalibration(
  goldenCases: GoldenCase[],
  provider: JudgeProvider,
): Promise<CalibrationResult> {
  const counts = new Map<string, Omit<CriterionCalibration, "accuracy">>();
  const mismatches: CalibrationResult["mismatches"] = [];

  for (const golden of goldenCases) {
    const { verdict } = await provider.judge(
      golden.explanation,
      golden.prompt,
      golden.output,
      undefined,
      { timeout_ms: DEFAULT_JUDGE_TIMEOUT_MS },
    );

    const tally = counts.get(golden.criterion_id) ?? {
      total: 0,
      correct: 0,
      incorrect: 0,
      unsure: 0,
    };
    tally.total++;
    if (verdict === "unsure") {
      tally.unsure++;
    } else if (verdict === golden.expected_verdict) {
      tally.correct++;
    } else {
      tally.incorrect++;
    }
    counts.set(golden.criterion_id, tally);

    if (verdict !== golden.expected_verdict) {
      mismatches.push({
        criterion_id: golden.criterion_id,
        expected: golden.expected_verdict,
        actual: verdict,
      });
    }
  }

  const by_criterion: Record<string, CriterionCalibration> = {};
  for (const [criterionId, tally] of counts) {
    by_criterion[criterionId] = { ...tally, accuracy: tally.correct / tally.total };
  }
  return { by_criterion, mismatches };
}
