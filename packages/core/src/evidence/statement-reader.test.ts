import { describe, it, expect } from "vitest";
import {
  composeStatement,
  describeStatementRead,
  readStatementRow,
  readStatementRows,
} from "./index.js";

const SHA = "abc1234567890abcdef1234567890abcdef1234567890abcdef1234567890abc";

const goodRow = composeStatement({
  gateId: "j-rig:server:MM-1",
  gateDecision: "pass",
  gateName: "mm-1-async-race",
  gateVersion: "2.0.0",
  gateReasons: ["all criteria met"],
  coverage: { dimensionsEvaluated: ["async-race"], dimensionsSkipped: [] },
  policyRef: `sha256:${SHA}:vitest.config.ts`,
  policyHash: `sha256:${SHA}`,
  inputHash: `sha256:${SHA}`,
  runner: "j-rig@2.0.0",
  commitSha: "abc1234",
});

function withPredicate(extra: Record<string, unknown>) {
  return { ...goodRow, predicate: { ...goodRow.predicate, ...extra } };
}

describe("readStatementRows (Core RFC 017 § 8 per-row reader)", () => {
  it("classifies every row on its own and keeps the input order", () => {
    const rows = [
      goodRow,
      withPredicate({ replay_fidelity_level: "RF-9" }),
      { ...goodRow, predicateType: "https://slsa.dev/provenance/v1", predicate: {} },
      { junk: 1 },
      withPredicate({ commit_sha: "not-a-sha" }),
    ];
    const read = readStatementRows(rows);
    expect(read.map((r) => [r.index, r.status, r.predicate_type])).toEqual([
      [0, "valid", goodRow.predicateType],
      [1, "not_valid", goodRow.predicateType],
      [2, "other_predicate", "https://slsa.dev/provenance/v1"],
      [3, "malformed", undefined],
      [4, "malformed", goodRow.predicateType],
    ]);
    expect(read[0]).toEqual({
      index: 0,
      status: "valid",
      predicate_type: goodRow.predicateType,
      statement: goodRow,
      findings: [],
    });
    expect(read.slice(1).every((r) => r.statement === undefined)).toBe(true);
    expect(read[1]?.findings).toEqual([
      {
        rule: "UNKNOWN_VALUE",
        path: ["predicate", "replay_fidelity_level"],
        message: '"RF-9" is not a value this reader knows. The row is kept and is not valid.',
      },
    ]);
    expect(read[4]?.findings.every((f) => f.rule === "MALFORMED")).toBe(true);
  });

  it("drops an unknown predicate key from a valid row without touching the input", () => {
    const input = withPredicate({ added_by_a_later_kernel_minor: true });
    const read = readStatementRow(input);
    expect(read.status).toBe("valid");
    expect(read.statement).toEqual(goodRow);
    expect(input.predicate).toHaveProperty("added_by_a_later_kernel_minor", true);
  });

  it("still enforces the subject/predicate binding on a valid-looking row", () => {
    const read = readStatementRow({
      ...goodRow,
      subject: [{ name: "j-rig:server:other", digest: goodRow.subject[0]!.digest }],
    });
    expect(read.status).toBe("malformed");
  });

  it("describes a read for messages", () => {
    expect(describeStatementRead(readStatementRow(withPredicate({ gate_decision: "held" })))).toBe(
      'predicate.gate_decision: "held" is not a value this reader knows. The row is kept and is not valid.',
    );
    expect(
      describeStatementRead(
        readStatementRow({ ...goodRow, predicateType: "https://example.org/x", predicate: 1 }),
      ),
    ).toBe("statement of another predicate type 'https://example.org/x' (kept, not interpreted)");
    expect(describeStatementRead(readStatementRow("nope"))).toBe(
      "<root>: Invalid input: expected object, received string",
    );
  });
});
