/**
 * Rollout decision logic — consume an Evidence Bundle (gate-result/v1 rows)
 * plus a rollout policy, produce an allow/block decision.
 *
 * FAIL CLOSED everywhere:
 *   - malformed bundle (not a plain array nor a known container) → block
 *   - malformed row → block, citing the row index
 *   - no valid gate-result/v1 row → block
 *   - required gate claimed by a not-valid row (unknown closed value) → block
 *   - empty bundle → block
 *   - missing required gate → block
 *   - required gate present but not passing → block
 *   - with require_evaluated_dimensions: required gate passing without
 *     evaluating any coverage dimension → block
 *   - forbidden decision (`fail` / `error` by default) anywhere → block
 *   - for gates outside descriptive_metadata_gates: row from a forbidden provider (`stub` by default) → block
 *   - for gates outside that list: row declaring `ground_truth: false` (unless require_ground_truth=false) → block
 *   - invalid policy → block
 *
 * Rows are read one at a time with `@j-rig/core`'s `readStatementRows`, which
 * delegates to the kernel per-row reader `readEvidenceBundlePayload`
 * (`@intentsolutions/core` 0.14.0, Core RFC 017 § 8) and keeps j-rig's
 * secondary cross-field invariants. No schema is re-declared here. Each row is
 * `valid`, `not_valid` (a closed member such as `gate_decision` holds a value
 * the bundled kernel does not know), `other_predicate` (a statement of another
 * predicate type) or `malformed`:
 *   - a malformed row blocks, as before;
 *   - a not-valid or other-predicate row is kept and reported, never counts as a
 *     pass, never satisfies a required gate, and does not by itself reject the
 *     bundle. A required gate that a not-valid row claims is not covered and
 *     blocks, and a bundle with no valid row blocks.
 *
 * The gate reads rows someone else produced and signed, so it validates with
 * the reader form: every field and cross-field invariant the bundled kernel
 * knows is enforced exactly as a producer's writer schema enforces it, and a
 * key the bundled kernel does not define in the gate-result/v1 predicate body
 * is DROPPED from the parsed row instead of making the row schema-invalid.
 * The gate therefore never acts on a field it does not understand, and a
 * producer on a later kernel minor does not block every rollout. The in-toto
 * envelope stays closed-world. The caller's input is never modified.
 */
import {
  describeStatementRead,
  readStatementRows,
  type EvidenceStatement,
  type StatementReadStatus,
} from "@j-rig/core";
import { RolloutPolicySchema, type RolloutPolicyInput } from "./policy.js";

/** Gate decisions already validated by the kernel-backed statement schema. */
export type GateResult = EvidenceStatement["predicate"]["gate_decision"];

// ── Bundle parsing (in-memory wire forms) ───────────────────────────────────

/** One row of the input bundle, read independently. */
export interface ParsedRow {
  /** Index into the source array (plain-array form) or `rows` (container form). */
  index: number;
  /** How the per-row reader classified the row. */
  status: StatementReadStatus;
  /** The validated statement; null unless `status === "valid"`. */
  statement: EvidenceStatement | null;
  /**
   * The `gate_id` a `not_valid` row claims (its shape was checked by the
   * reader), so a required gate it names is reported as not covered. null for
   * every other status.
   */
  claimed_gate_id: string | null;
  /** Why the row is not valid, or null when it is valid. */
  error: string | null;
}

export interface ParseBundleResult {
  /** Which wire form the input matched. */
  form: "array" | "container" | "malformed";
  /** Container/shape-level error (set only when form === "malformed"). */
  formError: string | null;
  rows: ParsedRow[];
}

/**
 * Parse an in-memory Evidence Bundle. Accepts BOTH supported wire forms:
 *   1. v2 plain array of statements (kernel `EvidenceBundlePayload`)
 *   2. v1 legacy container `{ bundle_format: "json-array", rows: [...] }`
 *
 * Every row is read independently with the kernel per-row reader; a row that is
 * not valid is reported with its index and status and does not hide sibling
 * rows. `ParsedRow.statement` holds the parsed row: unknown predicate keys are
 * absent from it.
 */
