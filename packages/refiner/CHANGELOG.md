# Changelog

## [Unreleased]

- Governed cost admission accepts MiniMax's `thinking` switch on a request body,
  in exactly its two forms (`{"type": "disabled"}` and `{"type": "adaptive"}`).
  The CLI sends that field for `--execution-reasoning-effort none` on MiniMax,
  and the transport allowlist refused it, so every such call under a cost policy
  stopped at admission. Any other `thinking` value is still refused.

- Add explicit cost policy, durable reservation ledger and proposer
  transport admission across propose/score/assess, including judge retries,
  outcome/quarantine/P0 receipts, cumulative token/attempt limits and OTel
  correlation, including cumulative cost per accept. Refs
  `bd_000-projects-214c.18` / #403; see API029 §8.12.

- Assess optimizer experiments with fresh quality-gated scoring, target improvement and per-item nonregression; append immutable resolutions. Refs `bd_000-projects-214c.17` / #401.

- Bound assessed proposals to 1–8 operations before scoring and pin both judges
  to reviewed provider/model evidence. Anthropic judge metadata now reports the
  resolved transport model ID. Refs bead `bd_000-projects-214c.16` / #398.

### Added

- Bootstrap reviewed harvested rollouts and human-nominated golden traces with
  source/review provenance, explicit expectations, and lineage-preserving versions.
  Opt-in `eval --rollout-file` retains actual functional outcomes in a private,
  non-overwriting file. Refs `bd_000-projects-214c.15` / #397.

- `assessProposal` and `refine assess` enforce reviewed capability, leakage,
  calibration, and freshness evidence before fresh paired scoring. Completed
  assessments retain their full inputs and policy; the existing schema and
  statistical decision gate decides acceptance without moving the best pointer.

- `scoreWithEvidence` returns a freshly scored record and complete per-item
  results. Adversarial eval items produce an independently measured
  `adversarial_pass_rate` dimension; missing or inconsistent item evidence fails
  before producing a score.

### Changed

- `refine propose` records intent before calling the provider and retains
  measured usage even when output parsing fails. `refine score` and
  `refine assess` persist evaluator outcomes before parsing scores, including
  spend on a completed baseline when the candidate fails. See #406 and #407.

### Fixed

- `refine bootstrap --harvest-file` no longer risks treating a cut-off answer as
  a complete one (bd_000-projects-g0ziy.8.6). A rollout outcome exported with
  status `truncated` is never a harvest candidate: the run's complete cases stay
  usable, a review label naming the truncated case is refused with a message
  that says so, and a `completed` outcome that still carries
  `output_token_limit` is refused as inconsistent.
- The Anthropic proposer honours `ANTHROPIC_BASE_URL` (an API origin;
  `/v1/messages` is appended), the same variable and rule as `j-rig eval`.
  `resolveProvider` applies it and the new exported
  `resolveAnthropicMessagesUrl()` exposes the rule. Unset, the endpoint is
  unchanged; a value that is not an `http(s)` URL is refused without being
  echoed. `LLM_BASE_URL` still applies to OpenAI-compatible providers only.
- Bind scoring to the supplied frozen document and eval-set content instead of
  labeling a default directory evaluation with unrelated hashes. Validate input
  identity, explicit item expectations, and complete real-provider scorecards.
- Add `refine score --eval-set-file` for reviewed frozen inputs. Bootstrap drafts
  without expectations now fail before evaluator calls or score persistence.
- Isolate scoring files/database in private temporary storage and remove them
  after evaluator success or failure. Historical records remain unchanged.

## [0.5.1] - 2026-10-19

### Fixed

- Derive skill IDs with POSIX basename handling instead of an unanchored
  trailing-slash regex; preserve existing IDs and fallback behavior.
- Include the package license in the published artifact.
