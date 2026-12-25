import type { TriggerMetrics } from "../trigger/types.js";

/** Optional per-spec trigger thresholds (`trigger_thresholds:`). No schema default. */
export interface TriggerThresholds {
  min_recall?: number;
  min_precision?: number;
}

/** Trigger measurement status as recorded in the trigger evidence. */
export type TriggerMeasurementStatus = "skipped" | "not_applicable" | "complete" | "incomplete";

/**
 * How trigger metrics bear on the rollout decision.
 *
 * - `advisory`: the spec declares no `trigger_thresholds`; trigger metrics are
 *   reported but never change the decision.
 * - `pass` / `fail`: every declared threshold was evaluated against at least
 *   one case; `fail` blocks release like a blocker criterion.
 * - `not_measured`: thresholds were declared but at least one could not be
 *   evaluated and none failed. Either the trigger layer was skipped or had no
 *   applicable cases, or the ratio had nothing to divide by: recall needs a
 *   should_trigger case with a routing outcome, precision needs the skill to
 *   have been selected at least once. Nothing unevaluated is enforced, and a
 *   warning names it. It is never reported as `pass`: a threshold that
 *   evaluated nothing has not been met.
 *
 * `recall` and `precision` are null whenever that ratio was not measured, so a
 * conventional 1 from an empty denominator never reads as a result.
 */
export interface TriggerGate {
  status: "advisory" | "pass" | "fail" | "not_measured";
  min_recall: number | null;
  min_precision: number | null;
  recall: number | null;
  precision: number | null;
  /** Release blockers (only on `fail`). */
  blockers: string[];
  /** Report warnings (advisory imperfect metrics, or thresholds not measured). */
  warnings: string[];
}

const fmt = (value: number): string => value.toFixed(2);
const fmtRatio = (value: number | null): string => (value === null ? "not measured" : fmt(value));

/**
 * Decide the trigger layer's effect on rollout. A declared threshold is a
 * binary release requirement (recall >= min_recall, precision >= min_precision),
 * so a miss blocks. Without one, the metrics stay advisory and the report says
 * so whenever routing was imperfect, so a recall of 0 can never read as silent.
 */
export function assessTriggerGate(
  thresholds: TriggerThresholds | undefined,
  status: TriggerMeasurementStatus,
  metrics: TriggerMetrics | null,
): TriggerGate {
  const measured = status === "complete" && metrics !== null;
  // A ratio is measured only when it had something to divide by.
  const recallMeasured =
    measured && metrics.true_positives + metrics.false_negatives + metrics.sibling_confusions > 0;
  const precisionMeasured = measured && metrics.true_positives + metrics.false_positives > 0;
  const gate: TriggerGate = {
    status: "advisory",
    min_recall: thresholds?.min_recall ?? null,
    min_precision: thresholds?.min_precision ?? null,
    recall: recallMeasured ? metrics.recall : null,
    precision: precisionMeasured ? metrics.precision : null,
    blockers: [],
    warnings: [],
  };
  if (!thresholds) {
    if (
      (gate.recall !== null && gate.recall < 1) ||
      (gate.precision !== null && gate.precision < 1)
    ) {
      gate.warnings.push(
        `trigger recall ${fmtRatio(gate.recall)} / precision ${fmtRatio(gate.precision)} is advisory: ` +
          "the spec declares no trigger_thresholds, so trigger metrics do not change the rollout decision",
      );
    }
    return gate;
  }
  if (!measured) {
    gate.status = "not_measured";
    gate.warnings.push(
      `trigger_thresholds declared but the trigger layer was ${status.replace("_", " ")}; not enforced`,
    );
    return gate;
  }
  let unevaluated = false;
  if (gate.min_recall !== null) {
    if (gate.recall === null) {
      unevaluated = true;
      gate.warnings.push(
        `trigger_thresholds.min_recall ${fmt(gate.min_recall)} was not evaluated: ` +
          "no should_trigger case produced a routing outcome; not enforced",
      );
    } else if (gate.recall < gate.min_recall) {
      gate.blockers.push(
        `trigger recall ${fmt(gate.recall)} is below min_recall ${fmt(gate.min_recall)}`,
      );
    }
  }
  if (gate.min_precision !== null) {
    if (gate.precision === null) {
      unevaluated = true;
      gate.warnings.push(
        `trigger_thresholds.min_precision ${fmt(gate.min_precision)} was not evaluated: ` +
          "the skill was never selected, so precision has nothing to measure; not enforced",
      );
    } else if (gate.precision < gate.min_precision) {
      gate.blockers.push(
        `trigger precision ${fmt(gate.precision)} is below min_precision ${fmt(gate.min_precision)}`,
      );
    }
  }
  // A miss blocks whatever else went unevaluated. Otherwise an unevaluated
  // threshold keeps the gate from reading as passed.
  gate.status = gate.blockers.length > 0 ? "fail" : unevaluated ? "not_measured" : "pass";
  return gate;
}
