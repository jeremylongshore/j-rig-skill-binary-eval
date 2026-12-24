import { CostAdmissionError } from "@intentsolutions/refiner";
import { mapProviderUsage, reportedModel } from "./usage.js";
import { createMiniMaxPlanTransport, type PlanAdmissionOptions } from "./minimax-plan.js";
import { formatJudgeObservations } from "@j-rig/core";
import { executeWithTools, modelToolCall } from "./tool-execution.js";
/**
 * Configurable OpenAI-compatible provider (iaj-E10 follow-on).
 *
 * The shipped real adapter (`anthropic-real.ts`) speaks the genuine Anthropic
 * Messages API. This file provides the SECOND real-provider family: a single
 * adapter that speaks the OpenAI **Chat Completions** wire format
 * (`POST {base}/chat/completions`, `Authorization: Bearer <key>`,
 * `choices[0].message.content` response) against ANY OpenAI-compatible endpoint.
 *
 * Why this matters: DeepSeek, Kimi/Moonshot, OpenRouter, MiniMax, OpenAI, Groq,
 * NVIDIA NIM, and Together are all
 * Chat-Completions-compatible. The only things that differ between them are the
 * base URL, the model id, and which env var carries the key. So one adapter +
 * one config table covers all of them — no new SDK, no per-vendor adapter.
 *
 * It routes the HTTP call through the SAME injectable `Transport` seam the
 * prototype adapters (`litellm.ts`, `vercel-ai.ts`) and `anthropic-real.ts` use,
 * so it adds NO new dependency and stays CISO-gate-clean (G-1 no key logging,
 * G-2 no subprocess spawn). The key is held in a private field and never echoed.
 *
 * This file provides BOTH halves needed for a real behavioral dogfood:
 *
 *   1. `RealOpenAICompatProvider` — a real `Provider` (`complete` /
 *      `completeStream` / `callTool` / `batch`) speaking Chat Completions.
 *
 *   2. `OpenAICompatTriggerProvider` / `OpenAICompatExecutionProvider` /
 *      `OpenAICompatJudgeProvider` — bridges that drive the real `Provider` to
 *      satisfy the three eval-pipeline contracts the `eval` command consumes.
 *      These mirror the Anthropic bridges exactly (same prompts, same JSON
 *      parsing) so a DeepSeek/Kimi run and an Anthropic run differ ONLY in the
 *      backend, never in the eval logic.
 *
 * To switch providers, set three env vars (or pick a per-provider preset):
 *   - LLM_BASE_URL / LLM_MODEL / LLM_API_KEY  (generic), OR
 *   - DEEPSEEK_API_KEY / MOONSHOT_API_KEY / OPENROUTER_API_KEY /
 *     MINIMAX_API_KEY (presets).
 * See `resolveOpenAICompatConfig` for the precedence + defaults table.
 */

import { TEXT_ONLY_PREFIX, TEXT_ONLY_PROFILE } from "../execution/text-only-profile.js";
import { ProviderError } from "@j-rig/core";
import type {
  TriggerProvider,
  ExecutionProvider,
  ExecutionContext,
  ExecutionOutput,
  ExecutionMeta,
  JudgeProvider,
  JudgeCallOptions,
  JudgmentVerdict,
  ChatMessage,
  CompletionRequest,
  ReasoningEffort,
  CompletionResult,
  FinishReason,
  Provider,
  StreamChunk,
  TokenUsage,
  ToolCallResult,
  ToolDefinition,
} from "@j-rig/core";
import { createFetchTransport, type Transport, type TransportResponse } from "./transport.js";
import { extractVerdict } from "./verdict.js";
import { emptyOutputTokenLimitError, resolveExecutionMaxTokens } from "./output-limits.js";
import { providerErrorForStatus, providerErrorForThrow } from "./http-errors.js";

const ADAPTER_VERSION = "1.0.0";

/**
 * max_tokens budget for the small structured-verdict calls (trigger routing,
 * judging). The OUTPUT is tiny (a one-line JSON verdict), but on a REASONING
 * model the hidden chain-of-thought is billed against max_tokens BEFORE the
 * verdict is emitted. At the old 256 ceiling the reasoning exhausted the budget
 * and returned empty text, which `parseJsonObject(null)` turned into a false
 * "unsure" verdict — the dominant cause of "criteria could not be judged".
 * 2048 leaves ample room for reasoning + the verdict on both reasoning and
 * non-reasoning models. (Verified against deepseek-v4-flash, 2026-06-29.)
 */
