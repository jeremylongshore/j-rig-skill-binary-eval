import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Command } from "commander";
import { checkJudgePrompts, checkPackage, summarize, type CheckResult } from "@j-rig/core";
import { printReport } from "../lib/output.js";
import { loadSkillEvalSpec } from "../lib/loaders.js";

interface CheckOptions {
  json?: boolean;
  spec?: string;
  strictJudgePrompts?: boolean;
}

/**
 * Spec checks for `j-rig check`. An explicit `--spec` must load; an
 * `eval-spec.yaml` found beside SKILL.md is checked when it parses, and a
 * broken one is a warning pointing at `j-rig validate` (that command owns
 * schema errors). No spec at all means nothing to check here.
 */
export function specCheckResults(skillDir: string, opts: CheckOptions): CheckResult[] {
  const strict = opts.strictJudgePrompts === true;
  if (opts.spec) {
    return checkJudgePrompts(loadSkillEvalSpec(opts.spec).criteria, { strict });
  }
  const discovered = ["eval-spec.yaml", "eval-spec.yml"].some((name) =>
    existsSync(join(resolve(skillDir), name)),
  );
  if (!discovered) return [];
  try {
    return checkJudgePrompts(loadSkillEvalSpec(undefined, skillDir).criteria, { strict });
  } catch (err) {
    return [
      {
        id: "spec:loads",
        description: "Eval spec beside SKILL.md loads",
        severity: strict ? "error" : "warning",
        message: "Eval spec could not be loaded; judge prompts were not checked",
        details: `${err instanceof Error ? err.message : String(err)} (run j-rig validate)`,
      },
    ];
  }
}

/**
 * Register the `check` command on the given Commander program.
 *
 * Runs all deterministic package integrity checks against a skill directory,
 * plus judge-prompt checks over its eval spec (`--spec`, or an
 * `eval-spec.yaml` beside SKILL.md). No LLM is invoked.
 *
 * Exit codes:
 *   0 — all checks passed (errors count is zero)
 *   1 — one or more errors, or an unexpected runtime failure
 */
export function registerCheckCommand(program: Command): void {
  program
    .command("check")
    .description("Run package integrity checks on a skill directory")
    .argument("<skill-dir>", "Path to skill directory containing SKILL.md")
    .option("--json", "Output as JSON")
    .option(
      "--spec <path>",
      "Eval spec to check (default: eval-spec.yaml beside SKILL.md, when present)",
    )
    .option(
      "--strict-judge-prompts",
      "Fail when a blocker or sacred (regression_critical) judge criterion has no judge_prompt",
    )
    .action(async (skillDir: string, opts: CheckOptions) => {
      try {
        const report = checkPackage(skillDir);
        const specResults = specCheckResults(skillDir, opts);
        if (specResults.length > 0) {
          report.results.push(...specResults);
          report.summary = summarize(report.results);
        }

        if (opts.json) {
          console.log(JSON.stringify(report, null, 2));
        } else {
          printReport(report);
        }

        process.exit(report.summary.errors > 0 ? 1 : 0);
      } catch (err) {
        console.error(`Error: ${err instanceof Error ? err.message : err}`);
        process.exit(1);
      }
    });
}
