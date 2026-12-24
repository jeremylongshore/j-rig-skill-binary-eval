# Nightly provider admission

The default roster keeps all 14 skills, MiniMax-M3, five judge samples and the
pinned corpus. `JRIG_MINIMAX_PLAN_ADMISSION=1` enables quota admission for the
canonical MiniMax endpoint in the nightly workflow. Other providers and ordinary
CLI invocations keep their existing behavior.

The policy serializes provider requests and spaces their starts by at least one
second. Before the first request, and at most every 30 seconds thereafter, it
reads the existing key's plan quota. Logs contain only explicit remaining
percentages and reset timestamps. Credentials, prompts, provider response bodies
and account identifiers are never logged by admission.

A zero remaining percentage prevents a completion request. Admission can wait
once per provider instance (one per default-roster skill) for a reset within
70 seconds, then must obtain a fresh positive quota reading. A longer exhausted window, unavailable quota, or an
ambiguous legacy response fails closed. The parser deliberately does not infer
remaining allowance from `*_usage_count`: MiniMax's own CLI documents conflicting
interpretations of those older fields. It accepts explicit percentages for the
exact model, `MiniMax-M*`, or the current `general` pool.

An explicit HTTP 429 uses that same recovery allowance. It checks
quota again, waits up to 70 seconds (respecting a longer `Retry-After` by refusing
the retry), and checks quota before retrying the rejected request. A second 429
opens the circuit for queued calls. An explicit overload code 2064 on HTTP 503
or 529 may use that **same single allowance**, after a 30-second cooldown and
fresh positive quota check. The overload body must have no `choices` or `usage`
field; a generic 5xx, a timeout, or a completed response is never replayed.
`Retry-After` is respected up to the shared 70-second bound. An unsuccessful
retry keeps queued calls blocked. This can add at most one request per skill;
it does not grant separate retries for quota and overload failures. Caller
cancellation includes queueing and waits. No key replacement, provider fallback,
purchase or billing change occurs.

The 120-second default judge deadline and 20-minute per-skill bound remain.
The workflow allows 300 minutes: 14 serial skills × 20 minutes, plus 20 minutes
for setup and evidence emission/signing/verification. A deterministic test
checks the workflow budget against the actual roster length and runner limit.
This is a ceiling, not a claim that a healthy run should take five hours.

The default nightly MiniMax-M3 functional calls start with a 16,384-token output
budget instead of 8,192, through the existing `JRIG_MAX_OUTPUT_TOKENS` setting.
Explicit token, model, or gateway settings win; other providers and models keep
their existing defaults. The higher ceiling can increase per-call usage and runtime,
but quota admission and the per-skill deadline still apply. It does not change
judge sampling, model identity, thinking mode, corpus, criteria, or promotion
gates. A completed response that exhausted its budget is still an infrastructure
error and is never automatically replayed.

A roster skill may carry two reviewed execution settings. Both apply to that
skill only, and only on the roster's own provider and model: a model or gateway
override turns them off, and other providers are untouched.

- `maxOutputTokens` (an integer above 16,384 and at most 131,072) replaces the
  default budget; an explicit `JRIG_MAX_OUTPUT_TOKENS` still wins. `skill-creator`
  runs at 32,768 since 2026-12-20: one of its answers needs about 22,700 tokens.
