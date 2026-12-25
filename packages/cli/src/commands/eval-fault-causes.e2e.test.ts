import { afterEach, describe, expect, it } from "vitest";
import { createServer, type ServerResponse } from "node:http";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, stringify } from "yaml";

// Fault injection through the real CLI against a local OpenAI-compatible
// fixture (no network, no model spend). Regression for the 2026-12-17
// fault-injection findings (bd_000-projects-g0ziy.8.3): every fault used to
// surface only as "max_usd cannot be enforced", a hung call ran past
// --max-wall-ms until the HTTP client's own timeout, a trigger recall of 0 read
// as "thresholds passed", and a J-Rig bundle was refused as a regression
// baseline.

const here = dirname(fileURLToPath(import.meta.url));
const cli = join(here, "../../dist/index.js");
const skill = join(here, "../../../../skill");
// A model with a rate on file, so `max_usd` is enforceable until a call fails.
const PRICED_MODEL = "deepseek-v4-flash";

type Fault = "402" | "500" | "hang" | "oversize";
interface FixtureOptions {
  fault?: Fault;
  failAt?: number;
  /** Router answer; `null` selects no skill (recall 0 on should_trigger cases). */
  routeTo?: string | null;
}

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
});

function answer(response: ServerResponse, prompt: string, routeTo: string | null): void {
  const content = prompt.includes("skill router")
    ? JSON.stringify({ selected: routeTo, reasoning: "fixture" })
    : /verdict/i.test(prompt)
      ? JSON.stringify({ verdict: "yes", confidence: 1, reasoning: "fixture judge" })
      : "fixture functional answer: SHIP; the evaluator stays separate from the skill";
  response.setHeader("Content-Type", "application/json");
  response.end(
    JSON.stringify({
      choices: [{ finish_reason: "stop", message: { content } }],
      usage: { prompt_tokens: 3, completion_tokens: 2 },
    }),
  );
}

function inject(response: ServerResponse, fault: Fault): void {
  if (fault === "hang") return; // never answer
  if (fault === "oversize") {
    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(JSON.stringify({ choices: [{ message: { content: "x".repeat(12_000_000) } }] }));
    return;
  }
  response.writeHead(Number(fault), { "Content-Type": "application/json" });
  response.end(
    JSON.stringify({
      error: { message: fault === "402" ? "Insufficient Balance" : "fixture internal error" },
    }),
  );
}

