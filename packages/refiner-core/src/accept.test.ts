import { describe, it, expect } from "vitest";
import {
  accept,
  isSignificantImprovement,
  isSignificantRegression,
  SATURATION_CEILING,
} from "./accept.js";
import type { ScoreRecord, ScoreDimension } from "./types.js";
import { DEFAULT_ALPHA } from "./types.js";

const EVAL = "e".repeat(64);
const SKILL_V1 = "1".repeat(64);
const SKILL_V2 = "2".repeat(64);

/** Deterministic dimension (variance 0): exact comparison. */
function det(value: number): ScoreDimension {
  return { value, variance: 0, n: 1 };
}

/** Noisy dimension with explicit variance + sample count. */
function dim(value: number, variance: number, n: number): ScoreDimension {
  return { value, variance, n };
}

function record(skill: string, dims: Record<string, ScoreDimension>, evalSet = EVAL): ScoreRecord {
  return {
    skill,
    evalSet,
    behavioral: dims.behavioral,
    dimensions: dims,
  };
}

describe("accept — DR-028 P0-RATIFY-1 predicate", () => {
  it("ACCEPTS: strict behavioral gain, all other dims non-regressing (deterministic)", () => {
    const v1 = record(SKILL_V1, { behavioral: det(0.7), readability: det(0.9) });
    const v2 = record(SKILL_V2, { behavioral: det(0.8), readability: det(0.9) });
    expect(accept(v1, v2)).toEqual({ accepted: true });
  });

  it("ACCEPTS: behavioral gain AND another dim also improves", () => {
    const v1 = record(SKILL_V1, { behavioral: det(0.7), readability: det(0.8) });
    const v2 = record(SKILL_V2, { behavioral: det(0.8), readability: det(0.95) });
    expect(accept(v1, v2)).toEqual({ accepted: true });
  });

  it("REJECTS no-behavioral-improvement: behavioral unchanged, others improve", () => {
    const v1 = record(SKILL_V1, { behavioral: det(0.7), readability: det(0.8) });
    const v2 = record(SKILL_V2, { behavioral: det(0.7), readability: det(0.95) });
    expect(accept(v1, v2)).toEqual({
      accepted: false,
      reason: "no-behavioral-improvement",
    });
  });

  it("REJECTS no-behavioral-improvement: behavioral REGRESSES", () => {
    const v1 = record(SKILL_V1, { behavioral: det(0.8), readability: det(0.8) });
    const v2 = record(SKILL_V2, { behavioral: det(0.7), readability: det(0.9) });
    // behavioral did not improve; readability improved (no regression) → gate
    // failed on behavioral alone.
    expect(accept(v1, v2)).toEqual({
      accepted: false,
      reason: "no-behavioral-improvement",
    });
  });

  it("REJECTS pareto-incomparable: behavioral up BUT another dim regresses (the tie-break)", () => {
    const v1 = record(SKILL_V1, { behavioral: det(0.7), readability: det(0.9) });
    const v2 = record(SKILL_V2, { behavioral: det(0.85), readability: det(0.6) });
    expect(accept(v1, v2)).toEqual({
      accepted: false,
      reason: "pareto-incomparable",
    });
  });

  it("REJECTS regressed-named-dimension: behavioral flat AND another dim regresses", () => {
    const v1 = record(SKILL_V1, { behavioral: det(0.7), readability: det(0.9) });
    const v2 = record(SKILL_V2, { behavioral: det(0.7), readability: det(0.6) });
    expect(accept(v1, v2)).toEqual({
      accepted: false,
      reason: "regressed-named-dimension",
    });
  });

  it("REJECTS incomparable-records: different eval sets", () => {
    const v1 = record(SKILL_V1, { behavioral: det(0.7) }, EVAL);
    const v2 = record(SKILL_V2, { behavioral: det(0.9) }, "f".repeat(64));
    expect(accept(v1, v2)).toEqual({
      accepted: false,
      reason: "incomparable-records",
    });
  });

  it("REJECTS regressed-named-dimension: candidate DROPPED a dimension the baseline measured", () => {
    const v1 = record(SKILL_V1, { behavioral: det(0.7), readability: det(0.9) });
    // candidate only carries behavioral — readability guarantee dropped.
    const v2 = record(SKILL_V2, { behavioral: det(0.8) });
    expect(accept(v1, v2)).toEqual({
      accepted: false,
      reason: "pareto-incomparable",
    });
  });

  it("TIE: identical scores → no behavioral improvement (reject)", () => {
    const v1 = record(SKILL_V1, { behavioral: det(0.7), readability: det(0.8) });
    const v2 = record(SKILL_V2, { behavioral: det(0.7), readability: det(0.8) });
    expect(accept(v1, v2)).toEqual({
      accepted: false,
      reason: "no-behavioral-improvement",
    });
  });

  describe("statistical significance at α=0.05", () => {
    it("REJECTS a behavioral gain too small to be significant given the noise", () => {
      // +0.01 with large variance / few samples → not significant.
      const v1 = record(SKILL_V1, { behavioral: dim(0.7, 0.25, 10) });
      const v2 = record(SKILL_V2, { behavioral: dim(0.71, 0.25, 10) });
      expect(accept(v1, v2)).toEqual({
        accepted: false,
        reason: "no-behavioral-improvement",
      });
    });

    it("ACCEPTS a behavioral gain large enough to be significant", () => {
      // +0.30 with modest variance + many samples → clearly significant.
      const v1 = record(SKILL_V1, { behavioral: dim(0.5, 0.04, 100) });
      const v2 = record(SKILL_V2, { behavioral: dim(0.8, 0.04, 100) });
      expect(accept(v1, v2)).toEqual({ accepted: true });
    });

    it("does NOT count an insignificant dip on a named dim as a regression", () => {
      // behavioral significantly up; readability dips by a hair within noise.
      const v1 = record(SKILL_V1, {
        behavioral: dim(0.5, 0.04, 100),
        readability: dim(0.9, 0.25, 50),
      });
      const v2 = record(SKILL_V2, {
        behavioral: dim(0.8, 0.04, 100),
        readability: dim(0.89, 0.25, 50),
      });
      expect(accept(v1, v2)).toEqual({ accepted: true });
    });

    it("DOES count a significant drop on a named dim as a regression (incomparable)", () => {
      const v1 = record(SKILL_V1, {
        behavioral: dim(0.5, 0.04, 100),
        readability: dim(0.9, 0.01, 100),
      });
      const v2 = record(SKILL_V2, {
        behavioral: dim(0.8, 0.04, 100),
        readability: dim(0.6, 0.01, 100),
      });
      expect(accept(v1, v2)).toEqual({
        accepted: false,
        reason: "pareto-incomparable",
      });
    });
  });

  it("respects a custom alpha (stricter alpha can flip an acceptance to a rejection)", () => {
    // SE = sqrt(0.04/30 + 0.04/30) ≈ 0.0516. delta = 0.10 → z ≈ 1.94:
    //   significant at α=0.05 (z* 1.645) but NOT at α=0.001 (z* ≈ 3.09).
    const v1 = record(SKILL_V1, { behavioral: dim(0.5, 0.04, 30) });
    const v2 = record(SKILL_V2, { behavioral: dim(0.6, 0.04, 30) });
    const lenient = accept(v1, v2, DEFAULT_ALPHA);
    const strict = accept(v1, v2, 0.001);
    expect(lenient.accepted).toBe(true);
    expect(strict.accepted).toBe(false);
  });
});

