import { describe, expect, it, vi } from "vitest";
import { ProviderError } from "@j-rig/core";
import type { CompletionRequest, CompletionResult, ExecutionProvider, Provider } from "@j-rig/core";
import {
  BudgetExceededError,
  BudgetGuardedExecutionProvider,
  BudgetGuardedProvider,
  mergeBudgetLimits,
  RunBudget,
} from "./budget.js";
import { CostTrackingProvider, EvalCostMeter } from "./cost-tracking.js";

function fakeProvider(model: string, input = 100, output = 10): Provider & { calls: number } {
  const p = {
    calls: 0,
    name: "fake",
    version: "0",
    async complete(): Promise<CompletionResult> {
      p.calls++;
      return {
        text: "ok",
        model,
        finishReason: "stop",
        usage: { inputTokens: input, outputTokens: output },
      } as CompletionResult;
    },
    async *completeStream() {
      yield { type: "finish" as const, usage: { inputTokens: 1, outputTokens: 1 } };
    },
    async callTool() {
      throw new Error("unused");
    },
    async batch() {
      return [];
    },
  };
  return p as unknown as Provider & { calls: number };
}

const req = (model = "deepseek-v4-flash"): CompletionRequest =>
  ({ model, messages: [{ role: "user", content: "hi" }] }) as CompletionRequest;

/** A budget whose clock the test drives. */
function harness(limits: ConstructorParameters<typeof RunBudget>[0], model = "deepseek-v4-flash") {
  let t = 1_000;
  const budget = new RunBudget(limits, {}, () => t);
  const meter = new EvalCostMeter();
  budget.attach(meter, model);
  const inner = fakeProvider(model);
  const provider = new BudgetGuardedProvider(new CostTrackingProvider(inner, meter), budget);
  return { budget, meter, inner, provider, tick: (ms: number) => (t += ms) };
}

describe("mergeBudgetLimits", () => {
  it("keeps the stricter limit per field and records where it came from", () => {
    expect(
      mergeBudgetLimits(
        { max_usd: 1, max_calls: 50 },
        { max_usd: 2, max_calls: 10, max_tokens: 9 },
      ),
    ).toEqual({
      limits: { max_usd: 1, max_tokens: 9, max_calls: 10 },
      sources: { max_usd: "spec", max_tokens: "run", max_calls: "run" },
    });
    expect(mergeBudgetLimits(undefined, undefined)).toEqual({ limits: {}, sources: {} });
  });
});

