import { describe, it, expect } from "vitest";
import {
  EvidenceStatementSchema,
  PREDICATE_URI,
  STATEMENT_TYPE,
  type GateResult,
} from "@j-rig/core";
import { decide, decideAuthenticated, parseBundle } from "./index.js";
import type { RolloutPolicyInput } from "./policy.js";

const SHA = "abc1234567890abcdef1234567890abcdef1234567890abcdef1234567890abc";

interface StatementOptions {
  gateId?: string;
  decision?: GateResult;
  metadata?: Record<string, unknown>;
}

/** Build a schema-valid gate-result/v1 in-toto Statement (I1 + I2 satisfied). */
function makeStatement(opts: StatementOptions = {}): Record<string, unknown> {
  const gateId = opts.gateId ?? "audit-harness:ci:escape-scan";
  const decision = opts.decision ?? "pass";
  return {
    _type: STATEMENT_TYPE,
    subject: [{ name: gateId, digest: { sha256: SHA } }],
    predicateType: PREDICATE_URI,
    predicate: {
      gate_id: gateId,
      gate_name: "escape-scan",
      gate_version: "2.0.0",
      gate_decision: decision,
      ...(decision === "advisory" ? { advisory_severity: "warn" } : {}),
      gate_reasons: ["fixture"],
      coverage: { dimensions_evaluated: ["lines"], dimensions_skipped: [] },
      policy_ref: `sha256:${SHA}:vitest.config.ts`,
      policy_hash: `sha256:${SHA}`,
      input_hash: `sha256:${SHA}`,
      evaluated_at: "2026-05-12T03:24:04Z",
      runner: "audit-harness@0.3.0",
      commit_sha: "abc1234",
      ...(opts.metadata ? { metadata: opts.metadata } : {}),
    },
  };
}

const BASE_POLICY: RolloutPolicyInput = {
  required_gates: ["audit-harness:ci:escape-scan"],
};

describe("decide — happy path", () => {
  it("allows when every required gate is present and passing", () => {
    const result = decide([makeStatement()], BASE_POLICY);
    expect(result.decision).toBe("allow");
    expect(result.reasons).toEqual([]);
    expect(result.evaluated.required_gates).toEqual([
      {
        pattern: "audit-harness:ci:escape-scan",
        status: "pass",
        matched_gate_ids: ["audit-harness:ci:escape-scan"],
      },
    ]);
    expect(result.evaluated.rows).toHaveLength(1);
    expect(result.evaluated.rows[0]).toMatchObject({
      index: 0,
      gate_id: "audit-harness:ci:escape-scan",
      gate_decision: "pass",
      valid: true,
      blocking: false,
    });
  });

  it("supports * wildcards in required-gate patterns", () => {
    const result = decide(
      [
        makeStatement({ gateId: "audit-harness:ci:escape-scan" }),
        makeStatement({ gateId: "audit-harness:ci:crap-score" }),
      ],
      { required_gates: ["audit-harness:ci:*"] },
    );
    expect(result.decision).toBe("allow");
    expect(result.evaluated.required_gates[0]?.matched_gate_ids).toEqual([
      "audit-harness:ci:escape-scan",
      "audit-harness:ci:crap-score",
    ]);
  });
});

