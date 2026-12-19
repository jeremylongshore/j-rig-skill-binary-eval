import { costStopMicros } from "@intentsolutions/refiner-core";
import type { CostSession } from "@intentsolutions/refiner";
import type { RunBudget, BudgetStop, BudgetFailureCause } from "../providers/budget.js";
import {
  detectInfrastructureFailure,
  type EvalInfrastructureFailure,
  type InfrastructureFailureInput,
} from "./eval-infrastructure-failure.js";

interface PhaseBudgetInput {
  costSession?: CostSession & {
    providerFailed?: boolean;
    refused?: { phase: "trigger" | "execution" | "judge" };
  };
  runBudget: RunBudget;
  failure: EvalInfrastructureFailure | null;
  model: string;
  modelStart: number;
}

/** Preserve the shared-policy ledger's original stop attribution and units. */
function sharedCostStop({ costSession, model, modelStart }: PhaseBudgetInput): BudgetStop | null {
  if (!costSession?.refused) return null;
  const state = costSession.ledger.snapshot();
  const halt =
    state.lastHalt?.fileId === costSession.context.fileId &&
    (state.lastHalt.scope === "wave" || !state.stopped)
      ? state.lastHalt
      : undefined;
  const wave = halt ? halt.scope === "wave" : state.stopped;
  const spent = wave ? state.total : state.files[costSession.context.fileId]!;
  const tokens = halt?.reason.endsWith("tokens");
  const attempts = halt?.reason.endsWith("attempts");
  const max = tokens
    ? (wave ? state.policy.maxTotalTokens : state.policy.maxFileTokens)!
    : attempts
      ? (wave ? state.policy.maxAttempts : state.policy.maxFileAttempts)!
      : (wave ? costStopMicros(state.policy) : state.policy.maxFileMicros) / 1_000_000;
  return {
    limit: tokens ? "max_tokens" : attempts ? "max_calls" : "max_usd",
    max,
    observed: tokens
      ? spent.committedTokens
      : attempts
        ? spent.calls
        : spent.unknownCalls
          ? null
          : spent.committedMicros / 1_000_000,
    source: "cost-policy",
    phase: costSession.refused.phase,
    model,
    elapsed_ms: Date.now() - modelStart,
    reason: "Shared cost admission refused; inspect the pinned ledger",
  };
}

/**
 * Provider failures retain evidence; only actual admission stops abort later
 * phases/models. A run-budget stop whose cause is a provider failure (the
 * failed call left usage unknown, so a limit became unenforceable) is not an
 * admission stop: the failure is reported instead, see {@link resolvePhaseOutcome}.
 */
export function resolvePhaseBudgetStop(input: PhaseBudgetInput): BudgetStop | null {
  const { costSession, runBudget, failure } = input;
  if (costSession?.providerFailed) return null;
  if (costSession?.refused) return sharedCostStop(input) ?? runBudget.stop;
  const stop = runBudget.stop ?? (failure ? null : runBudget.check());
  return stop && !stop.cause ? stop : null;
}

/** The units a phase attempted, for a failure synthesized from a budget cause. */
function phaseUnits(phase: BudgetFailureCause["phase"], detection: InfrastructureFailureInput) {
  if (phase === "trigger") return detection.triggers?.length ?? 0;
  if (phase === "execution") return detection.outcomes.length;
  return detection.judgments.filter((j) => j.method === "judge").length;
}

/**
 * Name the root cause. When the run budget stopped because a provider failure
 * left usage unknown, every later refusal is a consequence: report the first
 * provider failure (category, provider, message) and say the budget could not
 * be enforced afterwards, so the fault is never masked by the budget message.
 */
export function attributeBudgetCause(
  detected: EvalInfrastructureFailure | null,
  stop: BudgetStop,
  cause: BudgetFailureCause,
  detection: InfrastructureFailureInput,
): EvalInfrastructureFailure {
  const samePhase = detected?.phase === cause.phase;
  return {
    type: "provider_failure",
    phase: cause.phase,
    provider: cause.provider,
    category: cause.category,
    retryable: cause.retryable,
    affected: samePhase ? detected.affected : 1,
    total: samePhase ? detected.total : Math.max(1, phaseUnits(cause.phase, detection)),
    ...(samePhase && detected.failed_execution_positions
      ? { failed_execution_positions: detected.failed_execution_positions }
      : {}),
    message: `${cause.message} (afterwards ${stop.reason})`,
  };
}

/**
 * One phase boundary: detect an infrastructure failure, resolve whether the
 * budget stops the run, and attribute a provider-caused budget stop to its
 * provider failure.
 */
export function resolvePhaseOutcome(
  input: Omit<PhaseBudgetInput, "failure"> & { detection: InfrastructureFailureInput },
): { failure: EvalInfrastructureFailure | null; stop: BudgetStop | null } {
  const detected = detectInfrastructureFailure(input.detection);
  const stop = resolvePhaseBudgetStop({ ...input, failure: detected });
  const latched = input.runBudget.stop;
  if (stop || !latched?.cause) return { failure: detected, stop };
  return {
    failure: attributeBudgetCause(detected, latched, latched.cause, input.detection),
    stop: null,
  };
}