export function parseBundle(input: unknown): ParseBundleResult {
  if (Array.isArray(input)) {
    return { form: "array", formError: null, rows: readRows(input) };
  }

  if (input !== null && typeof input === "object" && "bundle_format" in input) {
    const fmt = (input as { bundle_format?: unknown }).bundle_format;
    if (fmt !== "json-array") {
      return {
        form: "malformed",
        formError: `unknown bundle_format '${String(fmt)}' (expected 'json-array')`,
        rows: [],
      };
    }
    const rows = (input as { rows?: unknown }).rows;
    if (!Array.isArray(rows)) {
      return { form: "malformed", formError: "bundle.rows must be an array", rows: [] };
    }
    return { form: "container", formError: null, rows: readRows(rows) };
  }

  return {
    form: "malformed",
    formError:
      "bundle must be a plain array of gate-result/v1 statements or a " +
      "{ bundle_format: 'json-array', rows: [...] } container",
    rows: [],
  };
}

function readRows(input: readonly unknown[]): ParsedRow[] {
  return readStatementRows(input).map((read) => ({
    index: read.index,
    status: read.status,
    statement: read.statement ?? null,
    claimed_gate_id: read.status === "not_valid" ? claimedGateId(input[read.index]) : null,
    error: read.statement ? null : describeStatementRead(read),
  }));
}

/** The predicate's `gate_id` of a statement the reader already shape-checked. */
function claimedGateId(raw: unknown): string {
  return (raw as { predicate: { gate_id: string } }).predicate.gate_id;
}

// ── Decision ────────────────────────────────────────────────────────────────

export type Decision = "allow" | "block";

export interface EvaluatedRequiredGate {
  /** The policy pattern this entry evaluates. */
  pattern: string;
  /** "pass" = present and all matched rows pass; otherwise blocking. */
  status: "pass" | "missing" | "not-passing";
  /** gate_ids of valid rows matched by this pattern. */
  matched_gate_ids: string[];
}

export interface EvaluatedRow {
  index: number;
  /** How the per-row reader classified the row. */
  status: StatementReadStatus;
  /**
   * The row's gate ID: the validated one for a valid row, the claimed one for a
   * not-valid row, null for a malformed or other-predicate row.
   */
  gate_id: string | null;
  /** null unless the row is valid: an unknown value is never reported as a decision. */
  gate_decision: GateResult | null;
  valid: boolean;
  /** true when this row contributed at least one blocking reason. */
  blocking: boolean;
  /** Blocking reasons this row contributed. */
  reasons: string[];
  /** Why the row is not valid (reader findings), or null when it is valid. */
  detail: string | null;
}

export interface DecideResult {
  decision: Decision;
  /** Every blocking reason found (empty exactly when decision === "allow"). */
  reasons: string[];
  evaluated: {
    required_gates: EvaluatedRequiredGate[];
    rows: EvaluatedRow[];
  };
}

/**
 * Decide whether a rollout is allowed. `allow` requires ALL of:
 *   - well-formed, non-empty bundle with no malformed row and at least one valid
 *     row (not-valid and other-predicate rows are reported, never counted)
 *   - every `required_gates` pattern matched by ≥1 valid row, all matched rows
 *     pass, and no not-valid row claims the gate
 *     (and, with `require_evaluated_dimensions`, each evaluated ≥1 dimension)
 *   - zero rows with a forbidden decision (`fail` + `error` by default)
 *   - zero advisory rows when `advisory_blocks` is set
 *   - zero unknown-gate rows when `allow_unknown_gates` is false
 *   - outside descriptive_metadata_gates, zero rows from a `forbid_providers` provider (`stub` by default)
 *   - outside that list, zero rows declaring `ground_truth: false` when `require_ground_truth`
 * Anything else blocks, with every contributing reason listed.
 */
export function decide(bundle: unknown, policy: RolloutPolicyInput): DecideResult {
  return evaluatePolicy(bundle, policy, "raw");
}

/**
 * Evaluate rows authenticated by a trusted caller. The caller must verify each
 * signature, bind the signed subject to the gate ID and input digest, and
 * authorize the signer for every enrolled ID. This function evaluates policy
 * only. A claim inside a row cannot select this entrypoint.
 */
export function decideAuthenticated(bundle: unknown, policy: RolloutPolicyInput): DecideResult {
  return evaluatePolicy(bundle, policy, "authenticated");
}