const REASONING_VERDICT_MAX_TOKENS = 2048;

/**
 * max_tokens for functional skill execution. Must leave room for a full skill
 * output AND (on reasoning models) the hidden reasoning tokens billed against
 * the budget. Default 8192; overridable via `JRIG_MAX_OUTPUT_TOKENS` so an
 * endpoint/model with a lower output ceiling (e.g. 4096) doesn't 400 — a
 * portability escape hatch flagged in review (#173).
 */
const EXECUTION_MAX_TOKENS: number = resolveExecutionMaxTokens();

// ---------------------------------------------------------------------------
// Provider presets + env-driven config resolution
// ---------------------------------------------------------------------------

/** A named OpenAI-compatible vendor preset. */
export interface ProviderPreset {
  /** Short, lowercase adapter/preset name (used in the `Provider.name` field). */
  readonly id: string;
  /** Default base URL (no trailing `/chat/completions`). */
  readonly baseUrl: string;
  /** Default model id when none is supplied. */
  readonly defaultModel: string;
  /** Env var name that carries this preset's API key. */
  readonly keyEnv: string;
}

/**
 * The defaults table. Every preset is OpenAI-Chat-Completions-compatible and
 * authenticates with a Bearer token. Model ids are overridable via
 * `LLM_MODEL` / `--model` so a newer snapshot can be pinned without a code
 * change (deliberate, since vendor model ids churn).
 */
export const PROVIDER_PRESETS: Record<string, ProviderPreset> = {
  deepseek: {
    id: "deepseek",
    baseUrl: "https://api.deepseek.com",
    // deepseek-v4-flash (V4 Lite) is the current fast coding/general model
    // (1M context, 13B-active MoE); deepseek-reasoner is the reasoning model.
    // The legacy "deepseek-chat" alias deprecates 2026-07-24 — it just maps to
    // v4-flash non-thinking mode. Override via LLM_MODEL/--model to switch.
    defaultModel: "deepseek-v4-flash",
    keyEnv: "DEEPSEEK_API_KEY",
  },
  kimi: {
    id: "kimi",
    // Moonshot's international endpoint. platform.kimi.ai is the console;
    // api.moonshot.ai/v1 is the OpenAI-compatible API surface.
    baseUrl: "https://api.moonshot.ai/v1",
    // Kimi K2.6 (latest, April 2026 — 1M ctx, coding/agentic). Model ids churn
    // on the vendor side — override via LLM_MODEL/--model when needed.
    defaultModel: "kimi-k2.6",
    keyEnv: "MOONSHOT_API_KEY",
  },
  openrouter: {
    id: "openrouter",
    baseUrl: "https://openrouter.ai/api/v1",
    // OpenRouter namespaces models as <org>/<model>. Pick Kimi or DeepSeek by
    // overriding LLM_MODEL/--model.
    defaultModel: "deepseek/deepseek-chat",
    keyEnv: "OPENROUTER_API_KEY",
  },
  openai: {
    id: "openai",
    baseUrl: "https://api.openai.com/v1",
    // OpenAI proper — paid, but cheap on the mini tier and the most reliable
    // JSON/instruction-following of the OpenAI-compatible set. Mirrors the
    // Refiner provider registry's `openai` entry so `refine score --provider
    // openai` and `j-rig eval --provider openai` resolve the SAME backend.
    defaultModel: "gpt-4o-mini",
    keyEnv: "OPENAI_API_KEY",
  },
  minimax: {
    id: "minimax",
    // MiniMax's international OpenAI-compatible endpoint (api.minimaxi.com is
    // the separate legacy/CN surface — keys are NOT interchangeable across the
    // two). MiniMax-M3 is a reasoning model that inlines its chain-of-thought
    // as a leading `<think>…</think>` block in `message.content`; the adapter
    // strips it (see stripThinkBlock) so judge/verdict parsing sees only the
    // answer. Model ids churn — override via LLM_MODEL/--model.
    baseUrl: "https://api.minimax.io/v1",
    defaultModel: "MiniMax-M3",
    keyEnv: "MINIMAX_API_KEY",
  },
  // The two FREE-tier judge candidates for the judge value benchmark (does
  // N-sample majority on a free judge beat one paid judge on stability AND
  // cost?). Listed LAST so key-presence auto-detection still prefers the paid
  // default (deepseek) — select these explicitly via --provider /
  // --judge-provider.
  groq: {
    id: "groq",
    baseUrl: "https://api.groq.com/openai/v1",
    // Groq free tier: ~30 requests/min — fine for single-skill evals; budget
    // for it when multi-sampling (N x criteria calls per test case).
    defaultModel: "openai/gpt-oss-120b",
    keyEnv: "GROQ_API_KEY",
  },
  nvidia: {
    id: "nvidia",
    // NVIDIA NIM (build.nvidia.com) OpenAI-compatible endpoint, free tier.
    baseUrl: "https://integrate.api.nvidia.com/v1",
    defaultModel: "openai/gpt-oss-20b",
    keyEnv: "NVIDIA_API_KEY",
  },
};

