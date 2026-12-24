/**
 * Eval budgets — a spend and latency cap for one `j-rig eval` invocation.
 *
 * Four limits, each optional: `max_usd`, `max_tokens`, `max_wall_ms`,
 * `max_calls`. A spec may declare them (`budget:`), the operator may pass
 * them (`--max-usd` …); when both set a limit the stricter one wins. The
 * budget spans the whole invocation: every model in `--models`, every phase.
 *
 * Enforcement is a pre-call guard. Each metered provider call (and each
 * claude-code case) first asks the budget whether anything is spent; once a
 * limit is reached the guard throws {@link BudgetExceededError} instead of
 * calling, and the budget latches a {@link BudgetStop} naming the limit, the
 * observed value, the phase and the model. Usage is only known after a call
 * returns, so a run can overshoot a limit by at most the calls already in
 * flight when it was reached (one, or one criterion's concurrent judge
 * samples). The eval command checks the latch at phase boundaries and stops
 * cleanly: no verdict, no Evidence Bundle row, the stop recorded on the run.
 *
 * `max_wall_ms` also aborts an in-flight call: each guarded call (a completion,
 * every request of a batch, a claude-code case and its subprocess) runs under
 * an AbortSignal that fires at the limit. A failed call leaves its usage unknown,
 * so `max_usd`/`max_tokens` become unenforceable; the guard records the first
 * provider failure and the stop carries it as `cause`, so the eval reports the
 * failure itself (000-docs/037) instead of masking it (000-docs/047).
 *
 * `max_usd` counts the API-equivalent estimate, including subscription-local
 * claude-code usage that is not billed, and fails CLOSED when a model has no
 * rate on file: a dollar cap that cannot price the spend cannot honor itself.
 * Limits are checked in a fixed order (usd, tokens, calls, wall time), so
 * while a model is unpriced a set `max_usd` latches first and the other
 * limits never get the chance: pair `max_usd` only with priced models.
 */

import {
  isProviderError,
  redactProviderError,
  type CompletionRequest,
  type CompletionResult,
  type ExecutionContext,
  type ExecutionMeta,
  type ExecutionOutput,
  type ExecutionProvider,
  type Provider,
  type ProviderError,
  type StreamChunk,
  type ToolCallResult,
  type ToolDefinition,
} from "@j-rig/core";
import type { EvalCostMeter, EvalCostReport, EvalPhase } from "./cost-tracking.js";

export const BUDGET_LIMIT_NAMES = ["max_usd", "max_tokens", "max_wall_ms", "max_calls"] as const;
export type BudgetLimitName = (typeof BUDGET_LIMIT_NAMES)[number];
export type EvalBudgetLimits = Partial<Record<BudgetLimitName, number>>;

/** Why a run stopped. Latched once; never overwritten. */
export interface BudgetStop {
  limit: BudgetLimitName;
  max: number;
  /** The spent value that reached the limit; null when USD could not be priced. */
  observed: number | null;
  /** Where the limit's value came from. */
  source: "spec" | "run" | "cost-policy";
  phase: EvalPhase;
  model: string;
  /** Milliseconds since the budget started. */
  elapsed_ms: number;
  reason: string;
  /**
   * The provider failure that made this limit unenforceable (its usage is
   * unknown). Present only on an unenforceable `max_usd`/`max_tokens` stop
   * that followed a failed call: the failure is the root cause, so the eval
   * reports it as an infrastructure failure instead of a budget stop.
   */
  cause?: BudgetFailureCause;
}

/** Credential-free description of the first provider failure in a run. */
export interface BudgetFailureCause {
  phase: EvalPhase;
  provider: string;
  category: ProviderError["category"];
  retryable: boolean;
  /** Redacted provider message. */
  message: string;
}

export interface BudgetSpent {
  /** API-equivalent USD; null when any recorded model has no rate on file. */
  usd: number | null;
  tokens: number | null;
  calls: number;
  wall_ms: number;
}

/** A wall-clock abort signal for one guarded call; always `dispose()` it. */
export interface WallClockSignal {
  signal: AbortSignal;
  expired: () => boolean;
  dispose: () => void;
}

export interface BudgetSummary {
  limits: EvalBudgetLimits;
  sources: Partial<Record<BudgetLimitName, "spec" | "run">>;
  spent: BudgetSpent;
  stop: BudgetStop | null;
}

/** Combine the spec's and the run's limits: per limit, the stricter (smaller) value wins. */
export function mergeBudgetLimits(
  spec: EvalBudgetLimits | undefined,
  run: EvalBudgetLimits | undefined,
): { limits: EvalBudgetLimits; sources: BudgetSummary["sources"] } {
  const limits: EvalBudgetLimits = {};
  const sources: BudgetSummary["sources"] = {};
  for (const name of BUDGET_LIMIT_NAMES) {
    const s = spec?.[name];
    const r = run?.[name];
    if (s === undefined && r === undefined) continue;
    if (r !== undefined && (s === undefined || r < s)) {
      limits[name] = r;
      sources[name] = "run";
    } else {
      limits[name] = s!;
      sources[name] = "spec";
    }
  }
  return { limits, sources };
}