function evaluatePolicy(
  bundle: unknown,
  policy: RolloutPolicyInput,
  evidenceSource: "raw" | "authenticated",
): DecideResult {
  const reasons: string[] = [];
  const evaluatedRows: EvaluatedRow[] = [];
  const evaluatedRequired: EvaluatedRequiredGate[] = [];

  // Fail closed on a bad policy: never decide against a half-understood policy.
  const policyCheck = RolloutPolicySchema.safeParse(policy);
  if (!policyCheck.success) {
    const message = policyCheck.error.issues
      .map((i) => `${i.path.join(".") || "<root>"}: ${i.message}`)
      .join("; ");
    return {
      decision: "block",
      reasons: [`invalid policy: ${message}`],
      evaluated: { required_gates: [], rows: [] },
    };
  }
  const resolved = policyCheck.data;
  if (evidenceSource === "raw" && resolved.descriptive_metadata_gates.length > 0) {
    return {
      decision: "block",
      reasons: ["descriptive_metadata_gates requires caller-authenticated evidence"],
      evaluated: { required_gates: [], rows: [] },
    };
  }

  const parsed = parseBundle(bundle);
  if (parsed.form === "malformed") {
    return {
      decision: "block",
      reasons: [`malformed bundle: ${parsed.formError ?? "unrecognized shape"}`],
      evaluated: { required_gates: [], rows: [] },
    };
  }

  if (parsed.rows.length === 0) {
    return {
      decision: "block",
      reasons: ["empty bundle: zero gate-result rows — nothing to attest a rollout on"],
      evaluated: { required_gates: [], rows: [] },
    };
  }

  const context: RowContext = {
    patterns: resolved.required_gates.map((p) => ({ pattern: p, regex: patternToRegex(p) })),
    forbidden: new Set(resolved.forbid_decisions),
    forbiddenProviders: new Set(resolved.forbid_providers),
    descriptiveMetadataGates: new Set(resolved.descriptive_metadata_gates),
    policy: resolved,
  };

  for (const row of parsed.rows) {
    const evaluated = evaluateRow(row, context);
    evaluatedRows.push(evaluated);
    reasons.push(...evaluated.reasons);
  }

  // A bundle whose rows are all unreadable as gate-result/v1 evidence attests
  // nothing, even when the policy requires no gate.
  if (!parsed.rows.some((r) => r.status === "valid")) {
    reasons.push("no valid gate-result/v1 row in bundle: nothing to attest a rollout on");
  }

  for (const { pattern, regex } of context.patterns) {
    const evaluated = evaluateRequiredGate(pattern, regex, parsed.rows, resolved);
    evaluatedRequired.push(evaluated.entry);
    if (evaluated.reason !== null) reasons.push(evaluated.reason);
  }

  return {
    decision: reasons.length === 0 ? "allow" : "block",
    reasons,
    evaluated: { required_gates: evaluatedRequired, rows: evaluatedRows },
  };
}

type ResolvedPolicy = ReturnType<typeof RolloutPolicySchema.parse>;

interface RowContext {
  patterns: { pattern: string; regex: RegExp }[];
  forbidden: ReadonlySet<string>;
  forbiddenProviders: ReadonlySet<string>;
  descriptiveMetadataGates: ReadonlySet<string>;
  policy: ResolvedPolicy;
}

function evaluateRow(row: ParsedRow, context: RowContext): EvaluatedRow {
  if (row.statement === null) return evaluateUnreadRow(row, context);
  const rowReasons = validRowReasons(row.index, row.statement, context);
  return {
    index: row.index,
    status: row.status,
    gate_id: row.statement.predicate.gate_id,
    gate_decision: row.statement.predicate.gate_decision,
    valid: true,
    blocking: rowReasons.length > 0,
    reasons: rowReasons,
    detail: null,
  };
}

/**
 * A row without a validated statement. A malformed row blocks (fail closed). A
 * not-valid or other-predicate row is kept and reported and does not by itself
 * reject the bundle; a not-valid row naming a gate outside `required_gates`
 * still blocks under `allow_unknown_gates=false`.
 */
function evaluateUnreadRow(row: ParsedRow, context: RowContext): EvaluatedRow {
  const rowReasons: string[] = [];
  const detail = row.error ?? "unknown error";
  if (row.status === "malformed") {
    rowReasons.push(`schema-invalid row at index ${row.index}: ${detail}`);
  } else if (
    row.claimed_gate_id !== null &&
    !context.policy.allow_unknown_gates &&
    !context.patterns.some((p) => p.regex.test(row.claimed_gate_id as string))
  ) {
    rowReasons.push(
      `unknown gate '${row.claimed_gate_id}' at index ${row.index} not allowed ` +
        `(allow_unknown_gates=false); the row is not valid: ${detail}`,
    );
  }
  return {
    index: row.index,
    status: row.status,
    gate_id: row.claimed_gate_id,
    gate_decision: null,
    valid: false,
    blocking: rowReasons.length > 0,
    reasons: rowReasons,
    detail,
  };
}

