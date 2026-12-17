/**
 * Evidence Bundle reader — v2.0.0 (DR-018, iaj-E02).
 *
 * Loads + validates Statements from disk in any of the supported forms:
 *   1. One-file-per-row: a directory of *.json files (each is one Statement)
 *   2. JSON Lines: .jsonl file, one Statement per line
 *   3. v2 plain array: .json file containing a JSON array of Statements
 *      (EvidenceBundlePayload wire format per kernel)
 *   4. v1 legacy WRAPPER: .json file with `{ bundle_format: "json-array", rows: [...] }`
 *      — the CONTAINER FORM is understood for backward compat, but every ROW inside
 *      it is still validated against the v2 (gate-result/v1) predicate schema.
 *      A genuine v1-BODIED row (using `result`/`timestamp` instead of
 *      `gate_decision`/`evaluated_at`) WILL be rejected as a row-level error.
 *      To consume v1 bundles, re-emit them with the current gate implementation
 *      using the new required flags (P2 reader comment fix).
 *
 * All forms normalize to the same in-memory shape: EvidenceStatement[].
 * Each row is read on its own with the kernel per-row reader (Core RFC 017 § 8,
 * via `readStatementRows`): a key the pinned kernel does not define in the
 * gate-result/v1 predicate body is dropped from the returned row, never a
 * reason to reject it. Known-field and invariant violations are row errors.
 * A row whose closed member holds a value the pinned kernel does not know, or a
 * statement of another predicate type, is neither a row nor an error: it is
 * reported in `notValid`, kept, and never counted as valid evidence.
 * R2 row-independence: no row invalidates a sibling row; the caller decides how
 * to handle a partial-failure bundle.
 */
import { readFileSync, openSync, fstatSync, closeSync, readdirSync } from "node:fs";
import { resolve, extname, join } from "node:path";
import type { EvidenceStatement } from "../schemas/evidence-bundle.js";
import { describeStatementRead, readStatementRow } from "./statement-reader.js";

export interface ReadBundleResult {
  /** Successfully validated Statements. */
  rows: EvidenceStatement[];
  /** Per-row errors (malformed rows, unreadable input), with index into the source container. */
  errors: { rowIndex: number; source: string; message: string }[];
  /**
   * Rows that are kept but are not valid evidence: an unknown value in a closed
   * gate-result/v1 member (`not_valid`) or a statement of another predicate type
   * (`other_predicate`). Never a pass; never covers anything.
   */
  notValid: {
    rowIndex: number;
    source: string;
    status: "not_valid" | "other_predicate";
    message: string;
  }[];
}

/**
 * Read + validate an Evidence Bundle from a path. The path may be:
 *   - a directory  → reads every *.json child as one Statement
 *   - a .jsonl file → one Statement per non-empty line
 *   - a .json file → plain JSON array (v2), a single Statement, OR a
 *     v1 `{ bundle_format: "json-array", rows: [...] }` container WRAPPER.
 *     NOTE: the v1 WRAPPER is understood; v1 BODIES are not — every row
 *     is validated against the v2 predicate schema regardless of the container
 *     form. v1-bodied rows are reported as row errors.
 *
 * Returns the union of all valid rows and a per-row error list.
 */
export function readBundle(path: string): ReadBundleResult {
  const result: ReadBundleResult = { rows: [], errors: [], notValid: [] };
  const absPath = resolve(path);
  let raw = "";
  let entries: string[] | undefined;
  try {
    // Inspect and read the same opened file, even if its pathname is replaced.
    const fd = openSync(absPath, "r");
    try {
      if (fstatSync(fd).isDirectory()) {
        // Directory children are independent inputs, not an atomic snapshot.
        entries = readdirSync(absPath)
          .filter((f) => extname(f) === ".json")
          .sort();
      } else {
        raw = readFileSync(fd, "utf-8");
      }
    } finally {
      closeSync(fd);
    }
  } catch (err) {
    result.errors.push({
      rowIndex: -1,
      source: absPath,
      message: `file system error: ${(err as Error).message}`,
    });
    return result;
  }

  if (entries) {
    entries.forEach((entry, idx) => {
      const filePath = join(absPath, entry);
      try {
        const raw = readFileSync(filePath, "utf-8");
        const parsed = JSON.parse(raw);
        validateRow(parsed, idx, filePath, result);
      } catch (err) {
        result.errors.push({
          rowIndex: idx,
          source: filePath,
          message: `parse error: ${(err as Error).message}`,
        });
      }
    });
    return result;
  }

  if (extname(absPath) === ".jsonl") {
    raw.split(/\r?\n/).forEach((line, idx) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const parsed = JSON.parse(trimmed);
        validateRow(parsed, idx, `${absPath}#L${idx + 1}`, result);
      } catch (err) {
        result.errors.push({
          rowIndex: idx,
          source: `${absPath}#L${idx + 1}`,
          message: `parse error: ${(err as Error).message}`,
        });
      }
    });
    return result;
  }

  // Single .json file: v2 plain array, v1 container, or a single Statement.
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    result.errors.push({
      rowIndex: 0,
      source: absPath,
      message: `parse error: ${(err as Error).message}`,
    });
    return result;
  }

  // v2 plain array form (EvidenceBundlePayload).
  if (Array.isArray(parsed)) {
    parsed.forEach((row, idx) => validateRow(row, idx, `${absPath}#[${idx}]`, result));
    return result;
  }

  // v1 legacy container form { bundle_format: "json-array", rows: [...] }.
  if (parsed && typeof parsed === "object" && "bundle_format" in parsed && "rows" in parsed) {
    const fmt = (parsed as { bundle_format?: unknown }).bundle_format;
    if (fmt !== "json-array") {
      result.errors.push({
        rowIndex: -1,
        source: absPath,
        message: `unknown bundle_format '${String(fmt)}' (expected 'json-array')`,
      });
      return result;
    }
    const rows = (parsed as { rows: unknown[] }).rows ?? [];
    if (!Array.isArray(rows)) {
      result.errors.push({
        rowIndex: -1,
        source: absPath,
        message: "bundle.rows must be an array",
      });
      return result;
    }
    rows.forEach((row, idx) => validateRow(row, idx, `${absPath}#rows[${idx}]`, result));
    return result;
  }

  // Single statement form.
  validateRow(parsed, 0, absPath, result);
  return result;
}

function validateRow(
  raw: unknown,
  rowIndex: number,
  source: string,
  result: ReadBundleResult,
): void {
  // Per-row reader: this bundle came from disk, so it may have been written by
  // a producer on a later kernel minor. Unknown predicate keys are dropped;
  // every known field and invariant is still enforced.
  const read = readStatementRow(raw);
  if (read.statement) {
    result.rows.push(read.statement);
  } else if (read.status === "not_valid" || read.status === "other_predicate") {
    result.notValid.push({
      rowIndex,
      source,
      status: read.status,
      message: describeStatementRead(read),
    });
  } else {
    result.errors.push({ rowIndex, source, message: describeStatementRead(read) });
  }
}
