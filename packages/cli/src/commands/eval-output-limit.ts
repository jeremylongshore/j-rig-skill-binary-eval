import type { LaunchReport, ObservedOutcome } from "@j-rig/core";

/** One functional execution whose graded text stopped at the output-token limit. */
export interface OutputTokenLimitCase {
  test_case_id: string;
  pass: "skill" | "baseline";
  max_output_tokens: number;
  provider_stop_reason: string;
}

/** The truncated executions of one model and the finding that reports them. */
export interface OutputTokenLimitFinding {
  cases: OutputTokenLimitCase[];
  /** Added to the launch report's warnings, and so to the bundle `gate_reasons`. */
  warning: string;
}

/**
 * Report functional executions that produced text but stopped at their
 * output-token limit. Their truncated text is still judged, so the evaluation
 * must say so: the finding names every affected case in the result, the printed
 * warnings and the signed `gate_reasons`. Empty truncated output never appears
 * here; the provider raises it as an `output_token_limit` infrastructure
 * failure. Returns null when no execution was truncated.
 */
export function findOutputTokenLimits(
  outcomes: readonly ObservedOutcome[],
  baselineOutcomes: readonly ObservedOutcome[] = [],
): OutputTokenLimitFinding | null {
  const collect = (list: readonly ObservedOutcome[], pass: OutputTokenLimitCase["pass"]) =>
    list.flatMap((o) =>
      o.output.output_token_limit
        ? [
            {
              test_case_id: o.test_case_id,
              pass,
              max_output_tokens: o.output.output_token_limit.max_output_tokens,
              provider_stop_reason: o.output.output_token_limit.provider_stop_reason,
            },
          ]
        : [],
    );
  const cases = [...collect(outcomes, "skill"), ...collect(baselineOutcomes, "baseline")];
  if (cases.length === 0) return null;
  const total = outcomes.length + baselineOutcomes.length;
  const limits = [...new Set(cases.map((c) => c.max_output_tokens))].sort((a, b) => a - b);
  const names = cases.map((c) =>
    c.pass === "baseline" ? `${c.test_case_id} (baseline)` : c.test_case_id,
  );
  return {
    cases,
    warning:
      `output_token_limit: ${cases.length} of ${total} functional execution(s) stopped at the ` +
      `${limits.join("/")}-token output limit and were judged on truncated output ` +
      `[${names.join(", ")}]; raise JRIG_MAX_OUTPUT_TOKENS to grade complete output`,
  };
}

/**
 * Apply the output-token-limit finding to one evaluated model: append its
 * warning to the launch report (printed, and signed as `gate_reasons` when the
 * row is composed afterwards) and return the result with the affected cases
 * listed under `output_token_limits`. Returns the result unchanged when no
 * execution was truncated.
 */
export function withOutputTokenLimits<T extends object>(
  result: T,
  report: Pick<LaunchReport, "warnings">,
  outcomes: readonly ObservedOutcome[],
  baselineOutcomes: readonly ObservedOutcome[] = [],
): T | (T & { output_token_limits: OutputTokenLimitCase[] }) {
  const finding = findOutputTokenLimits(outcomes, baselineOutcomes);
  if (!finding) return result;
  report.warnings.push(finding.warning);
  return { ...result, output_token_limits: finding.cases };
}
