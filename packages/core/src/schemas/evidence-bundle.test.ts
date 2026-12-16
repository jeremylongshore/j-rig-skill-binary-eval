import { describe, it, expect } from "vitest";
import {
  GateResultPredicateSchema,
  GateResultV1ReaderSchema,
  EvidenceStatementSchema,
  EvidenceStatementReaderSchema,
  EvidenceBundleSchema,
  EvidenceBundlePayloadReaderSchema,
  LegacyBundleContainerSchema,
  PREDICATE_URI,
  STATEMENT_TYPE,
  GATE_ID_REGEX,
  SHA256_PREFIXED_REGEX,
  RUNNER_REGEX,
  COMMIT_SHA_REGEX,
} from "./evidence-bundle.js";

const SHA = "abc1234567890abcdef1234567890abcdef1234567890abcdef1234567890abc";

/**
 * v2 predicate body (kernel gate-result/v1 shape):
 *   gate_decision (lowercase: pass|fail|advisory|error)
 *   evaluated_at (replaces timestamp, requires timezone offset)
 *   gate_name, gate_version, gate_reasons, coverage, policy_ref (NEW required)
 */
const VALID_PREDICATE = {
  gate_id: "audit-harness:ci:escape-scan",
  gate_name: "escape-scan",
  gate_version: "2.0.0",
  gate_decision: "pass" as const,
  gate_reasons: ["all criteria met"],
  coverage: { dimensions_evaluated: ["lines"], dimensions_skipped: [] },
  policy_ref: `sha256:${SHA}:vitest.config.ts`,
  policy_hash: `sha256:${SHA}`,
  input_hash: `sha256:${SHA}`,
  evaluated_at: "2026-05-12T03:24:04Z",
  runner: "audit-harness@0.3.0",
  commit_sha: "abc1234",
};
const VALID_STATEMENT = {
  _type: STATEMENT_TYPE,
  subject: [{ name: VALID_PREDICATE.gate_id, digest: { sha256: SHA } }],
  predicateType: PREDICATE_URI,
  predicate: VALID_PREDICATE,
};

describe("constants", () => {
  it("PREDICATE_URI matches the SPEC.md frozen value", () => {
    expect(PREDICATE_URI).toBe("https://evals.intentsolutions.io/gate-result/v1");
  });
  it("STATEMENT_TYPE matches the in-toto Statement v1 URI", () => {
    expect(STATEMENT_TYPE).toBe("https://in-toto.io/Statement/v1");
  });
});

describe("GATE_ID_REGEX", () => {
  it("accepts well-formed lowercase tool + gate ids", () => {
    expect("audit-harness:ci:escape-scan").toMatch(GATE_ID_REGEX);
    expect("j-rig:server:crap-score").toMatch(GATE_ID_REGEX);
  });
  it("accepts mixed-case gate ids (MM-1..MM-6 convention)", () => {
    expect("j-rig:server:MM-1").toMatch(GATE_ID_REGEX);
    expect("j-rig:server:MM-3").toMatch(GATE_ID_REGEX);
    expect("intent-rollout-gate:ci:Decision").toMatch(GATE_ID_REGEX);
  });
  it("rejects uppercase tool name", () => {
    expect("AUDIT-HARNESS:ci:escape-scan").not.toMatch(GATE_ID_REGEX);
  });
  it("rejects unknown side", () => {
    expect("audit-harness:prod:escape-scan").not.toMatch(GATE_ID_REGEX);
  });
  it("rejects missing segments", () => {
    expect("audit-harness:escape-scan").not.toMatch(GATE_ID_REGEX);
    expect("escape-scan").not.toMatch(GATE_ID_REGEX);
  });
});

describe("SHA256_PREFIXED_REGEX", () => {
  it("requires sha256: prefix and exactly 64 lowercase hex chars", () => {
    expect(`sha256:${SHA}`).toMatch(SHA256_PREFIXED_REGEX);
  });
  it("rejects 63 hex chars (off-by-one)", () => {
    expect(`sha256:${SHA.slice(0, 63)}`).not.toMatch(SHA256_PREFIXED_REGEX);
  });
  it("rejects uppercase hex", () => {
    expect(`sha256:${SHA.toUpperCase()}`).not.toMatch(SHA256_PREFIXED_REGEX);
  });
  it("rejects missing prefix", () => {
    expect(SHA).not.toMatch(SHA256_PREFIXED_REGEX);
  });
});

describe("RUNNER_REGEX", () => {
  it("accepts tool@semver", () => {
    expect("audit-harness@0.3.0").toMatch(RUNNER_REGEX);
    expect("j-rig@0.15.0-rc.1").toMatch(RUNNER_REGEX);
    expect("intent-rollout-gate@0.1.0+build.42").toMatch(RUNNER_REGEX);
  });
  it("rejects missing version", () => {
    expect("audit-harness").not.toMatch(RUNNER_REGEX);
  });
  it("rejects non-semver version", () => {
    expect("audit-harness@latest").not.toMatch(RUNNER_REGEX);
  });
});

