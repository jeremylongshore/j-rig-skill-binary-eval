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
  require_evaluated_dimensions: false,    // default: false
});

const result = decide(bundle, policy);
// result.decision  → "allow" | "block"
// result.reasons   → every blocking reason (empty exactly when "allow")
// result.evaluated → { required_gates: [...], rows: [...] } per-gate detail
```

`bundle` accepts both Evidence Bundle wire forms:

1. v2 plain array of in-toto Statements (kernel `EvidenceBundlePayload`)
2. v1 legacy container `{ "bundle_format": "json-array", "rows": [...] }`

Row validation reuses `@j-rig/core`'s `EvidenceStatementReaderSchema` (the kernel
`@intentsolutions/core` gate-result/v1 reader statement schema plus j-rig's secondary
cross-field invariants) — no schema is re-declared here.

### Rows from a newer producer

The gate reads rows it did not produce, so it validates them with the kernel's
reader schema (`@intentsolutions/core` 0.13.0, bundled):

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

Up to 2.3.0 an unknown predicate key made the row schema-invalid and blocked.

## Fail-closed semantics

`allow` requires ALL of the following; anything else blocks, with every
contributing reason listed:

| Condition | Outcome |
| --- | --- |
| Malformed bundle (not array, not known container) | block |
| Empty bundle (zero rows) | block |
| Schema-invalid row | block, citing the row index |
| Required gate pattern matches no row | block |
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

## License

Apache-2.0
