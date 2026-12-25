# Changelog

## [Unreleased]

### Added

- `j-rig import-evals` imports authored test cases with their assertions.
  `j-rig judge-replay` compares fixed outputs against reviewed labels, plans
  without provider calls by default, and supports explicit bounded execution
  including Cloudflare. See #450, #453 and #454.
- `eval --judge-requests-per-minute` paces native requests and retains pacing
  evidence. The opt-in `--execution-capability-profile text-only-v1` binds the
  execution context to evidence and requires matching prior evidence for
  profiled regression comparisons. See #452 and #480.
- A generic task definition may declare `headroom_ceiling` (same meaning and
  range as the skill spec field). `j-rig suite` judges each unified-report
  cell's headroom against its task's ceiling, and every cell now records the
  ceiling it used in an additive `headroom_ceiling` field (0.95 when none is
  declared). Headroom stays outside the rollout decision.

### Fixed

- **Runs and Grades now record when they were created, and `j-rig drift` no
  longer reports a skill as current when it cannot read the last run's age**
  (bd_000-projects-g0ziy.8.8). Every row in `skill_versions`, `runs`,
  `raw_runs`, `raw_run_artifacts`, `grades` and `artifacts` stored the literal
  text `(datetime('now'))` in `created_at` instead of a time. `j-rig drift`
  read that text as the last evaluation time, could not compute an age, and
  printed `stale: false` with `daysAgo: null` for every skill, however old its
  last run. New rows carry an ISO-8601 UTC timestamp. For a run written before
  this fix, `drift` uses the run's completion or start time; when none can be
  read it reports `stale: true`, `lastEval: null` and an additive
  `ageUnknown: true`. Existing rows are not rewritten. Regrade history
  (`getGradesForRun`) and the raw-run listing now return newest first by
  insertion when creation times are equal, and `j-rig report` prints `unknown`
  instead of a fragment of that text.
- **`j-rig drift --max-age` is read as a decimal number of days.** The option
  parser received the default (30) as its number base, so `--max-age 45` meant
  125 days and a non-numeric value disabled the check. Values that are not a
  whole number of days are now refused.
- **`--max-wall-ms` now also ends a hung Claude Code run and a hung batch call**
  (bd_000-projects-g0ziy.8.7). With `--execution-provider claude-code`, a hung
  `claude -p` subprocess ran to its own per-case timeout (300 s by default) and
  was then signed as a case-timeout `error` row (exit 2), whatever the run's
  wall-clock limit. The limit's AbortSignal now reaches the subprocess: its
  process group is killed at the remaining `max_wall_ms` and the run stops with
  a `max_wall_ms` budget stop (no verdict, no bundle row, exit 3).
  `Provider.batch` calls made under a budget carry the same signal on every
  request, and their in-band failures are recorded as the run's failure cause.
  One outcome changes as a result: a Claude Code case that fails outright (for
  example, exits without a result) is now recorded as the run's failure cause.
  When that failure leaves `--max-usd` or `--max-tokens` unenforceable, the run
  is reported as the provider failure (signed `error` row, exit 2) and no longer
  as a bare budget stop (exit 3), which is what spec 047 already required.
- **A `min_recall` that nothing can test is called out when the spec loads.**
  `trigger_thresholds.min_recall` on a spec with no `should_trigger` case has
  nothing to measure. Such a spec still loads; `eval`, `eval-batch`, `check` and
  `validate` now print a warning on stderr, and `validate --json` lists it under
  `warnings` (the key is present only when there is a warning).
- **A trigger threshold that evaluated nothing is no longer reported as passed**
  (bd_000-projects-g0ziy.8.9). Recall and precision default to 1 when they have
  nothing to divide by, so a declared `min_recall` on a run with no
  `should_trigger` outcome, or a declared `min_precision` when the skill was
  never selected, gave `trigger_gate.status: pass`. The status is now
  `not_measured`, the ratio in `trigger_gate` is `null`, and a warning naming
  the threshold is carried into the report and `gate_reasons`. The threshold is
  not enforced, as before; a measured miss on the other threshold still blocks.
  The advisory warning likewise prints `not measured` in place of a ratio that
  had no cases.
- **A `should_trigger` case that a sibling skill wins now counts against
  recall.** It was recorded as a sibling confusion and left out of the ratio, so
  a skill that lost every such case to a sibling reported recall 1 and met any
  `min_recall`. It is still recorded as a sibling confusion, and
  `false_negative_rate` counts it too. Recall in results can only go down, and
  only for a spec that declares `siblings` and loses a case to one.