describe("COMMIT_SHA_REGEX", () => {
  it("accepts 7-hex (short)", () => {
    expect("abc1234").toMatch(COMMIT_SHA_REGEX);
  });
  it("accepts 40-hex (full)", () => {
    expect("abc1234567890abcdef1234567890abcdef12345").toMatch(COMMIT_SHA_REGEX);
  });
  it("rejects 6-hex (too short)", () => {
    expect("abc123").not.toMatch(COMMIT_SHA_REGEX);
  });
  it("rejects uppercase", () => {
    expect("ABC1234").not.toMatch(COMMIT_SHA_REGEX);
  });
});

describe("GateResultPredicateSchema (v2 kernel gate-result/v1 shape)", () => {
  it("accepts a complete valid predicate", () => {
    expect(GateResultPredicateSchema.safeParse(VALID_PREDICATE).success).toBe(true);
  });
  it("rejects missing required field (gate_id)", () => {
    const invalid = { ...VALID_PREDICATE };
    delete (invalid as { gate_id?: string }).gate_id;
    expect(GateResultPredicateSchema.safeParse(invalid).success).toBe(false);
  });
  it("rejects missing required v2 field (gate_name)", () => {
    const invalid = { ...VALID_PREDICATE };
    delete (invalid as { gate_name?: string }).gate_name;
    expect(GateResultPredicateSchema.safeParse(invalid).success).toBe(false);
  });
  it("rejects missing required v2 field (gate_version)", () => {
    const invalid = { ...VALID_PREDICATE };
    delete (invalid as { gate_version?: string }).gate_version;
    expect(GateResultPredicateSchema.safeParse(invalid).success).toBe(false);
  });
  it("rejects missing required v2 field (gate_reasons)", () => {
    const invalid = { ...VALID_PREDICATE };
    delete (invalid as { gate_reasons?: string[] }).gate_reasons;
    expect(GateResultPredicateSchema.safeParse(invalid).success).toBe(false);
  });
  it("rejects missing required v2 field (coverage)", () => {
    const invalid = { ...VALID_PREDICATE };
    delete (invalid as { coverage?: unknown }).coverage;
    expect(GateResultPredicateSchema.safeParse(invalid).success).toBe(false);
  });
  it("rejects missing required v2 field (policy_ref)", () => {
    const invalid = { ...VALID_PREDICATE };
    delete (invalid as { policy_ref?: string }).policy_ref;
    expect(GateResultPredicateSchema.safeParse(invalid).success).toBe(false);
  });
  it("rejects v1 field 'result' (not in v2 schema)", () => {
    const invalid = { ...VALID_PREDICATE, result: "PASS" };
    expect(GateResultPredicateSchema.safeParse(invalid).success).toBe(false);
  });
  it("rejects v1 field 'timestamp' (replaced by evaluated_at)", () => {
    const invalid = { ...VALID_PREDICATE, timestamp: "2026-05-12T03:24:04Z" };
    expect(GateResultPredicateSchema.safeParse(invalid).success).toBe(false);
  });
  it("rejects unknown extra fields (strict mode)", () => {
    const invalid = { ...VALID_PREDICATE, extra: "field" };
    expect(GateResultPredicateSchema.safeParse(invalid).success).toBe(false);
  });
  it("rejects NOT_APPLICABLE as gate_decision (not a valid v2 value)", () => {
    const invalid = { ...VALID_PREDICATE, gate_decision: "NOT_APPLICABLE" };
    expect(GateResultPredicateSchema.safeParse(invalid).success).toBe(false);
  });
  it("requires advisory_severity when gate_decision=advisory", () => {
    const advisory = { ...VALID_PREDICATE, gate_decision: "advisory" as const };
    const check = GateResultPredicateSchema.safeParse(advisory);
    expect(check.success).toBe(false);
    if (!check.success) {
      const msgs = check.error.issues.map((i) => i.message);
      expect(msgs.some((m) => m.includes("advisory_severity"))).toBe(true);
    }
  });
  it("accepts advisory when advisory_severity present", () => {
    const advisory = {
      ...VALID_PREDICATE,
      gate_decision: "advisory" as const,
      advisory_severity: "warn" as const,
    };
    expect(GateResultPredicateSchema.safeParse(advisory).success).toBe(true);
  });
  it("rejects bad input_hash format", () => {
    const invalid = { ...VALID_PREDICATE, input_hash: "not-a-hash" };
    expect(GateResultPredicateSchema.safeParse(invalid).success).toBe(false);
  });
  it("accepts all valid gate_decision values (pass, fail, advisory, error)", () => {
    for (const decision of ["pass", "fail", "error"] as const) {
      const pred = { ...VALID_PREDICATE, gate_decision: decision };
      expect(GateResultPredicateSchema.safeParse(pred).success).toBe(true);
    }
    const advisoryPred = {
      ...VALID_PREDICATE,
      gate_decision: "advisory" as const,
      advisory_severity: "info" as const,
    };
    expect(GateResultPredicateSchema.safeParse(advisoryPred).success).toBe(true);
  });
});

