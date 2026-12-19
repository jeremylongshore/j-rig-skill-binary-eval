import { z } from "zod";
import { CriterionSchema } from "./criterion.js";
import { SELF_TEST_CRITERION_ID, SelfTestSchema } from "./self-test.js";
import { TestCaseSchema, adversarialCaseScopeIssue } from "./test-case.js";

/**
 * Models that can be tested independently.
 *
 * `haiku` / `sonnet` / `opus` are short aliases the Anthropic adapter resolves to
 * concrete Claude API ids. Any other non-empty identifier is accepted verbatim
 * so the same skill profile can target an OpenAI-compatible provider — DeepSeek
 * (`deepseek-chat`, `deepseek-reasoner`), Kimi/Moonshot (`kimi-k2-*`), or
 * OpenRouter (`<org>/<model>`). The chosen provider is selected at runtime from
 * the env key / `--provider` flag; this field only records WHICH model id the
 * adapter passes through. A fully-qualified, dated Claude id (`claude-…`) also
 * passes through here and is resolved by the Anthropic adapter.
 */
const MODEL_ALIASES = ["haiku", "sonnet", "opus"] as const;
export const ModelTarget = z
  .string()
  .min(1)
  .describe(
    "Model id: a Claude alias (haiku|sonnet|opus) or any concrete provider model id " +
      "(e.g. deepseek-chat, kimi-k2-0711-preview, deepseek/deepseek-chat, claude-sonnet-4-5).",
  );
export type ModelTarget = z.infer<typeof ModelTarget>;

/** The short Claude aliases the Anthropic adapter resolves to concrete ids. */
export const MODEL_ALIAS_VALUES: readonly string[] = MODEL_ALIASES;

/**
 * Sibling skill context — used when evaluating pack-sensitive criteria.
 */
export const SiblingSkillSchema = z.object({
  name: z.string().min(1).describe("Sibling skill name (kebab-case)"),
  description: z.string().min(1).describe("What the sibling does"),
  trigger_patterns: z
    .array(z.string())
    .optional()
    .describe("Prompts that should trigger the sibling instead"),
});

export type SiblingSkill = z.infer<typeof SiblingSkillSchema>;

/**
 * The SkillEvalSpec is J-Rig's machine-readable skill-profile definition.
 *
 * It defines what criteria to check, what test cases to run,
 * which models to test, and what sibling context exists. It is adapted to the
 * canonical kernel EvalSpec before shared evidence or rollout use.
 */
/**
 * A per-spec eval budget. Every limit is optional and has NO default (an
 * absent limit is unlimited); at least one must be set.
 */
export const EvalBudgetSchema = z
  .object({
    max_usd: z
      .number()
      .positive()
      .optional()
      .describe("API-equivalent USD across every call (fails closed on an unpriced model)"),
    max_tokens: z.number().int().positive().optional().describe("Input + output tokens"),
    max_wall_ms: z.number().int().positive().optional().describe("Wall-clock milliseconds"),
    max_calls: z.number().int().positive().optional().describe("Metered provider calls"),
  })
  .strict()
  .refine(
    (b) => Object.values(b).some((v) => v !== undefined),
    "budget must set at least one of max_usd, max_tokens, max_wall_ms, max_calls",
  );

export type EvalBudget = z.infer<typeof EvalBudgetSchema>;

/** Optional trigger-layer release thresholds; no schema default (advisory when omitted). */
export const TriggerThresholdsSchema = z
  .object({
    min_recall: z.number().min(0).max(1).optional().describe("Minimum trigger recall (0-1)"),
    min_precision: z.number().min(0).max(1).optional().describe("Minimum trigger precision (0-1)"),
  })
  .strict()
  .refine((t) => t.min_recall !== undefined || t.min_precision !== undefined, {
    message: "trigger_thresholds needs min_recall, min_precision, or both",
  });