- **`eval --rollout-file` no longer exports a cut-off answer as `completed`**
  (bd_000-projects-g0ziy.8.6). A functional case whose output stopped at the
  output-token limit, in a run that otherwise completed, is now exported with
  outcome status `truncated` plus an additive `output_token_limit`
  (`max_output_tokens`, `provider_stop_reason`). Complete, failed and timed-out
  outcomes keep their exact shape, and the run and export statuses are
  unchanged. Readers that only know the earlier statuses refuse `truncated`.
  The marker follows the recorded limit, which today is set on the Anthropic
  execution path only.
- `scaffold-spec --draft` on the Anthropic provider now calls the endpoint
  configured by `ANTHROPIC_BASE_URL`, like `j-rig eval` (through the Refiner
  provider registry).
- `--execution-reasoning-effort none` now takes effect on MiniMax. That
  endpoint ignores `reasoning_effort`, so the value was recorded in evidence
  without being applied; it is now sent as `thinking: {"type": "disabled"}`.
  `low`, `medium`, `high` and `max` are refused on MiniMax before any file or
  provider is touched, because MiniMax has no such modes. Other providers are
  unchanged. See #526.
- MiniMax is now recognised however it is reached. The rule above was keyed on
  the exact preset name, so MiniMax reached through the generic `LLM_BASE_URL` /
  `LLM_MODEL` / `LLM_API_KEY` triple (named by `LLM_PROVIDER`, default
  `openai-compatible`) still got the ignored `reasoning_effort` field and had
  the value recorded as applied. A config whose base URL is one of MiniMax's own
  API hosts, or whose name is `minimax` in any letter case, now gets the
  thinking switch and the same refusals. A third-party gateway serving a MiniMax
  model under another name is not recognised.
- **Fault causes are no longer masked by the budget** (bd_000-projects-g0ziy.8.3).
  Under `--max-usd`/`--max-tokens`, an HTTP 402, a 5xx, a timeout or an oversize
  response used to surface only as `max_usd … cannot be enforced`. The first
  provider failure is now recorded; the stop names it as its `cause`, and the
  model is reported as that failure (signed `error` row, `gate_reasons[0]`
  `provider_failure/<phase> [<provider> <category>]: … HTTP 402 payment required
  / insufficient balance: …`, exit 2). A priced model with a failed call is no
  longer called "no rate on file". The native adapters share one status mapping
  with the HTTP status at the head of every message; 5xx is the new
  `server_error` category, and a body over 8 MiB (`JRIG_MAX_RESPONSE_BYTES`) is
  refused as the new `response_too_large`.
- **`--max-wall-ms` aborts an in-flight call.** A hung call ran until the HTTP
  client's own timeout (304 s against a 90 s limit). Each guarded call now runs
  under an AbortSignal that fires at the limit; the run stops with a
  `max_wall_ms` reason (exit 3).
- **Trigger recall can gate release.** A recall of 0 left the decision at
  `ship` ("thresholds passed"). The optional spec field `trigger_thresholds`
  (`min_recall`, `min_precision`) now blocks a completed measurement below
  either threshold; without it trigger metrics are advisory and the report warns
  when routing was imperfect. Results carry `trigger_gate`.