describe("isSignificantImprovement / isSignificantRegression", () => {
  it("deterministic dims reduce to exact comparison", () => {
    expect(isSignificantImprovement(det(0.8), det(0.7))).toBe(true);
    expect(isSignificantImprovement(det(0.7), det(0.7))).toBe(false);
    expect(isSignificantRegression(det(0.6), det(0.7))).toBe(true);
    expect(isSignificantRegression(det(0.7), det(0.7))).toBe(false);
  });

  it("a non-positive delta is never an improvement; a non-negative delta is never a regression", () => {
    expect(isSignificantImprovement(dim(0.7, 0.1, 10), dim(0.7, 0.1, 10))).toBe(false);
    expect(isSignificantRegression(dim(0.7, 0.1, 10), dim(0.7, 0.1, 10))).toBe(false);
  });
});

describe("accept — saturated-baseline (000-docs/043, htjt.27)", () => {
  it("names a saturated baseline instead of a generic no-improvement", () => {
    const base = record(SKILL_V1, { behavioral: det(1) });
    const cand = record(SKILL_V2, { behavioral: det(1) });
    expect(accept(base, cand)).toEqual({ accepted: false, reason: "saturated-baseline" });
  });

  it("applies at the 0.95 ceiling when the gain is not significant", () => {
    const base = record(SKILL_V1, { behavioral: dim(0.96, 0.04, 10) });
    const cand = record(SKILL_V2, { behavioral: dim(0.97, 0.03, 10) });
    expect(accept(base, cand)).toEqual({ accepted: false, reason: "saturated-baseline" });
    expect(SATURATION_CEILING).toBe(0.95);
  });

  it("keeps no-behavioral-improvement below the ceiling", () => {
    const base = record(SKILL_V1, { behavioral: det(0.5) });
    const cand = record(SKILL_V2, { behavioral: det(0.5) });
    expect(accept(base, cand)).toEqual({ accepted: false, reason: "no-behavioral-improvement" });
  });

  it("lets a named regression win over saturation", () => {
    const base = record(SKILL_V1, { behavioral: det(1), latency: det(0.9) });
    const cand = record(SKILL_V2, { behavioral: det(1), latency: det(0.5) });
    expect(accept(base, cand)).toEqual({ accepted: false, reason: "regressed-named-dimension" });
  });

  it("never treats a non-proportion behavioral scale as saturated", () => {
    const base = record(SKILL_V1, { behavioral: det(5) });
    const cand = record(SKILL_V2, { behavioral: det(5) });
    expect(accept(base, cand)).toEqual({ accepted: false, reason: "no-behavioral-improvement" });
  });
});

