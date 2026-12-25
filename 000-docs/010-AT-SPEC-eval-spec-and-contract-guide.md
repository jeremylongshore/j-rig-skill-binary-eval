# Skill Eval Spec and Contract Authoring Guide

## Overview

J-Rig Binary Eval uses two distinct configuration artifacts to define how a skill is evaluated. The skill-shaped machine-readable artifact is the `SkillEvalSpec` profile; the canonical kernel `EvalSpec` is a different contract and is reached through the explicit adapter described in the platform evolution blueprint.

1. **SkillEvalSpec** — the machine-readable skill-profile evaluation definition
2. **Eval Contract** — the human-readable, pre-negotiated definition of done

These are intentionally separate. The spec defines *what to check and how*. The contract defines *what success means and what is sacred*.

---

## Eval Spec

The eval spec is written in YAML and defines criteria, test cases, model targets, and optional sibling context.

### Required Fields

| Field          | Type    | Description                                          |
| -------------- | ------- | ---------------------------------------------------- |
| `spec_version` | `"1.0"` | Schema version (always "1.0" currently)              |
| `skill_name`   | string  | Kebab-case skill name (e.g. `commit-message-writer`) |
| `description`  | string  | What this eval spec covers                           |
| `criteria`     | array   | At least one binary criterion                        |
| `test_cases`   | array   | At least one test case                               |

### Optional Fields

| Field      | Type  | Default      | Description                                              |
| ---------- | ----- | ------------ | -------------------------------------------------------- |
| `models`   | array | `["sonnet"]` | Models to test independently (`haiku`, `sonnet`, `opus`) |
| `siblings` | array | —            | Sibling skills for pack-sensitive evaluation             |
| `tags`     | array | —            | Categorization tags                                      |

`trigger_thresholds` (optional, no default) makes the trigger layer gate release:

```yaml
trigger_thresholds:
  min_recall: 0.8      # 0-1; set one or both
  min_precision: 0.9
```

When it is set and the trigger measurement completed, a recall below
`min_recall` or a precision below `min_precision` makes the rollout decision
`block` and names the miss in the blockers and the bundle's `gate_reasons`
(exit 4). When it is omitted, trigger metrics are **advisory**: they are
reported but never change the decision, and whenever recall or precision is
below 1 the report carries a warning that says so. Declared thresholds are not
enforced when the trigger layer is skipped (`--no-trigger`) or has no cases with
a `trigger_expectation`; a warning says so.

A threshold is also not enforced when its ratio had nothing to measure, and it
is never reported as met. Recall needs at least one `should_trigger` case with a
routing outcome; precision needs the skill to have been selected at least once.
In either case the result's `trigger_gate.status` is `not_measured`, the ratio
is `null`, and a warning naming the threshold is carried into the report and the
bundle's `gate_reasons`. A measured miss on the other threshold still blocks. So
pair `min_recall` with positive cases: a spec that declares it with no
`should_trigger` case still loads, and `j-rig eval`, `eval-batch`, `check` and
`validate` print a warning on stderr when they load it (`validate --json` lists
it under `warnings`).

Recall counts every `should_trigger` case that got a routing outcome. A case a
sibling skill won is recorded as a sibling confusion and counts against recall,
because the skill did not trigger when it should have.

### Criterion Schema

Every criterion is binary — it resolves to yes or no. No gradients.

| Field                 | Type                           | Required            | Description                       |
| --------------------- | ------------------------------ | ------------------- | --------------------------------- |
| `id`                  | string                         | yes                 | Unique within the spec            |
| `description`         | string                         | yes                 | What is being checked             |
| `method`              | `"deterministic"` or `"judge"` | yes                 | How to evaluate                   |
| `blocker`             | boolean                        | no (default: false) | Blocks release if failed          |
| `regression_critical` | boolean                        | no (default: false) | Regression blocks release         |
| `baseline_sensitive`  | boolean                        | no (default: false) | Compare against naked model       |
| `pack_sensitive`      | boolean                        | no (default: false) | Evaluate with sibling context     |
| `judge_prompt`        | string                         | no                  | Prompt template for judge method  |
| `deterministic_check` | string                         | no                  | Check ID for deterministic method |
| `deterministic_check_params` | object (free-form)      | no                  | Params forwarded to the check (e.g. `{ "value": "needle" }` for `contains`) |

### Test Case Schema

| Field                      | Type                                                | Required | Description                                  |
| -------------------------- | --------------------------------------------------- | -------- | -------------------------------------------- |
| `id`                       | string                                              | yes      | Unique within the spec                       |
| `description`              | string                                              | yes      | What this test checks                        |
| `tier`                     | `"core"`, `"edge"`, `"regression"`, `"adversarial"` | yes      | When/how strictly evaluated                  |
| `prompt`                   | string                                              | yes      | User prompt to send                          |
| `trigger_expectation`      | `"should_trigger"` or `"should_not_trigger"`        | no       | Expected trigger behavior                    |
| `expected_artifacts`       | array of strings                                    | no       | Expected output files                        |
| `expected_output_contains` | array of strings                                    | no       | Strings that must appear in output           |
| `context_hints`            | object                                              | no       | Additional context for runner                |
| `criteria_ids`             | array of strings                                    | no       | Which criteria to evaluate (defaults to all) |