- **`--regression-baseline` accepts the bundle `--emit-bundle` writes** (one
  model's row), as well as the legacy `[{ criterion_id, verdict }]` array.
  Multi-row, `error`, non-ground-truth and malformed bundles are refused.
- **`j-rig check` now flags a release-deciding judge criterion with no
  `judge_prompt`.** Without one the judge grades from the description alone; a
  real run blocked a good skill on every trial that way. `check` reads `--spec`
  or an `eval-spec.yaml` beside SKILL.md and warns for each `blocker` or
  `regression_critical` (sacred) judge criterion missing a prompt;
  `--strict-judge-prompts` makes those errors (exit 1). Deterministic and
  lower-severity criteria are not flagged. A spec beside SKILL.md that fails to
  load is a warning pointing at `j-rig validate`; an explicit `--spec` that fails
  to load is an error.
- **Eval headroom now says what it counts.** `report.headroom` /
  `metadata.headroom` from `j-rig eval` counted criterion×case rows as
  `trials` and built a 95% interval as if they were independent. The
  assessment now carries additive `trial_unit: "criterion_case_rows"` and a
  `unit_note`, and the console line says "criterion×case rows" and that the
  interval treats rows as independent. `trials`, `status` and
  `confidence_interval_95` keep their names and values, so existing consumers
  are unaffected. Unified-report cells count real runs (`independent_runs`).
- **Anthropic execution is no longer capped at 1024 output tokens.** Functional
  execution on the Anthropic path now uses the same budget as the
  OpenAI-compatible path: 8192 tokens, or `JRIG_MAX_OUTPUT_TOKENS`, from one
  shared helper. Trigger and judge budgets are unchanged. An Anthropic execution
  that stops on `max_tokens` with empty output is now an `output_token_limit`
  provider failure (signed `error` row, exit 2) instead of being graded. One that
  stops on `max_tokens` after emitting text is recorded on the case, listed in
  the result's `output_token_limits` and reported as an `output_token_limit:`
  warning in the printed warnings and the bundle's `gate_reasons`.
- `ANTHROPIC_BASE_URL` configures the Anthropic API origin (default
  `https://api.anthropic.com`; `/v1/messages` is appended), so a proxy can
  reconcile usage independently. Request pacing and recorded judge endpoint
  identity use the configured endpoint. An invalid value is refused.

- **An errored evaluation no longer reports `ship`.** When a provider failure
  makes an evaluation incomplete (signed `error` row, exit 2), the `--json`
  result's legacy `report.decision` and top-level `decision` used to be
  computed over the surviving criteria, so a run that graded nothing read
  `"ship"` / `All 0 criteria passed. Ready to ship.` They are now `block`, and
  `report.reasoning` and the first blocker name the failure. A run in which zero
  criteria were graded is also `block`. Consumers reading `report.decision`
  should still check `gate_decision` first.
- `--run-self-test` together with `--no-functional` is refused as a usage error
  (exit 1) before any provider call. The self-test used to run and its verdict
  was silently dropped, with the run still exiting 0.

- `j-rig validate` detects contracts from the parsed top-level
  `contract_version` field. A comment or nested field no longer selects the
  contract validator. See #443.

- Bind regression baselines to the actual bytes parsed, and reject duplicate
  profile IDs before evaluation. Partial execution diagnostics identify failed
  case positions after functional filtering. Total outages retain the existing
  diagnostic. Output-limit failures and fetch failures are distinguished.
  See #447, #449, #479, #481 and #486.
- Capture subscription execution attempts and settled usage on failure. Cost
  reports retain known subtotals and the count of calls with unknown usage.
  See #407 and #408.

### Changed

- Depend on `@intentsolutions/core` 0.14.0 (was 0.13.0). The bundled
  `@j-rig/core` reads evidence it did not produce with the kernel per-row
  reader (Core RFC 017 § 8): `readBundle` reports a row with an unknown value in
  a closed `gate-result/v1` member, or a statement of another predicate type,
  in a new `notValid` list instead of `errors`; such a row is never returned as
  a valid row. Malformed rows stay in `errors`. `--regression-baseline` refuses
  a baseline that is not valid or of another predicate type with a message
  naming the status and the finding, as it refused it before as a parse error.

- **Behaviour change for CLI callers: a `block` decision now exits 4.**
  `j-rig eval` used to exit 0 for every completed evaluation, including one whose
  rollout decision was `block`, so a CI step that trusted the exit status passed
  a blocked skill. It now exits 4 when at least one model decides `block`, after
  the JSON result and bundle are written. `ship`, `warn` and `obsolete_review`
  still exit 0; 1 (crash or usage), 2 (provider failure) and 3 (budget stop) are
  unchanged, and 3 and 2 take precedence over 4. Scripts that run `j-rig eval`
  under `set -e`, or treat any non-zero exit as a crash, must accept 4 as a
  completed evaluation if they need to keep the evidence. `j-rig eval-batch`
  counts an exit-4 skill as completed and exits 4 when none failed but one was
  blocked. The nightly roster and the audit-tests calibration workflow accept
  exit 4 and keep publishing the block. See the CLI README "Exit status" table.
- Depend on `@intentsolutions/core` 0.13.0 (was 0.11.0 in 0.5.1). Evidence the
  CLI reads but did not just produce is validated with the kernel's reader
  schemas: the profiled `--regression-baseline` Statement, and the bundled
  `readBundle`. A `gate-result/v1` predicate key the pinned kernel does not
  define is dropped instead of rejecting the row; every known field and
  cross-field rule is still enforced. Everything the CLI writes or signs keeps
  the strict writer schemas. See #505.

- Connect optimize failure analysis to stored Refiner experiments with explicit target mapping and source validation. Refs `bd_000-projects-214c.17` / #401.

## [0.5.1] - 2026-10-19

### Fixed

- Bundle the existing frontmatter parser without installing its unused
  argparse/sprintf-js command-line dependency chain. The private build
  workspace still reports the upstream advisory; it is not patched upstream.
- Bound MiniMax plan admission and one shared recovery for explicit rate-limit
  or no-output overload errors; preserve evaluator infrastructure failures as
  incomplete evidence. Completed requests and ambiguous timeouts are never
  automatically replayed.
- Bound stopped Claude Code process pipe draining and retain workspace receipts.
- Read an evidence file through the descriptor used to inspect it and return
  structured file-system errors.
- Consume Refiner 0.5.1 and include bundled dependency and package licenses.

### Changed

- Build with TypeScript 6 using the documented version-pinned tsup patch.
