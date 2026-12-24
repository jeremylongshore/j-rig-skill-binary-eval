import type { ToolDefinition } from "../providers/types.js";
import type { ProviderFailure } from "../providers/errors.js";
import type { Trajectory } from "./trajectory.js";

/**
 * Context provided to the skill during execution.
 */
export interface ExecutionContext {
  skill_body: string;
  base_path?: string;
  file_contents?: Record<string, string>;
  context_hints?: Record<string, unknown>;
  /** Explicit host-owned capability, never inferred from skill text. */
  tool_runtime?: ExecutionToolRuntime;
}

/** One fresh, bounded tool session for one execution (including a naked baseline). */
export interface ExecutionToolSession {
  /** Host-generated correlation only; never an authorization token. */
  readonly sessionId?: string;
  tools: ToolDefinition[];
  call(name: string, arguments_: Record<string, unknown>, signal: AbortSignal): Promise<string>;
  close(): Promise<void>;
}

export interface ExecutionToolRuntime {
  /** Explicit consent to retain and forward redacted tool data to judges. */
  judgeObservations?: { redact(text: string): string };
  open(signal: AbortSignal): Promise<ExecutionToolSession>;
  limits: {
    maxTurns: number;
    maxCalls: number;
    maxResultBytes: number;
    maxTotalBytes: number;
    timeoutMs: number;
  };
}

/**
 * Raw output captured from a skill execution.
 */
export interface ExecutionOutput {
  text: string;
  artifacts: ArtifactRecord[];
  tool_calls: number;
  error?: string;
  /**
   * The observed tool-call order and produced-file manifest. Present only
   * when the execution provider is agentic (e.g. `claude-code`); a
   * single-completion provider leaves it undefined and trajectory checks fail
   * closed on it.
   */
  trajectory?: Trajectory;
  /**
   * Present when the provider stopped generating because the execution reached
   * its output-token limit (e.g. Anthropic `stop_reason: "max_tokens"`) after
   * emitting some text. The text is truncated: it may still be judged, but the
   * evaluation must surface the truncation rather than grade it as complete.
   * Empty truncated output never reaches here; it is an `output_token_limit`
   * provider failure.
   */
  output_token_limit?: OutputTokenLimit;
}

/** The output-token limit a functional execution reached before finishing. */
export interface OutputTokenLimit {
  /** The `max_tokens` budget the execution request carried. */
  max_output_tokens: number;
  /** The provider's raw stop signal, e.g. `max_tokens` or `length`. */
  provider_stop_reason: string;
}

/**
 * A captured artifact from skill execution.
 */
export interface ArtifactRecord {
  filename: string;
  content: string;
  type: "text" | "binary_ref";
  size_bytes: number;
}

/**
 * Execution timing and cost metadata.
 */
export interface ExecutionMeta {
  started_at: string;
  completed_at: string;
  duration_ms: number;
  input_tokens?: number;
  output_tokens?: number;
  total_tokens?: number;
  estimated_cost_usd?: number;
  timed_out: boolean;
}

/**
 * The complete observed outcome of a functional execution.
 */
export interface ObservedOutcome {
  test_case_id: string;
  prompt: string;
  output: ExecutionOutput;
  meta: ExecutionMeta;
  status: "completed" | "failed" | "timed_out";
  /** Present when the harness caught a typed provider/infrastructure error. */
  provider_failure?: ProviderFailure;
}

/**
 * Provider interface for skill execution.
 * Abstracts the actual LLM call so tests can use a mock.
 */
export interface ExecutionProvider {
  execute(
    prompt: string,
    context: ExecutionContext,
    options?: {
      timeout_ms?: number;
      model?: string;
      /**
       * Sampling temperature for the skill-under-test's execution. Left unset,
       * providers fall back to the API default (typically 1.0) — which makes
       * the OUTPUT being judged a fresh random draw every run. Reproducible
       * verdicts need the eval to pin this (the eval command pins 0 unless the
       * spec overrides via `execution_temperature`).
       */
      temperature?: number;
      /**
       * Abort signal for the whole execution. A provider that runs something
       * long-lived (an agent subprocess) MUST stop it and reject when this
       * fires; the eval budget uses it to end a case at `max_wall_ms`. A
       * single-completion provider is already bounded through its `Provider`.
       */
      signal?: AbortSignal;
    },
  ): Promise<ExecutionOutput & { meta: ExecutionMeta }>;
}