describe("decide — fail closed", () => {
  it("blocks when a required gate is missing", () => {
    const result = decide([makeStatement({ gateId: "j-rig:ci:other-gate" })], BASE_POLICY);
    expect(result.decision).toBe("block");
    expect(result.reasons.some((r) => r.includes("required gate") && r.includes("missing"))).toBe(
      true,
    );
    expect(result.evaluated.required_gates[0]?.status).toBe("missing");
  });

  it("blocks when a required gate is present but not passing", () => {
    const result = decide([makeStatement({ decision: "advisory" })], {
      ...BASE_POLICY,
      // advisory does not block on its own here — the required gate must still PASS
      advisory_blocks: false,
    });
    expect(result.decision).toBe("block");
    expect(result.reasons.some((r) => r.includes("present but not passing"))).toBe(true);
    expect(result.evaluated.required_gates[0]?.status).toBe("not-passing");
  });

  it("blocks on a fail row (default forbid_decisions)", () => {
    const result = decide(
      [makeStatement(), makeStatement({ gateId: "j-rig:ci:other-gate", decision: "fail" })],
      BASE_POLICY,
    );
    expect(result.decision).toBe("block");
    expect(
      result.reasons.some((r) => r.includes("forbidden decision 'fail'") && r.includes("index 1")),
    ).toBe(true);
  });

  it("blocks on an error row (default forbid_decisions)", () => {
    const result = decide(
      [makeStatement(), makeStatement({ gateId: "j-rig:ci:other-gate", decision: "error" })],
      BASE_POLICY,
    );
    expect(result.decision).toBe("block");
    expect(result.reasons.some((r) => r.includes("forbidden decision 'error'"))).toBe(true);
  });

  it("blocks a schema-invalid row, citing the row index", () => {
    const bad = { not: "a statement" };
    const result = decide([makeStatement(), bad], BASE_POLICY);
    expect(result.decision).toBe("block");
    expect(result.reasons.some((r) => r.includes("schema-invalid row at index 1"))).toBe(true);
    expect(result.evaluated.rows[1]).toMatchObject({
      index: 1,
      gate_id: null,
      gate_decision: null,
      valid: false,
      blocking: true,
    });
  });

  it("blocks an empty bundle", () => {
    const result = decide([], BASE_POLICY);
    expect(result.decision).toBe("block");
    expect(result.reasons.some((r) => r.includes("empty bundle"))).toBe(true);
  });

  it("blocks a malformed bundle (not array, not container)", () => {
    for (const garbage of [null, undefined, "x", 42, { rows: [] }]) {
      const result = decide(garbage, BASE_POLICY);
      expect(result.decision).toBe("block");
      expect(result.reasons.some((r) => r.includes("malformed bundle"))).toBe(true);
    }
  });

  it("blocks a container with an unknown bundle_format", () => {
    const result = decide({ bundle_format: "tar", rows: [makeStatement()] }, BASE_POLICY);
    expect(result.decision).toBe("block");
    expect(result.reasons.some((r) => r.includes("unknown bundle_format"))).toBe(true);
  });

  it("blocks when the policy itself is garbage (fail closed, no throw)", () => {
    const result = decide([makeStatement()], { nope: true } as unknown as RolloutPolicyInput);
    expect(result.decision).toBe("block");
    expect(result.reasons.some((r) => r.includes("invalid policy"))).toBe(true);
  });
});

describe("decide — advisory handling", () => {
  const advisoryBundle = [
    makeStatement(),
    makeStatement({ gateId: "j-rig:ci:style-hints", decision: "advisory" }),
  ];

  it("allows a non-required advisory row by default", () => {
    const result = decide(advisoryBundle, BASE_POLICY);
    expect(result.decision).toBe("allow");
    expect(result.reasons).toEqual([]);
  });

  it("blocks the same advisory row when advisory_blocks=true", () => {
    const result = decide(advisoryBundle, { ...BASE_POLICY, advisory_blocks: true });
    expect(result.decision).toBe("block");
    expect(
      result.reasons.some((r) => r.includes("advisory decision") && r.includes("advisory_blocks")),
    ).toBe(true);
  });
});

describe("decide — unknown gates", () => {
  it("tolerates unknown gates by default", () => {
    const result = decide(
      [makeStatement(), makeStatement({ gateId: "j-rig:ci:extra-gate" })],
      BASE_POLICY,
    );
    expect(result.decision).toBe("allow");
  });

  it("blocks unknown gates when allow_unknown_gates=false", () => {
    const result = decide([makeStatement(), makeStatement({ gateId: "j-rig:ci:extra-gate" })], {
      ...BASE_POLICY,
      allow_unknown_gates: false,
    });
    expect(result.decision).toBe("block");
    expect(
      result.reasons.some((r) => r.includes("unknown gate") && r.includes("j-rig:ci:extra-gate")),
    ).toBe(true);
  });
});

