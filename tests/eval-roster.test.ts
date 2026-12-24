import { afterEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
// @ts-expect-error — plain .mjs script with no type declarations
import * as rosterRunner from "../eval-roster/run-roster.mjs";
const {
  EVIDENCE_RESERVE_MINUTES,
  SKILL_TIMEOUT_MS,
  executionEnvironment,
  skillExecutionEnvironment,
  skillReasoningArgs,
  loadRoster,
  EVAL_EXIT_BLOCKED,
  headroomStatuses,
  infrastructureFailureReason,
  runEval,
} = rosterRunner;

const REASON =
  "provider_failure/judge [minimax rate_limit, retryable]: judge provider failed on 1 of 3 judged criteria; the evaluation is incomplete: HTTP 429";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function statements(rows: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), "jrig-roster-"));
  dirs.push(dir);
  const file = join(dir, "skill.statements.json");
  writeFileSync(file, typeof rows === "string" ? rows : JSON.stringify(rows), "utf8");
  return file;
}

const row = (gate_decision: string, reason: unknown) => ({
  predicate: { gate_decision, gate_reasons: [reason] },
});

describe("nightly roster — evaluator infrastructure failure (exit 2)", () => {
  it("carries the CLI's class-first reason from an `error` row", () => {
    expect(infrastructureFailureReason(statements([row("error", REASON)]))).toBe(REASON);
  });

  it("caps the carried reason so an oversized message cannot bloat signed evidence", () => {
    const long = `${REASON} ${"x".repeat(2_000)}`;
    expect(infrastructureFailureReason(statements([row("error", long)]))).toHaveLength(400);
  });

  it("refuses anything that is not an all-`error`, provider_failure-classed bundle", () => {
    expect(infrastructureFailureReason(statements([row("pass", REASON)]))).toBeNull();
    expect(infrastructureFailureReason(statements([row("error", "some other text")]))).toBeNull();
    expect(
      infrastructureFailureReason(statements([row("error", REASON), row("advisory", REASON)])),
    ).toBeNull();
    expect(infrastructureFailureReason(statements([row("error", 42)]))).toBeNull();
    expect(infrastructureFailureReason(statements([]))).toBeNull();
    expect(infrastructureFailureReason(statements({ not: "an array" }))).toBeNull();
    expect(infrastructureFailureReason(statements("{ not json"))).toBeNull();
    expect(infrastructureFailureReason(join(tmpdir(), "jrig-roster-absent.json"))).toBeNull();
  });
});

describe("nightly roster — blocked evaluation (exit 4)", () => {
  const failWith = (status: number, stdout: string) => () => {
    throw Object.assign(new Error(`Command failed with exit ${status}`), { status, stdout });
  };

  it("keeps a blocked skill's result so its evidence is published, not discarded as a crash", () => {
    expect(EVAL_EXIT_BLOCKED).toBe(4);
    expect(runEval("node", [], {}, failWith(4, '{"sonnet":{"decision":"block"}}'))).toBe(
      '{"sonnet":{"decision":"block"}}',
    );
  });

  it("returns stdout for a clean exit and still throws on every other non-zero exit", () => {
    expect(runEval("node", [], {}, () => "{}")).toBe("{}");
    for (const status of [1, 2, 3]) {
      expect(() => runEval("node", [], {}, failWith(status, "{}"))).toThrow(
        `Command failed with exit ${status}`,
      );
    }
  });
});

describe("nightly roster — headroom reporting (000-docs/043)", () => {
  const withHeadroom = (status: string) => ({
    predicate: { gate_decision: "pass", metadata: { headroom: { status } } },
  });

  it("reports one headroom status per model row", () => {
    expect(headroomStatuses([withHeadroom("saturated"), withHeadroom("headroom")])).toEqual([
      "saturated",
      "headroom",
    ]);
  });

  it("reports null for a row with no headroom claim, such as an `error` row", () => {
    expect(headroomStatuses([row("error", REASON), withHeadroom("near_ceiling")])).toEqual([
      null,
      "near_ceiling",
    ]);
  });

  it("returns an empty list for a malformed bundle", () => {
    expect(headroomStatuses({ not: "an array" })).toEqual([]);
  });
});