/** Pass proportion of `passed` out of `n` trials, as the scorer emits it. */
function rate(passed: number, n: number): ScoreDimension {
  const p = passed / n;
  return { value: p, variance: p * (1 - p), n, binomial: true };
}

describe("isSignificantImprovement — binomial pass rates (Fisher's exact test)", () => {
  it("does not treat zero sample variance at the boundary as certainty", () => {
    // p(1-p) is 0 for both arms, so the z-test path would call any gain significant.
    expect(isSignificantImprovement(rate(1, 1), rate(0, 1))).toBe(false); // p = 0.5
    expect(isSignificantImprovement(rate(2, 2), rate(0, 1))).toBe(false); // p = 1/3
    expect(isSignificantImprovement(rate(10, 10), rate(9, 10))).toBe(false); // p = 0.5
  });

  it("accepts a boundary gain once the samples support it", () => {
    expect(isSignificantImprovement(rate(3, 3), rate(0, 3))).toBe(true); // p = 0.05 exactly
    expect(isSignificantImprovement(rate(4, 4), rate(0, 4))).toBe(true); // p ≈ 0.014
    expect(isSignificantImprovement(rate(10, 10), rate(0, 10))).toBe(true);
    expect(isSignificantImprovement(rate(20, 20), rate(15, 20))).toBe(true); // p ≈ 0.024
  });

  it("matches the exact test away from the boundary", () => {
    expect(isSignificantImprovement(rate(18, 20), rate(10, 20))).toBe(true); // p ≈ 0.007
    expect(isSignificantImprovement(rate(11, 20), rate(10, 20))).toBe(false); // p = 0.5
    expect(isSignificantImprovement(rate(10, 10), rate(6, 10))).toBe(true); // p ≈ 0.043
    expect(isSignificantImprovement(rate(10, 10), rate(6, 10), 0.01)).toBe(false);
  });

  it("stays finite for large samples", () => {
    expect(isSignificantImprovement(rate(1200, 2000), rate(1100, 2000))).toBe(true);
    expect(isSignificantImprovement(rate(1010, 2000), rate(1000, 2000))).toBe(false);
  });

  it("never counts a pass rate compared with another kind of dimension as an improvement", () => {
    expect(isSignificantImprovement(rate(10, 10), det(0))).toBe(false);
    expect(isSignificantImprovement(det(1), rate(0, 10))).toBe(false);
  });

  it("refuses a binomial value that is not a whole count over n", () => {
    const malformed: ScoreDimension = { value: 0.55, variance: 0.2475, n: 10, binomial: true };
    expect(() => isSignificantImprovement(malformed, rate(0, 10))).toThrow(RangeError);
    const fractionalN: ScoreDimension = { value: 1, variance: 0, n: 2.5, binomial: true };
    expect(() => isSignificantImprovement(fractionalN, rate(0, 10))).toThrow(RangeError);
    const outOfRange: ScoreDimension = { value: 1.5, variance: 0, n: 2, binomial: true };
    expect(() => isSignificantImprovement(outOfRange, rate(0, 10))).toThrow(RangeError);
  });

  it("never finds an improvement on an empty sample", () => {
    const empty: ScoreDimension = { value: 1, variance: 0, n: 0, binomial: true };
    expect(isSignificantImprovement(empty, rate(0, 10))).toBe(false);
  });

  it("rejects a 1/1 over 0/1 behavioral gain through accept()", () => {
    const v1 = record(SKILL_V1, { behavioral: rate(0, 1) });
    const v2 = record(SKILL_V2, { behavioral: rate(1, 1) });
    expect(accept(v1, v2)).toEqual({ accepted: false, reason: "no-behavioral-improvement" });
  });

  it("keeps the fail-closed regression test at the boundary", () => {
    // Regression still uses the z-test, so any drop from 1/1 to 0/1 regresses.
    expect(isSignificantRegression(rate(0, 1), rate(1, 1))).toBe(true);
  });
});
