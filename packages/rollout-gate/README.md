# @intentsolutions/rollout-gate

Thin, fail-closed rollout decision logic. Consumes a `gate-result/v1` Evidence
Bundle plus a rollout policy and returns an `allow` / `block` decision with
per-gate detail. This is the decision library the
[`intent-rollout-gate`](https://github.com/jeremylongshore/intent-rollout-gate)
GitHub Action delegates to (DR-018 / intent-rollout-gate DR-002 § 6).

## Naming

Internal workspace siblings use the `@j-rig/*` prefix and are private; this is
the only published package, so it ships under the `@intentsolutions/*` scope.

## API

```ts
import { decide, parsePolicy } from "@intentsolutions/rollout-gate";

const policy = parsePolicy({
  required_gates: ["audit-harness:ci:*"], // gate_id patterns; `*` is the only wildcard
  forbid_decisions: ["fail", "error"],    // default: both
  advisory_blocks: false,                 // default: false
  allow_unknown_gates: true,              // default: true
  descriptive_metadata_gates: [],          // exact gate IDs only; default: []
  forbid_providers: ["stub"],             // default: ["stub"]; [] turns it off
  require_ground_truth: true,             // default: true
  require_evaluated_dimensions: false,    // default: false in 2.x; see the migration plan below
});

const result = decide(bundle, policy);
// result.decision  → "allow" | "block"
// result.reasons   → every blocking reason (empty exactly when "allow")
// result.evaluated → { required_gates: [...], rows: [...] } per-gate detail
```

`bundle` accepts both Evidence Bundle wire forms:

1. v2 plain array of in-toto Statements (kernel `EvidenceBundlePayload`)
2. v1 legacy container `{ "bundle_format": "json-array", "rows": [...] }`

Rows are read one at a time with `@j-rig/core`'s `readStatementRows`, which
delegates to the kernel per-row reader `readEvidenceBundlePayload`
(`@intentsolutions/core` 0.14.0, bundled) and keeps j-rig's secondary cross-field
invariants. No schema is re-declared here.

### Rows from a newer producer

The gate reads rows it did not produce, so it reads them with the kernel's
per-row reader (Core RFC 017 § 8). Each row is `valid`, `not_valid`,
`other_predicate` or `malformed`, reported as `status` on every
`ParsedRow` and `EvaluatedRow`:

- Every field the bundled kernel knows is checked exactly as a producer's
  strict writer schema checks it, including the cross-field rules and the
  subject binding. A violation is still a schema-invalid row and blocks.
- A key the bundled kernel does not define in the `gate-result/v1` predicate
  body (top level, `coverage`, or a `coverage_detail` entry) is dropped from the
  parsed row. It is not an error and the decision never reads it. A producer on
  a later kernel minor therefore does not block every rollout.
- The in-toto envelope stays closed: an unknown key next to `_type`, `subject`,
  `predicateType`, `predicate` or `extensions` is still schema-invalid.
- Your input is not modified. Verify signatures over the original bytes.
  `ParsedRow.statement` is the parsed row, without the dropped keys.
- **`not_valid`**: a closed member (`gate_decision`, `advisory_severity`,
  `replay_fidelity_level`, `coverage_detail[].status`) holds a value the bundled
  kernel does not know. The row is kept and reported with `detail`, but it has no
  `gate_decision`, is never a pass and never satisfies a required gate. A
  required gate that a not-valid row claims is not covered and blocks, even if a
  valid row for the same gate passes. A not-valid row does not by itself reject
  the bundle, except that its claimed gate ID still counts for
  `allow_unknown_gates: false`.
- **`other_predicate`**: a well-formed in-toto statement of another predicate
  type. It is kept and not interpreted: it never blocks, passes or covers anything.
- A bundle without at least one valid row blocks, whatever the policy requires.

Up to 2.3.0 an unknown predicate key made the row schema-invalid and blocked.
Up to 2.4.0 an unknown closed value or another predicate type made the row
schema-invalid and blocked the whole bundle.

## Fail-closed semantics

`allow` requires ALL of the following; anything else blocks, with every
contributing reason listed:

| Condition | Outcome |
| --- | --- |
| Malformed bundle (not array, not known container) | block |
| Empty bundle (zero rows) | block |
| Malformed (schema-invalid) row | block, citing the row index |
| No valid `gate-result/v1` row | block |
| Required gate claimed by a not-valid row (unknown closed value) | block |
| Required gate pattern matches no valid row | block |
| Required gate matched but any matched row is not `pass` | block |
| Required gate matched by a `pass` row whose `coverage.dimensions_evaluated` is empty, when `require_evaluated_dimensions: true` | block |
| Any row with a forbidden decision (`fail` + `error` by default) | block |
| Advisory row when `advisory_blocks: true` | block |
| Row matching no required pattern when `allow_unknown_gates: false` | block |
| Row whose `predicate.metadata.provider` is in `forbid_providers` (`stub` by default) | block |
| Row whose `predicate.metadata.ground_truth` is `false` when `require_ground_truth: true` (default) | block |
| Invalid policy passed to `decide()` | block (no throw) |

The two stub-discipline checks implement `STUB-PROVIDERS.md` § 3 (consumers
MUST refuse stub-mode rows). A row that declares neither `metadata.provider` nor
`metadata.ground_truth`, such as a deterministic static gate, is not affected.
A non-string provider or a non-boolean `ground_truth` is not treated as a
marker. Disabling both metadata checks globally takes both `forbid_providers: []` and
`require_ground_truth: false`, which keeps the opt-out visible in the policy.

For a gate whose producer uses these metadata keys descriptively, add its exact
`predicate.gate_id` to `descriptive_metadata_gates` in trusted consumer configuration.
For example, `["audit:ci:inventory"]` exempts only that ID from the provider and
ground-truth checks. Every other row retains the configured metadata rules.
Required passes, forbidden decisions, unknown gates, advisory handling and row
validation still apply to the enrolled gate. Wildcards are invalid in this list.

The raw `decide(bundle, policy)` entrypoint blocks any policy with a nonempty
enrollment. A trusted consumer may call `decideAuthenticated(bundle, policy)`
after verifying every signature and its subject binding and authorizing the
signer for the enrolled IDs. This entrypoint evaluates already verified rows.
Neither a signed field nor an unsigned wrapper can opt itself in.

`parsePolicy()` throws on garbage instead — callers must not fall back to a
default policy on parse failure.

## `require_evaluated_dimensions`: compatibility and migration plan

A required gate that reports `pass` without evaluating anything is not evidence
that the gate ran. With `require_evaluated_dimensions: true`, a `pass` row whose
`coverage.dimensions_evaluated` is empty no longer satisfies a required gate.
The field is new in 2.4.0.

| Release line | Default | Effect on a policy that omits the field |
| --- | --- | --- |
| 2.4.0 and every later 2.x release | `false` | None. The policy decides exactly as it did on 2.3.0: `pass` alone satisfies a required gate. |
| Next major (3.0.0) | intended to be `true` | A required gate matched by a `pass` row that evaluated nothing blocks. Set `false` explicitly to keep the 2.x rule. |

The default does not change inside 2.x. The change of default is planned for the
next major and is not yet released or dated. This package's
[changelog](CHANGELOG.md) is the notice channel: the release that changes the
default will announce it there as a breaking change.

### Opting in on 2.x

1. Move every consumer of the policy to 2.4.0 or later first. The policy schema
   is strict, so 2.3.0 and earlier reject a policy that carries the field as
   invalid (`parsePolicy()` throws; `decide()` blocks).
2. Set the field in the policy:

   ```ts
   const policy = parsePolicy({
     required_gates: ["audit-harness:ci:*"],
     require_evaluated_dimensions: true,
   });
   ```

3. Check your existing evidence before enforcing. Run `decide()` over recent
   bundles with the field on. Each newly blocking gate is named in
   `result.reasons` as `required gate '<pattern>' passed without evaluating any
   coverage dimension ('<gate_id>')`.
4. Fix the producer, not the policy. A gate that checked something should list
   it in `coverage.dimensions_evaluated`. A gate that checked nothing should not
   be a required gate, or should not report `pass`.

The check applies only to rows matched by `required_gates`. Rows outside the
required set, and every other policy rule, are unaffected.

### What to do before the next major

- To adopt the stricter rule: opt in now, as above. Nothing changes for you
  when the default moves.
- To keep the 2.x rule after the default moves: write
  `require_evaluated_dimensions: false` in the policy. An explicit value is
  never overridden by a default.
- A policy that states the field either way decides the same on 2.4.0 and on
  the next major.

Intent Solutions' own production release policies set
`require_evaluated_dimensions: true` explicitly as they move to 2.4.0. They do
not rely on the default (owner decision 2026-12-16, recorded on
[#507](https://github.com/jeremylongshore/j-rig-skill-binary-eval/issues/507)).

## License

Apache-2.0
