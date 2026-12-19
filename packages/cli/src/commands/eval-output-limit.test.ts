import { describe, expect, it } from "vitest";
import type { ObservedOutcome } from "@j-rig/core";
import { findOutputTokenLimits, withOutputTokenLimits } from "./eval-output-limit.js";

function outcome(id: string, limit?: number): ObservedOutcome {
  return {
    test_case_id: id,
    prompt: "p",
    output: {
      text: "partial",
      artifacts: [],
      tool_calls: 0,
      ...(limit === undefined
        ? {}
        : { output_token_limit: { max_output_tokens: limit, provider_stop_reason: "max_tokens" } }),
    },
    meta: { started_at: "t", completed_at: "t", duration_ms: 0, timed_out: false },
    status: "completed",
  };
}

describe("findOutputTokenLimits", () => {
  it("returns null when no execution was truncated", () => {
    expect(findOutputTokenLimits([outcome("a"), outcome("b")])).toBeNull();
    expect(findOutputTokenLimits([])).toBeNull();
  });

  it("names every truncated skill and baseline case in one warning", () => {
    const finding = findOutputTokenLimits(
      [outcome("a", 8192), outcome("b"), outcome("c", 8192)],
      [outcome("a", 8192), outcome("b")],
    );
    expect(finding).not.toBeNull();
    expect(finding!.cases).toEqual([
      {
        test_case_id: "a",
        pass: "skill",
        max_output_tokens: 8192,
        provider_stop_reason: "max_tokens",
      },
      {
        test_case_id: "c",
        pass: "skill",
        max_output_tokens: 8192,
        provider_stop_reason: "max_tokens",
      },
      {
        test_case_id: "a",
        pass: "baseline",
        max_output_tokens: 8192,
        provider_stop_reason: "max_tokens",
      },
    ]);
    expect(finding!.warning).toBe(
      "output_token_limit: 3 of 5 functional execution(s) stopped at the 8192-token output " +
        "limit and were judged on truncated output [a, c, a (baseline)]; raise " +
        "JRIG_MAX_OUTPUT_TOKENS to grade complete output",
    );
  });

  it("lists distinct limits in ascending order", () => {
    const finding = findOutputTokenLimits([outcome("a", 8192), outcome("b", 1024)]);
    expect(finding!.warning).toContain("1024/8192-token output limit");
  });
});

describe("withOutputTokenLimits", () => {
  it("returns the same result and leaves warnings alone when nothing was truncated", () => {
    const result = { model: "haiku" };
    const report = { warnings: ["existing"] };
    expect(withOutputTokenLimits(result, report, [outcome("a")])).toBe(result);
    expect(report.warnings).toEqual(["existing"]);
  });

  it("appends the warning and lists the cases on a copy of the result", () => {
    const result = { model: "haiku" };
    const report = { warnings: ["existing"] };
    const out = withOutputTokenLimits(result, report, [outcome("a", 8192)], [outcome("b")]);
    expect(out).toEqual({
      model: "haiku",
      output_token_limits: [
        {
          test_case_id: "a",
          pass: "skill",
          max_output_tokens: 8192,
          provider_stop_reason: "max_tokens",
        },
      ],
    });
    expect(result).toEqual({ model: "haiku" });
    expect(report.warnings).toHaveLength(2);
    expect(report.warnings[1]).toMatch(/^output_token_limit: 1 of 2 functional execution/);
  });
});
