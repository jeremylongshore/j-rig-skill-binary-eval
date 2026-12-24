import type { Command } from "commander";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import chalk from "chalk";
import {
  parseAndValidateYaml,
  parseYamlRaw,
  SkillEvalSpecSchema,
  EvalContractSchema,
} from "@j-rig/core";
import { evalSpecWarnings } from "../lib/loaders.js";

function isContractDocument(content: string): boolean {
  const parsed = parseYamlRaw(content);
  // Invalid documents still use the existing diagnostic label; validation
  // below retains the structured YAML error and failure exit code.
  if (!parsed.success) return content.includes("contract_version:");
  return (
    parsed.data !== null &&
    typeof parsed.data === "object" &&
    !Array.isArray(parsed.data) &&
    Object.hasOwn(parsed.data, "contract_version")
  );
}

/**
 * Register the `validate` command on the given Commander program.
 *
 * Validates an eval spec or eval contract YAML file against the appropriate
 * Zod schema.  The document type is auto-detected from the presence of
 * a top-level `contract_version` YAML field, and can be overridden with
 * `--contract`.
 *
 * A valid spec that declares something it cannot test (`evalSpecWarnings`) is
 * still valid: each warning is printed on stderr, or listed under `warnings`
 * with `--json`.
 *
 * Exit codes:
 *   0 — document is valid (with or without warnings)
 *   1 — validation failed or an unexpected runtime failure occurred
 */
export function registerValidateCommand(program: Command): void {
  program
    .command("validate")
    .description("Validate an eval spec or eval contract YAML file")
    .argument("<file>", "Path to YAML file")
    .option("--contract", "Validate as eval contract instead of eval spec")
    .option("--json", "Output as JSON")
    .action(async (file: string, opts: { contract?: boolean; json?: boolean }) => {
      try {
        const content = readFileSync(resolve(file), "utf-8");

        // Auto-detect document type when --contract is not explicitly passed.
        const isContract = opts.contract === true || isContractDocument(content);
        const label = isContract ? "eval contract" : "eval spec";

        // Parse through separate branches so TypeScript can resolve the
        // concrete schema type in each call rather than receiving the union.
        const specResult = isContract ? null : parseAndValidateYaml(content, SkillEvalSpecSchema);
        const result = specResult ?? parseAndValidateYaml(content, EvalContractSchema);
        // A valid spec can still declare something it cannot test; say so
        // without failing it (the key is present only when there is one).
        const warnings = specResult?.success ? evalSpecWarnings(specResult.data) : [];

        if (opts.json) {
          console.log(
            JSON.stringify(
              {
                valid: result.success,
                type: label,
                errors: result.success ? [] : result.errors,
                ...(warnings.length > 0 ? { warnings } : {}),
              },
              null,
              2,
            ),
          );
          process.exit(result.success ? 0 : 1);
          return;
        }

        if (result.success) {
          const data = result.data as Record<string, unknown>;
          const name = (data.skill_name as string) || "unknown";
          console.log(chalk.green(`✓ Valid ${label}: ${name}`));

          if (!isContract) {
            const spec = data as {
              criteria?: unknown[];
              test_cases?: unknown[];
              models?: string[];
            };
            const criteria = spec.criteria?.length ?? 0;
            const cases = spec.test_cases?.length ?? 0;
            const models = (spec.models ?? ["sonnet"]).join(", ");
            console.log(`  ${criteria} criteria, ${cases} test cases, models: ${models}`);
          }
          for (const warning of warnings) console.error(chalk.yellow(`Warning: ${warning}`));

          process.exit(0);
        } else {
          console.error(chalk.red(`✗ Invalid ${label}:`));
          for (const e of result.errors) {
            console.error(`  ${e.path}: ${e.message}`);
          }
          process.exit(1);
        }
      } catch (err) {
        console.error(`Error: ${err instanceof Error ? err.message : err}`);
        process.exit(1);
      }
    });
}