/** Alias `moonshot` → the `kimi` preset (same vendor). */
const PRESET_ALIASES: Record<string, string> = {
  moonshot: "kimi",
};

/** Resolved, ready-to-use OpenAI-compatible provider configuration. */
export interface OpenAICompatConfig {
  /** Short provider name (`deepseek` / `kimi` / `openrouter` / `openai-compatible`). */
  name: string;
  /** Base URL (no trailing `/chat/completions`). */
  baseUrl: string;
  /** Resolved API key (Bearer token). */
  apiKey: string;
  /** Default model id for this config (per-request `model` still overrides). */
  defaultModel: string;
}

/**
 * Resolve an OpenAI-compatible provider config from the environment.
 *
 * Precedence (first non-empty wins):
 *   1. An explicit `preferred` preset (from a `--provider` flag), if its key is set.
 *   2. The generic `LLM_BASE_URL` + `LLM_MODEL` + `LLM_API_KEY` triple (when the
 *      key is present). `LLM_PROVIDER` names it; defaults to `openai-compatible`.
 *   3. Each built-in preset in order — deepseek, then kimi, then openrouter —
 *      selecting the first whose key env var is set.
 *
 * Returns `null` when no OpenAI-compatible credential is available (the caller
 * then falls through to Anthropic / stub selection).
 *
 * Generic `LLM_*` vars, when set, MAY override a preset's base/model so a preset
 * key can still point at a custom gateway. `LLM_MODEL` always wins for the model.
 */