- `executionReasoningEffort` is passed as `--execution-reasoning-effort`. The CLI
  records the value in its own statement (`metadata.execution_parameters`, kept in
  the `roster-outputs` artifact for 14 days) and in the grader fingerprint. The
  nightly's published signed row does **not** carry it: `ci/emit-evidence` builds
  that row from the decision, reasons and policy hash only, so from the signed
  evidence alone the setting is recoverable only through the source commit and
  this roster file. `hubspot-warehouse-sync` and `sentry-data-handling` run with
  `none` since 2026-12-22. On their first case
  MiniMax-M3 drafts the whole answer inside its hidden reasoning and spends the
  entire budget there, at 16,384 and at 32,768 alike, so a larger budget cannot
  help (j-rig#526). With thinking off the same cases finish in about 8,400 and
  4,300 tokens. On MiniMax `none` is sent as `thinking: {"type": "disabled"}`,
  the only reasoning control that endpoint honors.

`audit-tests` keeps the defaults its reviewed calibration was collected at.
Incomplete evaluations remain `error`; behavioral failures remain `fail`, and the
existing signing and verification pipeline preserves both. A green Actions job
alone is not evidence that all evaluations completed.

## Signed rollout rows (weekly)

Besides the dashboard signing path that every run keeps, the workflow publishes
exact-v1 signed rollout rows (new transparency-log entries, retained 14 days as
`rollout-signed-rows-<sha>-<run>-<attempt>`) on two occasions: a dispatch with
`emit_verified_rows=true`, and the scheduled Sunday run. The schedule has two cron
entries with the same time, one for Monday to Saturday and one for Sunday, and the
decision reads which entry fired. It never reads the clock, so a Sunday run that
starts late or is re-run on another day still publishes, and a weekday run never
does. On the schedule, a failure of this signing step does not stop the dashboard
path: the provenance receipt records `incomplete`.

The audit-harness `verify-jrig-nightly` workflow checks this every Monday. It
accepts only rows published in the last 7 days, and only from the newest run that
tried to publish them: if that run failed, was cancelled or left an incomplete
receipt, the check fails and does not reach back to an older run. To recover,
dispatch this workflow with `emit_verified_rows=true`, wait for it to finish, and
re-run the check.

Roster runs do not cancel each other. A new run waits for the one in flight, so a
recovery dispatch started shortly before 03:30 UTC is not killed by the schedule;
that night's scheduled run starts when it finishes.

## Incident evidence and limits of inference

Scheduled run [39196143557](https://github.com/jeremylongshore/j-rig-skill-binary-eval/actions/runs/39196143557)
started the first skill at 03:45:25 UTC on 2026-10-19. Five skills completed before
six consecutive skills encountered code 2062 between 03:59:35 and 04:00:38 UTC.
The remaining three completed. Published outcomes were six advisory, two fail and
six infrastructure errors. The runner previously had neither admission nor
backoff, so it immediately dispatched subsequent skills during the limit.

Recovery during the same run establishes that the condition was temporary. The
historical logs contain no quota snapshot, so they cannot distinguish a short
traffic throttle from the end of a longer usage window. Code 2062 alone does not
establish which window expired. Do not label that distinction proven until the
same CI credential's quota telemetry establishes it.

MiniMax documents five-hour and weekly usage windows, shared across tools, plus
shorter traffic throttles that typically recover in about a minute. Admission
uses returned reset timestamps rather than assuming a UTC reset schedule. The
70-second recovery cap is an operational bound, not a claim about a plan tier.

Sources:

- [MiniMax plan FAQ and quota endpoint](https://platform.minimax.io/docs/m-plan/faq)
- [MiniMax error codes](https://platform.minimax.io/docs/api-reference/errorcode)
- [MiniMax CLI quota interpretation](https://github.com/MiniMax-AI/cli/blob/main/src/utils/quota.ts)

Refs bead `bd_000-projects-hlwz`. Resolution additionally requires a real default
roster run with no provider-limit infrastructure errors and independent signed
evidence verification. Deterministic tests and quota-only reads do not establish
that live acceptance criterion.

## Completion follow-up (2026-10-19)

Replacement run [39208558770](https://github.com/jeremylongshore/j-rig-skill-binary-eval/actions/runs/39208558770)
was cancelled by the 90-minute job limit before `skill-creator` completed.
Thirteen results were retained: four behavioral failures, six advisory outcomes,
and three infrastructure errors. Signing and publication did not run. Two
errors reported server overload code 2064; one MiniMax-M3 functional call
returned empty content with `finish_reason=length`. The last quota reading was
80% of the interval allowance and 96% of the weekly allowance remaining; no
2062 was observed. This does not establish why the older limit occurred.

The overload classification above is grounded in the observed response message;
the public error-code table does not currently enumerate 2064. MiniMax's
[OpenAI-compatible API documentation](https://platform.minimax.io/docs/api-reference/text-openai-api)
confirms that thinking tokens count toward `max_tokens` and may exhaust it before
content is produced. Raising the initial ceiling is a bounded configuration
change, not a guarantee against future truncation or a change to the purchased
plan. No priority service tier, provider fallback, or model migration is enabled.

Refs beads `bd_000-projects-ldri` and `bd_000-projects-fhjl`. Offline recovery tests
and source fixes do not substitute for the complete signed default-roster run
required by `bd_000-projects-hlwz`.

## Explicit per-repository roster selection

The default invocation still reads `eval-roster/roster.json`. A separately reviewed
roster may be selected with `--roster PATH`; relative paths resolve against the
caller's working directory. Use separate invocations and output directories for
plugin and Registrar sources. Selection does not enable a workflow or call a
provider until the runner itself is deliberately executed.

All rosters now require typed unique safe skill keys, confined relative skill
paths, a 40-hex source pin and a GitHub owner/repository identity. Before output or
evaluator execution, the runner verifies local source HEAD and normalized origin,
rejects changed/untracked selected skill directories, checks real paths and exact
tracked SKILL.md/spec bytes, and ignores inherited Git-routing variables and local
replacement refs. Git origin metadata is a local identity check, not remote
attestation. Credentials in remote URLs are never printed by verification errors.

This tightens the old default lane too: copying skill files into an arbitrary
non-Git directory or editing them after checkout is no longer accepted as a
pinned source. Use an actual clean source checkout. Existing default roster data,
provider/model overrides, samples, review requirement and per-skill failure
reporting remain unchanged. A failed admission produces no roster output.

BBB profiles assess synthetic transcript responses and sibling routing only.
They do not establish actual MCP writes, governance, provider quality or nightly
acceptance. Profiles and roster source pins are reviewed separately from any
scheduler activation. Refs bead `bd_000-projects-qkhp`.

The bead's proposed single `roster-bbb.json` is intentionally split into two
per-repository configurations, matching its separate-invocation requirement.
Prepared sources are `roster-bbb-plugin.json` (two skills) and
`roster-bbb-registrar.json` (three skills). Each pin includes its distinct profiles.
After separately authorizing provider execution, invoke them independently:

```sh
node eval-roster/run-roster.mjs --roster eval-roster/roster-bbb-plugin.json \
  --src "$PLUGIN_PINNED_CHECKOUT" --out build/bbb-plugin
node eval-roster/run-roster.mjs --roster eval-roster/roster-bbb-registrar.json \
  --src "$REGISTRAR_PINNED_CHECKOUT" --out build/bbb-registrar
```

These commands execute models; they are not part of offline schema validation.
No workflow or scheduled job selects these rosters in this change. Both source
profile sets passed canonical schema validation, which does not establish that
any model met their criteria. Revert this additive selection support and stop
selecting the new files to roll back; existing roster evidence remains retained.

For a skill with a separate `sourceRef`, put its clean checkout at
`<directory>/<commit>` and pass `--revisions-dir <directory>` to the runner.
The producer checks the repository identity, commit and tracked skill inputs
and records the selected commit on each evidence row.

The enrolled MiniMax-M3 audit-tests row uses the `text-only-v1` execution profile.
Its prior is the original skill at `a9dd5c02a3793412ed35525efd460b399554be13` scored with that same host
declaration, reviewed spec, provider/model and five judgments per criterion.
The hosted calibration measured five passing criteria in 29 provider calls.
The historical unprofiled signed trial scored 3/5. Comparing across those
execution environments cannot establish a behavior change.
[Fixed calibration run, attempt 1](https://github.com/jeremylongshore/j-rig-skill-binary-eval/actions/runs/46749666429)
and [historical production run](https://github.com/jeremylongshore/j-rig-skill-binary-eval/actions/runs/46720301196).

The byte-exact `eval-roster/baselines/audit-tests.json` is the attested
`prior.statements.json` from artifact `15543025506`. Verify it from this checkout:

```bash
gh attestation verify eval-roster/baselines/audit-tests.json \
  --repo jeremylongshore/j-rig-skill-binary-eval \
  --signer-workflow jeremylongshore/j-rig-skill-binary-eval/.github/workflows/calibrate-audit-tests.yml \
  --source-digest 04967faaa2e655e28f30952fa20b74feb33cfdad \
  --deny-self-hosted-runners
```

A previous yes becoming no or unsure is a regression. A previous no becoming
yes is an improvement. Promotion requires all current criteria to pass and
an executed comparison with zero regressions. Without a matching baseline the
CLI records regression coverage as not-run and caps the evidence at advisory.

To enroll a skill in a capability-matched comparison, add
`"executionCapabilityProfile": "text-only-v1"` and `executionCapabilityProfileSha256`
(the 64 lowercase hexadecimal SHA-256 digits of the complete host prefix)
inside its reviewed `regressionBaseline`. Keep `provider`, `model`, `specSha256` (the raw spec
file digest), and `sha256` (the raw prior statement file digest) in that same
object. Store one complete measured CLI rollout statement bundle in
`eval-roster/baselines/<skill-key>.json`. Its skill name must match the roster
key. Review its provenance and, for external evidence, independently verify its
signature before pinning the file.

For the enrolled provider/model pair the runner passes the profile and a private
copy of the hash-checked bytes to the [profiled CLI comparison](../packages/cli/README.md).
For a matched tuple, the summary records the expected profile ID, profile SHA-256,
and baseline SHA-256 in `reviewedExecutionProfile`, including errors.
The CLI checks the profile digest, ground-truth status, full spec, grader,
provider/model and coverage. Generic model or endpoint overrides on a matched
pair produce an error. A different provider/model pair receives neither input.
A baseline without the profile field continues to use the legacy judgment array.
