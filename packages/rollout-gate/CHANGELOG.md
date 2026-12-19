# Rollout gate changelog

## 2.5.0 — 2026-12-17

### Changed

- Rows are read one at a time with the per-row reader of the bundled `@intentsolutions/core`, now 0.14.0 (was 0.13.0), following Core RFC 017 § 8. Each `ParsedRow` and `EvaluatedRow` carries a `status`: `valid`, `not_valid`, `other_predicate` or `malformed`. A row whose closed member (`gate_decision`, `advisory_severity`, `replay_fidelity_level`, `coverage_detail[].status`) holds a value the bundled kernel does not know is `not_valid`: it is kept and reported with its findings, has no `gate_decision`, never counts as a pass and never satisfies a required gate. A required gate that such a row claims is not covered and blocks, even when a valid row for the same gate passes. A statement of another predicate type is `other_predicate`: kept and not interpreted. Neither kind rejects the bundle on its own (a not-valid row's claimed gate ID still counts for `allow_unknown_gates: false`), and a bundle with no valid row blocks. A malformed row still blocks, citing its index. Up to 2.4.0 both kinds were schema-invalid and blocked the whole bundle.

- Compared with 2.4.0, `decide()` changes in exactly two ways, both from `block` to `allow`, and only when every required gate is already covered by valid passing rows: the bundle also carries a not-valid row for a gate the policy does not require, or a statement of another predicate type. A not-valid row that claims a required gate still blocks, and so does a bundle with no valid row.

### Added

- `ParsedRow.status` and `ParsedRow.claimed_gate_id`; `EvaluatedRow.status` and `EvaluatedRow.detail` (the reader findings for a row that is not valid). For a not-valid row, `EvaluatedRow.gate_id` is the gate ID it claims and `gate_decision` is `null`.

## 2.4.0 — 2026-12-16

### Added

- Policy field `require_evaluated_dimensions` (default `false`). When `true`, a required gate is satisfied only by passing rows that evaluated at least one coverage dimension; a `pass` with an empty `coverage.dimensions_evaluated` blocks with a reason naming the row. The default keeps the existing rule that `pass` alone satisfies a required gate, so a policy written for 2.3.0 decides exactly as before. The default stays `false` in every 2.x release and is intended to become `true` in the next major; this changelog is where that change will be announced. The README section "`require_evaluated_dimensions`: compatibility and migration plan" explains how to opt in now and how to keep the current rule later (#507). The field is optional in typed `RolloutPolicy` literals.

### Changed

- Rows are validated with the reader statement schema of the bundled `@intentsolutions/core`, now 0.13.0 (was 0.12.0). Every field and cross-field rule the bundled kernel knows is enforced as before. A key it does not define in the `gate-result/v1` predicate body (top level, `coverage`, or a `coverage_detail` entry) is dropped from the parsed row instead of making the row schema-invalid, so a producer on a later kernel minor no longer blocks every rollout. Dropped keys never reach the decision, the in-toto envelope stays closed, and the input is not modified. Up to 2.3.0 such a row blocked as schema-invalid. See #505.

## 2.3.0 — 2026-12-05

### Added

- `decideAuthenticated()` supports a protected, exact-ID `descriptive_metadata_gates` list. Authenticate every row and authorize its signer for the enrolled IDs before using this entrypoint. A listed gate may use provider and ground-truth metadata to describe its subject. Required passes, forbidden decisions and the other policy checks still apply.

### Changed

- Raw `decide()` refuses a nonempty enrollment. An omitted or empty list preserves existing behavior. Existing annotated TypeScript policy literals remain accepted.
- The Node ESM package bundles the evidence runtime without initializing tracing. Bundled code includes fast-uri 3.1.9 and its accompanying license text.
