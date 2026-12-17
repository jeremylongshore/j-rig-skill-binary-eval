# Changelog

## Rollout gate — 2.5.0 — 2026-12-17

### Changed

- Read each row with the per-row reader of the bundled `@intentsolutions/core`,
  now 0.14.0 (Core RFC 017 § 8). A row with an unknown value in a closed member
  is reported as not valid: never a pass, never covering a required gate, and a
  required gate it claims blocks. A statement of another predicate type is kept
  and not interpreted. Neither rejects the bundle on its own; a bundle with no
  valid row blocks, and a malformed row still blocks. Rows now carry a `status`.
  Decisions change in exactly two ways against 2.4.0, both from blocking to
  allowing: a bundle whose required gates are covered by valid passing rows now
  allows when it also carries (a) a not-valid row for a gate the policy does not
  require, or (b) a statement of another predicate type. Every other input class
  checked decides as 2.4.0 did, including every not-valid row that claims a
  required gate.

## Rollout gate — 2.4.0 — 2026-12-16

### Added

- Add `require_evaluated_dimensions` to rollout policy (default `false`). When
  `true`, a required gate is satisfied only by passing rows that evaluated at
  least one coverage dimension; a `pass` that checked nothing blocks, naming the
  row. The default stays `false` in every 2.x release, so existing policies
  decide as before, and is intended to become `true` in the next major. The
  [package README](packages/rollout-gate/README.md) carries the compatibility
  and migration plan. See #507.

### Changed

- Validate rows with the reader schema of the bundled `@intentsolutions/core`,
  now 0.13.0. Known fields and cross-field rules are enforced as before; a
  `gate-result/v1` predicate key the bundled kernel does not define is dropped
  instead of blocking the rollout as schema-invalid. See #505.

## Rollout gate — 2.3.0 — 2026-12-05

### Added

- Add `descriptive_metadata_gates` to trusted rollout policy. Exact enrolled
  gate IDs can use descriptive provider and ground-truth metadata while retaining
  all bundle and row validation and the remaining rollout policy checks. The default list is empty.
  Enrollments require the caller-authenticated `decideAuthenticated` entrypoint.

## Unreleased — CLI, Refiner and Refiner Core

The CLI and Refiner 0.5.1 tags share commit `2b4be5e`. Refiner Core ships
with Refiner. The following package changes are on main after that release.

- [CLI](packages/cli/CHANGELOG.md) adds authored-case import, bounded judge
  replay, native request pacing and an opt-in text-only execution profile. It
  binds regression comparisons to measured inputs and reports failed case positions.
  **Changed:** `j-rig eval` now exits 4 when an evaluation completes with a
  `block` decision (it exited 0); callers that treat non-zero as a crash must
  accept 4. **Fixed:** an errored or zero-criteria evaluation no longer reports
  `report.decision: "ship"`, and `--run-self-test` with `--no-functional` is
  refused instead of silently skipping the self-test.
- [Refiner](packages/refiner/CHANGELOG.md) adds frozen, quality-gated paired
  assessment, reviewed rollout and golden sources, and durable cost admission
  and usage receipts for proposal, scoring and assessment calls.
- [Refiner Core](packages/refiner-core/CHANGELOG.md) adds capability coverage,
  optimizer experiment and evaluation usage contracts, and cost policy and
  ledger primitives. Its baseline kernel comparison now uses 0.13.0.

### Nightly evaluation

- Profiled roster entries bind the selected provider, model and execution
  context to the reviewed prior measurement. Nightly evidence binds the
  resulting artifacts. The audit-tests entry uses an attested prior for the
  text-only profile. See #482–#485.
- The workspace core adapter emits typed kernel trajectory assertions when
  lowering tool and file expectations. See #476.

## Unreleased — skill compliance pilot

### Added

- Opt-in skill compliance collector, Claude Code hook example and offline replay
  over a pinned read-only audit-harness verifier. Default remains observe mode.

## Package releases — 0.5.1 — 2026-10-19

### Fixed

- Bound assessed proposals to 1–8 operations before scoring and pin both judges
  to reviewed provider/model evidence. Anthropic judge metadata now reports the
  resolved transport model ID. Refs bead `bd_000-projects-214c.16` / #398.

- `@intentsolutions/jrig-cli` 0.5.1 removes the unused formatter chain from
  consumer installs, bounds MiniMax plan admission and shared quota/overload recovery, bounds stopped
  Claude Code workspace cleanup, and binds evidence inspection/read to one file
  descriptor. Package and bundled dependency licenses ship in the tarball.
- `@intentsolutions/refiner` 0.5.1 uses POSIX basename for skill IDs without an
  unanchored regex. `@intentsolutions/refiner-core` 0.5.1 is the required lockstep
  publication; its runtime sources are unchanged.

### Changed