describe("RunBudget", () => {
  it("is inert with no limits", async () => {
    const { budget, provider, inner } = harness({});
    for (let i = 0; i < 5; i++) await provider.complete(req());
    expect(budget.active).toBe(false);
    expect(budget.check()).toBeNull();
    expect(inner.calls).toBe(5);
  });

  it("refuses the call after max_calls and latches why", async () => {
    const { budget, provider, inner } = harness({ max_calls: 2 });
    await provider.complete(req());
    await provider.complete(req());
    await expect(provider.complete(req())).rejects.toBeInstanceOf(BudgetExceededError);
    expect(inner.calls).toBe(2);
    expect(budget.stop).toMatchObject({
      limit: "max_calls",
      max: 2,
      observed: 2,
      phase: "trigger",
      model: "deepseek-v4-flash",
      reason: "made 2 calls of max_calls 2",
    });
    // Latched: the first stop is never overwritten.
    await expect(provider.complete(req())).rejects.toThrow("eval budget exhausted: made 2 calls");
    expect(inner.calls).toBe(2);
  });

  it("stops on max_tokens counting input and output", async () => {
    const { budget, provider } = harness({ max_tokens: 200 });
    await provider.complete(req()); // 110
    await provider.complete(req()); // 220 — reaches the limit after the call
    await expect(provider.complete(req())).rejects.toThrow(BudgetExceededError);
    expect(budget.stop).toMatchObject({ limit: "max_tokens", observed: 220 });
  });

  it("stops on max_usd from the rate table", async () => {
    // deepseek-v4-flash: 100 in @ 0.30 + 10 out @ 1.20 per MTok = $0.000042 per call
    const { budget, provider, inner } = harness({ max_usd: 0.00007 });
    await provider.complete(req());
    await provider.complete(req());
    await expect(provider.complete(req())).rejects.toThrow(BudgetExceededError);
    expect(inner.calls).toBe(2);
    expect(budget.stop?.limit).toBe("max_usd");
    expect(budget.stop?.observed).toBeCloseTo(0.000084, 10);
  });

  it("fails closed on max_usd when a model has no rate on file", async () => {
    const { budget, provider, inner } = harness({ max_usd: 100 }, "mystery-model");
    await provider.complete(req("mystery-model"));
    await expect(provider.complete(req("mystery-model"))).rejects.toThrow(/no rate on file/);
    expect(inner.calls).toBe(1);
    expect(budget.stop).toMatchObject({ limit: "max_usd", observed: null });
  });

  it("names every unpriced model in the max_usd refusal", async () => {
    const budget = new RunBudget({ max_usd: 100 });
    const meter = new EvalCostMeter();
    budget.attach(meter, "a");
    meter.record("mystery-a", { inputTokens: 1, outputTokens: 1 });
    meter.record("deepseek-v4-flash", { inputTokens: 1, outputTokens: 1 });
    meter.record("mystery-b", { inputTokens: 1, outputTokens: 1 });
    expect(budget.check()?.reason).toBe(
      "max_usd $100.0000 cannot be enforced: no rate on file for mystery-a, mystery-b, or incomplete usage",
    );
  });

  it("stops on max_wall_ms from the injected clock", async () => {
    const { budget, provider, tick } = harness({ max_wall_ms: 500 });
    await provider.complete(req());
    tick(499);
    await provider.complete(req());
    tick(1);
    await expect(provider.complete(req())).rejects.toThrow(BudgetExceededError);
    expect(budget.stop).toMatchObject({ limit: "max_wall_ms", observed: 500 });
  });

  it("spans models: spend from an earlier model counts toward the limit", async () => {
    const budget = new RunBudget({ max_calls: 3 });
    const m1 = new EvalCostMeter();
    budget.attach(m1, "deepseek-v4-flash");
    const p1 = new BudgetGuardedProvider(
      new CostTrackingProvider(fakeProvider("deepseek-v4-flash"), m1),
      budget,
    );
    await p1.complete(req());
    await p1.complete(req());
    const m2 = new EvalCostMeter();
    m2.phase = "judge";
    budget.attach(m2, "second");
    const p2 = new BudgetGuardedProvider(
      new CostTrackingProvider(fakeProvider("second"), m2),
      budget,
    );
    await p2.complete(req("second"));
    await expect(p2.complete(req("second"))).rejects.toThrow(BudgetExceededError);
    expect(budget.stop).toMatchObject({
      limit: "max_calls",
      observed: 3,
      model: "second",
      phase: "judge",
    });
    expect(budget.summary().spent.calls).toBe(3);
  });

  it("guards an execution provider before it runs a case", async () => {
    const budget = new RunBudget({ max_calls: 1 });
    const meter = new EvalCostMeter();
    budget.attach(meter, "claude-code/claude-sonnet-5-5");
    meter.record("claude-code/claude-sonnet-5-5", { inputTokens: 10, outputTokens: 1 });
    const execute = vi.fn();
    const guarded = new BudgetGuardedExecutionProvider(
      { execute } as unknown as ExecutionProvider,
      budget,
    );
    await expect(guarded.execute("p", { skill_body: "" })).rejects.toThrow(BudgetExceededError);
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("unmeasured spend", () => {
  it.each(["max_tokens", "max_usd"] as const)(
    "stops %s after an unmeasured call",
    async (limit) => {
      const { meter, budget, provider, inner } = harness({ [limit]: 100 });
      meter.record("deepseek-v4-flash", null);
      await expect(provider.complete(req())).rejects.toThrow(BudgetExceededError);
      expect(inner.calls).toBe(0);
      expect(budget.stop).toMatchObject({ limit, observed: null });
    },
  );
  it("counts in-flight calls without confusing them with settled unknown usage", () => {
    const { meter, budget } = harness({ max_usd: 100, max_tokens: 100, max_calls: 2 });
    const call = meter.begin("deepseek-v4-flash");
    expect(budget.check()).toBeNull();
    expect(budget.spent().calls).toBe(1);
    meter.finish(call, null, "failed");
    expect(budget.check()?.limit).toBe("max_usd");
  });
});

describe("cross-model usage totals", () => {
  it("fails closed when the combined token total cannot be represented safely", () => {
    const budget = new RunBudget({ max_tokens: Number.MAX_SAFE_INTEGER });
    const first = new EvalCostMeter();
    budget.attach(first, "first");
    first.record("first", { inputTokens: Number.MAX_SAFE_INTEGER, outputTokens: 0 });
    const second = new EvalCostMeter();
    budget.attach(second, "second");
    second.record("second", { inputTokens: 1, outputTokens: 0 });
    expect(budget.spent().tokens).toBeNull();
    expect(budget.check()).toMatchObject({ limit: "max_tokens", observed: null });
  });
});

// Fault injection (bd_000-projects-g0ziy.8.3): a failed call leaves its usage
// unknown, so `max_usd` cannot be enforced afterwards. The stop must name the
// failure as its cause instead of masking it, and a hung call must be aborted at
// the wall-clock limit rather than at the HTTP client's own timeout.
function failingProvider(error: unknown): Provider {
  return {
    name: "fixture",
    version: "0",
    complete: async () => {
      throw error;
    },
    completeStream: async function* (): AsyncGenerator<never> {
      yield* [];
      throw error;
    },
    callTool: async () => {
      throw error;
    },
    batch: async () => [],
  } as unknown as Provider;
}

/** Never answers; rejects only when its signal aborts. */
function hangingProvider(seen: { signal?: AbortSignal }): Provider {
  const hang = (r: CompletionRequest) =>
    new Promise<never>((_, reject) => {
      seen.signal = r.signal;
      r.signal?.addEventListener("abort", () =>
        reject(Object.assign(new Error("This operation was aborted"), { name: "AbortError" })),
      );
    });
  return {
    name: "fixture",
    version: "0",
    complete: hang,
    completeStream: async function* (r: CompletionRequest) {
      yield await hang(r);
    },
    callTool: hang,
    batch: async () => [],
  } as unknown as Provider;
}

describe("provider failure causes under a budget", () => {
  const http402 = new ProviderError({
    category: "rate_limit",
    providerName: "deepseek",
    message: "HTTP 402 payment required / insufficient balance: Insufficient Balance",
    retryable: false,
  });

  it("names the failed call as the cause when max_usd becomes unenforceable", async () => {
    const budget = new RunBudget({ max_usd: 5 }, { max_usd: "run" }, () => 1_000);
    const meter = new EvalCostMeter();
    meter.phase = "judge";
    budget.attach(meter, "deepseek-v4-flash");
    const provider = new BudgetGuardedProvider(
      new CostTrackingProvider(failingProvider(http402), meter),
      budget,
    );
    await expect(provider.complete(req())).rejects.toBe(http402);
    const stop = budget.check()!;
    expect(stop).toMatchObject({
      limit: "max_usd",
      observed: null,
      cause: {
        phase: "judge",
        provider: "deepseek",
        category: "rate_limit",
        retryable: false,
        message: expect.stringContaining("Insufficient Balance"),
      },
    });
    // A priced model with a failed call is not "no rate on file".
    expect(stop.reason).not.toMatch(/no rate on file/);
    expect(stop.reason).toMatch(/usage is unknown after a provider failure \(deepseek rate_limit/);
  });

  it("keeps the no-rate reason, without a cause, for a genuinely unpriced model", async () => {
    const budget = new RunBudget({ max_usd: 5 }, {}, () => 1_000);
    const meter = new EvalCostMeter();
    budget.attach(meter, "unpriced-model");
    const provider = new BudgetGuardedProvider(
      new CostTrackingProvider(failingProvider(http402), meter),
      budget,
    );
    await expect(provider.complete(req("unpriced-model"))).rejects.toBe(http402);
    const stop = budget.check()!;
    expect(stop.reason).toMatch(/no rate on file for unpriced-model/);
    expect(stop.cause).toBeUndefined();
  });

  it("records only the first provider failure and ignores non-provider errors", () => {
    const budget = new RunBudget({ max_tokens: 10 }, {}, () => 1_000);
    const meter = new EvalCostMeter();
    budget.attach(meter, "deepseek-v4-flash");
    budget.recordFailure(new Error("not a provider error"));
    budget.recordFailure(http402);
    budget.recordFailure(
      new ProviderError({ category: "server_error", providerName: "x", message: "later" }),
    );
    meter.finish(meter.begin("deepseek-v4-flash"), null, "failed");
    expect(budget.check()).toMatchObject({
      limit: "max_tokens",
      cause: { category: "rate_limit", provider: "deepseek" },
    });
  });
});

describe("wall-clock abort of an in-flight call", () => {
  it("aborts a hung call at max_wall_ms and latches a max_wall_ms stop", async () => {
    vi.useFakeTimers();
    try {
      const budget = new RunBudget(
        { max_wall_ms: 90_000, max_usd: 5 },
        { max_wall_ms: "run" },
        Date.now,
      );
      const meter = new EvalCostMeter();
      meter.phase = "execution";
      budget.attach(meter, "deepseek-v4-flash");
      const seen: { signal?: AbortSignal } = {};
      const provider = new BudgetGuardedProvider(
        new CostTrackingProvider(hangingProvider(seen), meter),
        budget,
      );
      let settled: unknown;
      const call = provider.complete(req()).catch((error: unknown) => (settled = error));
      await vi.advanceTimersByTimeAsync(89_999);
      expect(settled).toBeUndefined();
      expect(seen.signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await call;
      expect(seen.signal?.aborted).toBe(true);
      expect(settled).toBeInstanceOf(BudgetExceededError);
      // The wall-clock reason wins over the max_usd the aborted call made unenforceable.
      expect(budget.stop).toMatchObject({
        limit: "max_wall_ms",
        max: 90_000,
        observed: 90_000,
        phase: "execution",
        reason: expect.stringMatching(/the in-flight call was aborted/),
      });
      expect(budget.stop?.cause).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it("combines the caller's own signal and clears the timer after a normal call", async () => {
    vi.useFakeTimers();
    try {
      const { budget, provider } = harness({ max_wall_ms: 1_000 });
      const caller = new AbortController();
      await provider.complete({ ...req(), signal: caller.signal });
      expect(vi.getTimerCount()).toBe(0);
      expect(budget.stop).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("aborts a hung stream at max_wall_ms", async () => {
    vi.useFakeTimers();
    try {
      const budget = new RunBudget({ max_wall_ms: 500 }, {}, Date.now);
      const meter = new EvalCostMeter();
      budget.attach(meter, "deepseek-v4-flash");
      const provider = new BudgetGuardedProvider(hangingProvider({}), budget);
      const drain = (async () => {
        for await (const _ of provider.completeStream(req())) void _;
      })().catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(500);
      expect(await drain).toBeInstanceOf(BudgetExceededError);
      expect(budget.stop?.limit).toBe("max_wall_ms");
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves calls unbounded when no wall-clock limit is set", () => {
    expect(new RunBudget({ max_calls: 3 }).wallClockSignal()).toBeNull();
  });
});

// bd_000-projects-g0ziy.8.7: the wall-clock signal must also reach every
// request of a batch and an execution provider's whole case, so neither can
// outlive the remaining max_wall_ms.
describe("wall-clock abort of a batch", () => {
  const inBand = (error: unknown): ProviderError =>
    error instanceof ProviderError
      ? error
      : new ProviderError({
          category: "network_timeout",
          providerName: "fixture",
          message: error instanceof Error ? error.message : String(error),
        });

  /** Batches the way the native adapters do: one completion per request, failures in-band. */
  function fanOut(inner: Provider): Provider {
    return {
      ...inner,
      batch: (reqs: CompletionRequest[]) =>
        Promise.all(reqs.map((r) => inner.complete(r).catch(inBand))),
    } as unknown as Provider;
  }

  it("aborts every hung request at the remaining max_wall_ms and latches a max_wall_ms stop", async () => {
    vi.useFakeTimers();
    try {
      const budget = new RunBudget(
        { max_wall_ms: 90_000, max_usd: 5 },
        { max_wall_ms: "spec" },
        Date.now,
      );
      const meter = new EvalCostMeter();
      meter.phase = "judge";
      budget.attach(meter, "deepseek-v4-flash");
      const signals: Array<AbortSignal | undefined> = [];
      const hung = hangingProvider({});
      const provider = new BudgetGuardedProvider(
        new CostTrackingProvider(
          fanOut({
            ...hung,
            complete: (r: CompletionRequest) => {
              signals.push(r.signal);
              return hung.complete(r);
            },
          } as unknown as Provider),
          meter,
        ),
        budget,
      );
      // 60 s of the 90 s budget is already gone when the batch starts.
      await vi.advanceTimersByTimeAsync(60_000);
      let settled: unknown;
      const call = provider.batch([req(), req()]).then(
        (results) => (settled = results),
        (error: unknown) => (settled = error),
      );
      await vi.advanceTimersByTimeAsync(29_999);
      expect(settled).toBeUndefined();
      expect(signals).toHaveLength(2);
      expect(signals.map((s) => s?.aborted)).toEqual([false, false]);
      await vi.advanceTimersByTimeAsync(1);
      await call;
      expect(signals.map((s) => s?.aborted)).toEqual([true, true]);
      // A batch reports failures in-band, but a wall-clock stop is never a result to grade.
      expect(settled).toBeInstanceOf(BudgetExceededError);
      expect(budget.stop).toMatchObject({
        limit: "max_wall_ms",
        max: 90_000,
        observed: 90_000,
        source: "spec",
        phase: "judge",
        reason: expect.stringMatching(/the in-flight call was aborted/),
      });
      // Not a provider failure: nothing to sign as an `error` row.
      expect(budget.stop?.cause).toBeUndefined();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("turns a batch that rejects outright at the limit into the same stop", async () => {
    vi.useFakeTimers();
    try {
      const budget = new RunBudget({ max_wall_ms: 500 }, {}, Date.now);
      budget.attach(new EvalCostMeter(), "deepseek-v4-flash");
      const hung = hangingProvider({});
      const provider = new BudgetGuardedProvider(
        {
          ...hung,
          batch: (reqs: CompletionRequest[]) => hung.complete(reqs[0]!),
        } as unknown as Provider,
        budget,
      );
      let settled: unknown;
      void provider.batch([req()]).catch((error: unknown) => (settled = error));
      await vi.advanceTimersByTimeAsync(500);
      expect(settled).toBeInstanceOf(BudgetExceededError);
      expect(budget.stop?.limit).toBe("max_wall_ms");
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns in-band failures before the limit and records the first as the failure cause", async () => {
    const http500 = new ProviderError({
      category: "server_error",
      providerName: "deepseek",
      message: "HTTP 500 upstream exploded",
      retryable: true,
    });
    const later = new ProviderError({
      category: "rate_limit",
      providerName: "deepseek",
      message: "HTTP 429 slow down",
    });
    const ok = await fakeProvider("deepseek-v4-flash").complete(req());
    const answers = [ok, http500, later];
    const budget = new RunBudget({ max_wall_ms: 60_000, max_usd: 5 }, {}, () => 1_000);
    const meter = new EvalCostMeter();
    meter.phase = "judge";
    budget.attach(meter, "deepseek-v4-flash");
    const provider = new BudgetGuardedProvider(
      new CostTrackingProvider(
        { ...failingProvider(http500), batch: async () => answers } as unknown as Provider,
        meter,
      ),
      budget,
    );
    // Partial success stays partial success: the limit has not fired.
    expect(await provider.batch([req(), req(), req()])).toBe(answers);
    expect(budget.stop).toBeNull();
    expect(budget.check()).toMatchObject({
      limit: "max_usd",
      cause: { phase: "judge", provider: "deepseek", category: "server_error", retryable: true },
    });
  });

  it("keeps each request's own signal and clears the timer after a normal batch", async () => {
    vi.useFakeTimers();
    try {
      const seen: CompletionRequest[] = [];
      const inner = {
        ...fakeProvider("deepseek-v4-flash"),
        batch: async (reqs: CompletionRequest[]) => {
          seen.push(...reqs);
          return [];
        },
      } as unknown as Provider;
      const budget = new RunBudget({ max_wall_ms: 1_000 }, {}, Date.now);
      const caller = new AbortController();
      await new BudgetGuardedProvider(inner, budget).batch([
        { ...req(), signal: caller.signal },
        req(),
      ]);
      expect(vi.getTimerCount()).toBe(0);
      expect(budget.stop).toBeNull();
      // The caller's abort still reaches its own request, and only that one.
      caller.abort();
      expect(seen.map((r) => r.signal?.aborted)).toEqual([true, false]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("passes the requests through untouched when no wall-clock limit is set", async () => {
    const batch = vi.fn(async () => []);
    const reqs = [req()];
    const budget = new RunBudget({ max_calls: 3 });
    await new BudgetGuardedProvider(
      { ...fakeProvider("deepseek-v4-flash"), batch } as unknown as Provider,
      budget,
    ).batch(reqs);
    expect(batch.mock.calls[0]).toEqual([reqs]);
    expect((batch.mock.calls[0] as unknown[])[0]).toBe(reqs);
  });
});

describe("wall-clock abort of an execution provider case", () => {
  type ExecuteOptions = Parameters<ExecutionProvider["execute"]>[2];

  /** A case that never finishes; it rejects only when its signal aborts. */
  function hangingExecution(seen: { options?: ExecuteOptions }): ExecutionProvider {
    return {
      execute: (_prompt: string, _context: unknown, options?: ExecuteOptions) =>
        new Promise<never>((_, reject) => {
          seen.options = options;
          options?.signal?.addEventListener("abort", () =>
            reject(
              new ProviderError({
                category: "network_timeout",
                providerName: "claude-code",
                message: "claude-code run aborted",
              }),
            ),
          );
        }),
    } as unknown as ExecutionProvider;
  }

  it("aborts a hung case at the remaining max_wall_ms and latches a max_wall_ms stop", async () => {
    vi.useFakeTimers();
    try {
      const budget = new RunBudget(
        { max_wall_ms: 90_000, max_usd: 5 },
        { max_wall_ms: "run" },
        Date.now,
      );
      const meter = new EvalCostMeter();
      meter.phase = "execution";
      budget.attach(meter, "claude-code/claude-sonnet-5-5");
      const seen: { options?: ExecuteOptions } = {};
      const guarded = new BudgetGuardedExecutionProvider(hangingExecution(seen), budget);
      await vi.advanceTimersByTimeAsync(80_000);
      let settled: unknown;
      const run = guarded
        .execute("p", { skill_body: "" }, { timeout_ms: 300_000, model: "sonnet" })
        .catch((error: unknown) => (settled = error));
      // The case keeps its own options and gains the budget's signal.
      expect(seen.options).toMatchObject({ timeout_ms: 300_000, model: "sonnet" });
      await vi.advanceTimersByTimeAsync(9_999);
      expect(settled).toBeUndefined();
      expect(seen.options?.signal?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await run;
      expect(seen.options?.signal?.aborted).toBe(true);
      expect(settled).toBeInstanceOf(BudgetExceededError);
      expect(budget.stop).toMatchObject({
        limit: "max_wall_ms",
        max: 90_000,
        observed: 90_000,
        source: "run",
        phase: "execution",
        reason: expect.stringMatching(/the in-flight call was aborted/),
      });
      expect(budget.stop?.cause).toBeUndefined();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("combines the caller's own signal with the budget's", async () => {
    vi.useFakeTimers();
    try {
      const budget = new RunBudget({ max_wall_ms: 1_000, max_usd: 5 }, {}, Date.now);
      const meter = new EvalCostMeter();
      meter.phase = "execution";
      budget.attach(meter, "claude-code/claude-sonnet-5-5");
      const seen: { options?: ExecuteOptions } = {};
      const guarded = new BudgetGuardedExecutionProvider(hangingExecution(seen), budget);
      const caller = new AbortController();
      const run = guarded
        .execute("p", { skill_body: "" }, { signal: caller.signal })
        .catch((error: unknown) => error);
      caller.abort();
      // The caller, not the budget, ended it: an ordinary failure, recorded as the first cause.
      expect(await run).toBeInstanceOf(ProviderError);
      expect(budget.stop).toBeNull();
      expect(vi.getTimerCount()).toBe(0);
      meter.finish(meter.begin("claude-haiku-4-5", "claude-code"), null, "failed");
      expect(budget.check()).toMatchObject({
        limit: "max_usd",
        cause: { phase: "execution", provider: "claude-code", category: "network_timeout" },
      });
    } finally {
      vi.useRealTimers();
    }
  });

  // Before this guard recorded failures, a crashed case followed by an
  // unenforceable token limit ended as a bare budget stop (exit 3). Spec 047
  // says the provider failure is the thing to report (signed `error`, exit 2).
  it("records a crashed case as the failure cause when no wall-clock limit is set", async () => {
    const budget = new RunBudget({ max_tokens: 1_000 }, { max_tokens: "run" }, () => 1_000);
    const meter = new EvalCostMeter();
    meter.phase = "execution";
    budget.attach(meter, "claude-code/claude-sonnet-5-5");
    const crash = new ProviderError({
      category: "server_error",
      providerName: "claude-code",
      message: "claude exited without a result event",
    });
    const guarded = new BudgetGuardedExecutionProvider(
      {
        execute: async () => {
          throw crash;
        },
      } as unknown as ExecutionProvider,
      budget,
    );
    await expect(guarded.execute("p", { skill_body: "" })).rejects.toBe(crash);
    expect(budget.stop).toBeNull();
    // The crashed launch settles with unknown usage, so the token limit can no longer be enforced.
    meter.finish(meter.begin("claude-sonnet-5-5", "claude-code"), null, "failed");
    expect(budget.check()).toMatchObject({
      limit: "max_tokens",
      observed: null,
      cause: { phase: "execution", provider: "claude-code", category: "server_error" },
    });
    await expect(guarded.execute("p", { skill_body: "" })).rejects.toBeInstanceOf(
      BudgetExceededError,
    );
  });

  it("passes the options through untouched when no wall-clock limit is set", async () => {
    const execute = vi.fn(async () => ({ text: "ok" }));
    const options = { timeout_ms: 5 };
    await new BudgetGuardedExecutionProvider(
      { execute } as unknown as ExecutionProvider,
      new RunBudget({ max_calls: 3 }),
    ).execute("p", { skill_body: "" }, options);
    expect((execute.mock.calls[0] as unknown[])[2]).toBe(options);
  });
});
