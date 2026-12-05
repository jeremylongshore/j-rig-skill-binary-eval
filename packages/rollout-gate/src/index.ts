/**
 * @intentsolutions/rollout-gate — thin, fail-closed rollout decision logic.
 *
 * Consumed by the `intent-rollout-gate` GitHub Action: feed it a
 * gate-result/v1 Evidence Bundle + a rollout policy, get allow/block back.
 */
export {
  decide,
  decideAuthenticated,
  parseBundle,
  type Decision,
  type GateResult,
  type DecideResult,
  type EvaluatedRequiredGate,
  type EvaluatedRow,
  type ParseBundleResult,
  type ParsedRow,
} from "./decide.js";

export {
  parsePolicy,
  RolloutPolicySchema,
  ForbiddenDecisionSchema,
  type RolloutPolicy,
  type RolloutPolicyInput,
  type ForbiddenDecision,
} from "./policy.js";

// Convenience re-exports so consumers can type bundle rows without a direct
// @j-rig/core dependency.
export type { EvidenceStatement } from "@j-rig/core";
