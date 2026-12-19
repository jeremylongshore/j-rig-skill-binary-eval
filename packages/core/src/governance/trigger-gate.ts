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
 * - `pass` / `fail`: thresholds were declared and the measurement completed;
 *   `fail` blocks release like a blocker criterion.
 * - `not_measured`: thresholds were declared but the trigger layer was skipped
 *   or had no applicable cases, so nothing was enforced (a warning says so).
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
  const gate: TriggerGate = {
    status: "advisory",
    min_recall: thresholds?.min_recall ?? null,
    min_precision: thresholds?.min_precision ?? null,
    recall: measured ? metrics.recall : null,
    precision: measured ? metrics.precision : null,
    blockers: [],
    warnings: [],
  };
  if (!thresholds) {
    if (measured && (metrics.recall < 1 || metrics.precision < 1)) {
      gate.warnings.push(
        `trigger recall ${fmt(metrics.recall)} / precision ${fmt(metrics.precision)} is advisory: ` +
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
  if (gate.min_recall !== null && metrics.recall < gate.min_recall) {
    gate.blockers.push(
      `trigger recall ${fmt(metrics.recall)} is below min_recall ${fmt(gate.min_recall)}`,
    );
  }
  if (gate.min_precision !== null && metrics.precision < gate.min_precision) {
    gate.blockers.push(
      `trigger precision ${fmt(metrics.precision)} is below min_precision ${fmt(gate.min_precision)}`,
    );
  }
  gate.status = gate.blockers.length > 0 ? "fail" : "pass";
  return gate;
}