describe("decide — container vs plain-array parity", () => {
  it("produces identical results for both wire forms", () => {
    const rows = [
      makeStatement(),
      makeStatement({ gateId: "j-rig:ci:other-gate", decision: "fail" }),
    ];
    const plain = decide(rows, BASE_POLICY);
    const container = decide({ bundle_format: "json-array", rows }, BASE_POLICY);
    expect(container).toEqual(plain);
  });

  it("parity holds on the allow path too", () => {
    const rows = [makeStatement()];
    const plain = decide(rows, BASE_POLICY);
    const container = decide({ bundle_format: "json-array", rows }, BASE_POLICY);
    expect(plain.decision).toBe("allow");
    expect(container).toEqual(plain);
  });
});

describe("parseBundle", () => {
  it("classifies the plain-array form", () => {
    const parsed = parseBundle([makeStatement()]);
    expect(parsed.form).toBe("array");
    expect(parsed.formError).toBeNull();
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.statement).not.toBeNull();
  });

  it("classifies the legacy container form", () => {
    const parsed = parseBundle({ bundle_format: "json-array", rows: [makeStatement()] });
    expect(parsed.form).toBe("container");
    expect(parsed.rows).toHaveLength(1);
  });

  it("reports per-row errors with the row index", () => {
    const parsed = parseBundle([makeStatement(), { junk: 1 }]);
    expect(parsed.rows[1]).toMatchObject({ index: 1, statement: null });
    expect(parsed.rows[1]?.error).toBeTruthy();
  });

  it("flags non-array container rows as malformed", () => {
    const parsed = parseBundle({ bundle_format: "json-array", rows: "nope" });
    expect(parsed.form).toBe("malformed");
    expect(parsed.formError).toContain("rows must be an array");
  });
});

describe("decide — stub-provider discipline (STUB-PROVIDERS.md § 3)", () => {
  const JRIG = "j-rig:local:my-skill";
  const policy: RolloutPolicyInput = { required_gates: [JRIG] };

  it("blocks a passing row produced by the stub provider by default", () => {
    const result = decide(
      [makeStatement({ gateId: JRIG, metadata: { provider: "stub", ground_truth: false } })],
      policy,
    );
    expect(result.decision).toBe("block");
    expect(result.reasons).toEqual([
      `forbidden provider 'stub' on gate '${JRIG}' at index 0 (forbid_providers)`,
      `gate '${JRIG}' at index 0 declares ground_truth=false (require_ground_truth=true)`,
    ]);
    expect(result.evaluated.rows[0]?.blocking).toBe(true);
  });

  it("blocks a row that declares ground_truth=false under any provider name", () => {
    const result = decide(
      [makeStatement({ gateId: JRIG, metadata: { provider: "custom", ground_truth: false } })],
      policy,
    );
    expect(result.decision).toBe("block");
    expect(result.reasons).toEqual([
      `gate '${JRIG}' at index 0 declares ground_truth=false (require_ground_truth=true)`,
    ]);
  });

  it("blocks a stub row even when it does not declare ground_truth", () => {
    const result = decide(
      [makeStatement({ gateId: JRIG, metadata: { provider: "stub" } })],
      policy,
    );
    expect(result.decision).toBe("block");
    expect(result.reasons).toHaveLength(1);
  });

  it("allows a real-provider row and a row with no provider metadata", () => {
    const result = decide(
      [
        makeStatement({ gateId: JRIG, metadata: { provider: "minimax", ground_truth: true } }),
        makeStatement(),
      ],
      { required_gates: [JRIG, "audit-harness:ci:escape-scan"] },
    );
    expect(result.decision).toBe("allow");
    expect(result.reasons).toEqual([]);
  });

  it("honours a custom forbid_providers list", () => {
    const result = decide(
      [makeStatement({ gateId: JRIG, metadata: { provider: "replay", ground_truth: true } })],
      { ...policy, forbid_providers: ["replay"] },
    );
    expect(result.decision).toBe("block");
    expect(result.reasons).toEqual([
      `forbidden provider 'replay' on gate '${JRIG}' at index 0 (forbid_providers)`,
    ]);
  });

  it("allows stub rows only when the policy explicitly opts out of both checks", () => {
    const stub = makeStatement({
      gateId: JRIG,
      metadata: { provider: "stub", ground_truth: false },
    });
    expect(decide([stub], { ...policy, forbid_providers: [] }).decision).toBe("block");
    expect(decide([stub], { ...policy, require_ground_truth: false }).decision).toBe("block");
    expect(
      decide([stub], { ...policy, forbid_providers: [], require_ground_truth: false }).decision,
    ).toBe("allow");
  });

  it("does not treat a non-string provider or a non-boolean ground_truth as a marker", () => {
    const result = decide(
      [makeStatement({ gateId: JRIG, metadata: { provider: ["stub"], ground_truth: "false" } })],
      policy,
    );
    expect(result.decision).toBe("allow");
  });
});