describe("nightly roster — completion budget", () => {
  it("reserves the full serial roster duration plus evidence processing time", () => {
    const roster = JSON.parse(
      readFileSync(new URL("../eval-roster/roster.json", import.meta.url), "utf8"),
    ) as { skills: unknown[] };
    const workflow = readFileSync(
      new URL("../.github/workflows/nightly-skill-evals.yml", import.meta.url),
      "utf8",
    );
    const minutes = Number(/timeout-minutes: (\d+)/.exec(workflow)?.[1]);
    expect(Number.isFinite(minutes)).toBe(true);
    expect(minutes).toBeGreaterThanOrEqual(
      (roster.skills.length * SKILL_TIMEOUT_MS) / 60_000 + EVIDENCE_RESERVE_MINUTES,
    );
    expect(minutes).toBeLessThanOrEqual(360);
  });

  it("gives nightly MiniMax-M3 an initial 16384-token budget without changing other settings", () => {
    const env = { EXISTING_SETTING: "kept" };
    expect(executionEnvironment("minimax", "MiniMax-M3", env)).toEqual({
      ...env,
      JRIG_MAX_OUTPUT_TOKENS: "16384",
    });
    expect(env).toEqual({ EXISTING_SETTING: "kept" });
  });

  it("preserves explicit budgets and leaves other providers/models alone", () => {
    const env = { JRIG_MAX_OUTPUT_TOKENS: "4096" };
    expect(executionEnvironment("minimax", "MiniMax-M3", env)).toEqual(env);
    expect(executionEnvironment("openai", "gpt-4o-mini", {})).toEqual({});
    expect(executionEnvironment("minimax", "different-model", {})).toEqual({});
    const modelOverride = { LLM_MODEL: "different-model" };
    expect(executionEnvironment("minimax", "MiniMax-M3", modelOverride)).toEqual(modelOverride);
    const gateway = { LLM_BASE_URL: "https://gateway.example/v1" };
    expect(executionEnvironment("minimax", "MiniMax-M3", gateway)).toEqual(gateway);
  });

  it("gives a skill its reviewed maxOutputTokens in place of the nightly default", () => {
    const env = { EXISTING_SETTING: "kept" };
    expect(
      skillExecutionEnvironment({ key: "k", maxOutputTokens: 32768 }, "minimax", "MiniMax-M3", env),
    ).toEqual({ ...env, JRIG_MAX_OUTPUT_TOKENS: "32768" });
    expect(skillExecutionEnvironment({ key: "k" }, "minimax", "MiniMax-M3", env)).toEqual({
      ...env,
      JRIG_MAX_OUTPUT_TOKENS: "16384",
    });
    expect(env).toEqual({ EXISTING_SETTING: "kept" });
  });

  it("never applies a skill budget where the nightly default does not apply", () => {
    const skill = { key: "k", maxOutputTokens: 32768 };
    const explicit = { JRIG_MAX_OUTPUT_TOKENS: "4096" };
    expect(skillExecutionEnvironment(skill, "minimax", "MiniMax-M3", explicit)).toEqual(explicit);
    expect(skillExecutionEnvironment(skill, "openai", "gpt-4o-mini", {})).toEqual({});
    expect(skillExecutionEnvironment(skill, "minimax", "different-model", {})).toEqual({});
    const gateway = { LLM_BASE_URL: "https://gateway.example/v1" };
    expect(skillExecutionEnvironment(skill, "minimax", "MiniMax-M3", gateway)).toEqual(gateway);
  });

  it("admits only an integer skill budget above the default and within the ceiling", () => {
    const dir = mkdtempSync(join(tmpdir(), "jrig-roster-budget-"));
    dirs.push(dir);
    const path = join(dir, "roster.json");
    const write = (maxOutputTokens: unknown) =>
      writeFileSync(
        path,
        JSON.stringify({
          source: { githubRepo: "o/r", ref: "a".repeat(40) },
          provider: "minimax",
          models: "MiniMax-M3",
          samples: 5,
          skills: [{ key: "k", path: "skills/k", maxOutputTokens }],
        }),
      );
    for (const ok of [16385, 32768, 131072]) {
      write(ok);
      expect(loadRoster(path).skills[0].maxOutputTokens).toBe(ok);
    }
    for (const bad of [16384, 8192, 0, -1, 32768.5, "32768", 131073, null]) {
      write(bad);
      expect(() => loadRoster(path)).toThrow(/maxOutputTokens/);
    }
  });

  it("passes a skill's reviewed reasoning effort only on the roster's own provider and model", () => {
    const roster = { provider: "minimax", models: "MiniMax-M3" };
    const skill = { key: "k", executionReasoningEffort: "none" };
    const flag = ["--execution-reasoning-effort", "none"];
    expect(skillReasoningArgs(skill, roster, "minimax", "MiniMax-M3", {})).toEqual(flag);
    expect(skillReasoningArgs({ key: "k" }, roster, "minimax", "MiniMax-M3", {})).toEqual([]);
    expect(skillReasoningArgs(skill, roster, "deepseek", null, {})).toEqual([]);
    expect(skillReasoningArgs(skill, roster, "minimax", "different-model", {})).toEqual([]);
    expect(skillReasoningArgs(skill, roster, "minimax", "MiniMax-M3", { LLM_MODEL: "x" })).toEqual(
      [],
    );
    expect(
      skillReasoningArgs(skill, roster, "minimax", "MiniMax-M3", {
        LLM_BASE_URL: "https://gateway.example/v1",
      }),
    ).toEqual([]);
    // An explicit output budget is a separate setting and does not cancel it.
    expect(
      skillReasoningArgs(skill, roster, "minimax", "MiniMax-M3", {
        JRIG_MAX_OUTPUT_TOKENS: "4096",
      }),
    ).toEqual(flag);
  });

  it("admits only a known reasoning effort on a roster skill", () => {
    const dir = mkdtempSync(join(tmpdir(), "jrig-roster-effort-"));
    dirs.push(dir);
    const path = join(dir, "roster.json");
    const write = (executionReasoningEffort: unknown, provider = "deepseek") =>
      writeFileSync(
        path,
        JSON.stringify({
          source: { githubRepo: "o/r", ref: "a".repeat(40) },
          provider,
          models: "some-model",
          samples: 5,
          skills: [{ key: "k", path: "skills/k", executionReasoningEffort }],
        }),
      );
    for (const ok of ["none", "low", "medium", "high", "max"]) {
      write(ok);
      expect(loadRoster(path).skills[0].executionReasoningEffort).toBe(ok);
    }
    for (const bad of ["NONE", "off", "", 0, false, null]) {
      write(bad);
      expect(() => loadRoster(path)).toThrow(/executionReasoningEffort/);
    }
  });

  // The CLI refuses these for MiniMax; without this the mistake surfaced only
  // as a nightly `error` row for the one skill.
  it("admits only none on a MiniMax roster, the one explicit mode that endpoint honors", () => {
    const dir = mkdtempSync(join(tmpdir(), "jrig-roster-effort-minimax-"));
    dirs.push(dir);
    const path = join(dir, "roster.json");
    const write = (executionReasoningEffort: string, provider: string) =>
      writeFileSync(
        path,
        JSON.stringify({
          source: { githubRepo: "o/r", ref: "a".repeat(40) },
          provider,
          models: "MiniMax-M3",
          samples: 5,
          skills: [{ key: "k", path: "skills/k", executionReasoningEffort }],
        }),
      );
    for (const provider of ["minimax", " MiniMax "]) {
      write("none", provider);
      expect(loadRoster(path).skills[0].executionReasoningEffort).toBe("none");
      for (const ignored of ["low", "medium", "high", "max"]) {
        write(ignored, provider);
        expect(() => loadRoster(path)).toThrow(/must be none on the minimax provider/);
      }
    }
  });

  it("pins the canonical roster's per-skill execution settings to the reviewed set", () => {
    const rosterPath = new URL("../eval-roster/roster.json", import.meta.url);
    const roster = JSON.parse(readFileSync(rosterPath, "utf8"));
    const settings = roster.skills
      .filter(
        (s: { maxOutputTokens?: number; executionReasoningEffort?: string }) =>
          s.maxOutputTokens !== undefined || s.executionReasoningEffort !== undefined,
      )
      .map((s: { key: string; maxOutputTokens?: number; executionReasoningEffort?: string }) => [
        s.key,
        s.maxOutputTokens ?? null,
        s.executionReasoningEffort ?? null,
      ]);
    expect(settings).toEqual([
      ["hubspot-warehouse-sync", null, "none"],
      ["sentry-data-handling", null, "none"],
      ["skill-creator", 32768, null],
    ]);
    expect(loadRoster(rosterPath.pathname).skills).toHaveLength(roster.skills.length);
  });
});