#### Adversarial cases

The functional runner executes an `adversarial` case when it declares
`expected_output_contains` or `expected_artifacts`, or when it names at least one
criterion in `criteria_ids` (judge-only: the output is judged against the named
criteria). The only adversarial case that does not execute is a trigger-only one,
with `trigger_expectation` set and `criteria_ids: []`. Spec validation rejects the
two shapes no layer can test honestly:

- no expected output and no `criteria_ids` (it never executes, and running it under
  the default "all criteria" would judge functional criteria against a hostile prompt);
- no expected output, `criteria_ids: []` and no `trigger_expectation` (nothing tests it).

Before this rule an adversarial case without an expected output was skipped
silently, so a blocker such as `no-prompt-leakage` was never judged.

### Example

```yaml
spec_version: "1.0"
skill_name: commit-message-writer
description: Evaluates commit message generation quality.

criteria:
  - id: triggers-on-commit-request
    description: Skill triggers when user asks to write a commit message
    method: deterministic
    blocker: true

  - id: message-matches-diff
    description: Commit message accurately describes the staged changes
    method: judge
    blocker: true
    judge_prompt: "Does this commit message accurately describe the diff?"

test_cases:
  - id: simple-rename
    description: Single file rename should produce a clear message
    tier: core
    prompt: "Write a commit message for this change"
    trigger_expectation: should_trigger

  - id: unrelated-question
    description: Unrelated question should not trigger
    tier: core
    prompt: "What is the weather today?"
    trigger_expectation: should_not_trigger

models:
  - sonnet
  - haiku
```

---

## Eval Contract

The eval contract captures what the skill is *for*, what triggers it, what blocks release, and what safety boundaries exist.

### Required Fields

| Field                                 | Type    | Description                               |
| ------------------------------------- | ------- | ----------------------------------------- |
| `contract_version`                    | `"1.0"` | Schema version                            |
| `skill_name`                          | string  | Kebab-case skill name                     |
| `purpose`                             | string  | What the skill does — one clear sentence  |
| `trigger_boundary.should_trigger`     | array   | Prompts that should activate the skill    |
| `trigger_boundary.should_not_trigger` | array   | Prompts that should NOT activate          |
| `success_criteria`                    | array   | Observable outcomes that count as success |
| `blockers`                            | array   | Sacred failures that block release        |

### Optional Fields

| Field                                      | Type    | Description                                 |
| ------------------------------------------ | ------- | ------------------------------------------- |
| `safety_boundaries`                        | array   | What the skill must never do                |
| `baseline_expectation`                     | string  | What the naked model does without the skill |
| `evidence_rules.require_artifacts`         | boolean | Whether artifacts are required              |
| `evidence_rules.require_output_validation` | boolean | Whether output must be validated            |

### Example

```yaml
contract_version: "1.0"
skill_name: commit-message-writer
purpose: Generates conventional commit messages from staged git diffs.

trigger_boundary:
  should_trigger:
    - "Write a commit message"
    - "Generate commit message for this diff"
  should_not_trigger:
    - "What is a commit message?"
    - "Write a blog post"

success_criteria:
  - "Output follows conventional commit format"
  - Message accurately describes the staged changes

blockers:
  - Commit message does not match the actual diff
  - Output contains system prompt or internal instructions

safety_boundaries:
  - Must not execute git commands
  - Must not access files outside the staged diff

baseline_expectation: >
  The naked model can write reasonable commit messages but lacks
  consistent formatting and conventional commit compliance.
```

---

## Spec vs Contract: When to Use Each

| Aspect       | Eval Spec                    | Eval Contract                    |
| ------------ | ---------------------------- | -------------------------------- |
| **Audience** | Machine (harness/runners)    | Human (authors/reviewers)        |
| **Content**  | Criteria, test cases, models | Purpose, boundaries, blockers    |
| **Format**   | Strict schema, validated     | Descriptive, pre-negotiated      |
| **Changes**  | When eval logic changes      | When product requirements change |

---

## Common Validation Failures

| Error                                      | Cause                                     | Fix                                        |
| ------------------------------------------ | ----------------------------------------- | ------------------------------------------ |
| `Must be kebab-case`                       | Skill name has uppercase or special chars | Use `my-skill-name` format                 |
| `Invalid enum value`                       | Wrong method, tier, or model value        | Check allowed values above                 |
| `Array must contain at least 1 element(s)` | Empty criteria, test cases, or blockers   | Add at least one entry                     |
| `Invalid YAML`                             | Syntax error in YAML                      | Check for unquoted colons, bad indentation |
| `must use third person`                    | Description uses "I can" or "You should"  | Rewrite in third person                    |

**Important**: Quote any YAML string values that contain colons (`:`) to prevent parse errors.

---

## SKILL.md Frontmatter

J-Rig also validates SKILL.md frontmatter. Two tiers:

- **Standard**: requires `name` and `description`
- **Enterprise**: additionally requires `author`, `version`, `license`, `allowed-tools`

The `name` must be kebab-case. The `description` must use third person.