describe("exact-gate descriptive metadata", () => {
  const enrolled = "audit:ci:scan";
  const metadata = { provider: "stub", ground_truth: false };
  const row = (gateId: string) => makeStatement({ gateId, metadata });
  const policy = { required_gates: [enrolled], descriptive_metadata_gates: [enrolled] };

  it("blocks enrollment on the raw entrypoint even when a row claims authentication", () => {
    const selfDeclared = makeStatement({
      gateId: enrolled,
      metadata: { ...metadata, authenticated: true, verified: true },
    });
    for (const input of [
      [selfDeclared],
      [makeStatement({ gateId: enrolled })],
      { rows: [selfDeclared], verified: true },
    ]) {
      expect(decide(input, policy)).toMatchObject({
        decision: "block",
        reasons: ["descriptive_metadata_gates requires caller-authenticated evidence"],
      });
    }
    expect(
      decide([makeStatement({ gateId: enrolled })], {
        required_gates: [enrolled],
        descriptive_metadata_gates: [],
      }).decision,
    ).toBe("allow");
  });

  it("skips only the enrolled gate's two metadata checks", () => {
    expect(decideAuthenticated([row(enrolled)], policy).decision).toBe("allow");
    expect(decideAuthenticated([row(enrolled)], { required_gates: [enrolled] }).decision).toBe(
      "block",
    );
    const clean = Array.from({ length: 128 }, (_, i) =>
      makeStatement({ gateId: `audit:ci:scan.${i}` }),
    );
    const mixed = [row(enrolled), ...clean, row("audit:ci:scan.128")];
    const result = decideAuthenticated(mixed, policy);
    expect(result.decision).toBe("block");
    expect(result.reasons).toHaveLength(2);
    expect(result.reasons.every((reason) => reason.includes("audit:ci:scan.128"))).toBe(true);
  });

  it("retains required, forbidden, unknown, advisory and schema checks", () => {
    const clean = makeStatement({ gateId: enrolled });
    expect(
      decideAuthenticated([clean], { ...policy, required_gates: ["other:ci:gate"] }).decision,
    ).toBe("block");
    expect(
      decideAuthenticated([clean, row("audit:ci:extra")], {
        ...policy,
        descriptive_metadata_gates: [enrolled, "audit:ci:extra"],
        allow_unknown_gates: false,
      }).decision,
    ).toBe("block");
    for (const decision of ["fail", "error", "advisory"] as const) {
      const bad = makeStatement({ gateId: enrolled, decision, metadata });
      expect(decideAuthenticated([clean, bad], policy).decision).toBe("block");
      expect(
        decideAuthenticated([bad], { ...policy, required_gates: [], advisory_blocks: true })
          .decision,
      ).toBe("block");
    }
    expect(decideAuthenticated([{ ...clean, subject: [] }], policy).decision).toBe("block");
  });
});

