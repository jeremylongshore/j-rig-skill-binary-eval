import { describe, expect, it } from "vitest";
import { assessTriggerGate } from "./trigger-gate.js";
import { buildLaunchReport } from "./scoring.js";
import { computeMetrics } from "../trigger/metrics.js";
import type { TriggerMetrics, TriggerOutcome, TriggerResult } from "../trigger/types.js";
import type { ScoreCard } from "./types.js";

// Trigger recall 0 used to leave the decision at "ship" with no mention of the
// trigger layer (bd_000-projects-g0ziy.8.3). A declared threshold now blocks; an
// undeclared one is reported as advisory.
//
// Every fixture is the real metrics of a set of routing outcomes, so its counts
// and ratios always agree.
const outcomes = (counts: Partial<Record<TriggerOutcome, number>>): TriggerMetrics =>
  computeMetrics(
    Object.entries(counts).flatMap(([outcome, n]) =>
      Array.from({ length: n }, (_, i): TriggerResult => ({
        test_case_id: `${outcome}-${i}`,
        prompt: "p",
        expected:
          outcome === "correct_no_trigger" || outcome === "false_positive"
            ? "should_not_trigger"
            : "should_trigger",
        outcome: outcome as TriggerOutcome,
        selected_skill: null,
        reasoning: "",
      })),
    ),
  );
/** Recall 0: two should_trigger cases missed, and the skill never selected. */
const missedEverything = outcomes({ false_negative: 2, correct_no_trigger: 1 });
/** Recall 1 and precision 1. */
const perfect = outcomes({ correct_trigger: 2, correct_no_trigger: 1 });
const allPass: ScoreCard = {
  total_criteria: 2,
  passed: 2,
  failed: 0,
  unsure: 0,
  blocker_failures: 0,
  sacred_regressions: 0,
  pass_rate: 1,
};

describe("assessTriggerGate", () => {
  it("fails a declared min_recall and min_precision miss", () => {
    const gate = assessTriggerGate(
      { min_recall: 0.8, min_precision: 0.9 },
      "complete",
      outcomes({ correct_trigger: 1, false_negative: 3, false_positive: 1 }),
    );
    expect(gate).toMatchObject({ status: "fail", recall: 0.25, precision: 0.5, warnings: [] });
    expect(gate.blockers).toEqual([
      "trigger recall 0.25 is below min_recall 0.80",
      "trigger precision 0.50 is below min_precision 0.90",
    ]);
  });

  it("passes at or above the thresholds", () => {
    expect(
      assessTriggerGate({ min_recall: 1, min_precision: 1 }, "complete", perfect),
    ).toMatchObject({
      status: "pass",
      blockers: [],
      warnings: [],
    });
  });

  it("is advisory without thresholds and says so only when routing was imperfect", () => {
    const imperfect = assessTriggerGate(undefined, "complete", missedEverything);
    expect(imperfect).toMatchObject({ status: "advisory", blockers: [] });
    expect(imperfect.warnings[0]).toMatch(/is advisory: the spec declares no trigger_thresholds/);
    expect(assessTriggerGate(undefined, "complete", perfect).warnings).toEqual([]);
    expect(assessTriggerGate(undefined, "skipped", null).recall).toBeNull();
  });

  it("does not enforce declared thresholds on an unmeasured trigger layer, and warns", () => {
    const gate = assessTriggerGate({ min_recall: 0.5 }, "not_applicable", missedEverything);
    expect(gate).toMatchObject({ status: "not_measured", blockers: [], recall: null });
    expect(gate.warnings[0]).toMatch(/trigger layer was not applicable; not enforced/);
  });
});