export function resolveOpenAICompatConfig(
  env: NodeJS.ProcessEnv = process.env,
  preferred?: string,
): OpenAICompatConfig | null {
  const llmBase = env.LLM_BASE_URL?.trim();
  const llmModel = env.LLM_MODEL?.trim();
  const llmKey = env.LLM_API_KEY?.trim();

  const fromPreset = (presetId: string): OpenAICompatConfig | null => {
    const id = PRESET_ALIASES[presetId] ?? presetId;
    const preset = PROVIDER_PRESETS[id];
    if (!preset) return null;
    const key = (env[preset.keyEnv] ?? llmKey)?.trim();
    if (!key || key.length < 8) return null;
    return {
      name: preset.id,
      baseUrl: llmBase || preset.baseUrl,
      apiKey: key,
      defaultModel: llmModel || preset.defaultModel,
    };
  };

  // 1. Explicit --provider preset (only if its key resolves).
  if (preferred) {
    const explicit = fromPreset(preferred);
    if (explicit) return explicit;
    // A named preset whose key is absent is a hard miss for the explicit path —
    // do NOT silently fall through to a different vendor.
    return null;
  }

  // 2. Generic LLM_* triple (key present).
  if (llmKey && llmKey.length >= 8 && llmBase) {
    return {
      name: env.LLM_PROVIDER?.trim() || "openai-compatible",
      baseUrl: llmBase,
      apiKey: llmKey,
      defaultModel: llmModel || "",
    };
  }

  // 3. Built-in presets in priority order (paid defaults first; the free-tier
  // judge candidates last, so they only auto-select when nothing else is
  // keyed). `openai` sits among the paid defaults — after the cheaper deepseek/
  // kimi/openrouter, before the free groq/nvidia. `minimax` trails the other
  // paid presets (reasoning model — slower + thinking tokens billed) but still
  // outranks the free tiers.
  for (const presetId of [
    "deepseek",
    "kimi",
    "openrouter",
    "openai",
    "minimax",
    "groq",
    "nvidia",
  ]) {
    const cfg = fromPreset(presetId);
    if (cfg) return cfg;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Wire normalization helpers (OpenAI Chat Completions shape)
// ---------------------------------------------------------------------------

/**
 * Strip a LEADING `<think>…</think>` chain-of-thought block from message
 * content. Some reasoning models on the OpenAI-compatible surface (MiniMax-M3;
 * others behind OpenRouter) inline their reasoning in `message.content`
 * instead of a separate `reasoning_content` field — without stripping, every
 * judge/verdict parse sees the reasoning first and misreads it as the answer.
 * Only a literal leading tag triggers (models that never emit one are
 * untouched). An UNTERMINATED leading block (the reasoning exhausted
 * max_tokens before the answer started) yields "" — an honest empty output,
 * which the boundary tracer already surfaces — rather than leaking raw
 * chain-of-thought into criterion judging.
 */
export function stripThinkBlock(text: string): string {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith("<think>")) return text;
  const end = trimmed.indexOf("</think>");
  if (end === -1) return "";
  return trimmed.slice(end + "</think>".length).trimStart();
}

export const MINIMAX_REASONING_EFFORT_MESSAGE =
  "MiniMax honors only two thinking modes: adaptive (the default; omit --execution-reasoning-effort) " +
  "and disabled (--execution-reasoning-effort none). It ignores low, medium, high and max, so they are refused " +
  "rather than recorded in evidence as if they had applied";

/** MiniMax's own API domains (international, and the mainland mirror). */
const MINIMAX_API_DOMAINS = ["minimax.io", "minimaxi.com"];

/**
 * Whether a config speaks MiniMax's request dialect. True for the `minimax`
 * preset, compared without case because `LLM_PROVIDER` is free text, and for
 * any config whose base URL is one of MiniMax's own API hosts, which is how the
 * generic `LLM_BASE_URL` triple reaches it. A third-party gateway that serves a
 * MiniMax model under another name is not recognised: nothing here can tell
 * which reasoning control such a gateway honours.
 */
export function isMiniMaxEndpoint(target: { name: string; baseUrl: string }): boolean {
  if (target.name.trim().toLowerCase() === "minimax") return true;
  let host: string;
  try {
    host = new URL(target.baseUrl).hostname.toLowerCase();
  } catch {
    return false;
  }
  return MINIMAX_API_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/**
 * Wire fields for an explicit execution reasoning effort. Most OpenAI-compatible
 * endpoints take `reasoning_effort`. MiniMax accepts that field and silently
 * ignores it (verified 2026-12-22 against MiniMax-M3: none/low/medium all
 * reasoned to the full output budget); its only control is
 * `thinking.type`, `adaptive` or `disabled`. So on MiniMax `none` becomes
 * `thinking: { type: "disabled" }` and every other value is refused, because
 * evidence must not record an effort the endpoint did not apply.
 */
export function reasoningWireFields(
  target: { name: string; baseUrl: string },
  effort: ReasoningEffort | undefined,
): Record<string, unknown> {
  if (effort === undefined) return {};
  if (isMiniMaxEndpoint(target)) {
    if (effort !== "none") throw new Error(MINIMAX_REASONING_EFFORT_MESSAGE);
    return { thinking: { type: "disabled" } };
  }
  return { reasoning_effort: effort };
}

/** Map an OpenAI-style `finish_reason` to the vendor-neutral `FinishReason`. */
function mapFinishReason(raw: unknown): FinishReason {
  switch (raw) {
    case "stop":
      return "stop";
    case "length":
      return "length";
    case "tool_calls":
    case "function_call":
      return "tool_use";
    case "content_filter":
      return "refusal";
    default:
      return "stop";
  }
}

const mapUsage = (raw: unknown): TokenUsage | null => mapProviderUsage(raw, "openai");

/** OpenAI-style message shape the Chat Completions endpoint accepts. */
function toWireMessages(messages: ChatMessage[]): Array<Record<string, unknown>> {
  return messages.map((m) => {
    if (m.role === "tool") {
      return {
        role: "tool",
        content: m.content,
        tool_call_id: m.toolCallId ?? "",
        ...(m.toolName ? { name: m.toolName } : {}),
      };
    }
    return {
      role: m.role,
      content: m.content,
      ...(m.role === "assistant" && m.toolCalls
        ? {
            tool_calls: m.toolCalls.map((call) => ({
              id: call.id,
              type: "function",
              function: { name: call.name, arguments: JSON.stringify(call.arguments) },
            })),
          }
        : {}),
    };
  });
}

/** Translate a non-2xx response into a categorized ProviderError (shared mapping). */
function errorForStatus(name: string, status: number, body: unknown): ProviderError {
  return providerErrorForStatus(name, status, body, [408, 503, 504, 529]);
}

function errorForThrow(name: string, err: unknown): ProviderError {
  return providerErrorForThrow(name, err);
}

export interface RealOpenAICompatProviderOptions {
  /** Opt-in quota admission for the canonical MiniMax endpoint. */
  minimaxPlanAdmission?: boolean;
  minimaxDispatch?: PlanAdmissionOptions["dispatch"];
  /** API key forwarded as the Bearer token (held privately; never logged — G-1). */
  apiKey: string;
  /** Base URL of the OpenAI-compatible endpoint (no trailing `/chat/completions`). */
  baseUrl: string;
  /** Short provider name for error attribution + gate_id construction. */
  name?: string;
  /** Injectable network seam. Defaults to a real `fetch` transport. */
  transport?: Transport;
}

/**
 * Real OpenAI-compatible Chat-Completions `Provider`. Works against DeepSeek,
 * Kimi/Moonshot, OpenRouter, Together, or any compatible endpoint — the
 * difference is entirely in `baseUrl` + `apiKey` + the per-request `model`.
 */
export class RealOpenAICompatProvider implements Provider {
  readonly name: string;
  readonly version = ADAPTER_VERSION;

  readonly #apiKey: string;
  readonly #baseUrl: string;
  readonly #transport: Transport;

  constructor(opts: RealOpenAICompatProviderOptions) {
    this.#apiKey = opts.apiKey;
    this.#baseUrl = opts.baseUrl.replace(/\/+$/, "");
    this.name = opts.name ?? "openai-compatible";
    const transport = opts.transport ?? createFetchTransport();
    this.#transport =
      opts.minimaxPlanAdmission && this.name === "minimax"
        ? createMiniMaxPlanTransport(transport, { dispatch: opts.minimaxDispatch })
        : transport;
  }

  #headers(): Record<string, string> {
    // Authorization: Bearer is the OpenAI-style auth header every compatible
    // vendor accepts. The key is placed here and never echoed (G-1).
    return {
      "content-type": "application/json",
      authorization: `Bearer ${this.#apiKey}`,
    };
  }

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    this.#assertKey();
    const body: Record<string, unknown> = {
      model: req.model,
      messages: toWireMessages(req.messages),
      ...(req.maxTokens !== undefined ? { max_tokens: req.maxTokens } : {}),
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
      ...reasoningWireFields({ name: this.name, baseUrl: this.#baseUrl }, req.reasoningEffort),
      ...(req.stop !== undefined ? { stop: req.stop } : {}),
      ...(req.responseSchema !== undefined
        ? {
            response_format: {
              type: "json_schema",
              json_schema: { name: "response", schema: req.responseSchema, strict: true },
            },
          }
        : {}),
    };

    const res = await this.#send(body, req.signal);
    if (res.status < 200 || res.status >= 300) {
      throw errorForStatus(this.name, res.status, res.json);
    }

    const choice = this.#firstChoice(res.json);
    const message = (choice.message ?? {}) as Record<string, unknown>;
    const text = stripThinkBlock(typeof message.content === "string" ? message.content : "");

    const result: CompletionResult = {
      text,
      model: req.model,
      usage: mapUsage((res.json as Record<string, unknown>).usage),
      reportedModel: reportedModel(res.json),
      finishReason: mapFinishReason(choice.finish_reason),
    };
    if (req.responseSchema !== undefined) {
      result.structuredOutput = this.#parseStructured(text);
    }
    return result;
  }

  async *completeStream(req: CompletionRequest): AsyncIterable<StreamChunk> {
    // Non-streaming normalization: a single completion mapped into the
    // StreamChunk union. The eval pipeline does not depend on token-level
    // streaming (same approach as the other real/prototype adapters).
    const completion = await this.complete(req);
    if (completion.text.length > 0) {
      yield { type: "text_delta", delta: completion.text };
    }
    yield {
      type: "finish",
      finishReason: completion.finishReason,
      usage: completion.usage,
      reportedModel: completion.reportedModel,
    };
  }

  async callTool(req: CompletionRequest & { tools: ToolDefinition[] }): Promise<ToolCallResult> {
    this.#assertKey();
    const body: Record<string, unknown> = {
      model: req.model,
      messages: toWireMessages(req.messages),
      tools: req.tools.map((t) => ({
        type: "function",
        function: { name: t.name, description: t.description, parameters: t.inputSchema },
      })),
      ...(req.maxTokens !== undefined ? { max_tokens: req.maxTokens } : {}),
      ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
      ...reasoningWireFields({ name: this.name, baseUrl: this.#baseUrl }, req.reasoningEffort),
    };

    const res = await this.#send(body, req.signal);
    if (res.status < 200 || res.status >= 300) {
      throw errorForStatus(this.name, res.status, res.json);
    }

    const choice = this.#firstChoice(res.json);
    const message = (choice.message ?? {}) as Record<string, unknown>;
    const text = stripThinkBlock(typeof message.content === "string" ? message.content : "");
    const usage = mapUsage((res.json as Record<string, unknown>).usage);

    const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
    const first = toolCalls[0] as Record<string, unknown> | undefined;
    if (!first) {
      return {
        toolName: null,
        toolArguments: null,
        toolCallId: null,
        text,
        finishReason: mapFinishReason(choice.finish_reason),
        usage,
        reportedModel: reportedModel(res.json),
      };
    }

    const calls = toolCalls.map((raw) => {
      const call = (raw ?? {}) as Record<string, unknown>;
      const fn = (call.function ?? {}) as Record<string, unknown>;
      return modelToolCall(this.name, call.id, fn.name, this.#parseToolArgs(fn.arguments));
    });
    return {
      toolName: calls[0]!.name,
      toolArguments: calls[0]!.arguments,
      toolCallId: calls[0]!.id,
      ...(calls.length > 1 ? { toolCalls: calls } : {}),
      text,
      finishReason: mapFinishReason(choice.finish_reason),
      usage,
      reportedModel: reportedModel(res.json),
    };
  }

  async batch(reqs: CompletionRequest[]): Promise<Array<CompletionResult | ProviderError>> {
    return Promise.all(
      reqs.map((r) =>
        this.complete(r).catch((err: unknown) =>
          err instanceof ProviderError ? err : errorForThrow(this.name, err),
        ),
      ),
    );
  }

  // --- internals ---------------------------------------------------------

  #assertKey(): void {
    if (this.#apiKey.length < 8) {
      throw new ProviderError({
        category: "authentication",
        providerName: this.name,
        message: "apiKey missing or too short",
      });
    }
  }

  async #send(body: unknown, signal?: AbortSignal): Promise<TransportResponse> {
    try {
      return await this.#transport({
        url: `${this.#baseUrl}/chat/completions`,
        method: "POST",
        headers: this.#headers(),
        body,
        signal,
      });
    } catch (err) {
      if (err instanceof CostAdmissionError) throw err;
      throw errorForThrow(this.name, err);
    }
  }

  #firstChoice(json: unknown): Record<string, unknown> {
    const choices = (json as Record<string, unknown> | null)?.choices;
    if (!Array.isArray(choices) || choices.length === 0) {
      throw new ProviderError({
        category: "unknown",
        providerName: this.name,
        message: `${this.name} response contained no choices`,
      });
    }
    return choices[0] as Record<string, unknown>;
  }

  #parseStructured(text: string): unknown {
    try {
      return JSON.parse(text);
    } catch {
      throw new ProviderError({
        category: "schema_violation",
        providerName: this.name,
        message: "responseSchema requested but model output was not valid JSON",
      });
    }
  }

  #parseToolArgs(raw: unknown): Record<string, unknown> {
    try {
      const parsed: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      /* Refuse malformed arguments without disclosing their content. */
    }
    throw new ProviderError({
      category: "schema_violation",
      providerName: this.name,
      message: "invalid_tool_arguments",
    });
  }
}