describe("EvidenceStatementSchema cross-field invariants (SPEC § R8-R9)", () => {
  it("accepts the canonical valid statement", () => {
    const check = EvidenceStatementSchema.safeParse(VALID_STATEMENT);
    expect(check.success).toBe(true);
  });

  it("rejects subject.name != predicate.gate_id (R8 / I1)", () => {
    const invalid = {
      ...VALID_STATEMENT,
      subject: [{ name: "audit-harness:ci:other-gate", digest: { sha256: SHA } }],
    };
    const check = EvidenceStatementSchema.safeParse(invalid);
    expect(check.success).toBe(false);
    if (!check.success) {
      expect(
        check.error.issues.some((i) => i.message.includes("must equal predicate.gate_id")),
      ).toBe(true);
    }
  });

  it("rejects subject.digest.sha256 != predicate.input_hash (R9 / I2)", () => {
    const wrongDigest = "0".repeat(64);
    const invalid = {
      ...VALID_STATEMENT,
      subject: [{ name: VALID_PREDICATE.gate_id, digest: { sha256: wrongDigest } }],
    };
    const check = EvidenceStatementSchema.safeParse(invalid);
    expect(check.success).toBe(false);
    if (!check.success) {
      expect(
        check.error.issues.some((i) => i.message.includes("must equal predicate.input_hash")),
      ).toBe(true);
    }
  });

  it("rejects wrong _type", () => {
    const invalid = { ...VALID_STATEMENT, _type: "https://wrong.example/Statement/v1" };
    expect(EvidenceStatementSchema.safeParse(invalid).success).toBe(false);
  });

  it("rejects wrong predicateType", () => {
    const invalid = {
      ...VALID_STATEMENT,
      predicateType: "https://evals.intentsolutions.io/gate-result/v2",
    };
    expect(EvidenceStatementSchema.safeParse(invalid).success).toBe(false);
  });

  it("rejects empty subject array", () => {
    const invalid = { ...VALID_STATEMENT, subject: [] };
    expect(EvidenceStatementSchema.safeParse(invalid).success).toBe(false);
  });
});

describe("EvidenceBundleSchema (v2 plain array / kernel EvidenceBundlePayload)", () => {
  it("accepts empty array", () => {
    expect(EvidenceBundleSchema.safeParse([]).success).toBe(true);
  });
  it("accepts multi-row array", () => {
    expect(EvidenceBundleSchema.safeParse([VALID_STATEMENT, VALID_STATEMENT]).success).toBe(true);
  });
  it("propagates row-level invariant failures", () => {
    const badRow = {
      ...VALID_STATEMENT,
      subject: [{ name: "j-rig:server:other-gate", digest: { sha256: SHA } }],
    };
    expect(EvidenceBundleSchema.safeParse([VALID_STATEMENT, badRow]).success).toBe(false);
  });
  it("rejects a non-array (old v1 container object)", () => {
    expect(EvidenceBundleSchema.safeParse({ bundle_format: "json-array", rows: [] }).success).toBe(
      false,
    );
  });
});

describe("LegacyBundleContainerSchema (v1 backward-compat read path)", () => {
  it("accepts the v1 container form", () => {
    expect(
      LegacyBundleContainerSchema.safeParse({ bundle_format: "json-array", rows: [] }).success,
    ).toBe(true);
  });
  it("accepts multi-row v1 container", () => {
    expect(
      LegacyBundleContainerSchema.safeParse({
        bundle_format: "json-array",
        rows: [VALID_STATEMENT, VALID_STATEMENT],
      }).success,
    ).toBe(true);
  });
  it("rejects wrong bundle_format literal", () => {
    expect(
      LegacyBundleContainerSchema.safeParse({ bundle_format: "jsonl", rows: [] }).success,
    ).toBe(false);
  });
});