async function fixtureServer(options: FixtureOptions = {}): Promise<{ port: number }> {
  let calls = 0;
  const server = createServer(async (request, response) => {
    if (request.method !== "POST" || request.url !== "/chat/completions") {
      response.writeHead(404);
      response.end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(Buffer.from(chunk));
    const body = JSON.parse(Buffer.concat(chunks).toString()) as { messages: unknown };
    calls++;
    if (options.fault && calls === (options.failAt ?? 1)) return inject(response, options.fault);
    answer(
      response,
      JSON.stringify(body.messages),
      options.routeTo === undefined ? "j-rig-eval" : options.routeTo,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  cleanups.push(() => {
    server.closeAllConnections();
    server.close();
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("missing fixture address");
  return { port: address.port };
}

interface EvalRun {
  exitCode: number;
  result: Record<string, unknown>;
  bundle: Array<{ predicate: Record<string, unknown> }> | null;
  bundlePath: string;
  elapsedMs: number;
  stderr: string;
}

async function runEval(
  port: number,
  flags: string[],
  specMutate: (spec: Record<string, unknown>) => void = () => {},
): Promise<EvalRun> {
  const directory = mkdtempSync(join(tmpdir(), "jrig-faults-"));
  cleanups.push(() => rmSync(directory, { recursive: true, force: true }));
  const spec = parse(readFileSync(join(skill, "eval.yaml"), "utf8")) as Record<string, unknown>;
  specMutate(spec);
  const specPath = join(directory, "eval.yaml");
  writeFileSync(specPath, stringify(spec));
  const bundlePath = join(directory, "bundle.json");
  const args = [cli, "eval", skill, "--spec", specPath, "--provider", "openai"];
  args.push("--models", PRICED_MODEL, "--db", join(directory, "run.db"));
  args.push("--emit-bundle", bundlePath, "--json", ...flags);
  const started = Date.now();
  let exitCode = 0;
  let stdout = "";
  let stderr = "";
  try {
    ({ stdout, stderr } = await promisify(execFile)(process.execPath, args, {
      timeout: 25000,
      maxBuffer: 64 * 1024 * 1024,
      env: {
        PATH: process.env.PATH,
        OPENAI_API_KEY: "synthetic-fixture-key",
        LLM_BASE_URL: `http://127.0.0.1:${port}`,
        LLM_MODEL: PRICED_MODEL,
      },
    }));
  } catch (error) {
    const failed = error as { code: number | null; stdout: string; stderr: string };
    exitCode = failed.code ?? -1;
    stdout = failed.stdout;
    stderr = failed.stderr;
  }
  let bundle: EvalRun["bundle"] = null;
  try {
    bundle = JSON.parse(readFileSync(bundlePath, "utf8")) as EvalRun["bundle"];
  } catch {
    bundle = null;
  }
  const out = (stdout ? JSON.parse(stdout) : {}) as Record<string, Record<string, unknown>>;
  return {
    exitCode,
    result: out[PRICED_MODEL] ?? {},
    bundle,
    bundlePath,
    elapsedMs: Date.now() - started,
    stderr,
  };
}

function reasons(run: EvalRun): string[] {
  expect(run.bundle).toHaveLength(1);
  return run.bundle![0]!.predicate.gate_reasons as string[];
}

describe("j-rig eval fault causes (actual CLI)", { timeout: 40000 }, () => {
  it.each([
    // [fault, failing call, phase, category, cause text]
    ["402", 1, "trigger", "rate_limit", "HTTP 402 payment required / insufficient balance"],
    ["500", 1, "trigger", "server_error", "HTTP 500 server error: fixture internal error"],
    ["500", 9, "judge", "server_error", "HTTP 500 server error: fixture internal error"],
    ["402", 5, "execution", "rate_limit", "Insufficient Balance"],
    ["oversize", 1, "trigger", "response_too_large", "response too large"],
  ] as const)(
    "a %s fault at call %i names its own cause in the result and the bundle under --max-usd",
    async (fault, failAt, phase, category, cause) => {
      const { port } = await fixtureServer({ fault, failAt });
      const run = await runEval(port, ["--max-usd", "5"]);
      // A provider failure: signed error row, exit 2, never a budget stop.
      expect(run.exitCode).toBe(2);
      expect(run.result.budget_stop).toBeUndefined();
      expect(run.result.gate_decision).toBe("error");
      expect(run.result.evaluation_error).toMatchObject({ phase, category });
      expect(String((run.result.evaluation_error as { message: string }).message)).toContain(cause);
      expect(run.bundle![0]!.predicate.gate_decision).toBe("error");
      const first = reasons(run)[0]!;
      expect(first).toMatch(new RegExp(`^provider_failure/${phase} \\[openai ${category}`));
      expect(first).toContain(cause);
      expect(first).not.toMatch(/^.*no rate on file/);
    },
  );

  it("aborts a hung in-flight call at --max-wall-ms and fails closed with a wall-clock reason", async () => {
    const { port } = await fixtureServer({ fault: "hang", failAt: 1 });
    const run = await runEval(port, ["--max-wall-ms", "1500", "--max-usd", "5"]);
    expect(run.exitCode).toBe(3);
    expect(run.result.budget_stop).toMatchObject({
      limit: "max_wall_ms",
      max: 1500,
      phase: "trigger",
      reason: expect.stringMatching(/the in-flight call was aborted/),
    });
    // Aborted near the limit, not after the HTTP client's own timeout.
    expect(run.elapsedMs).toBeLessThan(15000);
    expect(run.bundle).toBeNull();
  });
});

describe("j-rig eval trigger gate (actual CLI)", { timeout: 40000 }, () => {
  const thresholds = (spec: Record<string, unknown>) => {
    spec.trigger_thresholds = { min_recall: 0.5 };
  };

  it("blocks release when trigger recall is below the declared min_recall", async () => {
    const { port } = await fixtureServer({ routeTo: null });
    const run = await runEval(port, [], thresholds);
    expect(run.exitCode).toBe(4);
    expect(run.result.decision).toBe("block");
    expect(run.result.trigger_gate).toMatchObject({
      status: "fail",
      recall: 0,
      min_recall: 0.5,
    });
    expect(run.bundle![0]!.predicate.gate_decision).toBe("fail");
    expect(reasons(run)).toContain("trigger recall 0.00 is below min_recall 0.50");
  });

  it("says trigger metrics are advisory when the spec declares no thresholds", async () => {
    const { port } = await fixtureServer({ routeTo: null });
    const run = await runEval(port, []);
    expect(run.exitCode).toBe(0);
    // The skill was never selected, so precision has nothing to measure.
    expect(run.result.trigger_gate).toMatchObject({
      status: "advisory",
      recall: 0,
      precision: null,
    });
    expect(reasons(run)[0]).toMatch(
      /^trigger recall 0\.00 \/ precision not measured is advisory: the spec declares no trigger_thresholds/,
    );
  });

  it("passes the gate when recall meets the declared threshold", async () => {
    const { port } = await fixtureServer();
    const run = await runEval(port, [], thresholds);
    expect(run.exitCode).toBe(0);
    expect(run.result.trigger_gate).toMatchObject({ status: "pass", recall: 1 });
  });

  // bd_000-projects-g0ziy.8.9: a threshold no case could test used to read as
  // `pass` with a ratio of 1. It is now reported as not measured.
  const withoutShouldTrigger = (spec: Record<string, unknown>): void => {
    for (const testCase of spec.test_cases as Array<Record<string, unknown>>) {
      if (testCase.trigger_expectation === "should_trigger") delete testCase.trigger_expectation;
    }
  };

  it("does not pass min_recall on a run with no should_trigger case", async () => {
    const { port } = await fixtureServer({ routeTo: null });
    const run = await runEval(port, [], (spec) => {
      withoutShouldTrigger(spec);
      spec.trigger_thresholds = { min_recall: 0.5 };
    });
    expect(run.result.trigger_gate).toEqual({
      status: "not_measured",
      min_recall: 0.5,
      min_precision: null,
      recall: null,
      precision: null,
      blockers: [],
      warnings: [
        "trigger_thresholds.min_recall 0.50 was not evaluated: no should_trigger case produced a routing outcome; not enforced",
      ],
    });
    // Not enforced, so it neither blocks nor disappears: the signed row says so.
    expect(run.exitCode).toBe(0);
    expect(reasons(run)).toContain(
      "trigger_thresholds.min_recall 0.50 was not evaluated: no should_trigger case produced a routing outcome; not enforced",
    );
    // The load-time warning and the result now say the same thing.
    expect(run.stderr).toMatch(
      /^Warning: eval spec .*: trigger_thresholds\.min_recall 0\.5 cannot be tested: .* reports the trigger gate as not_measured\./m,
    );
  });

  it("does not pass min_precision when the router never selected the skill", async () => {
    const { port } = await fixtureServer({ routeTo: null });
    const run = await runEval(port, [], (spec) => {
      spec.trigger_thresholds = { min_precision: 0.9 };
    });
    expect(run.result.trigger_gate).toMatchObject({
      status: "not_measured",
      recall: 0,
      precision: null,
      blockers: [],
      warnings: [
        "trigger_thresholds.min_precision 0.90 was not evaluated: the skill was never selected, so precision has nothing to measure; not enforced",
      ],
    });
    expect(run.exitCode).toBe(0);
    expect(reasons(run)).toContain(
      "trigger_thresholds.min_precision 0.90 was not evaluated: the skill was never selected, so precision has nothing to measure; not enforced",
    );
  });
});

describe(
  "j-rig eval --regression-baseline with an --emit-bundle file (actual CLI)",
  {
    timeout: 60000,
  },
  () => {
    it("accepts the bundle J-Rig emits and fails closed on a malformed one", async () => {
      const { port } = await fixtureServer();
      const first = await runEval(port, []);
      expect(first.exitCode).toBe(0);

      const second = await runEval(port, ["--regression-baseline", first.bundlePath]);
      expect(second.exitCode).toBe(0);
      expect(reasons(second)).toContain("regression comparison passed");
      const coverage = second.bundle![0]!.predicate.coverage as { dimensions_evaluated: string[] };
      expect(coverage.dimensions_evaluated).toContain("regression");

      // Two rollout rows (a multi-model bundle) are ambiguous: refused.
      const doubled = join(dirname(first.bundlePath), "doubled.json");
      writeFileSync(doubled, JSON.stringify([...first.bundle!, ...first.bundle!]));
      const ambiguous = await runEval(port, ["--regression-baseline", doubled]);
      expect(ambiguous.exitCode).toBe(1);
      expect(ambiguous.stderr).toMatch(/exactly one rollout row \(found 2\)/);

      // A row signed `error` carries no verdicts: refused, never read as a pass.
      const errored = join(dirname(first.bundlePath), "errored.json");
      const row = structuredClone(first.bundle![0]!);
      row.predicate.gate_decision = "error";
      writeFileSync(errored, JSON.stringify([row]));
      const refused = await runEval(port, ["--regression-baseline", errored]);
      expect(refused.exitCode).toBe(1);
      expect(refused.stderr).toMatch(/--regression-baseline bundle row/);
    });
  },
);