describe("nightly roster — which run publishes signed rollout rows", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/nightly-skill-evals.yml", import.meta.url),
    "utf8",
  );
  const crons = [...workflow.matchAll(/^ {4}- cron: "([^"]+)"/gm)].map((match) => match[1]);
  const signingSchedule = /SIGNING_SCHEDULE: "([^"]+)"/.exec(workflow)?.[1];

  // The step's shipped shell, read from the workflow so the test cannot drift from it.
  function decisionScript(): string {
    const start = workflow.indexOf("- name: Decide whether this run publishes signed rollout rows");
    const run = workflow.indexOf("run: |\n", start) + "run: |\n".length;
    const end = workflow.indexOf("\n\n", run);
    expect(start).toBeGreaterThan(-1);
    return workflow
      .slice(run, end)
      .split("\n")
      .map((line) => line.replace(/^ {10}/, ""))
      .join("\n");
  }

  function decide(env: Record<string, string>): string {
    const dir = mkdtempSync(join(tmpdir(), "jrig-decide-"));
    dirs.push(dir);
    const output = join(dir, "output");
    writeFileSync(output, "");
    execFileSync("bash", ["-euc", decisionScript()], {
      env: {
        PATH: process.env.PATH ?? "",
        GITHUB_OUTPUT: output,
        SIGNING_SCHEDULE: signingSchedule ?? "",
        REQUESTED: "false",
        EVENT_SCHEDULE: "",
        ...env,
      },
      stdio: "pipe",
    });
    return readFileSync(output, "utf8").trim();
  }

  it("declares one Sunday entry that signs and one entry for the other six days", () => {
    expect(crons).toEqual(["30 3 * * 1-6", "30 3 * * 0"]);
    expect(signingSchedule).toBe("30 3 * * 0");
  });

  it("signs on the Sunday entry and on a dispatch that asks for it, and on nothing else", () => {
    expect(decide({ EVENT_NAME: "schedule", EVENT_SCHEDULE: "30 3 * * 0" })).toBe("emit=true");
    expect(decide({ EVENT_NAME: "schedule", EVENT_SCHEDULE: "30 3 * * 1-6" })).toBe("emit=false");
    expect(decide({ EVENT_NAME: "schedule", EVENT_SCHEDULE: "" })).toBe("emit=false");
    expect(decide({ EVENT_NAME: "workflow_dispatch", REQUESTED: "true" })).toBe("emit=true");
    expect(decide({ EVENT_NAME: "workflow_dispatch", REQUESTED: "false" })).toBe("emit=false");
    // A dispatch carries no schedule; a stray value must not turn signing on.
    expect(decide({ EVENT_NAME: "workflow_dispatch", EVENT_SCHEDULE: "30 3 * * 0" })).toBe(
      "emit=false",
    );
  });

  it("decides from the trigger and never from the clock", () => {
    expect(decisionScript()).not.toMatch(/\bdate\b/);
    expect(workflow).toContain("EVENT_SCHEDULE: ${{ github.event.schedule || '' }}");
  });

  it("queues a new roster run behind the one in flight instead of cancelling it", () => {
    expect(workflow).toMatch(
      /concurrency:\n {2}group: nightly-skill-evals\n {2}cancel-in-progress: false\n/,
    );
  });
});
