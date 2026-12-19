import { ProviderError } from "@j-rig/core";

/**
 * Functional-execution output budget shared by every native execution provider
 * (OpenAI-compatible and Anthropic). It must leave room for a full skill output
 * and, on reasoning models, the hidden reasoning tokens billed against the same
 * budget. One source of truth so the two paths cannot drift apart again: the
 * Anthropic path used to cap execution at 1024 tokens while the other path
 * allowed 8192, and long skill outputs were silently cut off.
 */
export const DEFAULT_EXECUTION_MAX_TOKENS = 8192;

/**
 * Resolve the execution output-token budget. `JRIG_MAX_OUTPUT_TOKENS` overrides
 * the default when it is a positive integer, so an endpoint or model with a
 * lower output ceiling (e.g. 4096) does not reject the request. Any other value
 * falls back to the default.
 */
export function resolveExecutionMaxTokens(
  env: Readonly<Record<string, string | undefined>> = process.env,
): number {
  const n = Number(env.JRIG_MAX_OUTPUT_TOKENS);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_EXECUTION_MAX_TOKENS;
}

/**
 * The typed failure for a functional execution that stopped at its output-token
 * limit before emitting any text. There is nothing to grade, so this is an
 * evaluator infrastructure failure (`output_token_limit`), never an empty skill
 * output.
 */
export function emptyOutputTokenLimitError(
  providerName: string,
  model: string,
  providerStopReason: string,
): ProviderError {
  return new ProviderError({
    category: "output_token_limit",
    providerName,
    message:
      `functional execution returned empty output truncated at max_tokens ` +
      `(${providerStopReason}) for model '${model}': the token budget was exhausted ` +
      `before any content was emitted.`,
  });
}

/**
 * Byte cap on one provider HTTP response body. Every real completion is far
 * smaller (the largest is an 8192-token execution, well under 1 MiB); the cap
 * stops a runaway or hostile endpoint from filling memory and turns it into a
 * typed `response_too_large` failure instead of an unexplained stall.
 */
export const DEFAULT_MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

/** `JRIG_MAX_RESPONSE_BYTES` overrides the default when it is a positive integer. */
export function resolveMaxResponseBytes(
  env: Readonly<Record<string, string | undefined>> = process.env,
): number {
  const n = Number(env.JRIG_MAX_RESPONSE_BYTES);
  return Number.isSafeInteger(n) && n > 0 ? n : DEFAULT_MAX_RESPONSE_BYTES;
}

/** Thrown by the fetch transport when a response body exceeds its byte cap. */
export class ResponseTooLargeError extends Error {
  readonly limitBytes: number;
  constructor(limitBytes: number, observedBytes: number) {
    super(
      `response too large: the body exceeded the ${limitBytes}-byte cap ` +
        `(read ${observedBytes} bytes before stopping); nothing was parsed`,
    );
    this.name = "ResponseTooLargeError";
    this.limitBytes = limitBytes;
  }
}