/** Thrown by a guard instead of making a call once the budget is spent. */
export class BudgetExceededError extends Error {
  readonly stop: BudgetStop;
  constructor(stop: BudgetStop) {
    super(`eval budget exhausted: ${stop.reason}`);
    this.name = "BudgetExceededError";
    this.stop = stop;
  }
}

function sumUsd(reports: EvalCostReport[]): { usd: number | null; unpriced?: string } {
  let usd = 0;
  let unknown = false;
  const unpriced = new Set<string>();
  for (const r of reports) {
    // Only a model with no rate on file is unpriced; a priced model whose USD
    // is null has incomplete usage (e.g. a failed call), a different cause.
    for (const m of r.by_model) if (m.usd === null && m.rate_key === null) unpriced.add(m.model);
    if (r.estimated_usd !== null) usd += r.estimated_usd;
    else unknown = true;
  }
  // Name every unpriced model so the operator can fix the rate table in one pass.
  return unknown || unpriced.size > 0 || !Number.isFinite(usd)
    ? { usd: null, ...(unpriced.size > 0 ? { unpriced: [...unpriced].join(", ") } : {}) }
    : { usd };
}

const fmtUsd = (v: number) => `$${v.toFixed(4)}`;

export class RunBudget {
  readonly limits: EvalBudgetLimits;
  readonly sources: BudgetSummary["sources"];
  readonly #now: () => number;
  readonly #startedAt: number;
  readonly #closed: EvalCostReport[] = [];
  #current: { meter: EvalCostMeter; model: string } | null = null;
  #stop: BudgetStop | null = null;
  #failure: BudgetFailureCause | null = null;

  constructor(
    limits: EvalBudgetLimits,
    sources: BudgetSummary["sources"] = {},
    now: () => number = Date.now,
  ) {
    this.limits = limits;
    this.sources = sources;
    this.#now = now;
    this.#startedAt = now();
  }

  /** True when at least one limit is set. */
  get active(): boolean {
    return BUDGET_LIMIT_NAMES.some((n) => this.limits[n] !== undefined);
  }

  get stop(): BudgetStop | null {
    return this.#stop;
  }