// ---------------------------------------------------------------------------
// Eval-pipeline bridges: TriggerProvider / ExecutionProvider / JudgeProvider
// ---------------------------------------------------------------------------
//
// These mirror the Anthropic bridges 1:1 (same system prompts, same JSON
// parsing). A DeepSeek/Kimi run and an Anthropic run therefore differ ONLY in
// which backend `Provider` they drive — the eval semantics are identical.

/**
 * Parse a JSON object from model text, tolerating leading/trailing prose or
 * markdown code fences. Returns null if no JSON object can be extracted.
 */
function parseJsonObject(text: string): Record<string, unknown> | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1]! : text;
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Real trigger provider — asks the model which skill (if any) it would invoke. */
export class OpenAICompatTriggerProvider implements TriggerProvider {
  readonly #provider: Provider;
  readonly #model: string;

  constructor(model: string, provider: Provider) {
    this.#model = model;
    this.#provider = provider;
  }

  async selectSkill(
    prompt: string,
    availableSkills: Array<{ name: string; description: string }>,
  ): Promise<{ selected: string | null; reasoning: string }> {
    const roster = availableSkills.map((s) => `- ${s.name}: ${s.description}`).join("\n");
    const system =
      "You are a skill router. Given a user prompt and a roster of available skills, " +
      "decide which single skill (if any) should handle the prompt. Respond ONLY with " +
      'a JSON object {"selected": "<skill-name-or-null>", "reasoning": "<one sentence>"}. ' +
      "Use null for selected when no skill fits.";
    const user = `Available skills:\n${roster}\n\nUser prompt: "${prompt}"`;

    const result = await this.#provider.complete({
      model: this.#model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      maxTokens: REASONING_VERDICT_MAX_TOKENS,
      temperature: 0,
    });

    const parsed = parseJsonObject(result.text);
    const rawSelected = parsed?.selected;
    const selected =
      typeof rawSelected === "string" && rawSelected !== "null" && rawSelected.length > 0
        ? rawSelected
        : null;
    const reasoning =
      typeof parsed?.reasoning === "string" ? parsed.reasoning : result.text.slice(0, 200);
    return { selected, reasoning };
  }
}

