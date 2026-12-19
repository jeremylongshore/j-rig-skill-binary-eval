import { describe, expect, it } from "vitest";
import { isProviderError } from "@j-rig/core";
import {
  DEFAULT_EXECUTION_MAX_TOKENS,
  emptyOutputTokenLimitError,
  resolveExecutionMaxTokens,
} from "./output-limits.js";

describe("resolveExecutionMaxTokens", () => {
  it("defaults to 8192", () => {
    expect(DEFAULT_EXECUTION_MAX_TOKENS).toBe(8192);
    expect(resolveExecutionMaxTokens({})).toBe(8192);
  });

  it("accepts a positive integer override", () => {
    expect(resolveExecutionMaxTokens({ JRIG_MAX_OUTPUT_TOKENS: "4096" })).toBe(4096);
    expect(resolveExecutionMaxTokens({ JRIG_MAX_OUTPUT_TOKENS: "16384" })).toBe(16384);
  });

  it.each(["", "0", "-5", "2.5", "lots", "Infinity"])(
    "falls back to the default for %j",
    (value) => {
      expect(resolveExecutionMaxTokens({ JRIG_MAX_OUTPUT_TOKENS: value })).toBe(8192);
    },
  );
});

describe("emptyOutputTokenLimitError", () => {
  it("is a non-retryable output_token_limit provider error naming the stop signal", () => {
    const err = emptyOutputTokenLimitError("anthropic", "claude-haiku", "stop_reason=max_tokens");
    expect(isProviderError(err)).toBe(true);
    expect(err).toMatchObject({
      category: "output_token_limit",
      providerName: "anthropic",
      retryable: false,
    });
    expect(err.message).toBe(
      "functional execution returned empty output truncated at max_tokens " +
        "(stop_reason=max_tokens) for model 'claude-haiku': the token budget was exhausted " +
        "before any content was emitted.",
    );
  });
});