  /** Start metering a new model; the previous model's spend is kept. */
  attach(meter: EvalCostMeter, model: string): void {
    if (this.#current) this.#closed.push(this.#current.meter.report());
    this.#current = { meter, model };
  }

  // Legacy soft caps permit already-in-flight requests; unknown settled usage fails closed.
  // Hard dollar reservations are a separate requirement tracked in 214c.18.
  spent(): BudgetSpent & { unpriced?: string } {
    const reports = [
      ...this.#closed,
      ...(this.#current ? [this.#current.meter.report({ settledOnly: true })] : []),
    ];
    const { usd, unpriced } = sumUsd(reports);
    const tokens = reports.reduce((n, r) => n + r.total.input_tokens + r.total.output_tokens, 0);
    return {
      usd,
      ...(unpriced ? { unpriced } : {}),
      tokens:
        reports.some((r) => !r.usage_complete) || !Number.isSafeInteger(tokens) ? null : tokens,
      calls:
        reports.reduce((n, r) => n + r.total.calls, 0) + (this.#current?.meter.pendingCalls ?? 0),
      wall_ms: this.#now() - this.#startedAt,
    };
  }

  /**
   * Is the budget spent? Latches and returns the stop on the first limit
   * reached (limits checked in a fixed order); null while within budget.
   */
  check(admittedCall = false): BudgetStop | null {
    if (this.#stop || !this.active) return this.#stop;
    const s = this.spent();
    const phase = this.#current?.meter.phase ?? "trigger";
    const model = this.#current?.model ?? "";
    const stop = (limit: BudgetLimitName, observed: number | null, reason: string): BudgetStop => ({
      limit,
      max: this.limits[limit]!,
      observed,
      source: this.sources[limit] ?? "run",
      phase,
      model,
      elapsed_ms: s.wall_ms,
      reason,
    });

    const { max_usd, max_tokens, max_wall_ms, max_calls } = this.limits;
    let hit: BudgetStop | null = null;
    if (max_usd !== undefined && s.usd === null) {
      hit = this.#unenforceable(
        stop,
        "max_usd",
        `max_usd ${fmtUsd(max_usd)} cannot be enforced`,
        s.unpriced === undefined,
        `no rate on file for ${s.unpriced ?? "a model"}, or incomplete usage`,
      );
    } else if (max_usd !== undefined && s.usd !== null && s.usd >= max_usd) {
      hit = stop(
        "max_usd",
        s.usd,
        `spent ${fmtUsd(s.usd)} (API-equivalent) of max_usd ${fmtUsd(max_usd)}`,
      );
    } else if (max_tokens !== undefined && s.tokens === null) {
      hit = this.#unenforceable(
        stop,
        "max_tokens",
        "max_tokens cannot be enforced",
        true,
        "incomplete token usage",
      );
    } else if (max_tokens !== undefined && s.tokens !== null && s.tokens >= max_tokens) {
      hit = stop("max_tokens", s.tokens, `spent ${s.tokens} tokens of max_tokens ${max_tokens}`);
    } else if (
      max_calls !== undefined &&
      (admittedCall ? s.calls > max_calls : s.calls >= max_calls)
    ) {
      hit = stop("max_calls", s.calls, `made ${s.calls} calls of max_calls ${max_calls}`);
    } else if (max_wall_ms !== undefined && s.wall_ms >= max_wall_ms) {
      hit = stop("max_wall_ms", s.wall_ms, `ran ${s.wall_ms} ms of max_wall_ms ${max_wall_ms}`);
    }
    if (hit) this.#stop = hit;
    return this.#stop;
  }

  /**
   * A limit that cannot be checked because usage is unknown. When a provider
   * failure caused the unknown usage (and the model is priced), name it and
   * carry it as the stop's cause so it is never masked by the budget message.
   */
  #unenforceable(
    stop: (limit: BudgetLimitName, observed: number | null, reason: string) => BudgetStop,
    limit: BudgetLimitName,
    head: string,
    failureMayExplain: boolean,
    otherwise: string,
  ): BudgetStop {
    const cause = failureMayExplain ? this.#failure : null;
    if (!cause) return stop(limit, null, `${head}: ${otherwise}`);
    return {
      ...stop(
        limit,
        null,
        `${head}: usage is unknown after a provider failure (${cause.provider} ${cause.category}, ${cause.phase} phase)`,
      ),
      cause,
    };
  }

  /** Remember the first provider failure; a later unenforceable stop names it. */
  recordFailure(error: unknown): void {
    if (this.#failure || !isProviderError(error)) return;
    this.#failure = {
      phase: this.#current?.meter.phase ?? "trigger",
      provider: error.providerName,
      category: error.category,
      retryable: error.retryable,
      message: redactProviderError(error.message),
    };
  }

  /**
   * An abort signal that fires when `max_wall_ms` is reached, combined with the
   * caller's own signal. Null when no wall-clock limit is set. `expired()`
   * says whether this budget (not the caller) aborted the call.
   */
  wallClockSignal(outer?: AbortSignal): WallClockSignal | null {
    const max = this.limits.max_wall_ms;
    if (max === undefined) return null;
    const controller = new AbortController();
    let expired = false;
    const remaining = Math.max(0, max - (this.#now() - this.#startedAt));
    const timer = setTimeout(() => {
      expired = true;
      controller.abort(new Error(`max_wall_ms ${max} reached; aborting the in-flight call`));
    }, remaining);
    timer.unref?.();
    return {
      signal: outer ? AbortSignal.any([outer, controller.signal]) : controller.signal,
      expired: () => expired,
      dispose: () => clearTimeout(timer),
    };
  }

  /**
   * Classify an error thrown by a guarded call. A call aborted at the
   * wall-clock limit latches a `max_wall_ms` stop (even when another limit
   * would also fail) and becomes a {@link BudgetExceededError}; any other
   * provider failure is remembered as the run's first failure cause.
   */
  settleFailure(error: unknown, wallClockExpired: boolean): unknown {
    if (error instanceof BudgetExceededError) return error;
    if (!wallClockExpired) {
      this.recordFailure(error);
      return error;
    }
    const wall = this.#now() - this.#startedAt;
    this.#stop ??= {
      limit: "max_wall_ms",
      max: this.limits.max_wall_ms!,
      observed: wall,
      source: this.sources.max_wall_ms ?? "run",
      phase: this.#current?.meter.phase ?? "trigger",
      model: this.#current?.model ?? "",
      elapsed_ms: wall,
      reason: `ran ${wall} ms of max_wall_ms ${this.limits.max_wall_ms}; the in-flight call was aborted`,
    };
    return new BudgetExceededError(this.#stop);
  }

  /** Guard: throw instead of calling once the budget is spent. */
  assertWithin(): void {
    const stop = this.check();
    if (stop) throw new BudgetExceededError(stop);
  }

  /** Recheck an already metered logical call before its first/retried wire attempt. */
  assertDispatchWithin(): void {
    const stop = this.check(true);
    if (stop) throw new BudgetExceededError(stop);
  }

  summary(): BudgetSummary {
    const s = this.spent();
    const spent: BudgetSpent = { usd: s.usd, tokens: s.tokens, calls: s.calls, wall_ms: s.wall_ms };
    return { limits: { ...this.limits }, sources: { ...this.sources }, spent, stop: this.#stop };
  }
}

/**
 * Pre-call budget guard around any real `Provider`. Wraps OUTSIDE the cost
 * meter so a refused call is never recorded as spend.
 */
export class BudgetGuardedProvider implements Provider {
  readonly #inner: Provider;
  readonly #budget: RunBudget;

  constructor(inner: Provider, budget: RunBudget) {
    this.#inner = inner;
    this.#budget = budget;
  }

  get name(): string {
    return this.#inner.name;
  }

  get version(): string {
    return this.#inner.version;
  }

  /**
   * Admit, then run the call under the wall-clock signal. The signal aborts an
   * in-flight call at `max_wall_ms` instead of waiting for the HTTP client's
   * own timeout; a failure is recorded so a later budget stop names its cause.
   */
  async #guard<T>(
    req: CompletionRequest,
    call: (req: CompletionRequest) => Promise<T>,
  ): Promise<T> {
    this.#budget.assertWithin();
    const wall = this.#budget.wallClockSignal(req.signal);
    try {
      return await call(wall ? { ...req, signal: wall.signal } : req);
    } catch (error) {
      throw this.#budget.settleFailure(error, wall?.expired() ?? false);
    } finally {
      wall?.dispose();
    }
  }

  // async so a refusal is always a rejected promise, never a synchronous throw.
  async complete(req: CompletionRequest): Promise<CompletionResult> {
    return this.#guard(req, (r) => this.#inner.complete(r));
  }

  async *completeStream(req: CompletionRequest): AsyncIterable<StreamChunk> {
    this.#budget.assertWithin();
    const wall = this.#budget.wallClockSignal(req.signal);
    try {
      yield* this.#inner.completeStream(wall ? { ...req, signal: wall.signal } : req);
    } catch (error) {
      throw this.#budget.settleFailure(error, wall?.expired() ?? false);
    } finally {
      wall?.dispose();
    }
  }

  async callTool(req: CompletionRequest & { tools: ToolDefinition[] }): Promise<ToolCallResult> {
    return this.#guard(req, (r) => this.#inner.callTool({ ...r, tools: req.tools }));
  }

  /**
   * Every request of the batch runs under the same wall-clock signal. A batch
   * reports per-request failures in-band, so an aborted batch resolves instead
   * of rejecting: once the limit has fired, a failed entry is the wall-clock
   * stop (never a provider failure to sign), and before it the first failed
   * entry is recorded as the run's failure cause, as for a thrown one.
   */
  async batch(reqs: CompletionRequest[]): Promise<Array<CompletionResult | ProviderError>> {
    this.#budget.assertWithin();
    const wall = this.#budget.wallClockSignal();
    let results: Array<CompletionResult | ProviderError>;
    try {
      results = await this.#inner.batch(
        wall
          ? reqs.map((r) => ({
              ...r,
              signal: r.signal ? AbortSignal.any([r.signal, wall.signal]) : wall.signal,
            }))
          : reqs,
      );
    } catch (error) {
      throw this.#budget.settleFailure(error, wall?.expired() ?? false);
    } finally {
      wall?.dispose();
    }
    const failed = results.find(isProviderError);
    if (failed) {
      const settled = this.#budget.settleFailure(failed, wall?.expired() ?? false);
      if (settled instanceof BudgetExceededError) throw settled;
    }
    return results;
  }
}

/**
 * The same guard for an execution provider that is not a `Provider`
 * (claude-code): admit, then run the case under the wall-clock signal, so a
 * hung agent subprocess ends at the remaining `max_wall_ms` instead of at its
 * own per-case timeout.
 */
export class BudgetGuardedExecutionProvider implements ExecutionProvider {
  readonly #inner: ExecutionProvider;
  readonly #budget: RunBudget;

  constructor(inner: ExecutionProvider, budget: RunBudget) {
    this.#inner = inner;
    this.#budget = budget;
  }

  async execute(
    prompt: string,
    context: ExecutionContext,
    options?: Parameters<ExecutionProvider["execute"]>[2],
  ): Promise<ExecutionOutput & { meta: ExecutionMeta }> {
    this.#budget.assertWithin();
    const wall = this.#budget.wallClockSignal(options?.signal);
    try {
      return await this.#inner.execute(
        prompt,
        context,
        wall ? { ...options, signal: wall.signal } : options,
      );
    } catch (error) {
      throw this.#budget.settleFailure(error, wall?.expired() ?? false);
    } finally {
      wall?.dispose();
    }
  }
}