// Reader schemas (kernel 0.13.0, DR-064 rule (a) FORWARD). A consumer must not
// reject a row because a later kernel minor added a predicate field; it must
// drop the field and still enforce everything it knows.
describe("reader schemas (rows J-Rig did not produce)", () => {
  const FUTURE_FIELD = "added_by_a_later_kernel_minor";
  const withFutureField = () => ({
    ...VALID_STATEMENT,
    predicate: { ...VALID_PREDICATE, [FUTURE_FIELD]: { anything: true } },
  });

  it("accepts a row with one unknown top-level predicate field and drops it", () => {
    const input = withFutureField();
    const check = EvidenceStatementReaderSchema.safeParse(input);
    expect(check.success).toBe(true);
    if (!check.success) return;
    expect(check.data.predicate).toEqual(VALID_PREDICATE);
    expect(Object.keys(check.data.predicate)).not.toContain(FUTURE_FIELD);
    // The caller's value is untouched, so a signature over its bytes still verifies.
    expect(Object.keys(input.predicate)).toContain(FUTURE_FIELD);
  });

  it("the writer schemas still reject that same row", () => {
    const input = withFutureField();
    const statement = EvidenceStatementSchema.safeParse(input);
    expect(statement.success).toBe(false);
    if (!statement.success)
      expect(statement.error.issues.some((i) => i.code === "unrecognized_keys")).toBe(true);
    expect(GateResultPredicateSchema.safeParse(input.predicate).success).toBe(false);
    expect(EvidenceBundleSchema.safeParse([input]).success).toBe(false);
  });

  it("the predicate and payload reader forms drop the same field", () => {
    const input = withFutureField();
    const predicate = GateResultV1ReaderSchema.parse(input.predicate);
    expect(predicate).toEqual(VALID_PREDICATE);
    const payload = EvidenceBundlePayloadReaderSchema.parse([VALID_STATEMENT, input]);
    expect(payload).toHaveLength(2);
    expect(payload[1]!.predicate).toEqual(VALID_PREDICATE);
  });

  it("drops unknown keys inside coverage and coverage_detail entries", () => {
    const check = EvidenceStatementReaderSchema.safeParse({
      ...VALID_STATEMENT,
      predicate: {
        ...VALID_PREDICATE,
        coverage: { dimensions_evaluated: ["lines"], dimensions_skipped: [], weight: 3 },
        coverage_detail: [{ id: "lines", status: "evaluated", observed: 1, later: "x" }],
      },
    });
    expect(check.success).toBe(true);
    if (!check.success) return;
    expect(check.data.predicate.coverage).toEqual(VALID_PREDICATE.coverage);
    expect(check.data.predicate.coverage_detail).toEqual([
      { id: "lines", status: "evaluated", observed: 1 },
    ]);
  });

  it("still rejects a violation of a known field", () => {
    for (const predicate of [
      { ...VALID_PREDICATE, commit_sha: "not-a-sha" },
      { ...VALID_PREDICATE, gate_decision: "NOT_APPLICABLE" },
      { ...VALID_PREDICATE, gate_decision: "advisory" }, // advisory_severity missing
      { ...VALID_PREDICATE, gate_decision: "fail", gate_reasons: [] },
      { ...VALID_PREDICATE, coverage: { dimensions_evaluated: "lines", dimensions_skipped: [] } },
    ]) {
      const input = { ...VALID_STATEMENT, predicate: { ...predicate, [FUTURE_FIELD]: 1 } };
      expect(EvidenceStatementReaderSchema.safeParse(input).success).toBe(false);
    }
    const missingRequired: Record<string, unknown> = { ...VALID_PREDICATE };
    delete missingRequired.policy_ref;
    expect(
      EvidenceStatementReaderSchema.safeParse({ ...VALID_STATEMENT, predicate: missingRequired })
        .success,
    ).toBe(false);
  });

  it("still enforces the subject invariants, including the j-rig secondary check", () => {
    const wrongName = {
      ...withFutureField(),
      subject: [{ name: "audit-harness:ci:other-gate", digest: { sha256: SHA } }],
    };
    const check = EvidenceStatementReaderSchema.safeParse(wrongName);
    expect(check.success).toBe(false);
    if (!check.success) {
      const messages = check.error.issues.map((i) => i.message);
      expect(messages.some((m) => m.includes("invariant I1"))).toBe(true);
      expect(messages.some((m) => m.includes("j-rig secondary check I1"))).toBe(true);
    }
    const wrongDigest = {
      ...withFutureField(),
      subject: [{ name: VALID_PREDICATE.gate_id, digest: { sha256: "f".repeat(64) } }],
    };
    expect(EvidenceStatementReaderSchema.safeParse(wrongDigest).success).toBe(false);
  });

  it("keeps the in-toto envelope closed-world: an unknown envelope key is rejected", () => {
    const check = EvidenceStatementReaderSchema.safeParse({ ...VALID_STATEMENT, signed_by: "x" });
    expect(check.success).toBe(false);
  });

  it("the legacy container is a read form and reads its rows with the reader schema", () => {
    const check = LegacyBundleContainerSchema.safeParse({
      bundle_format: "json-array",
      rows: [withFutureField()],
    });
    expect(check.success).toBe(true);
    if (check.success) expect(check.data.rows[0]!.predicate).toEqual(VALID_PREDICATE);
  });
});
