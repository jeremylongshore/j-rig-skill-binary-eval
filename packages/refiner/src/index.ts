/**
 * @intentsolutions/refiner — Skill Refiner orchestrator + I/O adapters + CLI (Phase A,
 * wave 2). Depends on the pure foundation `@intentsolutions/refiner-core` (wave 1).
 *
 * This package supplies the I/O half of the value-oriented Refiner discipline:
 *   - PERSISTENCE (build-order step 4): content-addressed store + append-only
 *     event log + single mutable best-pointer. See {@link RefinerStore}.
 *   - score() ADAPTER (step 5): delegate to the existing `j-rig eval` via an
 *     injectable shell-out, map its output → a refiner-core ScoreRecord. See
 *     {@link score}.
 *   - propose() ADAPTER (step 6): an injectable, tiered (haiku|sonnet, NEVER
 *     opus per AC-5) Anthropic-backed RefinerModel wired to a refiner-core
 *     RefinerStrategy. See {@link propose} / {@link createRefinerModel}.
 *   - CLI (step 7): the 5 `j-rig refine <cmd>` commands. See {@link registerRefineCommand}.
 *
 * NOT in this wave (gated / later waves): the SkillVersion kernel entity, the
 * skill-refiner-pass/v1 predicate URI + signed evidence emission, the Claude Code
 * plugin + 3-layer hooks, and the synchronized npm release ceremony. See the PR
 * body's "Deferred / still-gated" section.
 *
 * Plan: intent-eval-lab/000-docs/027-PP-PLAN-skill-refiner-snoopy-fluttering-comet-v4-2026-05-26.md
 */

// Persistence (step 4)
export {
  assessProposal,
  type AssessProposalInputs,
  type AcceptanceQualityEvidence,
  type AcceptanceQualityPolicy,
  type ProposalAssessment,
} from "./assess.js";
export {
  RefinerStore,
  createNodeFileSystem,
  type FileSystem,
  type RefinerRecordKind,
  type RefinerEvent,
} from "./store.js";

// score() adapter (step 5)
export {
  score,
  scoreWithEvidence,
  type ScoredEvaluation,
  createSubprocessEvalRunner,
  ScoreAdapterError,
  type ScoreModelTier,
  type EvalRunner,
  type EvalRunnerResult,
  type EvalInvocation,
  type ScoreOptions,
} from "./score.js";

// propose() adapter (step 6) — provider-agnostic
export {
  propose,
  createRefinerModel,
  createCompletionClient,
  resolveProposeModelId,
  assertNotOpus,
  AnthropicCompletionClient,
  OpenAICompatCompletionClient,
  ProposeAdapterError,
  type ProposeModelTier,
  type CompletionClient,
  type CompletionRequest,
  type CompletionTransport,
  type ProposeModelOptions,
  type AnthropicCompletionClientOptions,
  type OpenAICompatCompletionClientOptions,
} from "./propose.js";

// Provider registry / resolver (the "don't require Anthropic" core)
export {
  PROVIDER_REGISTRY,
  AUTO_PICK_ORDER,
  resolveProvider,
  resolveAnthropicMessagesUrl,
  NoProviderError,
  type ProviderEntry,
  type ProviderFormat,
  type ResolvedProvider,
  type ResolveProviderOptions,
} from "./providers.js";

// CLI (step 7)
export { registerRefineCommand } from "./cli.js";

// Evidence-report renderer — deterministic markdown → self-contained HTML
// (SPEC skill-refiner-evidence-report/v1.0.0-draft; bead bd_000-projects-0r8m.10)
export {
  renderReportHtml,
  parseReport,
  renderTrajectoryChart,
  ReportRenderError,
  SKILL_REFINER_PASS_V1_URI,
  type ParsedReport,
  type ScoreRow,
} from "./report-render.js";

export { bootstrapReviewedSource } from "./bootstrap-sources.js";

export { assessOptimizerExperiment, type OptimizerAssessment } from "./optimizer.js";

export { loadSkillDoc } from "./skill-doc.js";

export { proposeWithEvidence } from "./propose-evidence.js";
export {
  readCompletionMeasurement,
  type CompletionMeasurement,
  type MeasuredCompletion,
} from "./completion-usage.js";

export { createAccountingEvalRunner } from "./score-evidence.js";
export { readEvaluationUsage, type EvaluationUsageMeasurement } from "./score.js";
export { CostLedger } from "./cost-ledger.js";
export { createCostTransport, CostAdmissionError, type CostCallContext } from "./cost-transport.js";
export {
  openCostSession,
  costSessionFromOptions,
  recordCostOutcome,
  type CostSession,
  type CostOptions,
} from "./cost-context.js";

export type { CostOutcomeReport } from "./cost-context.js";
