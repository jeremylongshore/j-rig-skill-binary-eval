# Rollout gate changelog

## 2.3.0 — 2026-12-05

### Added

- `decideAuthenticated()` supports a protected, exact-ID `descriptive_metadata_gates` list. Authenticate every row and authorize its signer for the enrolled IDs before using this entrypoint. A listed gate may use provider and ground-truth metadata to describe its subject. Required passes, forbidden decisions and the other policy checks still apply.

### Changed

- Raw `decide()` refuses a nonempty enrollment. An omitted or empty list preserves existing behavior. Existing annotated TypeScript policy literals remain accepted.
- The Node ESM package bundles the evidence runtime without initializing tracing. Bundled code includes fast-uri 3.1.9 and its accompanying license text.