/** Real execution provider — runs the skill body as a system prompt. */
export class OpenAICompatExecutionProvider implements ExecutionProvider {
  readonly #provider: Provider;
  readonly #model: string;

  readonly #reasoningEffort?: ReasoningEffort;
  readonly #capabilityProfile?: typeof TEXT_ONLY_PROFILE.id;

  constructor(
    model: string,
    provider: Provider,
    reasoningEffort?: ReasoningEffort,
    capabilityProfile?: typeof TEXT_ONLY_PROFILE.id,
  ) {
    if (capabilityProfile !== undefined && capabilityProfile !== TEXT_ONLY_PROFILE.id)
      throw new Error("Unknown execution capability profile");
    this.#capabilityProfile = capabilityProfile;
    this.#reasoningEffort = reasoningEffort;
    this.#model = model;
    this.#provider = provider;
  }

  async execute(
    prompt: string,
    context: ExecutionContext,
    options?: { timeout_ms?: number; model?: string; temperature?: number },
  ): Promise<ExecutionOutput & { meta: ExecutionMeta }> {
    const started = new Date();
    const model = options?.model ?? this.#model;
    if (this.#capabilityProfile && context.tool_runtime) {
      throw new Error("text-only-v1 cannot execute with a tool runtime");
    }
    if (context.tool_runtime) {
      const result = await executeWithTools(
        this.#provider,
        {
          model,
          messages: [
            { role: "system", content: context.skill_body },
            { role: "user", content: prompt },
          ],
          maxTokens: EXECUTION_MAX_TOKENS,
          ...(this.#reasoningEffort !== undefined
            ? { reasoningEffort: this.#reasoningEffort }
            : {}),
          ...(options?.temperature !== undefined ? { temperature: options.temperature } : {}),
        },
        {
          open: (signal) => context.tool_runtime!.open(signal),
          ...(context.tool_runtime.judgeObservations
            ? { judgeObservations: context.tool_runtime.judgeObservations }
            : {}),
          limits: {
            ...context.tool_runtime.limits,
            timeoutMs: Math.min(
              options?.timeout_ms ?? context.tool_runtime.limits.timeoutMs,
              context.tool_runtime.limits.timeoutMs,
            ),
          },
        },
      );
      const completed = new Date();
      return {
        ...result,
        meta: {
          started_at: started.toISOString(),
          completed_at: completed.toISOString(),
          duration_ms: completed.getTime() - started.getTime(),
          timed_out: false,
        },
      };
    }
    const hasTimeout =
      options?.timeout_ms !== undefined &&
      Number.isFinite(options.timeout_ms) &&
      options.timeout_ms > 0;
    const controller = hasTimeout ? new AbortController() : undefined;
    const timer = controller
      ? setTimeout(() => controller.abort(), options!.timeout_ms)
      : undefined;
    try {
      const result = await this.#provider.complete({
        model,
        messages: [
          {
            role: "system",
            content: this.#capabilityProfile
              ? TEXT_ONLY_PREFIX + context.skill_body
              : context.skill_body,
          },
          { role: "user", content: prompt },
        ],
        // Honor the eval's execution-temperature pin (reproducible outputs);
        // absent, the API default (~1.0) applies.
        ...(options?.temperature !== undefined ? { temperature: options.temperature } : {}),
        // Functional execution must leave room for a full skill output AND, on
        // reasoning models (e.g. deepseek-v4-flash), the hidden reasoning tokens
        // that count against max_tokens but never appear in `content`. At the old
        // 1024 ceiling a complex skill task exhausted the budget on reasoning and
        // returned EMPTY `content` with finish_reason=length — silently feeding
        // the judges nothing to grade (a false BLOCK). Empirically, a complex
        // databricks-cost-leak-hunter task used ~667 reasoning + ~5.8k content
        // tokens; 8192 clears both with margin. (Verified 2026-06-29.) Override
        // via JRIG_MAX_OUTPUT_TOKENS for endpoints with a lower output ceiling.
        maxTokens: EXECUTION_MAX_TOKENS,
        ...(this.#reasoningEffort !== undefined ? { reasoningEffort: this.#reasoningEffort } : {}),
        ...(controller ? { signal: controller.signal } : {}),
      });
      const completed = new Date();
      const meta: ExecutionMeta = {
        started_at: started.toISOString(),
        completed_at: completed.toISOString(),
        duration_ms: completed.getTime() - started.getTime(),
        timed_out: false,
      };
      // Surface a reasoning-model budget exhaustion rather than passing empty
      // output downstream as if the skill produced nothing: an empty completion
      // that stopped on `length` means the token budget was consumed (by hidden
      // reasoning and/or a long answer) before any content was emitted — a
      // truncation, not a real empty skill output.
      if (result.text.trim() === "" && result.finishReason === "length") {
        throw emptyOutputTokenLimitError(this.#provider.name, model, "finish_reason=length");
      }
      return { text: result.text, artifacts: [], tool_calls: 0, meta };
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}

/**
 * Real judge provider — a SEPARATE invocation from the skill under test
 * (design principle #2: the evaluator never judges itself).
 */
export class OpenAICompatJudgeProvider implements JudgeProvider {
  readonly #provider: Provider;
  readonly #model: string;

  constructor(model: string, provider: Provider) {
    this.#model = model;
    this.#provider = provider;
  }

  async judge(
    criterion_description: string,
    prompt: string,
    output: string,
    judge_prompt?: string,
    options?: JudgeCallOptions,
  ): Promise<{ verdict: JudgmentVerdict; confidence: number; reasoning: string }> {
    const system =
      "You are a strict binary evaluator. Decide whether the OUTPUT satisfies the " +
      "CRITERION for the given PROMPT. Respond ONLY with a JSON object " +
      '{"verdict": "yes"|"no"|"unsure", "confidence": <0..1>, "reasoning": "<one sentence>"}.';
    const question = judge_prompt ?? `Does the output satisfy: ${criterion_description}?`;
    const user =
      `CRITERION: ${criterion_description}\n\n` +
      `QUESTION: ${question}\n\n` +
      `PROMPT: ${prompt}\n\n` +
      `OUTPUT:\n${output}` +
      formatJudgeObservations(options?.observations);

    // Judge calls carry the same abort-on-timeout bound as execution calls: a
    // hung endpoint (observed: NVIDIA NIM, >1h) must reject — the engine folds
    // the rejection into an "unsure" vote — never stall the run.
    const hasTimeout =
      options?.timeout_ms !== undefined &&
      Number.isFinite(options.timeout_ms) &&
      options.timeout_ms > 0;
    const controller = hasTimeout ? new AbortController() : undefined;
    const timer = controller
      ? setTimeout(() => controller.abort(), options!.timeout_ms)
      : undefined;
    let result;
    try {
      result = await this.#provider.complete({
        model: this.#model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        maxTokens: REASONING_VERDICT_MAX_TOKENS,
        // Greedy by default; multi-sample majority voting passes a temperature
        // so the N samples draw independent verdicts.
        temperature: options?.temperature ?? 0,
        ...(controller ? { signal: controller.signal } : {}),
      });
    } finally {
      if (timer) clearTimeout(timer);
    }

    const parsed = parseJsonObject(result.text);
    // Recover the verdict from the structured parse when available, else from a
    // regex over the raw text, so a truncated (verbose reasoning past the token
    // ceiling) or fence-wrapped object no longer silently drops a decisive
    // "yes"/"no" to "unsure". See ./verdict.ts.
    const verdict: JudgmentVerdict = extractVerdict(result.text, parsed?.verdict);
    const confidence =
      typeof parsed?.confidence === "number" ? Math.max(0, Math.min(1, parsed.confidence)) : 0.5;
    const reasoning =
      typeof parsed?.reasoning === "string" ? parsed.reasoning : result.text.slice(0, 200);
    return { verdict, confidence, reasoning };
  }
}
