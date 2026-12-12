import { describe, it, expect } from "vitest";
import { parsePolicy, RolloutPolicySchema, type RolloutPolicy } from "./policy.js";

describe("parsePolicy", () => {
  it("accepts a minimal policy and applies fail-closed defaults", () => {
    const policy = parsePolicy({ required_gates: ["audit-harness:ci:escape-scan"] });
    expect(policy.required_gates).toEqual(["audit-harness:ci:escape-scan"]);
    expect(policy.forbid_decisions).toEqual(["fail", "error"]);
    expect(policy.descriptive_metadata_gates).toEqual([]);
    expect(policy.advisory_blocks).toBe(false);
    expect(policy.allow_unknown_gates).toBe(true);
    expect(policy.forbid_providers).toEqual(["stub"]);
    expect(policy.require_ground_truth).toBe(true);
    expect(policy.require_evaluated_dimensions).toBe(false);
  });

  it("preserves existing fully annotated policy literals", () => {
    const legacy: RolloutPolicy = {
      required_gates: [],
      forbid_decisions: ["fail", "error"],
      advisory_blocks: false,
      allow_unknown_gates: true,
      forbid_providers: ["stub"],
      require_ground_truth: true,
    };
    expect(parsePolicy(legacy).descriptive_metadata_gates).toEqual([]);
  });

  it("accepts only exact kernel subject names for descriptive metadata", () => {
    const input = { required_gates: ["audit:ci:*"] };
    const gate = "audit:ci:scan.v2";
    expect(
      parsePolicy({ ...input, descriptive_metadata_gates: [gate] }).descriptive_metadata_gates,
    ).toEqual([gate]);
    for (const invalid of ["audit:ci:*", "audit:ci:", "audit:bad:scan", " audit:ci:scan", "", 3]) {
      expect(() => parsePolicy({ ...input, descriptive_metadata_gates: [invalid] })).toThrow();
    }
  });

  it("accepts the stub-discipline knobs", () => {
    const policy = parsePolicy({
      required_gates: ["a:ci:b"],
      forbid_providers: ["stub", "replay"],
      require_ground_truth: false,
    });
    expect(policy.forbid_providers).toEqual(["stub", "replay"]);
    expect(policy.require_ground_truth).toBe(false);
    expect(() => parsePolicy({ required_gates: ["a:ci:b"], forbid_providers: [""] })).toThrow();
    expect(() => parsePolicy({ required_gates: ["a:ci:b"], require_ground_truth: "no" })).toThrow();
  });

  it("accepts explicit knobs", () => {
    const policy = parsePolicy({
      required_gates: ["a:ci:b"],
      forbid_decisions: ["error"],
      advisory_blocks: true,
      allow_unknown_gates: false,
    });
    expect(policy.forbid_decisions).toEqual(["error"]);
    expect(policy.advisory_blocks).toBe(true);
    expect(policy.allow_unknown_gates).toBe(false);
  });

  it("rejects garbage: non-object", () => {
    expect(() => parsePolicy("nope")).toThrow();
    expect(() => parsePolicy(null)).toThrow();
    expect(() => parsePolicy(42)).toThrow();
  });

  it("rejects garbage: missing required_gates", () => {
    expect(() => parsePolicy({})).toThrow();
  });

  it("rejects garbage: wrong field types", () => {
    expect(() => parsePolicy({ required_gates: "a:ci:b" })).toThrow();
    expect(() => parsePolicy({ required_gates: [""] })).toThrow();
    expect(() => parsePolicy({ required_gates: ["a:ci:b"], forbid_decisions: ["pass"] })).toThrow();
    expect(() => parsePolicy({ required_gates: ["a:ci:b"], advisory_blocks: "yes" })).toThrow();
  });

  it("rejects unknown keys (strict schema)", () => {
    expect(() => parsePolicy({ required_gates: ["a:ci:b"], surprise: true })).toThrow();
  });

  it("RolloutPolicySchema is exported and parses the same input", () => {
    const check = RolloutPolicySchema.safeParse({ required_gates: ["a:ci:b"] });
    expect(check.success).toBe(true);
  });
});

describe("require_evaluated_dimensions", () => {
  it("accepts an explicit boolean and rejects other types", () => {
    expect(
      parsePolicy({ required_gates: ["a:ci:b"], require_evaluated_dimensions: true })
        .require_evaluated_dimensions,
    ).toBe(true);
    expect(() =>
      parsePolicy({ required_gates: ["a:ci:b"], require_evaluated_dimensions: "yes" }),
    ).toThrow();
  });

  it("stays optional in typed RolloutPolicy literals", () => {
    const literal: RolloutPolicy = {
      required_gates: ["a:ci:b"],
      forbid_decisions: ["fail", "error"],
      advisory_blocks: false,
      allow_unknown_gates: true,
      forbid_providers: ["stub"],
      require_ground_truth: true,
    };
    expect(parsePolicy(literal).require_evaluated_dimensions).toBe(false);
  });
});