describe("decide — require_evaluated_dimensions (j-rig #507)", () => {
  function nothingEvaluated(gateId = "audit-harness:ci:escape-scan") {
    const row = makeStatement({ gateId }) as { predicate: Record<string, unknown> };
    row.predicate.coverage = { dimensions_evaluated: [], dimensions_skipped: ["lines"] };
    return row;
  }

  it("keeps the existing rule by default: a pass that evaluated nothing still satisfies", () => {
    const result = decide([nothingEvaluated()], BASE_POLICY);
    expect(result.decision).toBe("allow");
  });

  it("blocks a required pass that evaluated nothing when the policy opts in", () => {
    const result = decide([nothingEvaluated()], {
      ...BASE_POLICY,
      require_evaluated_dimensions: true,
    });
    expect(result.decision).toBe("block");
    expect(result.reasons).toEqual([
      "required gate 'audit-harness:ci:escape-scan' passed without evaluating any " +
        "coverage dimension ('audit-harness:ci:escape-scan')",
    ]);
    expect(result.evaluated.required_gates[0]).toMatchObject({ status: "not-passing" });
  });

  it("allows a required pass that evaluated at least one dimension when opted in", () => {
    const result = decide([makeStatement()], {
      ...BASE_POLICY,
      require_evaluated_dimensions: true,
    });
    expect(result.decision).toBe("allow");
  });

  it("names only the matched rows that evaluated nothing under a wildcard requirement", () => {
    const result = decide(
      [makeStatement({ gateId: "audit-harness:ci:a" }), nothingEvaluated("audit-harness:ci:b")],
      { required_gates: ["audit-harness:ci:*"], require_evaluated_dimensions: true },
    );
    expect(result.decision).toBe("block");
    expect(result.reasons).toHaveLength(1);
    expect(result.reasons[0]).toContain("'audit-harness:ci:b'");
    expect(result.reasons[0]).not.toContain("'audit-harness:ci:a'");
  });

  it("does not apply to gates that are not required", () => {
    const result = decide([makeStatement(), nothingEvaluated("other-tool:ci:extra")], {
      ...BASE_POLICY,
      require_evaluated_dimensions: true,
    });
    expect(result.decision).toBe("allow");
  });

  it("applies identically through decideAuthenticated", () => {
    const result = decideAuthenticated([nothingEvaluated()], {
      ...BASE_POLICY,
      require_evaluated_dimensions: true,
    });
    expect(result.decision).toBe("block");
  });
});

