import { readFileSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  parseAndValidateYaml,
  SkillEvalSpecSchema,
  EvalContractSchema,
  parseSkillMd,
  parseSkillMdEnterprise,
  type SkillEvalSpec,
  type EvalContract,
  type ParsedSkill,
  type SkillFrontmatter,
} from "@j-rig/core";

/**
 * Things a valid spec declares that it cannot actually test. These are
 * warnings, never refusals: the spec still loads unchanged; the author is only
 * told the declaration tests nothing.
 *
 * `trigger_thresholds.min_recall` with no `should_trigger` case: recall has no
 * case to divide by, so the threshold is never evaluated. The run reports the
 * trigger gate as `not_measured`, not `pass`; this tells the author before one.
 */
export function evalSpecWarnings(
  spec: Pick<SkillEvalSpec, "trigger_thresholds" | "test_cases">,
): string[] {
  const warnings: string[] = [];
  const minRecall = spec.trigger_thresholds?.min_recall;
  if (
    minRecall !== undefined &&
    !spec.test_cases.some((tc) => tc.trigger_expectation === "should_trigger")
  ) {
    warnings.push(
      `trigger_thresholds.min_recall ${minRecall} cannot be tested: no test case has ` +
        "trigger_expectation: should_trigger, so recall has nothing to measure and the run " +
        "reports the trigger gate as not_measured. Add a should_trigger case or remove min_recall.",
    );
  }
  return warnings;
}

const warnedSpecs = new Set<string>();

/** Default warning sink: stderr (never stdout, which may be `--json`), once per file. */
function warnOnStderr(message: string, filePath: string): void {
  const key = `${filePath}\n${message}`;
  if (warnedSpecs.has(key)) return;
  warnedSpecs.add(key);
  process.stderr.write(`Warning: eval spec ${filePath}: ${message}\n`);
}

/**
 * Loads and validates an eval spec YAML file.
 *
 * Resolution order:
 * 1. `specPath` — used verbatim when provided.
 * 2. `skillDir` — searches for `eval-spec.yaml` then `eval-spec.yml`.
 *
 * Throws with a descriptive message on missing file or schema violation. A
 * valid spec that declares something it cannot test (see
 * {@link evalSpecWarnings}) still loads; each warning goes to `onWarning`
 * (default: stderr, once per file per process).
 */
export function loadSkillEvalSpec(
  specPath?: string,
  skillDir?: string,
  onWarning: (message: string, filePath: string) => void = warnOnStderr,
): SkillEvalSpec {
  let filePath: string;

  if (specPath) {
    filePath = resolve(specPath);
  } else if (skillDir) {
    const candidates = ["eval-spec.yaml", "eval-spec.yml"];
    const found = candidates.map((c) => join(resolve(skillDir), c)).find(existsSync);
    if (!found) {
      throw new Error(
        `No eval spec found. Tried: ${candidates.join(", ")} in ${skillDir}. Use --spec to provide a path.`,
      );
    }
    filePath = found;
  } else {
    throw new Error("Either specPath or skillDir must be provided");
  }

  const content = readFileSync(filePath, "utf-8");
  const result = parseAndValidateYaml(content, SkillEvalSpecSchema);
  if (!result.success) {
    const msgs = result.errors.map((e) => `  ${e.path}: ${e.message}`).join("\n");
    throw new Error(`Invalid eval spec:\n${msgs}`);
  }
  for (const warning of evalSpecWarnings(result.data)) onWarning(warning, filePath);
  return result.data;
}

/**
 * Loads and validates an eval contract YAML file at the given path.
 *
 * Throws with a descriptive message on missing file or schema violation.
 */
export function loadEvalContract(contractPath: string): EvalContract {
  const content = readFileSync(resolve(contractPath), "utf-8");
  const result = parseAndValidateYaml(content, EvalContractSchema);
  if (!result.success) {
    const msgs = result.errors.map((e) => `  ${e.path}: ${e.message}`).join("\n");
    throw new Error(`Invalid eval contract:\n${msgs}`);
  }
  return result.data;
}

/**
 * Loads and validates a SKILL.md file from the given directory.
 *
 * @param skillDir - Directory that contains `SKILL.md`.
 * @param enterprise - When `true`, validates against the enterprise-tier
 *   schema (requires `author`, `version`, `license`, `allowed-tools`).
 *   Defaults to `false` (standard tier).
 *
 * Returns both the structured `ParsedSkill` and the raw file content so
 * callers that need the original markdown body have it without re-reading.
 *
 * Throws with a descriptive message when the file is missing or fails
 * schema validation.
 */
export function loadSkillMd(
  skillDir: string,
  enterprise = false,
): { parsed: ParsedSkill<SkillFrontmatter>; raw: string } {
  const absDir = resolve(skillDir);
  const skillPath = join(absDir, "SKILL.md");

  if (!existsSync(skillPath)) {
    throw new Error(`SKILL.md not found at: ${skillPath}`);
  }

  const raw = readFileSync(skillPath, "utf-8");
  const parser = enterprise ? parseSkillMdEnterprise : parseSkillMd;
  const result = parser(raw);

  if (!result.success) {
    const msgs = result.errors.map((e) => `  ${e.path}: ${e.message}`).join("\n");
    throw new Error(`SKILL.md parse error:\n${msgs}`);
  }

  // Enterprise frontmatter is structurally a superset of standard frontmatter,
  // so the cast is safe — all required standard fields are present.
  return { parsed: result.data as ParsedSkill<SkillFrontmatter>, raw };
}

// Re-export types so command files can import from a single location.
export type { ParsedSkill, SkillEvalSpec, EvalContract };
