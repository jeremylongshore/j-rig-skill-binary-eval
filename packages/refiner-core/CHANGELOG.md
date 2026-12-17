# Changelog

## [Unreleased]

- Validate cost-meter caps, identities, usage and exact totals before recording;
  isolate input, attempt, budget and quarantine snapshots from external mutation.
  Record calls once; pending-to-accepted is not a second cost event. Runtime
  accounting remains tracked separately. Refs `bd_000-projects-214c.18.1` / #404.

- Share legacy optimizer contracts and bind atomic experiments to immutable Refiner inputs with explicit source and target identities. Refs `bd_000-projects-214c.17` / #401.

### Added

- Export the `evaluation-usage/v1` contract for ordered per-call measurements
  and unknown usage, and the cost policy and ledger contracts for durable
  reservations and settlement. See #406, #407 and #410.

- Declared-capability sampling completeness via `capabilityCoverage` and the
  optional `evaluateEvalSet` capability manifest. Detects missing strata and
  unmet sample requirements independently of legacy entropy. Existing eval-set
  content hashes and the legacy coverage result remain unchanged.

### Changed

- Depend on `@intentsolutions/core` 0.14.0 and accept it as a peer with
  `^0.14.0` (was `^0.13.0`). `CONSUMED_KERNEL_VERSION` is `"0.14.0"`, so
  `isBaselineSupersededByKernel(version, CONSUMED_KERNEL_VERSION)` now reports a
  baseline recorded against Core 0.13.x or earlier as superseded. A host on Core
  0.13.x must move to 0.14.x to satisfy the peer range. No refiner-core code path
  changed.
- Depend on `@intentsolutions/core` 0.13.0 (was 0.11.0 in 0.5.1) and accept it
  as a peer with `^0.13.0`. `CONSUMED_KERNEL_VERSION` is `"0.13.0"`, so
  `isBaselineSupersededByKernel(version, CONSUMED_KERNEL_VERSION)` reports a
  baseline recorded against Core 0.12.x or earlier as superseded. A host on an
  earlier Core must move to 0.13.x to satisfy the peer range. See #476 and #505.

### Fixed

- Stop treating zero sample variance as proof of a significant behavioral gain.
  A pass rate where every rollout passed or failed has variance p(1-p) = 0, so
  the z-test path accepted any gain, such as 1/1 over 0/1. `ScoreDimension` gains
  an optional `binomial: true`, set by the Refiner scorer on `behavioral` and
  `adversarial_pass_rate`; `isSignificantImprovement` tests such dimensions with
  Fisher's exact one-sided test (p <= alpha). Deterministic dimensions and the
  fail-closed regression test are unchanged. Refs `bd_000-projects-nyfw2.3.5`.

- Count cross-set prompt leakage with one-to-one matches so duplicate prompts
  cannot inflate the smaller-collection overlap ratio above one. Self-comparison
  still reports repeated occurrences after the first.
- Reject non-finite calibration confidence values before computing Brier score
  and expected calibration error.

## [0.5.1] - 2026-10-19

### Changed

- Publish in lockstep with Refiner 0.5.1 as required by the package release
  workflow. The pure core has no runtime source changes since 0.5.0.
- Include the package license in the published artifact.