// The gate reads rows it did not produce, so it validates with the kernel's
// reader schema (Core 0.13.0, DR-064 rule (a) FORWARD): a predicate field added
// by a later kernel minor is dropped, never a reason to block, and never read.
describe("decide — forward-compatible rows (reader schema)", () => {
  const FUTURE_FIELD = "added_by_a_later_kernel_minor";
  function futureRow(extra: Record<string, unknown> = {}) {
    const row = makeStatement() as { predicate: Record<string, unknown> };
    row.predicate = { ...row.predicate, [FUTURE_FIELD]: { anything: true }, ...extra };
    return row;
  }

  it("accepts a row with one unknown top-level predicate field and drops it", () => {
    const input = futureRow();
    const parsed = parseBundle([input]);
    expect(parsed.rows[0]!.error).toBeNull();
    const statement = parsed.rows[0]!.statement!;
    expect(statement).toEqual(makeStatement());
    expect(Object.keys(statement.predicate)).not.toContain(FUTURE_FIELD);
    // The caller's bundle is not modified.
    expect(Object.keys(input.predicate)).toContain(FUTURE_FIELD);
  });

  it("decides on that row exactly as on the same row without the field", () => {
    for (const run of [decide, decideAuthenticated]) {
      expect(run([futureRow()], BASE_POLICY)).toEqual(run([makeStatement()], BASE_POLICY));
      expect(run([futureRow()], BASE_POLICY).decision).toBe("allow");
      const container = { bundle_format: "json-array", rows: [futureRow()] };
      expect(run(container, BASE_POLICY).decision).toBe("allow");
    }
  });

  it("writer validation still rejects the row the gate accepts", () => {
    const check = EvidenceStatementSchema.safeParse(futureRow());
    expect(check.success).toBe(false);
    if (!check.success)
      expect(check.error.issues.some((i) => i.code === "unrecognized_keys")).toBe(true);
  });

  it("still blocks a known-field violation, with or without an unknown field", () => {
    for (const run of [decide, decideAuthenticated]) {
      for (const extra of [
        { commit_sha: "not-a-sha" },
        { gate_decision: "advisory", advisory_severity: undefined },
        { coverage: { dimensions_evaluated: "lines", dimensions_skipped: [] } },
      ]) {
        const result = run([futureRow(extra)], BASE_POLICY);
        expect(result.decision).toBe("block");
        expect(result.evaluated.rows[0]).toMatchObject({ valid: false, blocking: true });
        expect(result.reasons[0]).toContain("schema-invalid row at index 0");
      }
    }
  });

  it("still blocks a row whose subject does not match its predicate", () => {
    const row = futureRow() as { predicate: Record<string, unknown>; subject: unknown };
    row.subject = [{ name: "audit-harness:ci:other-gate", digest: { sha256: SHA } }];
    expect(decide([row], BASE_POLICY).decision).toBe("block");
  });

  it("keeps the in-toto envelope closed-world: an unknown envelope key blocks", () => {
    const result = decide([{ ...makeStatement(), signed_by: "someone" }], BASE_POLICY);
    expect(result.decision).toBe("block");
    expect(result.reasons[0]).toContain("schema-invalid row at index 0");
  });

  it("drops unknown coverage keys, so require_evaluated_dimensions reads only known ones", () => {
    const policy = { ...BASE_POLICY, require_evaluated_dimensions: true };
    const empty = futureRow({
      coverage: { dimensions_evaluated: [], dimensions_skipped: ["lines"], also_evaluated: ["x"] },
    });
    expect(decide([empty], policy).decision).toBe("block");
    const evaluated = futureRow({
      coverage: { dimensions_evaluated: ["lines"], dimensions_skipped: [], also_evaluated: [] },
    });
    expect(decide([evaluated], policy).decision).toBe("allow");
  });
});

