import { writeFileSync } from "node:fs";
import type { ObservedOutcome, OutputTokenLimit } from "@j-rig/core";

/**
 * One retained functional outcome. `status` is `completed`, `failed`,
 * `timed_out` or `truncated`. `truncated` means the model produced text but
 * stopped at its output-token limit, so `output` is cut off; the outcome then
 * also carries the limit it reached as `output_token_limit`. A reader that only
 * knows the earlier statuses refuses `truncated` as not completed, which is the
 * intended fail-closed behaviour: a cut-off answer is never a complete one.
 */
export interface RetainedRolloutOutcome {
  id: string;
  prompt: string;
  output: string;
  status: string;
  /** Present only when `status` is `truncated`. */
  output_token_limit?: OutputTokenLimit;
}

export interface RetainedRolloutRun {
  runId: number;
  model: string;
  provider: string;
  groundTruth: boolean;
  status: "completed" | "failed";
  outcomes: RetainedRolloutOutcome[];
}

function retainOutcome(outcome: ObservedOutcome): RetainedRolloutOutcome {
  const retained = {
    id: outcome.test_case_id,
    prompt: outcome.prompt,
    output: outcome.output.text,
  };
  if (outcome.output.error || outcome.meta.timed_out) return { ...retained, status: "failed" };
  // The execution finished from the harness's point of view, but the provider
  // cut the text off at the output-token limit. Exporting it as `completed`
  // would let a harvest treat a partial answer as a whole one.
  const limit = outcome.output.output_token_limit;
  if (outcome.status === "completed" && limit) {
    return {
      ...retained,
      status: "truncated",
      output_token_limit: {
        max_output_tokens: limit.max_output_tokens,
        provider_stop_reason: limit.provider_stop_reason,
      },
    };
  }
  return { ...retained, status: outcome.status };
}

export function retainRolloutRun(
  metadata: Omit<RetainedRolloutRun, "outcomes">,
  outcomes: readonly ObservedOutcome[],
): RetainedRolloutRun {
  return { ...metadata, outcomes: outcomes.map(retainOutcome) };
}

/** Explicit opt-in transcript retention; never overwrite a prior evidence file. */
export function writeRolloutExport(
  path: string,
  input: {
    skillId: string;
    skillHash: string;
    spec: unknown;
    status: "completed" | "incomplete";
    runs: readonly RetainedRolloutRun[];
  },
): void {
  writeFileSync(path, JSON.stringify({ schema: "j-rig/rollouts/v1", ...input }, null, 2) + "\n", {
    flag: "wx",
    mode: 0o600,
  });
}
