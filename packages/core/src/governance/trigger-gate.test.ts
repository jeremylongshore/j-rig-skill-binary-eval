import { describe, expect, it } from "vitest";
import { assessTriggerGate } from "./trigger-gate.js";
import { buildLaunchReport } from "./scoring.js";
import type { TriggerMetrics } from "../trigger/types.js";
import type { ScoreCard } from "./types.js";

// Trigger recall 0 used to leave the decision at "ship" with no mention of the
// trigger layer (bd_000-projects-g0ziy.8.3). A declared threshold now blocks; an
// undeclared one is reported as advisory.
const metrics = (recall: number, precision = 1): TriggerMetrics => ({
  total_cases: 3,
  true_positives: 0,
  true_negatives: 1,
  false_positives: 0,
  false_negatives: 2,
  sibling_confusions: 0,
  errors: 0,
  precision,
  recall,
  false_positive_rate: 0,
  false_negative_rate: 1,
});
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
      metrics(0, 0.5),
    );
    expect(gate).toMatchObject({ status: "fail", recall: 0, precision: 0.5 });
    expect(gate.blockers).toEqual([
      "trigger recall 0.00 is below min_recall 0.80",
      "trigger precision 0.50 is below min_precision 0.90",
    ]);
  });

  it("passes at or above the thresholds", () => {
    expect(assessTriggerGate({ min_recall: 1 }, "complete", metrics(1))).toMatchObject({
      status: "pass",
      blockers: [],
      warnings: [],
    });
  });

  it("is advisory without thresholds and says so only when routing was imperfect", () => {
    const imperfect = assessTriggerGate(undefined, "complete", metrics(0));
    expect(imperfect).toMatchObject({ status: "advisory", blockers: [] });
    expect(imperfect.warnings[0]).toMatch(/is advisory: the spec declares no trigger_thresholds/);
    expect(assessTriggerGate(undefined, "complete", metrics(1)).warnings).toEqual([]);
    expect(assessTriggerGate(undefined, "skipped", null).recall).toBeNull();
  });

  it("does not enforce declared thresholds on an unmeasured trigger layer, and warns", () => {
    const gate = assessTriggerGate({ min_recall: 0.5 }, "not_applicable", metrics(0));
    expect(gate).toMatchObject({ status: "not_measured", blockers: [], recall: null });
    expect(gate.warnings[0]).toMatch(/trigger layer was not applicable; not enforced/);
  });
});

describe("buildLaunchReport with a trigger gate", () => {
  it("blocks an otherwise-shipping report on a trigger blocker", () => {
    const gate = assessTriggerGate({ min_recall: 0.5 }, "complete", metrics(0));
    const report = buildLaunchReport("s", allPass, [], [], false, { triggerGate: gate });
    expect(report.decision).toBe("block");
    expect(report.blockers).toContain("trigger recall 0.00 is below min_recall 0.50");
    expect(report.reasoning).toMatch(/^Release blocked: trigger recall 0\.00/);
  });

  it("keeps the decision on advisory warnings", () => {
    const gate = assessTriggerGate(undefined, "complete", metrics(0));
    const report = buildLaunchReport("s", allPass, [], [], false, { triggerGate: gate });
    expect(report.decision).toBe("ship");
    expect(report.warnings.at(-1)).toMatch(/is advisory/);
  });
});
