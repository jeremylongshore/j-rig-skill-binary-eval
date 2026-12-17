/**
 * Per-row statement reader for evidence J-Rig did not produce (Core RFC 017 § 8).
 *
 * Delegates to the kernel's `readEvidenceBundlePayload` so every statement is
 * read on its own and classified:
 *   - `valid`: a gate-result/v1 row whose every known member is well formed.
 *   - `not_valid`: a closed member (`gate_decision`, `advisory_severity`,
 *     `replay_fidelity_level`, `coverage_detail[].status`) holds a value this
 *     kernel does not know. The row is kept, carries no typed statement, and is
 *     never a pass.
 *   - `other_predicate`: a well-formed in-toto statement of another predicate
 *     type. It is kept and not interpreted.
 *   - `malformed`: the row does not parse or breaks a cross-field invariant.
 *
 * A valid row is also checked against J-Rig's secondary invariants (the same
 * `EvidenceStatementReaderSchema` the rest of the package uses), so the
 * belt-and-suspenders check retained by DR-018 § 6.3 still applies on read.
 * The input is never modified.
 */
import { readEvidenceBundlePayload } from "@intentsolutions/core/validators/v1/evidence-statement";
import type { GateResultV1ReadFinding } from "@intentsolutions/core/validators/v1/gate-result-v1";
import {
  EvidenceStatementReaderSchema,
  type EvidenceStatement,
} from "../schemas/evidence-bundle.js";

export type StatementReadStatus = "valid" | "not_valid" | "malformed" | "other_predicate";

export interface StatementRead {
  /** Index into the input array. */
  index: number;
  status: StatementReadStatus;
  /** The statement's `predicateType`, when its envelope parsed. */
  predicate_type?: string;
  /** Present exactly when `status === "valid"`. */
  statement?: EvidenceStatement;
  findings: readonly GateResultV1ReadFinding[];
}

/** Read each element of `rows` as one statement; one row never affects another. */
export function readStatementRows(rows: readonly unknown[]): StatementRead[] {
  return readEvidenceBundlePayload(rows).rows.map((read) => {
    if (read.status !== "valid") {
      return {
        index: read.index,
        status: read.status,
        ...(read.predicate_type === undefined ? {} : { predicate_type: read.predicate_type }),
        findings: read.findings,
      };
    }
    const check = EvidenceStatementReaderSchema.safeParse(rows[read.index]);
    /* v8 ignore next 11 -- the secondary check mirrors the kernel invariants the
       kernel reader already enforced; reaching this branch is a bug in that check */
    if (!check.success) {
      return {
        index: read.index,
        status: "malformed",
        predicate_type: read.predicate_type,
        findings: check.error.issues.map((issue) => ({
          rule: "MALFORMED" as const,
          path: issue.path.filter((p): p is string | number => typeof p !== "symbol"),
          message: issue.message,
        })),
      };
    }
    return {
      index: read.index,
      status: "valid",
      predicate_type: read.predicate_type,
      statement: check.data,
      findings: [],
    };
  });
}

/** Read one statement on its own (index 0). */
export function readStatementRow(raw: unknown): StatementRead {
  return readStatementRows([raw])[0] as StatementRead;
}

/** One-line description of a non-valid read, for error and reason messages. */
export function describeStatementRead(read: StatementRead): string {
  if (read.status === "other_predicate") {
    return `statement of another predicate type '${String(read.predicate_type)}' (kept, not interpreted)`;
  }
  return read.findings.map((f) => `${f.path.join(".") || "<root>"}: ${f.message}`).join("; ");
}