// bd_000-projects-g0ziy.8.9: a ratio with nothing to divide by defaults to 1, so
// a declared threshold used to read as `pass` on a run that could not test it.
describe("assessTriggerGate when a ratio has nothing to measure", () => {
  // Only should_not_trigger cases, all correctly left alone: neither ratio has
  // a denominator, and computeMetrics reports both as 1.
  const noPositives = outcomes({ correct_no_trigger: 3 });
  const RECALL_UNEVALUATED = (min: string): string =>
    `trigger_thresholds.min_recall ${min} was not evaluated: no should_trigger case produced a routing outcome; not enforced`;
  const PRECISION_UNEVALUATED = (min: string): string =>
    `trigger_thresholds.min_precision ${min} was not evaluated: the skill was never selected, so precision has nothing to measure; not enforced`;

  it("starts from metrics that would satisfy any threshold", () => {
    expect(noPositives).toMatchObject({ recall: 1, precision: 1, total_cases: 3 });
  });

  it("does not pass min_recall when no should_trigger case produced an outcome", () => {
    expect(assessTriggerGate({ min_recall: 0.8 }, "complete", noPositives)).toEqual({
      status: "not_measured",
      min_recall: 0.8,
      min_precision: null,
      recall: null,
      precision: null,
      blockers: [],
      warnings: [RECALL_UNEVALUATED("0.80")],
    });
  });

  it("does not pass min_precision when the skill was never selected", () => {
    expect(assessTriggerGate({ min_precision: 0.9 }, "complete", noPositives)).toEqual({
      status: "not_measured",
      min_recall: null,
      min_precision: 0.9,
      recall: null,
      precision: null,
      blockers: [],
      warnings: [PRECISION_UNEVALUATED("0.90")],
    });
  });

  it("names both thresholds when neither could be evaluated", () => {
    const gate = assessTriggerGate(
      { min_recall: 0.8, min_precision: 0.9 },
      "complete",
      noPositives,
    );
    expect(gate.status).toBe("not_measured");
    expect(gate.warnings).toEqual([RECALL_UNEVALUATED("0.80"), PRECISION_UNEVALUATED("0.90")]);
  });

  it("treats even a threshold of 0 as unevaluated, because nothing was compared", () => {
    expect(assessTriggerGate({ min_recall: 0 }, "complete", noPositives)).toMatchObject({
      status: "not_measured",
      warnings: [RECALL_UNEVALUATED("0.00")],
    });
  });

  it("stays not_measured when one threshold was met and the other had nothing to measure", () => {
    // No should_trigger case; the skill was wrongly selected once, so precision
    // is a measured 0 and meets a min_precision of 0. Recall has no case.
    const gate = assessTriggerGate(
      { min_recall: 0.5, min_precision: 0 },
      "complete",
      outcomes({ correct_no_trigger: 1, false_positive: 1 }),
    );
    expect(gate).toMatchObject({
      status: "not_measured",
      recall: null,
      precision: 0,
      blockers: [],
    });
    expect(gate.warnings).toEqual([RECALL_UNEVALUATED("0.50")]);
  });

  it("still blocks on a measured miss when the other threshold had nothing to measure", () => {
    const gate = assessTriggerGate(
      { min_recall: 0.5, min_precision: 0.9 },
      "complete",
      missedEverything,
    );
    expect(gate).toMatchObject({ status: "fail", recall: 0, precision: null });
    expect(gate.blockers).toEqual(["trigger recall 0.00 is below min_recall 0.50"]);
    expect(gate.warnings).toEqual([PRECISION_UNEVALUATED("0.90")]);
  });

  it("measures both ratios from a single correct trigger", () => {
    const gate = assessTriggerGate(
      { min_recall: 1, min_precision: 1 },
      "complete",
      outcomes({ correct_trigger: 1 }),
    );
    expect(gate).toMatchObject({ status: "pass", recall: 1, precision: 1, warnings: [] });
  });

  it("counts a should_trigger case lost to a sibling as a recall miss, not as nothing", () => {
    const lostToSibling = outcomes({ sibling_confusion: 2 });
    expect(lostToSibling).toMatchObject({ recall: 0, false_negative_rate: 1, false_negatives: 0 });
    expect(assessTriggerGate({ min_recall: 0.5 }, "complete", lostToSibling)).toMatchObject({
      status: "fail",
      recall: 0,
      blockers: ["trigger recall 0.00 is below min_recall 0.50"],
    });
  });

  it("reports an empty ratio as null without thresholds, and warns only on a measured shortfall", () => {
    expect(assessTriggerGate(undefined, "complete", noPositives)).toEqual({
      status: "advisory",
      min_recall: null,
      min_precision: null,
      recall: null,
      precision: null,
      blockers: [],
      warnings: [],
    });
    const gate = assessTriggerGate(undefined, "complete", missedEverything);
    expect(gate).toMatchObject({ status: "advisory", recall: 0, precision: null });
    expect(gate.warnings).toEqual([
      "trigger recall 0.00 / precision not measured is advisory: the spec declares no trigger_thresholds, so trigger metrics do not change the rollout decision",
    ]);
  });
});

describe("buildLaunchReport with a trigger gate", () => {
  it("blocks an otherwise-shipping report on a trigger blocker", () => {
    const gate = assessTriggerGate({ min_recall: 0.5 }, "complete", missedEverything);
    const report = buildLaunchReport("s", allPass, [], [], false, { triggerGate: gate });
    expect(report.decision).toBe("block");
    expect(report.blockers).toContain("trigger recall 0.00 is below min_recall 0.50");
    expect(report.reasoning).toMatch(/^Release blocked: trigger recall 0\.00/);
  });

  it("keeps the decision on advisory warnings", () => {
    const gate = assessTriggerGate(undefined, "complete", missedEverything);
    const report = buildLaunchReport("s", allPass, [], [], false, { triggerGate: gate });
    expect(report.decision).toBe("ship");
    expect(report.warnings.at(-1)).toMatch(/is advisory/);
  });
});
