import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { ObservedOutcome } from "@j-rig/core";
import { retainRolloutRun, writeRolloutExport } from "./rollout-export.js";

it("does not overwrite retained rollout evidence", () => {
  const root = mkdtempSync(join(tmpdir(), "rollout-export-"));
  try {
    const path = join(root, "source.json");
    const input = {
      skillId: "demo",
      skillHash: "hash",
      spec: {},
      status: "completed" as const,
      runs: [],
    };
    writeRolloutExport(path, input);
    const retained = readFileSync(path, "utf8");
    expect(() => writeRolloutExport(path, { ...input, status: "incomplete" })).toThrow();
    expect(readFileSync(path, "utf8")).toBe(retained);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("retained outcome status", () => {
  const run = {
    runId: 7,
    model: "model",
    provider: "anthropic",
    groundTruth: true,
    status: "completed" as const,
  };
  function outcome(change: {
    output?: Partial<ObservedOutcome["output"]>;
    timedOut?: boolean;
    status?: ObservedOutcome["status"];
  }): ObservedOutcome {
    return {
      test_case_id: "case-1",
      prompt: "A request",
      output: { text: "An answer", artifacts: [], tool_calls: 0, ...change.output },
      meta: {
        started_at: "2026-10-01T00:00:00.000Z",
        completed_at: "2026-10-01T00:00:01.000Z",
        duration_ms: 1000,
        timed_out: change.timedOut ?? false,
      },
      status: change.status ?? "completed",
    };
  }
  const limit = { max_output_tokens: 8192, provider_stop_reason: "max_tokens" };

  it("exports an answer cut off at the output-token limit as truncated, with the limit", () => {
    const retained = retainRolloutRun(run, [outcome({ output: { output_token_limit: limit } })]);
    expect(retained.outcomes).toEqual([
      {
        id: "case-1",
        prompt: "A request",
        output: "An answer",
        status: "truncated",
        output_token_limit: limit,
      },
    ]);
  });

  it("leaves a complete answer's exported shape unchanged", () => {
    expect(retainRolloutRun(run, [outcome({})]).outcomes).toEqual([
      { id: "case-1", prompt: "A request", output: "An answer", status: "completed" },
    ]);
  });

  it.each([
    ["a provider error", { output: { error: "boom", output_token_limit: limit } }],
    ["a timeout", { timedOut: true, output: { output_token_limit: limit } }],
  ])("keeps %s failed even when the output also reached the limit", (_name, change) => {
    expect(retainRolloutRun(run, [outcome(change)]).outcomes).toEqual([
      { id: "case-1", prompt: "A request", output: "An answer", status: "failed" },
    ]);
  });

  it("keeps a harness status that is not completed", () => {
    const retained = retainRolloutRun(run, [
      outcome({ status: "timed_out", output: { output_token_limit: limit } }),
    ]);
    expect(retained.outcomes[0]).toEqual({
      id: "case-1",
      prompt: "A request",
      output: "An answer",
      status: "timed_out",
    });
  });

  it("writes the truncated marker into the export file", () => {
    const root = mkdtempSync(join(tmpdir(), "rollout-export-"));
    try {
      const path = join(root, "source.json");
      writeRolloutExport(path, {
        skillId: "demo",
        skillHash: "hash",
        spec: {},
        status: "completed",
        runs: [retainRolloutRun(run, [outcome({ output: { output_token_limit: limit } })])],
      });
      const exported = JSON.parse(readFileSync(path, "utf8")) as {
        schema: string;
        runs: { status: string; outcomes: { status: string; output_token_limit?: unknown }[] }[];
      };
      expect(exported.schema).toBe("j-rig/rollouts/v1");
      expect(exported.runs[0].status).toBe("completed");
      expect(exported.runs[0].outcomes[0]).toMatchObject({
        status: "truncated",
        output_token_limit: limit,
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