// Core 0.14.0 per-row readers (Core RFC 017 § 8): an unknown value in a closed
// member is never a pass, a row that is not valid is not covered, a not-valid
// row never rejects the bundle, and a statement of another predicate type is
// kept and not interpreted. A malformed row stays fail-closed.
describe("decide — per-row reading (Core RFC 017 § 8)", () => {
  const OTHER_PREDICATE = "https://slsa.dev/provenance/v1";

  function withPredicate(extra: Record<string, unknown>, opts: StatementOptions = {}) {
    const row = makeStatement(opts) as { predicate: Record<string, unknown> };
    row.predicate = { ...row.predicate, ...extra };
    return row;
  }

  function otherPredicateStatement() {
    return { ...makeStatement(), predicateType: OTHER_PREDICATE, predicate: { builder: "x" } };
  }

  const UNKNOWN_VALUES: Record<string, unknown>[] = [
    { gate_decision: "quarantined" },
    { gate_decision: "NOT_APPLICABLE" },
    { gate_decision: "advisory", advisory_severity: "critical" },
    { replay_fidelity_level: "RF-9" },
    { coverage_detail: [{ id: "lines", status: "sampled" }] },
  ];

  it("never ships on a row whose closed member holds an unknown value", () => {
    for (const run of [decide, decideAuthenticated]) {
      for (const extra of UNKNOWN_VALUES) {
        const result = run([withPredicate(extra)], BASE_POLICY);
        expect(result.decision).toBe("block");
        expect(result.evaluated.rows).toEqual([
          {
            index: 0,
            status: "not_valid",
            gate_id: "audit-harness:ci:escape-scan",
            gate_decision: null,
            valid: false,
            blocking: false,
            reasons: [],
            detail: expect.stringContaining("is not a value this reader knows"),
          },
        ]);
        expect(result.evaluated.required_gates).toEqual([
          { pattern: "audit-harness:ci:escape-scan", status: "missing", matched_gate_ids: [] },
        ]);
        expect(result.reasons).toEqual([
          "no valid gate-result/v1 row in bundle: nothing to attest a rollout on",
          "required gate 'audit-harness:ci:escape-scan' not covered: not-valid row(s) at " +
            "index 0 (an unknown value is never a pass)",
        ]);
      }
    }
  });

  it("does not let a valid passing row outvote a not-valid row for the same gate", () => {
    const result = decide([makeStatement(), withPredicate({ gate_decision: "quarantined" })], {
      required_gates: ["audit-harness:ci:*"],
    });
    expect(result.decision).toBe("block");
    expect(result.evaluated.required_gates).toEqual([
      {
        pattern: "audit-harness:ci:*",
        status: "not-passing",
        matched_gate_ids: ["audit-harness:ci:escape-scan"],
      },
    ]);
    expect(result.reasons).toEqual([
      "required gate 'audit-harness:ci:*' not covered: not-valid row(s) at index 1 " +
        "(an unknown value is never a pass)",
    ]);
  });

  it("blocks a bundle with no valid row even when no gate is required", () => {
    for (const rows of [
      [withPredicate({ gate_decision: "quarantined" })],
      [otherPredicateStatement()],
    ]) {
      const result = decide(rows, { required_gates: [] });
      expect(result.decision).toBe("block");
      expect(result.reasons).toEqual([
        "no valid gate-result/v1 row in bundle: nothing to attest a rollout on",
      ]);
    }
  });

  it("reads a mixed bundle row by row without rejecting it", () => {
    const rows = [
      makeStatement(),
      otherPredicateStatement(),
      withPredicate({ gate_decision: "quarantined" }, { gateId: "audit-harness:ci:crap" }),
    ];
    for (const bundle of [rows, { bundle_format: "json-array", rows }]) {
      const parsed = parseBundle(bundle);
      expect(parsed.rows.map((r) => [r.index, r.status, r.claimed_gate_id])).toEqual([
        [0, "valid", null],
        [1, "other_predicate", null],
        [2, "not_valid", "audit-harness:ci:crap"],
      ]);
      expect(parsed.rows[1]?.error).toBe(
        `statement of another predicate type '${OTHER_PREDICATE}' (kept, not interpreted)`,
      );
      expect(parsed.rows[2]?.error).toContain("predicate.gate_decision");

      const result = decide(bundle, BASE_POLICY);
      expect(result.decision).toBe("allow");
      expect(result.reasons).toEqual([]);
      expect(result.evaluated.rows.map((r) => [r.status, r.gate_id, r.valid, r.blocking])).toEqual([
        ["valid", "audit-harness:ci:escape-scan", true, false],
        ["other_predicate", null, false, false],
        ["not_valid", "audit-harness:ci:crap", false, false],
      ]);
    }
  });

  it("applies allow_unknown_gates=false to a not-valid row, never to another predicate", () => {
    const result = decide(
      [
        makeStatement(),
        otherPredicateStatement(),
        withPredicate({ gate_decision: "quarantined" }, { gateId: "audit-harness:ci:crap" }),
      ],
      { ...BASE_POLICY, allow_unknown_gates: false },
    );
    expect(result.decision).toBe("block");
    expect(result.evaluated.rows.map((r) => r.blocking)).toEqual([false, false, true]);
    expect(result.reasons).toHaveLength(1);
    expect(result.reasons[0]).toMatch(
      /^unknown gate 'audit-harness:ci:crap' at index 2 not allowed \(allow_unknown_gates=false\); the row is not valid: predicate\.gate_decision: /,
    );
  });

  it("still fails closed on a malformed row inside an otherwise readable bundle", () => {
    for (const run of [decide, decideAuthenticated]) {
      const result = run([makeStatement(), otherPredicateStatement(), { junk: 1 }], BASE_POLICY);
      expect(result.decision).toBe("block");
      expect(result.evaluated.rows[2]).toMatchObject({
        index: 2,
        status: "malformed",
        gate_id: null,
        valid: false,
        blocking: true,
      });
      expect(result.reasons).toHaveLength(1);
      expect(result.reasons[0]).toMatch(/^schema-invalid row at index 2: /);
    }
  });
});
