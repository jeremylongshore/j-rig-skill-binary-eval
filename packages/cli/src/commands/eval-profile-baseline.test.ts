import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { EvidenceStatementSchema } from "@j-rig/core";
import { readProfiledStatement } from "./eval-profile-baseline.js";

// The reviewed roster baseline is real evidence from an earlier run: exactly
// the kind of row `--regression-baseline` reads but did not just produce.
const BASELINE = resolve(import.meta.dirname, "../../../../eval-roster/baselines/audit-tests.json");
const FUTURE_FIELD = "added_by_a_later_kernel_minor";

function baseline(): { predicate: Record<string, unknown> }[] {
  return JSON.parse(readFileSync(BASELINE, "utf8"));
}

function withPredicate(extra: Record<string, unknown>) {
  const rows = baseline();
  rows[0]!.predicate = { ...rows[0]!.predicate, ...extra };
  return rows;
}

describe("readProfiledStatement (--regression-baseline reader)", () => {
  it("reads the committed reviewed baseline on the pinned kernel", () => {
    const prior = readProfiledStatement(baseline());
    expect(prior.provider).toBe("minimax");
    expect(prior.specSha256).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(prior.criteria.length).toBeGreaterThan(0);
  });

  it("accepts a baseline with one unknown top-level predicate field and ignores it", () => {
    const rows = withPredicate({ [FUTURE_FIELD]: { anything: true } });
    expect(readProfiledStatement(rows)).toEqual(readProfiledStatement(baseline()));
    // The same row is not something J-Rig may write.
    expect(EvidenceStatementSchema.safeParse(rows[0]).success).toBe(false);
    expect(EvidenceStatementSchema.safeParse(baseline()[0]).success).toBe(true);
  });

  it("still rejects a baseline that violates a known field", () => {
    expect(() =>
      readProfiledStatement(withPredicate({ [FUTURE_FIELD]: 1, commit_sha: "not-a-sha" })),
    ).toThrow(/commit_sha/);
    expect(() => readProfiledStatement(withPredicate({ gate_decision: "shipped" }))).toThrow(
      /gate_decision/,
    );
  });

  it("refuses a baseline whose closed member holds an unknown value as not valid", () => {
    expect(() => readProfiledStatement(withPredicate({ gate_decision: "quarantined" }))).toThrow(
      /--regression-baseline Statement is not valid: predicate\.gate_decision: "quarantined" is not a value this reader knows/,
    );
  });

  it("refuses a statement of another predicate type without interpreting it", () => {
    const rows = baseline() as unknown as Record<string, unknown>[];
    rows[0] = { ...rows[0], predicateType: "https://example.org/other/v1" };
    expect(() => readProfiledStatement(rows)).toThrow(
      "--regression-baseline Statement is other predicate: statement of another predicate type " +
        "'https://example.org/other/v1' (kept, not interpreted)",
    );
  });

  it("still rejects an unknown key on the in-toto envelope", () => {
    const rows = baseline() as unknown as Record<string, unknown>[];
    rows[0] = { ...rows[0], signed_by: "someone" };
    expect(() => readProfiledStatement(rows)).toThrow(/signed_by/);
  });

  it("still requires exactly one Statement", () => {
    expect(() => readProfiledStatement([])).toThrow(/one reviewed profiled rollout Statement/);
    expect(() => readProfiledStatement([...baseline(), ...baseline()])).toThrow(
      /one reviewed profiled rollout Statement/,
    );
  });
});