function validRowReasons(
  index: number,
  statement: EvidenceStatement,
  context: RowContext,
): string[] {
  const { policy } = context;
  const rowReasons: string[] = [];
  const gateId = statement.predicate.gate_id;
  const gateDecision = statement.predicate.gate_decision;

  if (context.forbidden.has(gateDecision)) {
    rowReasons.push(`forbidden decision '${gateDecision}' from gate '${gateId}' at index ${index}`);
  }
  if (gateDecision === "advisory" && policy.advisory_blocks) {
    rowReasons.push(
      `advisory decision from gate '${gateId}' at index ${index} blocks (advisory_blocks=true)`,
    );
  }
  // Stub discipline (STUB-PROVIDERS.md § 3): a verdict from a placeholder
  // provider is not evidence, whatever gate_decision it carries.
  const metadata = context.descriptiveMetadataGates.has(gateId)
    ? undefined
    : statement.predicate.metadata;
  const provider = metadata?.["provider"];
  if (typeof provider === "string" && context.forbiddenProviders.has(provider)) {
    rowReasons.push(
      `forbidden provider '${provider}' on gate '${gateId}' at index ${index} ` +
        `(forbid_providers)`,
    );
  }
  if (policy.require_ground_truth && metadata?.["ground_truth"] === false) {
    rowReasons.push(
      `gate '${gateId}' at index ${index} declares ground_truth=false ` +
        `(require_ground_truth=true)`,
    );
  }
  const matchesRequired = context.patterns.some((p) => p.regex.test(gateId));
  if (!matchesRequired && !policy.allow_unknown_gates) {
    rowReasons.push(
      `unknown gate '${gateId}' at index ${index} not allowed (allow_unknown_gates=false)`,
    );
  }
  return rowReasons;
}

/**
 * Evaluate one required-gate pattern. Only valid rows can satisfy it. A
 * not-valid row that claims the gate leaves it not covered: an unknown value is
 * never a pass, and a valid sibling row cannot outvote a row the gate cannot read.
 */
function evaluateRequiredGate(
  pattern: string,
  regex: RegExp,
  rows: readonly ParsedRow[],
  policy: ResolvedPolicy,
): { entry: EvaluatedRequiredGate; reason: string | null } {
  const matched = rows.filter(
    (r): r is ParsedRow & { statement: EvidenceStatement } =>
      r.statement !== null && regex.test(r.statement.predicate.gate_id),
  );
  const matchedIds = matched.map((r) => r.statement.predicate.gate_id);
  const notValid = rows.filter((r) => r.claimed_gate_id !== null && regex.test(r.claimed_gate_id));

  if (notValid.length > 0) {
    return {
      entry: {
        pattern,
        status: matched.length === 0 ? "missing" : "not-passing",
        matched_gate_ids: matchedIds,
      },
      reason:
        `required gate '${pattern}' not covered: not-valid row(s) at index ` +
        `${notValid.map((r) => r.index).join(", ")} (an unknown value is never a pass)`,
    };
  }

  if (matched.length === 0) {
    return {
      entry: { pattern, status: "missing", matched_gate_ids: [] },
      reason: `required gate '${pattern}' missing from bundle`,
    };
  }

  const nonPassing = matched.filter((r) => r.statement.predicate.gate_decision !== "pass");
  if (nonPassing.length > 0) {
    return {
      entry: { pattern, status: "not-passing", matched_gate_ids: matchedIds },
      reason:
        `required gate '${pattern}' present but not passing ` +
        `(${nonPassing
          .map((r) => `'${r.statement.predicate.gate_id}'=${r.statement.predicate.gate_decision}`)
          .join(", ")})`,
    };
  }

  if (policy.require_evaluated_dimensions) {
    const nothingEvaluated = matched.filter(
      (r) => r.statement.predicate.coverage.dimensions_evaluated.length === 0,
    );
    if (nothingEvaluated.length > 0) {
      return {
        entry: { pattern, status: "not-passing", matched_gate_ids: matchedIds },
        reason:
          `required gate '${pattern}' passed without evaluating any coverage dimension ` +
          `(${nothingEvaluated.map((r) => `'${r.statement.predicate.gate_id}'`).join(", ")})`,
      };
    }
  }

  return { entry: { pattern, status: "pass", matched_gate_ids: matchedIds }, reason: null };
}

/**
 * Convert a required-gate pattern to an anchored regex. `*` matches any run
 * of characters (including `:`); all other characters match literally.
 */
function patternToRegex(pattern: string): RegExp {
  const escaped = pattern
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${escaped}$`);
}