export const SkillEvalSpecSchema = z
  .object({
    spec_version: z.literal("1.0").describe("Schema version for forward compatibility"),
    skill_name: z
      .string()
      .min(1)
      .regex(/^[a-z][a-z0-9-]*[a-z0-9]$/, "Must be kebab-case")
      .describe("Name of the skill being evaluated"),
    description: z.string().min(1).describe("What this eval spec covers"),
    criteria: z.array(CriterionSchema).min(1).describe("Binary criteria to evaluate"),
    self_test: SelfTestSchema.optional().describe(
      "Optional deterministic self-test: run the skill's own script (opt-in, via " +
        "`--run-self-test`) and fold its exit-code verdict in as a binary criterion.",
    ),
    test_cases: z.array(TestCaseSchema).min(1).describe("Test cases to run"),
    models: z.array(ModelTarget).default(["sonnet"]).describe("Models to test independently"),
    samples: z
      .number()
      .int()
      .min(1)
      .max(25)
      .optional()
      .describe(
        "Default judge samples per judge-method criterion (N-sample majority voting). An " +
          "un-seeded LLM judge is nondeterministic even at temperature 0, so a single call " +
          "makes the binary verdict unstable run-to-run; N samples + majority vote turn that " +
          "noise into a measured agreement fraction. Omitted = 1 (legacy single call). A " +
          "criterion's own `samples` overrides this.",
      ),
    judge_temperature: z
      .number()
      .min(0)
      .max(2)
      .optional()
      .describe(
        "Default sampling temperature for judge calls (provider default 0 when omitted). " +
          "A criterion's own `judge_temperature` overrides this.",
      ),
    judge_timeout_ms: z
      .number()
      .int()
      .min(1000)
      .max(600000)
      .optional()
      .describe(
        "Wall-clock budget per judge call in milliseconds (default 120000 when omitted). A " +
          "judge verdict is a small structured completion, so an unbounded hang is never " +
          "right — a timed-out call rejects and votes 'unsure' under the errored-sample " +
          "semantics rather than stalling the run.",
      ),
    judge_sample_concurrency: z
      .number()
      .int()
      .min(1)
      .max(25)
      .optional()
      .describe(
        "Max judge samples in flight per criterion (omitted = all N concurrent). Bound it " +
          "when the judge endpoint rate-limits bursts — e.g. a free tier at ~30 requests/min " +
          "cannot absorb a samples x criteria dispatch all at once.",
      ),
    execution_temperature: z
      .number()
      .min(0)
      .max(2)
      .optional()
      .describe(
        "Sampling temperature for the skill-under-test's EXECUTION. Omitted = 0 (greedy): " +
          "left at the API default (~1.0) the judged output is a fresh random draw every " +
          "run, so the verdict varies for reasons unrelated to skill quality. Set > 0 " +
          "deliberately to eval under sampling variance.",
      ),
    min_blocker_agreement: z
      .number()
      .min(0.5)
      .max(1)
      .optional()
      .describe(
        "Stability gate: a multi-sampled blocker 'no' counts as a release-blocking failure " +
          "only when its agreement fraction is >= this threshold; below it the verdict is " +
          "too unstable to honestly BLOCK (or sign) on, and is downgraded to a warning. " +
          "Applies only to judge-method criteria that were actually multi-sampled.",
      ),
    headroom_ceiling: z
      .number()
      .gt(0)
      .max(1)
      .optional()
      .describe(
        "Saturation ceiling for the headroom check: at or above this pass rate the eval " +
          "is reported `saturated`, because it can no longer show that a change helped. " +
          "Omitted = the runtime default (0.95). Reported beside the rollout decision, " +
          "never inside it.",
      ),
    trigger_thresholds: TriggerThresholdsSchema.optional().describe(
      "Release requirements for the trigger layer. When set, a completed trigger " +
        "measurement below min_recall or min_precision BLOCKS release. Omitted = trigger " +
        "metrics are advisory and never change the rollout decision.",
    ),
    budget: EvalBudgetSchema.optional().describe(
      "Spend and latency cap for one `j-rig eval` invocation (all models, all phases). " +
        "The run stops cleanly when a limit is reached and records which one; an " +
        "operator's --max-* flag can only tighten a limit set here.",
    ),
    siblings: z
      .array(SiblingSkillSchema)
      .optional()
      .describe("Sibling skills for pack-sensitive evaluation"),
    tags: z.array(z.string()).optional().describe("Categorization tags"),
  })
  // Cross-validate the scoping link: every id a test case names in
  // `criteria_ids` must reference a real criterion. A renamed or misspelled id
  // would otherwise scope that test case to fewer criteria than intended — a
  // silent test gap. Caught here at spec-load, it surfaces in `j-rig validate`
  // with a precise path BEFORE any model spend (mirrors the deterministic_check
  // load-time validation; `selectCriteriaForTestCase` keeps the same guard at
  // runtime as defense-in-depth).
  .superRefine((spec, ctx) => {
    // `self-test` is a reserved criterion id: when a spec declares `self_test`,
    // j-rig injects a synthetic criterion under this id to score the script's
    // exit-code verdict. A user criterion sharing the id would collide with it.
    const criterionIds = new Set<string>();
    spec.criteria.forEach((c, ci) => {
      if (criterionIds.has(c.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate criterion id "${c.id}"`,
          path: ["criteria", ci, "id"],
        });
      }
      criterionIds.add(c.id);
      if (c.id === SELF_TEST_CRITERION_ID) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `criterion id "${SELF_TEST_CRITERION_ID}" is reserved for the self_test verdict`,
          path: ["criteria", ci, "id"],
        });
      }
    });

    const knownCriteria = new Set(spec.criteria.map((c) => c.id));
    const testCaseIds = new Set<string>();
    spec.test_cases.forEach((tc, ti) => {
      if (testCaseIds.has(tc.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `duplicate test case id "${tc.id}"`,
          path: ["test_cases", ti, "id"],
        });
      }
      testCaseIds.add(tc.id);
      // An adversarial case that no layer tests used to be skipped silently by
      // the functional runner. Reject it here, before any model spend.
      const scopeIssue = adversarialCaseScopeIssue(tc);
      if (scopeIssue) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: scopeIssue,
          path: ["test_cases", ti],
        });
      }
      tc.criteria_ids?.forEach((cid, ci) => {
        if (!knownCriteria.has(cid)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: `test case "${tc.id}" references unknown criterion id "${cid}"`,
            path: ["test_cases", ti, "criteria_ids", ci],
          });
        }
      });
    });
  });

export type SkillEvalSpec = z.infer<typeof SkillEvalSpecSchema>;
