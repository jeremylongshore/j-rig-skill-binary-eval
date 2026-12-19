import { describe, expect, it } from "vitest";
import { ProviderError } from "@j-rig/core";
import { providerErrorForStatus, providerErrorForThrow } from "./http-errors.js";
import { ResponseTooLargeError } from "./output-limits.js";
import { RealOpenAICompatProvider } from "./openai-compatible.js";

// Fault injection (bd_000-projects-g0ziy.8.3): each fault must carry its own
// cause. The HTTP status leads the message so the signed `error` row names it.
const body = (message: string) => ({ error: { message } });

describe("providerErrorForStatus", () => {
  it.each([
    [
      402,
      body("Insufficient Balance"),
      "rate_limit",
      false,
      /^HTTP 402 payment required \/ insufficient balance: Insufficient Balance$/,
    ],
    [
      400,
      body("Your credit balance is too low"),
      "rate_limit",
      false,
      /^HTTP 400 payment required/,
    ],
    [
      500,
      body("upstream exploded"),
      "server_error",
      true,
      /^HTTP 500 server error: upstream exploded$/,
    ],
    [502, null, "server_error", true, /^HTTP 502 server error: acme API returned HTTP 502$/],
    [504, null, "network_timeout", true, /^HTTP 504 upstream timeout/],
    [429, body("slow down"), "rate_limit", true, /^HTTP 429 rate limited: slow down$/],
    [401, null, "authentication", false, /^HTTP 401 authentication failed/],
    [404, null, "model_not_found", false, /^HTTP 404 model not found/],
    [302, null, "unknown", false, /^HTTP 302 unexpected status/],
  ] as const)("maps HTTP %i to its own cause", (status, payload, category, retryable, message) => {
    const error = providerErrorForStatus("acme", status, payload, [504]);
    expect(error).toMatchObject({ category, retryable, providerName: "acme" });
    expect(error.message).toMatch(message);
  });

  it("keeps authentication ahead of billing wording", () => {
    expect(providerErrorForStatus("acme", 401, body("billing account"), []).category).toBe(
      "authentication",
    );
  });

  it("uses the adapter's fallback label when the vendor sends no message", () => {
    expect(providerErrorForStatus("anthropic", 500, null, [], "Anthropic API").message).toBe(
      "HTTP 500 server error: Anthropic API returned HTTP 500",
    );
  });
});

describe("providerErrorForThrow", () => {
  it("maps an oversize body to response_too_large", () => {
    const error = providerErrorForThrow("acme", new ResponseTooLargeError(16, 64));
    expect(error).toMatchObject({ category: "response_too_large", retryable: false });
    expect(error.message).toMatch(/response too large/);
  });

  it("maps an abort to network_timeout and a fetch failure to network_failure", () => {
    const abort = Object.assign(new Error("This operation was aborted"), { name: "AbortError" });
    expect(providerErrorForThrow("acme", abort)).toMatchObject({ category: "network_timeout" });
    expect(providerErrorForThrow("acme", new TypeError("fetch failed")).category).toBe(
      "network_failure",
    );
    expect(providerErrorForThrow("acme", "boom")).toMatchObject({ category: "unknown" });
  });

  it("passes an already-typed ProviderError through", () => {
    const typed = new ProviderError({
      category: "schema_violation",
      providerName: "x",
      message: "m",
    });
    expect(providerErrorForThrow("acme", typed)).toBe(typed);
  });
});

describe("OpenAI-compatible adapter", () => {
  it("surfaces a 5xx as server_error and an oversize body as response_too_large", async () => {
    const make = (
      transport: ConstructorParameters<typeof RealOpenAICompatProvider>[0]["transport"],
    ) =>
      new RealOpenAICompatProvider({
        apiKey: "synthetic-key-1234",
        baseUrl: "http://x",
        transport,
      });
    const request = { model: "m", messages: [{ role: "user" as const, content: "q" }] };
    await expect(
      make(async () => ({ status: 500, json: body("boom") })).complete(request),
    ).rejects.toMatchObject({ category: "server_error" });
    await expect(
      make(async () => {
        throw new ResponseTooLargeError(8, 12_000_000);
      }).complete(request),
    ).rejects.toMatchObject({ category: "response_too_large" });
  });
});
