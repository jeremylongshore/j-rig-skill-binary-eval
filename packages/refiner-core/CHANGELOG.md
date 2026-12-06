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

- Align the consumed kernel version used for baseline supersession with the
  pinned `@intentsolutions/core` 0.12.0. See #476.

### Fixed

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
