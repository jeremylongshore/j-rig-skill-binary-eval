# J-Rig eval headroom and saturation signal

**Status:** IMPLEMENTED — `bd_000-projects-htjt.25`
**Plan:** `IEP-EVAL-EVOLUTION-001`
**Date:** 2026-09-29

## Purpose

An eval that a skill already passes at or near 100 percent can no longer show
that a change helped. Before this change, J-Rig reported that case as a clean
pass, and the Skill Refiner would score candidate edits against a set with no
room left to measure. This record adds a headroom measurement that says so
explicitly.

The trigger was Anthropic's published eval-design guidance for its
`build-eval` and `hillclimb` commands: the strongest configuration should sit
well below 100 percent, and eval noise should be smaller than the smallest
improvement worth acting on.

## What is measured

`assessHeadroom()` in `@j-rig/core` (`governance/headroom.ts`) takes the passed
count and the number of criterion evaluations, the same unit the scorecard's
`pass_rate` uses, and returns one of four statuses:

| Status | Rule |
| --- | --- |
| `saturated` | observed pass rate is at or above the ceiling |
| `near_ceiling` | below the ceiling, but the 95% Wilson upper bound reaches it |
| `headroom` | the whole 95% Wilson interval sits below the ceiling |
| `no_data` | nothing was scored |

The Wilson interval is the existing `wilsonInterval()` from the sampling
substrate (000-docs/033), so small criterion counts are treated honestly: 9 of
10 is `near_ceiling`, 8 of 10 is `headroom`, at the default ceiling.

The assessment records `ceiling`, `ceiling_source` (`spec` or `default`),
`passed`, `trials`, `pass_rate`, `confidence_interval_95`, and `trial_unit`.

**Unit (2026-12).** In `j-rig eval`, `trials` counts criterion×case rows of one
run. Rows that share a test case or a criterion are not independent Bernoulli
trials, so the Wilson interval there is indicative only. Those assessments carry
`trial_unit: "criterion_case_rows"` and a `unit_note` saying so, and the console
line names the unit. Unified-report cells count graded runs and use the default
`independent_runs`. The fields were added, not renamed, so readers of `status`,
`trials` and `confidence_interval_95` are unchanged.

## Decisions

1. **Headroom is a measurement of the eval, not a verdict on the skill.** It
   never changes the rollout decision, `gate_decision`, `gate_reasons`, or the
   promotion evidence. It rides beside them.
2. **The ceiling lives in the eval spec as optional `headroom_ceiling`, in
   (0, 1], with no schema default.** The runtime default is
   `DEFAULT_HEADROOM_CEILING = 0.95`, applied at assessment time. A schema
   default would rewrite every parsed spec and change its snapshot hash; the
   same rule already governs harness-config fields (000-docs/031). When
   declared, the field is carried into the canonical EvalSpec extension, so it
   is covered by the spec's content hash.
3. **An `error` row carries no headroom.** An evaluator infrastructure failure
   has no verdict (000-docs/037), so it makes no claim about headroom either.
4. **Measured per model row.** Each `j-rig:local:<skill>.<model>` row gets its
   own assessment. The nightly roster names a skill as saturated when any of
   its model rows is saturated.

## Where it appears

- `j-rig eval` console: one warning line for `saturated`, `near_ceiling`, or
  `no_data`; nothing for `headroom`.
- `j-rig eval --json`: `report.headroom` on each model result.
- `--emit-bundle`: `metadata.headroom` on each non-`error` `gate-result/v1`
  row. Additive metadata; the kernel predicate schema is unchanged.
- Nightly roster: `headroom` per skill in `roster-summary.json`, a per-skill
  console suffix, a final `saturated evals:` line, and the same line in the
  GitHub step summary.

## Deferred

- **Refiner refusal.** Done 2026-10 (bead htjt.27): `accept()` in
  `@intentsolutions/refiner-core` returns `saturated-baseline` instead of
  `no-behavioral-improvement` when nothing regressed and the baseline's
  behavioral pass rate is already >= 0.95 (`SATURATION_CEILING`, mirroring this
  record's default). A named-dimension regression still takes precedence.
- **Unified report cells.** Done 2026-10 (bead htjt.28): each
  `j-rig/unified-report/v1` cell carries an optional `headroom_status`, computed
  from the cell's pass count over graded runs at the default ceiling, and the
  Markdown and HTML renders show a Headroom column. Per cell only; never rolled up.
- **Declared ceilings in report cells.** Done 2026-12: a generic task
  definition may declare `headroom_ceiling` with the same range as the skill
  spec field. `j-rig suite` passes each task version's ceiling to the report,
  and every cell records the ceiling it was judged against in an optional
  `headroom_ceiling` (0.95 when none is declared). The standalone
  `j-rig report --unified` has no task definitions, so it uses and records the
  default. The signed `j-rig eval` path still assesses one pooled rate per
  model; per-criterion headroom there waits on repeated trials (lab method 131
  § 6).
