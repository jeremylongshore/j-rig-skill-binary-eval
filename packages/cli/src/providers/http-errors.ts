import { ProviderError } from "@j-rig/core";
import { ResponseTooLargeError } from "./output-limits.js";

/**
 * One status-to-category mapping for every native HTTP adapter
 * (OpenAI-compatible, Anthropic, LiteLLM). Each adapter used to carry its own
 * copy, and the copies drifted: only one recognized depleted credit, and a 5xx
 * fell through to `unknown` everywhere. The message always starts with the
 * HTTP status so the cause survives into the signed `error` row even when the
 * vendor's own message does not name it.
 */

/** Depleted credit, reported as HTTP 402 or under another 4xx with this wording. */
const PAYMENT_TEXT =
  /insufficient\s+(?:account\s+)?balance|insufficient\s+funds|credit\s+balance\s+is\s+too\s+low|quota\s+exhausted|billing|payment required/i;

function vendorMessage(body: unknown): string | undefined {
  const error = (body as Record<string, unknown> | null)?.error;
  const message = (error as Record<string, unknown> | undefined)?.message;
  return typeof message === "string" && message.length > 0 ? message : undefined;
}

/**
 * Translate a non-2xx response into a categorized ProviderError.
 *
 * `timeoutStatuses` are the statuses that adapter's vendor uses for an
 * upstream timeout or overload; they stay `network_timeout`. Every other 5xx
 * is a `server_error`.
 */
export function providerErrorForStatus(
  providerName: string,
  status: number,
  body: unknown,
  timeoutStatuses: readonly number[],
  fallbackLabel = `${providerName} API`,
): ProviderError {
  const detail = vendorMessage(body);
  const error = (category: ProviderError["category"], label: string, retryable?: boolean) =>
    new ProviderError({
      category,
      providerName,
      message: `HTTP ${status} ${label}: ${detail ?? `${fallbackLabel} returned HTTP ${status}`}`,
      ...(retryable === undefined ? {} : { retryable }),
    });
  if (status === 401 || status === 403) return error("authentication", "authentication failed");
  if (status === 404) return error("model_not_found", "model not found");
  // Depleted credit is a quota condition that a retry cannot clear. It keeps
  // the `rate_limit` category (quota/billing-exhausted, per the taxonomy) but
  // is non-retryable and names payment as the cause.
  if (status === 402 || (status < 500 && PAYMENT_TEXT.test(detail ?? ""))) {
    return error("rate_limit", "payment required / insufficient balance", false);
  }
  if (status === 429) return error("rate_limit", "rate limited");
  if (timeoutStatuses.includes(status)) return error("network_timeout", "upstream timeout");
  if (status >= 500) return error("server_error", "server error");
  return error("unknown", "unexpected status");
}

/** Translate a thrown transport-layer error (abort, socket, oversize body) into a ProviderError. */
export function providerErrorForThrow(providerName: string, err: unknown): ProviderError {
  if (err instanceof ProviderError) return err;
  if (err instanceof ResponseTooLargeError) {
    return new ProviderError({
      category: "response_too_large",
      providerName,
      message: err.message,
      originalError: err,
    });
  }
  if (err instanceof Error && (err.name === "AbortError" || /abort|timeout/i.test(err.message))) {
    return new ProviderError({
      category: "network_timeout",
      providerName,
      message: `request timed out or was aborted: ${err.message}`,
      originalError: err,
    });
  }
  return new ProviderError({
    category:
      err instanceof TypeError && err.message === "fetch failed" ? "network_failure" : "unknown",
    providerName,
    message: err instanceof Error ? err.message : String(err),
    originalError: err,
  });
}