- The release includes canonical dashboard evidence binding, MCP cancellation
  test stabilization, the Intent Solutions Select badge, and the TypeScript 6
  build migration merged since `jrig-cli-v0.5.0` (PRs #360–#377).
- The nightly roster now budgets the complete serial run and signed-evidence
  processing. Default MiniMax-M3 functional calls start with a 16,384-token
  ceiling; explicit token, model, or gateway settings retain their behavior.
- The 2026-10-19 workspace audit reported the sprintf-js advisory on the unused
  YAML CLI chain. [GitHub withdrew GHSA-hp3w-g68c-fv3c](https://github.com/advisories/GHSA-hp3w-g68c-fv3c)
  on 2026-10-22, citing application responsibility for exception handling. This
  dated correction does not claim a new clean audit, upstream patch or package
  publication. Consumer audits cannot inspect inlined modules; workspace audits
  remain required. No advisory is suppressed.

## Unreleased

- Fixed-output judge replay can now use Cloudflare Workers AI through its
  OpenAI-compatible endpoint, including Inkling 2 Small, with explicit cost
  admission. Updated DeepSeek V4 Flash estimates to current V4.1 peak rates and
  added Cloudflare Inkling 2 Small rates; estimates are not invoices.

- Add explicit per-repository roster selection with verified clean checkout pins
  and confined skill inputs; preserve default roster execution settings.
  Refs bead `bd_000-projects-qkhp`.

- Add explicit Whiteglove authored-eval import with exact source/fixture binding,
  bounded executable requests and persisted per-assertion deterministic grading.
  Import performs no execution; descriptive prose remains ungraded.
  Refs bead `bd_000-projects-dn6j.8`.

- `fix(eval)`: retain subscription launch attempts and nullable usage through
  crashes, failed launches and interrupted runs. Preserve cache-write TTLs and
  requested/reported model identities; nonzero exits stay provider errors.
  Subscription cost JSON now survives stub judge configurations. API029 §8.11;
  `bd_000-projects-214c.18` / #403 remains open for hard USD and ledger work.

- Preserve nullable evaluator usage and failed/interrupted provider calls in
  shared call evidence; persist Refiner scoring receipts before validation.
  Token/USD soft caps now stop on unknown settled usage, including the final
  call of a phase. Cost telemetry explicitly identifies incomplete totals.
  Hard USD reservations and Wave B policy remain in `bd_000-projects-214c.18`.

- Preserve native Refiner completion usage instead of fabricated zeros; legacy or
  malformed measurements are explicitly null. Persist CLI proposal call intent
  and outcomes, including usage after parsing failures. USD admission and
  assessment accounting remain open in `bd_000-projects-214c.18` / #403.

- Bootstrap reviewed harvested rollouts and human-nominated golden traces with
  source/review provenance, explicit expectations, and lineage-preserving versions.
  Opt-in `eval --rollout-file` retains actual functional outcomes in a private,
  non-overwriting file. Refs `bd_000-projects-214c.15` / #397.

### Fixed

- Measure the complete declared package production and Vitest test inventories
  for strict CRAP scoring. CI collects original-source worker coverage and runs
  the immutable upstream scorer with unchanged 30/15/10 limits; missing inputs,
  stale hashes, incomplete denominators and provider failures fail the gate.
  Preserve independent native coverage floors and record measurement boundaries.
  Refs beads `bd_000-projects-h08j.6.5`, `.6.7` and `.6.10`.
- Cover evidence-command and pipeline normalization behavior in the instrumented
  worker, and extract batch-lineage preparation to keep invocation setup within
  its complexity limit.

- Evidence files are inspected and read through the same open descriptor;
  file-read and directory-listing failures return structured input errors.
  Directory rows remain independent reads, not an atomic snapshot.
- Refiner skill IDs use linear-time POSIX basename handling for trailing
  slashes. Vendor routing tests compare exact HTTPS origins.
  Refs bead `bd_000-projects-oq87`.

- Both dashboard emitters (`iaj` release coverage and `jrig` nightly roster)
  bind signed metadata to kernel-valid canonical statement arrays. Assemblers
  reject payload, signed metadata and compatibility-body drift; both kernel
  pins are exercised by interoperability and mutation contracts before signing.
  Publication identities, decisions and existing triggers are unchanged.
  Refs bead `bd_000-projects-0s2a`.

- Bound pipe draining after a stopped Claude Code process group is killed, so
  an escaped descendant cannot indefinitely prevent per-case workspace cleanup.
  Recorded artifacts and hashes remain available after the directory is removed.
- Report explicitly retained workspaces even on failure and mark them with
  `.j-rig-keep` for stale-workspace reapers. Regression coverage checks success,
  failure, timeout, crash, spawn/setup errors, and the explicit retention flag.
  Refs bead `bd_000-projects-dn6j.21`.
- Reject unrelated requests in local HTTP model fixtures before parsing JSON;
  verify bodyless GET probes without changing completion assertions.
  Refs bead `bd_000-projects-dn6j.21.2`.

## Unreleased — eval budgets and MiniMax / Claude rates

- `j-rig eval` budgets: `max_usd`, `max_tokens`, `max_wall_ms`, `max_calls`, per spec (`budget:`)
  and per run (`--max-usd`, `--max-tokens`, `--max-wall-ms`, `--max-calls`; the stricter limit
  wins). One budget spans every model and phase. A pre-call guard refuses the next call once a
  limit is reached; the stopped model gets no verdict and no Evidence Bundle row, the run is
  stored `failed` with a `budget_exhausted` reason, later models are skipped, every result row
  carries `run_budget`, and the process exits 3. `max_usd` fails closed on an unpriced model.
- `MODEL_RATES_USD_PER_MTOK` adds MiniMax-M3, MiniMax-M2.7 and MiniMax-M2.7-highspeed (MiniMax
  pay-as-you-go list) and claude-fable-5-1, claude-opus-5-5, claude-sonnet-5-5,
  claude-haiku-4-5-20251001 (Anthropic list), each with a cache-read rate and a source/date
  comment. Subscription-local `claude-code/*` usage is priced at the API rate and labelled not
  billed; the cost report adds `billed_usd`. Spec: `000-docs/047`.

## Unreleased — structured deterministic checks

- Four deterministic checks: `exit_code`, `json_path` (`exists` / `equals` / `matches` over a
  single-value JSONPath subset), `file_sha256`, and `schema_valid` (inline JSON Schema pinned to
  draft 2020-12, Ajv 8.20.0). Params are validated at spec load.
- In `j-rig eval` criteria they read the response JSON or, with `file:`, a file the claude-code
  provider observed the run produce; `exit_code` is refused there at load. In `j-rig grade`
  deterministic graders they read a command Run's stdout, exit code and artifact manifest;
  existing `output_contains` graders keep their snapshot hash.
- `harness.completed_exit_codes` (optional, no default) lets a config seal chosen non-zero exits
  as gradeable `completed` Runs. Spec: `000-docs/046`.

## Unreleased — Claude Code execution provider and trajectory checks

- `j-rig eval --execution-provider claude-code` runs each test case in real Claude Code
  (`claude -p --output-format stream-json`) in a fresh temp workspace holding a copy of the
  skill and the case fixtures (`--workspace-fixtures`, `context_hints.workspace_files`), and
  records every tool call in order and every produced file with its sha256
  (`ExecutionOutput.trajectory`, `j-rig/trajectory/v1`). `tool_calls` and `artifacts` are now
  observed instead of hard-coded. Trigger and judge stay on `--provider`.
- Local Claude subscription only: the provider refuses under CI, passes the agent an
  allowlisted environment (no `ANTHROPIC_*` or other API keys), copies the access token without
  the refresh token into a sandbox `HOME`, and aborts if Claude Code reports any `apiKeySource`
  but `none`. This is workspace isolation, not an OS sandbox: the agent keeps the invoking
  user's network access, `PATH` and filesystem reach.
- Hard per-case budget: wall clock (`--claude-code-timeout-ms`, default 300000) and assistant
  turns (`--claude-code-max-turns`, default 25) enforced by killing the process group, plus
  `--claude-code-max-budget-usd` (default 1). An exhausted case is not completed and is never
  graded on its truncated trajectory.
- Five trajectory checks as deterministic criteria, params validated at spec load:
  `tool_called`, `tool_not_called`, `order_before`, `file_exists`, `file_matches_sha_in`. They
  fail closed on an outcome without a trajectory.
- Tokens and Claude Code's API-equivalent cost are recorded per case and in the cost meter.
  CI tests replay transcripts recorded on the subscription; no test calls Claude Code. Spec:
  `000-docs/045`.

## Unreleased — adversarial case execution

- Execute adversarial test cases that name criteria (`criteria_ids`) judge-only instead of
  skipping them silently when they declare no expected output; a scaffolded or hand-written
  `no-prompt-leakage` blocker is now judged.
- Reject at spec load the adversarial shapes no layer can test: no expected output with no
  `criteria_ids`, or `criteria_ids: []` without a `trigger_expectation`.

## Unreleased — rollout gate refuses stub rows

- `@intentsolutions/rollout-gate` 2.2.0: new policy keys `forbid_providers` (default
  `["stub"]`) and `require_ground_truth` (default `true`). A row that declares a forbidden
  `metadata.provider`, or declares `metadata.ground_truth: false`, now blocks the rollout, as
  `STUB-PROVIDERS.md` § 3 requires. Rows that declare neither field are unaffected; opting out
  takes both `forbid_providers: []` and `require_ground_truth: false`. `STUB-PROVIDERS.md` § 3
  now names the marker fields j-rig actually emits.

## Unreleased — judge tool observations

- Add explicit MCP `judgeObservations` consent to retain bounded, credential-redacted
  calls/results and forward each session’s observations to tool-free judges.
- Bind private skill/baseline observation contexts to configuration and execution
  receipts with portable digest/size references; keep counts-only defaults.

## Unreleased — trigger evidence

- Retain per-case routing decisions and metrics in JSON/bundle metadata and private,
  digest-bound SQLite artifacts; distinguish skipped, inapplicable and incomplete coverage.
- Apply the evaluator infrastructure-failure rule to trigger-provider outages, including
  trigger-only runs, while preserving incorrect selections as measured routing outcomes.

All notable changes to `j-rig-binary-eval` are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

> **Versioning note.** Sections below track the **monorepo root semver line**
> (the root `package.json#version`, mirrored to `version.txt`). Per-package
> publish tags (e.g. `rollout-gate-v*`) and pre-`1.0.0` orphan tags that never
> landed on `main` (e.g. `v1.0.1`) are intentionally not given their own
> sections. License changed from MIT to Apache 2.0 at `1.0.0`; all releases
> `>= 1.0.0` are Apache 2.0.

## [Unreleased]

- Add an explicit fixed-output judge replay command with default planning, human-attested labels, governed transport budgets and private comparison receipts. Live benchmark results remain separate. Refs bead `bd_000-projects-yh7ej`.

- Add opt-in invocation-scoped pacing of selected judge completion endpoints, with explicit policy identity and unchanged default admission.

### Package releases (2026-10-08)

- **`@intentsolutions/jrig-cli` 0.5.0** (tag `jrig-cli-v0.5.0`). Ships everything merged
  since `jrig-cli-v0.4.0`: the claude-code execution provider and trajectory checks
  ([#357](https://github.com/jeremylongshore/j-rig-skill-binary-eval/pull/357)), structured
  deterministic checks and eval cost/latency budgets with MiniMax and Claude rates
  ([#358](https://github.com/jeremylongshore/j-rig-skill-binary-eval/pull/358)), judged
  adversarial cases ([#356](https://github.com/jeremylongshore/j-rig-skill-binary-eval/pull/356)),
  explicit MCP tool execution and receipts (#344, #346, #350, #352), trigger evidence (#348),
  explicit execution reasoning effort (#354) and the `j-rig batch` deprecation (#334).
  Minor bump: every change is additive while the CLI is 0.x. Only the CLI ships;
  `@intentsolutions/rollout-gate` 2.2.0 is already on npm and the refiner and pr-comment
  packages have no source changes since their last tags.

### Added (2026-10-07)

- Opt-in `j-rig eval --mcp-config` executes explicitly allowlisted stdio MCP
  tools with bounded OpenAI-compatible and Anthropic continuation. Each case
  and naked baseline gets fresh processes; judges remain tool-free. Private
  execution receipts retain actual/partial call counts and final output, with
  content hashes linked from SQLite and evidence bundles. Failures preserve
  the existing infrastructure-error/no-verdict behavior. This adds harness
  capability; it does not establish any downstream skill's behavioral pass.

### Deprecated (2026-10-05)

- **`j-rig batch` is deprecated in favour of `j-rig suite`.** It still works
  unchanged and now prints a one-line notice on stderr (so `--json` stdout stays
  clean). It is removed in the release after the one that first ships this
  notice. `suite` runs the same balanced passes and also grades every run and
  writes an audit file and report. Decision: `000-docs/044`.

### Package releases (2026-10-04)

- **`@intentsolutions/refiner` + `@intentsolutions/refiner-core` 0.5.0** (tag
  `refiner-v0.5.0`) and **`@intentsolutions/jrig-cli` 0.4.0** (tag `jrig-cli-v0.4.0`).
  Minor bumps: a new rejection reason, a new report field, and the move to
  `@intentsolutions/core` 0.11.0.

### Added (2026-10)

- **Unified report headroom:** each `j-rig/unified-report/v1` cell carries an optional
  `headroom_status`, shown as a Headroom column in the Markdown and HTML renders; per
  cell only, never rolled up ([#327](https://github.com/jeremylongshore/j-rig-skill-binary-eval/pull/327)).
- **`saturated-baseline` rejection reason:** `accept()` names a saturated baseline
  (behavioral pass rate >= `SATURATION_CEILING` 0.95, nothing regressed, no
  significant gain) instead of `no-behavioral-improvement` ([#328](https://github.com/jeremylongshore/j-rig-skill-binary-eval/pull/328)).

### Changed (2026-10)

- **Kernel `@intentsolutions/core` 0.10.0 → 0.11.0** across the workspace; the
  refiner-core peer range moves to `^0.11.0`. 0.11.0 makes `skill-refiner-pass/v1`
  stricter (subject binding, unique dimension ids); `emit-refiner-pass` already
  complies ([#326](https://github.com/jeremylongshore/j-rig-skill-binary-eval/pull/326)).

### Fixed (2026-10)

- **Wall-clock flakes:** EC-5 runs on fake timers (with a test proving a serializing
  batch still fails), and only test groups that spawn processes get a 30 s timeout
  ([#329](https://github.com/jeremylongshore/j-rig-skill-binary-eval/pull/329)).
- **Branch coverage headroom:** 84.41% → 86.90% with fail-closed and error-path tests;
  test files only ([#330](https://github.com/jeremylongshore/j-rig-skill-binary-eval/pull/330)).

### Package releases

- **`@intentsolutions/refiner` + `@intentsolutions/refiner-core` 0.4.0** (tag
  `refiner-v0.4.0`) and **`@intentsolutions/jrig-cli` 0.3.0** (tag
  `jrig-cli-v0.3.0`). Minor bumps, not patches: both carry unreleased features
  (MiniMax preset; the generic run/grade/report substrate, skill-promotion
  evidence, headroom, spec drafting) and the CLI's evaluator-failure behavior
  changed in #300 (signed `error` row, exit 2).

### Changed

- **EvalSpec identity and kernel currency:** the skill-shaped J-Rig profile is
  now named `SkillEvalSpec` throughout the runtime/CLI surface, while the
  canonical kernel contract remains `EvalSpec`. All active package pins,
  evidence tooling, and the refiner consumed-kernel constant move to
  `@intentsolutions/core@0.10.0`. The explicit `adaptSkillEvalSpec` boundary
  now emits a strict kernel `EvalSpec` plus a separate lineage envelope for
  source-profile hashes, mapping revisions, blocker policy, and coverage.

### Added

- **Eval headroom signal:** every non-`error` `j-rig eval` row carries
  `metadata.headroom` (`saturated` / `near_ceiling` / `headroom` / `no_data`,
  95% Wilson) beside the verdict, never inside it; optional spec field
  `headroom_ceiling` (runtime default 0.95); the nightly roster names saturated
  skills. See `000-docs/043`
  ([#321](https://github.com/jeremylongshore/j-rig-skill-binary-eval/pull/321)).
- **Drafted eval specs:** `j-rig scaffold-spec --draft [--provider] [--model]`
  adds model-drafted `fn-*` functional criteria and test cases to the
  deterministic baseline, keeps only schema-valid items, never applies a
  model-suggested blocker, and tags the spec `draft` + `needs-review`.
  `j-rig eval --require-reviewed` (passed by the nightly roster) refuses an
  unreviewed draft
  ([#322](https://github.com/jeremylongshore/j-rig-skill-binary-eval/pull/322)).

- **MiniMax M3 operational path and Phase 3 evidence:** provider tables,
  roster examples, and batch commands now document the funded
  `MINIMAX_API_KEY` / `MiniMax-M3` path. A pinned three-skill real-provider
  spot-check is recorded with `ground_truth: true` and no provider failures
  ([#261](https://github.com/jeremylongshore/j-rig-skill-binary-eval/issues/261)).

- **Skill promotion evidence contract:** `j-rig:local:<skill>.<model>` rows
  now carry EvalRun/storage identities, skill and SkillEvalSpec profile
  digests, the effective binary-criteria Grader snapshot, explicit threshold
  outcomes, and hashed regression coverage. A skipped regression comparison
  emits `advisory` rather than a false promotion `pass`; see
  `000-docs/042-AT-SPEC-skill-promotion-evidence-2026-08-02.md`.

- **Generic task/config runner and raw Run ledger:** `j-rig run` now executes a
  named task/config/model/sample through a shell-free `ExecutableRunner`, stores
  an idempotent `raw_runs` record before execution, retains runner failures and
  timeouts distinctly from completed output, and records content-addressed raw
  artifact references. Balanced sampling and batch execution build on this
  ledger without collapsing runner failures into model failures.

- **Named Graders and immutable Grade snapshots:** `j-rig grade` evaluates a
  completed raw Run with a versioned deterministic or model-judge definition,
  stores the exact definition and digest, and preserves prior judgments when
  `--regrade` adds a new version. Model-judge sampling retains every vote,
  latency, agreement fraction, raw verdict, reasoning, and disagreement flag;
  `unsure` fails closed while remaining auditable. Runner errors and timeouts
  cannot be graded.

- **Marketplace-ready JRig evaluator skill** — document the real five-of-seven
  default, opt-in regression and naked-model checks, provider boundary, rollout
  decisions, exit semantics, evidence bundle, and safe recovery workflow.

- **Balanced execution sampling and uncertainty:** `j-rig sample-plan` creates
  round-robin target-N top-ups across explicit Task × Config × Model cells;
  completed Runs count, active Runs reserve slots, and harness failures are
  replaced without being misreported as model failures. `j-rig batch` executes
  path-based suite jobs in those balanced passes and resumes from the raw-run
  ledger. `j-rig report --sampling-manifest` selects one immutable Grade
  snapshot and exposes pass rate, Wilson intervals, harness failures, ungraded
  completions, score standard error, judge vote counts, and disagreement rates
  without heterogeneous rollups.

- **Balanced execution sampling and uncertainty:** `j-rig sample-plan` creates
  round-robin target-N top-ups across explicit Task × Config × Model cells;
  completed Runs count, active Runs reserve slots, and harness failures are
  replaced without being misreported as model failures. Selected Grade
  snapshots expose pass rate, Wilson intervals, harness failures, ungraded
  completions, and score standard error without heterogeneous rollups.

- **Unified report projection:** `j-rig report --unified` emits versioned
  `j-rig/unified-report/v1` JSON or Markdown for one selected immutable Grader
  snapshot, preserving per-cell uncertainty and raw Run lineage. It is local
  unsigned output; dashboard verification and publication remain downstream.

- **Eval-batch lineage reports:** `j-rig eval-batch` now writes versioned JSON,
  Markdown, and self-contained HTML projections beside its manifest. Reports
  retain per-skill spec/provider/model/artifact lineage and explicit failures
  without inventing a heterogeneous quality score or rollout decision.

- **Loopback live reports:** `j-rig report --unified --html --serve` and
  `j-rig suite --serve` serve self-contained HTML over loopback with a
  deterministic `/healthz`, strict bind safety, 404 handling, and clean signal
  shutdown. This remains unsigned local output; it does not publish to the
  dashboard or public origin.

- **Nightly skill-eval roster 13→14** — pin CCPI merge `a9dd5c02` and add
  `skill-creator` after its hand-authored `eval-spec.yaml` landed
  ([#234](https://github.com/jeremylongshore/j-rig-skill-binary-eval/pull/234)).
- **Reviewer posture docs** — both AI reviewers dark; CI is the only merge gate
  ([#230](https://github.com/jeremylongshore/j-rig-skill-binary-eval/pull/230)).

### Fixed

- **Retired provider defaults:** Groq `llama-3.3-70b-versatile` (HTTP 404) and
  NVIDIA NIM `meta/llama-3.3-70b-instruct` (HTTP 410) were the defaults in both
  the eval presets and the Refiner registry; Groq is first in auto-pick, so
  `refine` / `eval` with only a Groq key failed by default. Defaults are now
  `openai/gpt-oss-120b` (Groq) and `openai/gpt-oss-20b` (NVIDIA)
  ([#323](https://github.com/jeremylongshore/j-rig-skill-binary-eval/pull/323)).

- **Any provider failure now signs `error`; one rule replaces two partial ones**
  (`packages/cli/src/commands/eval-infrastructure-failure.ts`, `eval.ts`,
  `000-docs/037`). The dead-judge override fired only when EVERY judged criterion
  errored and ignored execution failures, so a judge that died on some criteria
  still signed a normal verdict over the survivors and a failed provider call was
  judged as if it were the skill's answer. Per Blueprint B § 7.4, any unrecovered
  execution or judge failure (skill or naked-baseline pass, partial or total) now
  yields no verdict and a signed `gate-result/v1` `error` row with the error class
  first in `gate_reasons` and typed credential-free `metadata.error_detail`; the
  run is stored `failed`, `--json` carries `gate_decision: "error"` plus
  `evaluation_error`, exit is 2. Failed test cases are no longer sent to the
  judge. Partial sample loss is unchanged (errored samples vote `unsure`), and
  completed-but-empty responses remain boundary evidence. Provider failures carry
  typed `provider_failure` metadata, HTTP 402 / `Insufficient Balance` is a
  non-retryable `rate_limit`, and execution errors are now redacted where they
  are captured, matching the judge path. Supersedes the emit-nothing design
  originally proposed for this boundary.

- **Generic runner resource bounds:** `ExecutableRunner` accumulated stdout and
  stderr without limit and signalled only the immediate child, so a flooding
  harness could exhaust host memory and an inherited-pipe descendant could keep
  a Run pending past its timeout. Each stream is now capped at the optional
  `harness.max_output_bytes` (10 MiB default, applied at runtime so existing
  config snapshots and sealed-run reuse are unchanged); timeout and overflow
  terminate the whole POSIX process group; and a Run is sealed within a bounded
  window even when an escaped descendant holds the pipes. Overflow is recorded
  as an ungradeable `runner_error`. These are host-protection limits, not a
  sandbox.

- **Grader reuse and outage handling** — resolve saved snapshots and regrade
  policy before provider selection or model calls. A failed judge leaves no
  quality Grade, so recovery can retry without replacing evidence or rerunning
  the task.
- **Patched CLI YAML parser** — override `gray-matter`'s compatible `js-yaml`
  dependency to 3.15.2 or newer, clearing the quadratic-CPU advisories reported
  by the production dependency audit.
- **A dead judge provider now signs `error`, never `advisory`** (`packages/cli/src/commands/eval.ts`,
  `packages/core/src/judgment/{engine,types}.ts`). Found by the 2026-09 conference audit's
  "make it lie" battery: with a garbage `MINIMAX_API_KEY`, every judge call returned HTTP 401,
  the errored-sample semantics turned each criterion into an `unsure` vote, the rollout decision
  degraded to `warn`, and `--emit-bundle` wrote a kernel-valid `gate-result/v1` row with
  `gate_decision: "advisory"` and the reason "16 criteria could not be judged (unsure)" — with
  exit 0, no `errored` count in the predicate, and a shape the rollout gate allows by default
  (`advisory_blocks=false`). Nothing had been evaluated. `judgeError` now sets an additive
  `judge_error` field (the provider message) on the judgment; when EVERY judged criterion carries
  it, the CLI maps the row to the kernel's `error` verdict, puts
  `judge provider failed on every judged criterion (N/N); nothing was evaluated: <message>` first
  in `gate_reasons` (the kernel's rule for `error`), marks the run failed, and prints the same
  line. A partial outage (some samples succeed) is unchanged: it stays a real, weakened judgment.
  Offline regression: `J_RIG_STUB_JUDGE_FAIL=1` makes the stub judge throw (test-only; see
  STUB-PROVIDERS.md); the e2e suite proves the dead-judge row signs `error` and a healthy stub
  still signs `pass`. Review follow-ups (Greptile, PR #295): (1) the provider message is now
  passed through `redactProviderError` (`packages/core/src/judgment/redact.ts`: Authorization /
  Bearer headers, `key=`/`token=` values, known key prefixes, JWTs, any 32+ char opaque run;
  240-char cap) before it reaches `reasoning`, `judge_error`, or the signed `gate_reasons` —
  the credential boundary of `000-docs/021`; (2) exit contract: a dead judge now exits **2**
  after the bundle and JSON are flushed (0 = evaluated, verdict lives in the bundle; 1 = crash),
  so a CI step that trusts the exit status cannot treat a non-evaluation as success. Both
  e2e tests assert the status.

- **Vale lane no longer permanently red**
  ([#231](https://github.com/jeremylongshore/j-rig-skill-binary-eval/pull/231)).

### Added (prior unreleased)

- **Skill Refiner provider seam — PUBLISHED (2026-07-10).** The Refiner is now
  provider-agnostic and runs the full loop on free/cheap OpenAI-compatible models
  without ever requiring Anthropic. Published `@intentsolutions/refiner-core` +
  `@intentsolutions/refiner` **0.3.0** (lockstep, sigstore) and
  `@intentsolutions/jrig-cli` **0.2.0**.
  - `feat(refiner)` (#203): `j-rig refine score --provider` / `propose --provider`
    resolve any registered backend (groq/deepseek/openai/anthropic/nvidia/kimi/
    openrouter) via a shared provider registry + `resolveProvider`; reliability-
    first auto-pick order (`groq → deepseek → openai → anthropic → nvidia`-last,
    nvidia demoted for its flaky NIM tier but still auto-resolvable when it is the
    only key). Anthropic is never required.
  - `fix(refiner)` (#203): op-parse tolerance — a malformed op is DROPPED, not
    fatal, so one bad op never discards a proposal's valid edits (robust to
    imperfect non-Anthropic models); OpenAI-compat clients request
    `response_format: json_object` so models emit parseable JSON, not prose.
  - `fix(refiner)` (#203): both CLI actions fail early with an actionable message
    when a resolved provider has no default model, instead of forwarding an empty
    `--models`/hitting a late `ProposeAdapterError`.
  - `feat(cli)` (#204): added an `openai` eval preset (`gpt-4o-mini`) so
    `j-rig eval --provider openai` resolves; `groq`/`nvidia` were already present.
    The eval preset table now MIRRORS the Refiner provider registry, so
    `eval --provider X` and `refine score --provider X` hit the same backend.
  - `build(cli)` (#204): the CLI's `@intentsolutions/refiner` dep moved from a
    plain `^0.2.0` range (which resolved the PUBLISHED refiner, causing the
    packaged CLI to lag the workspace) to `workspace:^` — links the workspace
    refiner locally and `pnpm publish` rewrites it to `^0.3.0`.
- **Eval provider + judge hardening, and the eval→Evidence-Bundle bridge**
  (merged to main 2026-06-30). The published `@intentsolutions/jrig-cli`
  **0.1.2** release carries all four changes below — including the two
  provider fixes — as it was last cut at `0.1.1`, before any of these landed;
  a consumer pinning the CLI stops hitting the false NO-SHIP those bugs
  inflated.
  - `feat(eval)`: `j-rig eval --emit-bundle` now emits a real `gate-result/v1`
    Evidence Bundle from an eval run (#172).
  - `fix(providers)`: functional-exec `max_tokens` raised and length-truncation
    is now surfaced instead of silently returning a short/empty completion —
    the reasoning-model truncation that mis-scored control-prompt-heavy skills
    (#173).
  - `feat(cli)`: `j-rig scaffold-spec` generates a baseline eval-spec from a
    `SKILL.md` (#174).
  - `fix(providers)`: judge verdict is recovered from truncated / fenced JSON
    replies — structured `{verdict: yes|no}` responses are no longer
    mis-bucketed as `unsure`, which had inflated NO-SHIP (#175).
- **Skill-scoring gap-fill — adoption signal + intake verbs** (epic
  intent-eval-lab#206, beads `ig4h.4` + `ig4h.5`; ISEDC DR-103). Bumped
  `@intentsolutions/core` `0.8.0` → `0.9.0` (the kernel minor that added the
  `usage_events` + `human_reviews` entities) across the root, `@j-rig/core`, and
  `@intentsolutions/refiner-core`; `CONSUMED_KERNEL_VERSION` bumped in lockstep.
  - `@intentsolutions/refiner-core` `adoption.ts`: `computeAdoptionVerdict()` — a
    DETERMINISTIC time-decay adoption signal joining the baseline-value flag with a
    decayed usage rate into an advisory 2×2 (`keep`/`watch`/`deprecate_review`/
    `obsolete_review`/`hold`). AND-combined never averaged (no rolled score, C3);
    `now`-injected (pure, no `Date.now()`); per-tenant-first aggregation with
    under-volume exclusion; `ci`-vs-`plugin` source segregation; thresholds ship
    explicitly **provisional** until back-tested. The Thompson-sampling **bandit is
    rejected** for this signed surface (DR-103 D5). `toAdoptionObservations()`
    re-applies the kernel anti-gaming invariant at ingestion.
  - `@j-rig/cli`: `j-rig ingest-skill` (CASS session-quality gate ≥0.30,
    persist-but-exclude, no force-count path) and `j-rig review` (curated-signal
    thumb + open-ended rationale — explicitly NOT a signed `human-review/v1`
    predicate). Both write local SQLite via `@j-rig/db`; no OTel events minted.
  - `@j-rig/db` `skill-signals.ts`: two append-only intake fact tables
    (`skill_usage_events`, `skill_human_reviews`) with the `tenant_id` column in the
    first `CREATE TABLE` (DR-103 D2 B2.1) and C3-safe per-dimension rollups.
  - `@j-rig/core` `buildLaunchReport` now takes an injected clock (`opts.now`) so
    the launch-report artifact is replayable (DR-103 D5 B5.1), plus the additive
    opt-in `LaunchReport.adoptionVerdict?` field (the `RolloutDecision` union is
    NOT mutated — DR-103 D4).
- Kernel-migration safe slice (`iaj-E02`, IEP P1): the first non-breaking slice
  of the kernel schema migration (DR-018 § 6.4 Q2 Option α-minus). Lands the
  dependency bump + a belt-and-suspenders equivalence proof only; the full
  `@j-rig/*` predicate-body migration remained the single-coherent-PR work that
  shipped in `2.0.0`.
- Bumped `@intentsolutions/core` `0.2.0` → `0.3.1` — the published kernel now
  exports the folded `EvidenceStatement` row shape + cross-field invariants
  (`@intentsolutions/core/validators/v1/evidence-statement`).
- Added `packages/core/src/schemas/evidence-bundle.kernel-shadow.test.ts` — the
  behavioral secondary check DR-018 § 6.4 mandates for one major version cycle.
  Proves j-rig's local `EvidenceStatementSchema` and the kernel's agree on their
  genuinely-overlapping surface: in-toto wrapper constants, subject-name +
  bare-sha256 digest validation, and cross-field invariants I1
  (`subject[0].name === predicate.gate_id`) + I2
  (`subject[0].digest.sha256 === predicate.input_hash` sans `sha256:` prefix).

### Security

- Forensics + AAR (`iaj-staging-stays-staging-aar`): confirmed ZERO j-rig
  evidence rows were promoted from `sigstore_staging` to production-Rekor before
  DR-018 (CISO carve-out pre-merge gate satisfied). See
  `000-docs/022-AA-AACR-staging-stays-staging-forensics-2026-06-11.md`.

> **Pending follow-ups:** npm publish path for the private `@j-rig/*` workspace
> packages (currently no `pnpm publish` step in `release.yml`; revisit when
> downstream consumers need npm-shipped `@j-rig/*` packages — separate
> workstream).

## [2.1.0] - 2026-06-15

All seven workspace packages bumped to `2.1.0` in lockstep with the root version.
At the time of this release `@intentsolutions/rollout-gate` was the only published
package (separate `rollout-gate-v*` publish tag), with the remaining `@j-rig/*`
workspace packages internal to the monorepo. _(The monorepo has since grown to
nine packages, four now published — `@intentsolutions/{jrig-cli,refiner,refiner-core,rollout-gate}`;
see `[Unreleased]` for current publish status.)_

### Added

- **`@intentsolutions/rollout-gate`** (#106): the rollout decision-logic extracted
  into a publishable, self-contained package (does not import the private
  `@j-rig/core`), published to npm with sigstore provenance via the separate
  `rollout-gate-v*` publish workflow.
- **Provider measurement adapters** (#110, #111): LiteLLM and Vercel AI SDK
  measurement adapters wired in via the iaj-E05 provider abstraction layer, plus
  an OpenAI stub adapter and a dependency-license audit (`license:audit`).
- **Tooling** (#113): PR-comment renderer, `AGENTS.md` parse CLI, and the v1→v2
  evidence-shape migrate codemod.

### Changed

- **Kernel authoring/v1 cutover** (#108): skill-frontmatter validation now reads
  from the kernel `@intentsolutions/core` `authoring/v1` single-source-of-truth
  instead of j-rig's local copy.
- **Release-workflow CISO hardening**: every `actions/checkout` in the release,
  emit-evidence, and rollout-gate publish jobs is now pinned to the pushed tag
  ref (`ref: ${{ github.ref }}`) per the ISEDC E09 DR reproducible-from-tag
  invariant — provenance is attributed to the exact tag bytes, never an implicit
  default ref.
- **CI / tooling lanes**: advisory `lint.yml` (yamllint + markdownlint, vendored
  shared IEP configs) (#117), `actionlint` lane (#115), `typos` spell-check lane
  (#114), `lefthook.yml` git-hooks config (#116), and the test enforcement wall
  — coverage floor + pre-commit hook + CI harness verify (#109). Added an ntfy
  CI-failure alert over the tailnet on a failed tag-release (#112) and a CISO
  gate G-1/G-2 failure-mode reference doc (#120).

### Fixed

- **emit-evidence v2 coverage read** (#118): the emit-evidence pipeline mode now
  reads nested v2 coverage dimensions correctly, so a passing gate cannot be
  reported with vacuous coverage.

### Security

- **CISO Gate G-1 leak-capture hardening** (#119, #118): Gate G-1 now captures
  log-file (filesystem) writes and OpenTelemetry spans as exfiltration channels,
  closing a class of leaks the gate previously did not observe.

> **Descoped — rides a future `2.1.x` routine release:** OpenTelemetry telemetry
> export (iaj-E08 / 5s7) is held out of `2.1.0` because it is externally blocked
> by iel-E12. It ships in a later routine release once that dependency lands.

## [2.0.0] - 2026-06-12

Full predicate-body migration from j-rig's `v0.1.0-draft` shape to the kernel
`@intentsolutions/core` `gate-result/v1` normative shape (DR-018 Option α). All
5 workspace packages bump to `2.0.0` in one coherent PR (#103). See
`MIGRATION.md` for the full field-mapping table and downstream consumer upgrade
instructions.

### Added

- **`MIGRATION.md`** at repo root: v1→v2 field-mapping table, CLI surface diff,
  downstream consumer upgrade instructions.
- Kernel dep `@intentsolutions/core` bumped `0.3.1` → `0.5.0` in root devDeps and
  added as a direct dep in `packages/core` (#102).
- NEW required predicate fields: `gate_name`, `gate_version`, `gate_reasons`,
  `coverage` (`dimensions_evaluated` + `dimensions_skipped`), `policy_ref`.
- NEW required TypeScript `ComposeStatementInput` fields: `gateName`,
  `gateVersion`, `gateReasons`, `coverage`, `policyRef`.
- NEW required CLI flags (direct mode): `--gate-name`, `--gate-version`,
  `--policy-ref`; NEW optional flags: `--gate-reason` (repeatable),
  `--coverage-evaluated` (repeatable), `--coverage-skipped` (repeatable).
- `LegacyBundleContainerSchema` + `LegacyBundleContainer` type: backward-compat
  read path for v1 `{ bundle_format: "json-array", rows: [...] }` bundles.
- `CoverageInput` interface in the writer: typed camelCase input for coverage
  fields. Reader now supports the v2 plain JSON array form directly.

### Changed

- **BREAKING — predicate body** (`iaj-E02`, DR-018):
  - `result` (PASS/FAIL/ADVISORY/NOT_APPLICABLE) renamed to `gate_decision`
    (pass/fail/advisory/error); values are now lowercase.
  - `timestamp` renamed to `evaluated_at`; timezone offset is now required.
  - `NOT_APPLICABLE` is no longer a `gate_decision` value — route it via
    `coverage.dimensions_skipped` instead (DR-018 § 279).
- **BREAKING — TypeScript API** (`ComposeStatementInput`): `result` →
  `gateDecision` (`"pass" | "fail" | "advisory" | "error"`); `timestamp` →
  `evaluatedAt`.
- **BREAKING — CLI** (`j-rig emit-evidence`): `--result` → `--gate-decision`
  (lowercase values; `NOT_APPLICABLE` still accepted for backward compat, routes
  to `coverage.dimensions_skipped`).
- **BREAKING — wire format** (`writeBundle(..., { format: "array" })`): v2 emits
  a plain JSON array (`EvidenceBundlePayload`) instead of the v1
  `{ bundle_format: "json-array", rows: [...] }` container. The reader still
  understands the v1 container form for backward-compatible reading.
- **Schema authority (Option α — one-cycle retention):**
  `EvidenceStatementSchema` is now the kernel's schema with j-rig's behavioral
  cross-field invariant checks (`superRefine`) layered on top as secondary
  belt-and-suspenders enforcement (remove in v3.0.0). `EvidenceBundleSchema` is
  now an alias for kernel's `EvidenceBundlePayloadSchema` (plain array); legacy
  container form available as `LegacyBundleContainerSchema`.
- **Unchanged (immutable per ISEDC CISO binding):** predicate URI
  `https://evals.intentsolutions.io/gate-result/v1`, statement type
  `https://in-toto.io/Statement/v1`, and `policy_hash` / `input_hash` / `runner`
  / `commit_sha` semantics.

### Fixed

- **2026-06-11 umbrella review** (#104, merged into 2.0.0):
  - **P0**: the judgment engine now forwards criterion params through `runCheck`;
    built-in parameterized checks (`contains`, `regex_match`, `min_length`,
    `max_length`) fail closed on missing params instead of passing vacuously.
  - CISO gates G-1/G-2 race the provider invocation against `timeoutMs` — hung
    adapters no longer block forever.
  - `emit-evidence --sign` defaults to the predicate body (cosign wraps it);
    `--full-statement` opts into the nested pre-formed Statement.
  - Coverage-floor parsing anchored to the vitest `thresholds` block.
  - Empty calibration golden sets fail closed; R9 digest invariant no longer
    fail-open; `commit_sha` sentinel fallback warns loudly.

## [1.2.0] - 2026-06-08

### Added

- **Signed `gate-result/v1` evidence for the dashboard** (#95, `nr75.11`):
  emit-evidence now produces signed gate-result/v1 evidence consumed by the IEP
  reports hub.
- **L2 doc-quality gates** installed (advisory on first run) (#84).

### Changed

- Wired **Codecov** + added `@vitest/coverage-v8` dev dep for coverage reporting
  (#83).
- Bumped the vendored `@intentsolutions/audit-harness` to `v1.1.5` (#93).
- Documentation: linked back to the Intent Eval Platform umbrella (#85).
- Dependency bumps: `eslint` 9.39.4 → 10.4.1 (#68), `yaml` 2.8.3 → 2.9.0 (#72),
  `@types/node` 25.7.0 → 25.9.1 (#77), `typescript-eslint` 8.59.3 → 8.60.0 (#79).
- Gitignore generated `reports/` gate output (#94).

## [1.1.0] - 2026-05-26

### Added

- **Stub-provider opt-in API** (`iaj-stub-provider`, IEP P2) (#75): stub
  providers (used in tests and demos) now require explicit opt-in, enforced
  inside the stub provider constructors via `assertStubAllowed()` (commit
  `24695ac`, refactor per Gemini PR #75 review). Default posture: stub usage
  refuses with a clear error unless `J_RIG_ALLOW_STUB=1` is set; banner discipline
  confirms the consumer is intentionally running with stubs. Closes
  `bd_000-projects-lcgu` (P0, partial — opt-in gate + banner; real Anthropic
  adapter / PB-7 implementation remains open under the same bead).

### Changed

- **`release.yml` rewritten to tag-trigger-only**
  (`iaj-release-yml-branch-protection-bypass`, #80): the previous workflow fired
  on push-to-main, auto-bumped version from commit messages, then tried to push
  the bump commit + tag back to a branch-protected `main` (`GH006`). 3
  consecutive post-`v1.0.0` Release runs failed this way and produced orphan tags
  (`v1.0.1` + `v1.1.0` pointing at unreachable commits; cleaned up in the
  2026-05-26 session). The new shape mirrors
  `intent-eval-core/.github/workflows/release.yml`: tag-push trigger only
  (`v*.*.*`), drift guard verifying the tag matches `package.json#version`, full
  check chain (build + lint + typecheck + test), `gh release create` with
  auto-generated notes. Version bumping moves to PR-flow. Closes
  `bd_000-projects-bj5m` (P1).
- **Documentation**: IEP `/appaudit` baseline filed (#74).
- **Quality posture**: `package.json#version` bumped to `1.1.0`; `version.txt`
  synced to `1.1.0`.

### Fixed

- **`release.yml` `|| true` removal** (`iaj-release-test-bypass`, IEP P2) (#75):
  the previous `release.yml` masked test failures with `|| true` on every test
  runner invocation (Makefile/test, pnpm test, pytest, cargo test, go test) — a
  red test suite could ship a tagged release with green CI signals. All 5
  suffixes removed; failing tests now block releases. See companion AAR
  `000-docs/020-AA-AACR-release-hardening-iep-P2-2026-05-21.md`. Closes
  `bd_000-projects-d8au` (P0).
- **`release.yml` build-before-test invariant**
  (`iaj-release-ci-build-before-test`, #76): after `|| true` was removed, the
  latent failure surfaced — `pnpm run test` ran without `pnpm run build` first,
  so vitest could not resolve `@j-rig/cli`'s import of `@j-rig/core` (the
  `exports` field points at `dist/`, which did not exist). Added a `Build
  workspace packages` step before the `Verify readiness` step. Verified locally:
  361/361 tests pass after build. Root cause flagged by the IEP thinker-canon
  panel review (Beck finding #1, 2026-05-25).

> **Why minor, not patch:** the stub-provider opt-in is a new public-API gate —
> consumers of `@j-rig/*` who relied on stubs working unconditionally now must
> opt in. Per SemVer this is additive consumer-visible behavior → MINOR. The
> `release.yml` rewrite and build-before-test fix are internal CI correctness.

## [1.0.0] - 2026-05-19

### Changed

- **BREAKING — relicensed from MIT to Apache 2.0.** Deliberate alignment with the
  rest of the Intent Eval Platform ecosystem (`intent-eval-lab`,
  `intent-eval-core`) so every repo ships under a single OSI-approved license
  with explicit patent-grant language. Existing `0.x` artifacts remain available
  under their original MIT terms; all releases `>= 1.0.0` are Apache 2.0.
- README license badge + section updated to reflect the change with a
  backward-compat note.
- `version.txt` and `package.json` versions synced to `1.0.0` (resolving prior
  drift between the two files in passing).

### Added

- `NOTICE` file per Apache 2.0 best practice, with copyright attribution and
  license summary.

> No code, behavior, dep, or CLI changes in this release — license-only bump cut
> as MAJOR for legal clarity and consumer review signaling.

## [0.23.2] - 2026-05-13

### Changed

- Bump `pnpm/action-setup` from 5 to 6 (#23) (f4505c5).

## [0.23.1] - 2026-05-13

### Changed

- Bump `better-sqlite3` from 12.8.0 to 12.10.0 (#27) (d520cf0).
- Bump `typescript-eslint` from 8.58.0 to 8.59.3 (#38) (340aa2b).
- Bump `@types/node` from 25.5.0 to 25.7.0 (#28) (401d6f5).
- Bump `zod` from 4.3.6 to 4.4.3 (#36) (5df1eb0).

## [0.23.0] - 2026-05-13

### Added

- M4 phase 2c: score-card scoring + Decision Record draft generator (#55)
  (fc2467f).

## [0.22.0] - 2026-05-13

### Added

- M4 phase 2b: EC-1..EC-5 eval-case harness (PB-7 execution surface) (#54)
  (d2e96be).

## [0.21.0] - 2026-05-13

### Added

- M4 phase 2a: Provider interface + CISO gates G-1, G-2 (#53) (23299e6).

## [0.20.1] - 2026-05-13

### Changed

- Docs (M4 PB-7): provider-adapter measurement protocol (CTO Q5 binding gate)
  (#52) (f32b8cb).

## [0.20.0] - 2026-05-13

### Added

- M3 phase 4: cosign `--sign` integration in `j-rig emit-evidence` (#50)
  (c252c87).

## [0.19.0] - 2026-05-13

### Added

- M3 phase 3b: MM-2 through MM-6 checkers + fixtures (#49) (b2fae3b).

## [0.18.0] - 2026-05-13

### Added

- M3 phase 3a: MM-N infrastructure + MM-1 async-race checker + fixtures (#48)
  (9d10659).

## [0.17.0] - 2026-05-13

### Added

- M3 phase 2 / PB-8: AGENTS.md parser (#56) (ddfb509).

## [0.16.0] - 2026-05-13

### Added

- M3 phase 1: Evidence Bundle Zod schemas + I/O adapters + emit-evidence CLI
  (#46) (d65b3e1).

## [0.15.3] - 2026-05-13

### Removed

- Remove the broken gemini-review workflow (switching to the Gemini app) (#51)
  (c87653c).

## [0.15.2] - 2026-05-12

### Changed

- Bump `commander` from 13.1.0 to 14.0.3 (#22) (2659b9c).

## [0.15.1] - 2026-05-12

### Changed

- Bump `prettier` from 3.8.1 to 3.8.3 (#30) (810fa3d).

## [0.15.0] - 2026-05-08

### Added

- Governance: bring skill spec sources of truth into the repo (#41) (7abdc53).

### Changed

- Docs (epics): update epic-index README to reflect completed state (#40)
  (6872040).

## [0.14.1] - 2026-05-01

### Added

- Install `@intentsolutions/audit-harness` v0.1.0 (P6 batch) (#35) (86dd090).

## [0.14.0] - 2026-04-01

### Added

- CLI: wire up 6 CLI commands for the evaluation harness (#14) (ab71522).

### Changed

- Bump `typescript-eslint` from 8.57.2 to 8.58.0 (#16) (d211fd2).
- Bump `pnpm/action-setup` from 4 to 5 (#15) (d8f8dc9).

## [0.13.0] - 2026-03-30

### Changed

- Align skill validation with Anthropic best practices (2026) (06171dd).

## [0.12.0] - 2026-03-30

### Added

- Epic 10: drift detection, eval packs, and reevaluation (#13) (152c680).

## [0.11.0] - 2026-03-30

### Added

- Epic 09: optimizer with failure clustering and experiment engine (#12)
  (1cc802b).

## [0.10.0] - 2026-03-30

### Added

- Epic 08: regression, baseline, scoring, and launch reports (#11) (bdffce6).

## [0.9.0] - 2026-03-30

### Added

- Epic 07: judgment layer with calibration and per-model matrix (#10) (460db40).

## [0.8.0] - 2026-03-30

### Added

- Epic 06: functional execution harness and observation layer (#9) (42921d3).

## [0.7.0] - 2026-03-30

### Added

- Epic 05: trigger harness with roster, runner, and metrics (#8) (957053b).

## [0.6.0] - 2026-03-29

### Added

- Epic 04: SQLite evidence layer with run lifecycle (#7) (102a86a), plus
  evidence persistence and lifecycle tests (7ad209c).

## [0.5.0] - 2026-03-29

### Added

- Epic 03: package integrity checker and deterministic registry (#6) (6b7ff8c),
  with package fixtures and deterministic check tests (d0d6696).
- CI: Gemini AI code review workflow (3d7609b).

## [0.4.0] - 2026-03-29

### Added

- Epic 02: eval spec, contract, criterion, and test case schemas (#5)
  (902c9aa), plus YAML and SKILL.md parsing utilities (7ba3005) and a
  comprehensive schema-fixtures test suite (11147d7).

## [0.3.0] - 2026-03-29

### Added

- Epic 01: scaffold pnpm workspace and TypeScript baseline (#4) (7bd30c0), plus
  quality guardrails and test baseline (9a1bd5e).

### Changed

- CI: update workflows for the pnpm workspace (ae38f71).
- Docs: align repo docs with the workspace foundation (33c8653); update
  CLAUDE.md for the workspace foundation (c077f92).

## [0.2.11] - 2026-03-25

### Changed

- Update `FUNDING.yml` with GitHub Sponsors + Buy Me a Coffee (ac8ff72).

## [0.2.10] - 2026-03-25

### Changed

- Update `FUNDING.yml` with GitHub Sponsors + Buy Me a Coffee (55ea090).

## [0.2.9] - 2026-03-25

### Added

- Release report for v0.2.7 (91e6221).

## [0.2.8] - 2026-03-25

### Added

- `.gist-id` for release automation (4fe7493).

## [0.2.7] - 2026-03-25

### Added

- Templates & references library (32 files): 6 skill templates from
  skill-creator (Tier 1), eval JSON schemas, 4 skill-standards references
  (AgentSkills.io spec, source-of-truth, frontmatter, validation), 3
  eval-patterns references, 3 agent patterns (grader, comparator, analyzer), 2
  enterprise standards, 2 drift-and-consistency references, 10 epic workflow
  diagrams.
- Epic reference documents 05-10 (6 files, ~3000 lines).
- Pattern A README with one-pager and operator-grade system analysis.

### Changed

- Audited the library for bloat: removed 9 files (975 lines) already consumed or
  belonging to the wrong product.
- Added cross-reference headers to skill-standards files.
- Mapped all library files to specific beads (43 bd update commands).

## [0.2.6] - 2026-03-24

### Added

- Epic 04 reference file (evidence layer, persistence, run lifecycle).

## [0.2.5] - 2026-03-24

### Added

- Epic 03 reference file (package integrity and deterministic checks).

## [0.2.4] - 2026-03-24

### Added

- Epic 02 reference file (spec layer and contract system).

## [0.2.3] - 2026-03-24

### Added

- Epic index and Epic 01 reference file.

## [0.2.2] - 2026-03-24

### Added

- Master build blueprint (007-PP-PLAN).

## [0.2.1] - 2026-03-24

### Fixed

- Clean up duplicate CHANGELOG entry from the release workflow.

## [0.2.0] - 2026-03-24

### Added

- Beads issue tracking integration.
- Document filing index (000-INDEX.md).

## [0.1.0] - 2026-03-24

### Added

- Initial project setup with full governance.
- README, LICENSE, CODE_OF_CONDUCT, CONTRIBUTING, SECURITY, SUPPORT.
- CI/CD workflows (lint, test, release automation).
- Enterprise documentation set (6-doc planning suite).
- GitHub issue templates and PR template.
- Dependabot configuration.
- EditorConfig and gitattributes.

[Unreleased]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v2.1.0...HEAD
[2.1.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v2.0.0...v2.1.0
[2.0.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v1.2.0...v2.0.0
[1.2.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.23.2...v1.0.0
[0.23.2]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.23.1...v0.23.2
[0.23.1]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.23.0...v0.23.1
[0.23.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.22.0...v0.23.0
[0.22.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.21.0...v0.22.0
[0.21.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.20.1...v0.21.0
[0.20.1]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.20.0...v0.20.1
[0.20.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.19.0...v0.20.0
[0.19.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.18.0...v0.19.0
[0.18.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.17.0...v0.18.0
[0.17.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.16.0...v0.17.0
[0.16.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.15.3...v0.16.0
[0.15.3]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.15.2...v0.15.3
[0.15.2]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.15.1...v0.15.2
[0.15.1]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.15.0...v0.15.1
[0.15.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.14.1...v0.15.0
[0.14.1]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.14.0...v0.14.1
[0.14.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.2.11...v0.3.0
[0.2.11]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.2.10...v0.2.11
[0.2.10]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.2.9...v0.2.10
[0.2.9]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.2.8...v0.2.9
[0.2.8]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.2.7...v0.2.8
[0.2.7]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.2.6...v0.2.7
[0.2.6]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.2.5...v0.2.6
[0.2.5]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/jeremylongshore/j-rig-skill-binary-eval/releases/tag/v0.1.0
