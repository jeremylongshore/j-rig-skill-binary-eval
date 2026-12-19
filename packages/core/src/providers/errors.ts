/**
 * Provider error taxonomy — vendor-neutral.
 *
 * Per the PB-7 measurement protocol (000-docs/018-AT-SPEC-...md § 4 EC-4),
 * the provider-adapter being chosen must map provider-specific errors to a
 * unified taxonomy. This module is the canonical definition of that taxonomy.
 * Any concrete Provider implementation MUST surface errors typed as
 * ProviderError with one of the categories below.
 *
 * Distinguishing "model refused" (legitimate model output, not an error) from
 * "provider errored" (infrastructure/auth/quota issue) is load-bearing —
 * the rollout-gate consumer treats these differently.
 *
 *   - model refusal     → CompletionResult.finishReason === 'refusal'
 *                         (NOT a ProviderError)
 *   - provider error    → throw ProviderError with category
 */

/**
 * Closed enum of error categories. Add new categories only when an existing
 * one cannot honestly describe the failure — narrowing each category's
 * meaning is more useful than fragmenting the taxonomy.
 */
export type ProviderErrorCategory =
  | "authentication" // bad / missing / expired API key, OAuth failure
  | "rate_limit" // provider returned 429 or quota/billing-exhausted equivalent
  | "model_not_found" // requested model name unknown to the provider
  | "content_policy_refusal" // upstream provider blocked the request pre-completion
  | "network_timeout" // socket / connection / read timeout
  | "network_failure" // fetch rejected without a response; delivery is uncertain
  | "server_error" // provider answered with a 5xx that is not a timeout/overload status
  | "response_too_large" // response body exceeded the client's byte cap; nothing was parsed
  | "output_token_limit" // completion hit its length ceiling before emitting usable output
  | "schema_violation" // provider returned response that did not match request schema
  | "unknown"; // last-resort; the adapter SHOULD avoid this

/**
 * Safe, serializable provider-failure metadata for evidence and diagnostics.
 * The upstream error message is deliberately excluded because provider
 * responses are not a safe place to persist arbitrary text or credentials.
 */
export interface ProviderFailure {
  category: ProviderErrorCategory;
  providerName: string;
  retryable: boolean;
}

/**
 * Thrown by Provider implementations. Carries enough metadata for callers
 * (especially the rollout-gate consumer) to make retry / fail-closed
 * decisions without parsing free-text error messages.
 */
export class ProviderError extends Error {
  readonly category: ProviderErrorCategory;
  readonly providerName: string;
  readonly retryable: boolean;
  readonly originalError?: unknown;

  constructor(args: {
    category: ProviderErrorCategory;
    providerName: string;
    message: string;
    retryable?: boolean;
    originalError?: unknown;
  }) {
    super(args.message);
    this.name = "ProviderError";
    this.category = args.category;
    this.providerName = args.providerName;
    this.retryable = args.retryable ?? defaultRetryableFor(args.category);
    this.originalError = args.originalError;
    // Preserve derived error identity (including partial tool-execution evidence).
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

/** Default retryability per category — adapter MAY override per-call. */
function defaultRetryableFor(c: ProviderErrorCategory): boolean {
  switch (c) {
    case "rate_limit":
    case "network_timeout":
    case "server_error":
      return true;
    case "authentication":
    case "model_not_found":
    case "content_policy_refusal":
    case "output_token_limit":
    case "network_failure":
    case "response_too_large":
    case "schema_violation":
    case "unknown":
      return false;
  }
}

/** Type guard. */
export function isProviderError(e: unknown): e is ProviderError {
  return e instanceof ProviderError;
}

/** Convert a ProviderError into credential-free evidence metadata. */
export function providerFailureFromError(e: unknown): ProviderFailure | undefined {
  if (!isProviderError(e)) return undefined;
  return {
    category: e.category,
    providerName: e.providerName,
    retryable: e.retryable,
  };
}
