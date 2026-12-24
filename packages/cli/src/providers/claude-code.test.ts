import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CriterionSchema, ProviderError, judgeCriteria, type ExecutionContext } from "@j-rig/core";
import {
  ClaudeCodeExecutionProvider,
  ClaudeCodeRefusedError,
  buildClaudeArgs,
  diffManifests,
  isCiEnvironment,
  safeWorkspacePath,
  sandboxEnv,
  type ClaudeCodeProviderOptions,
} from "./claude-code.js";
import { EvalCostMeter } from "./cost-tracking.js";
import { RunBudget, BudgetExceededError, BudgetGuardedExecutionProvider } from "./budget.js";
import { resolveClaudeCodeSettings } from "../commands/eval.js";
import {
  detectInfrastructureFailure,
  isFailedExecution,
} from "../commands/eval-infrastructure-failure.js";

// No live Claude Code here, ever: `claudeBin` points at a test double that
// replays transcripts recorded locally on the subscription.
const FIXTURES = join(import.meta.dirname, "__fixtures__", "claude-code");
const FAKE = join(FIXTURES, "fake-claude.mjs");
const NOW = 1_800_000_000_000;
const SHA = "4480c3f1dd1164a44521007b732fee306b2e3ce5f3c1cb64e2825db7b5d1e231";

let scratch: string;
let skillDir: string;
let credentialsPath: string;

beforeAll(() => {
  chmodSync(FAKE, 0o755);
  scratch = mkdtempSync(join(tmpdir(), "j-rig-cc-test-"));
  // Observe only this test worker's workspaces, never another active eval's.
  vi.stubEnv("TMPDIR", scratch);
  skillDir = join(scratch, "skill");
  mkdirSync(join(skillDir, "scripts"), { recursive: true });
  mkdirSync(join(skillDir, "node_modules"), { recursive: true });
  writeFileSync(
    join(skillDir, "SKILL.md"),
    "---\nname: receipt-writer\ndescription: d\n---\nbody\n",
  );
  writeFileSync(join(skillDir, "scripts", "x.sh"), "echo x\n");
  writeFileSync(join(skillDir, "node_modules", "big.js"), "never copied\n");
  writeFileSync(join(skillDir, ".env"), "SECRET=never copied\n");
  mkdirSync(join(skillDir, ".git"), { recursive: true });
  writeFileSync(join(skillDir, ".git", "HEAD"), "never copied\n");
  credentialsPath = join(scratch, "credentials.json");
  writeFileSync(
    credentialsPath,
    JSON.stringify({
      claudeAiOauth: {
        accessToken: "at",
        refreshToken: "rt",
        expiresAt: NOW + 3_600_000,
        scopes: [],
      },
      mcpOAuth: { other: { accessToken: "never copied" } },
    }),
  );
});

afterAll(() => {
  vi.unstubAllEnvs();
  rmSync(scratch, { recursive: true, force: true });
});

function provider(over: Partial<ClaudeCodeProviderOptions> = {}): ClaudeCodeExecutionProvider {
  return new ClaudeCodeExecutionProvider({
    skillDir,
    skillName: "receipt-writer",
    model: "haiku",
    claudeBin: FAKE,
    credentialsPath,
    env: { PATH: process.env.PATH, ANTHROPIC_API_KEY: "sk-ant-should-never-pass", SECRET: "x" },
    now: () => NOW,
    ...over,
  });
}

const ctx = (over: Partial<ExecutionContext> = {}): ExecutionContext => ({
  skill_body: "body",
  ...over,
});

function jRigTempDirs(): string[] {
  return readdirSync(tmpdir()).filter(
    (d) => d.startsWith("j-rig-cc-") && !d.startsWith("j-rig-cc-test-"),
  );
}

function lifecycleScenario(kind: string) {
  const prompts: Record<string, string> = {
    success: "FIXTURE write-receipt",
    failure: "FAIL",
    timeout: "HANG",
    crash: "CRASH",
  };
  const options: Partial<ClaudeCodeProviderOptions> = {
    ...(kind === "timeout" ? { timeoutMs: 500 } : {}),
    ...(kind === "spawn-error" ? { claudeBin: join(scratch, "missing-claude") } : {}),
    ...(kind === "setup-error" ? { credentialsPath: join(scratch, "missing-credentials") } : {}),
  };
  return {
    prompt: prompts[kind] ?? "FIXTURE write-receipt",
    options,
    expectedStop: kind === "failure" ? "error" : kind === "timeout" ? "timeout" : "completed",
  };
}

for (const keepWorkspaces of [false, true]) {
  describe(`workspace lifecycle (keepWorkspaces=${keepWorkspaces})`, () => {
    it.each(["success", "failure", "timeout", "crash", "spawn-error", "setup-error"])(
      "%s retains artifacts and follows the requested cleanup policy",
      async (kind) => {
        const scenario = lifecycleScenario(kind);
        const run = provider({ keepWorkspaces, ...scenario.options }).execute(
          scenario.prompt,
          ctx(),
        );
        try {
          if (kind === "crash" || kind === "spawn-error") {
            await expect(run).rejects.toBeInstanceOf(ProviderError);
          } else if (kind === "setup-error") {
            await expect(run).rejects.toBeInstanceOf(ClaudeCodeRefusedError);
          } else {
            const out = await run;
            expect(out.trajectory?.stop).toBe(scenario.expectedStop);
            if (kind === "success") {
              expect(out.artifacts.find((a) => a.filename === "report.md")?.content).toBe(
                "hello j-rig",
              );
              expect(out.trajectory?.files.find((f) => f.path === "report.md")?.sha256).toBe(SHA);
            }
          }
          expect(jRigTempDirs()).toHaveLength(keepWorkspaces ? 1 : 0);
          if (keepWorkspaces) {
            expect(existsSync(join(scratch, jRigTempDirs()[0]!, ".j-rig-keep"))).toBe(true);
          }
        } finally {
          for (const dir of jRigTempDirs())
            rmSync(join(scratch, dir), { recursive: true, force: true });
        }
      },
    );
  });
}

describe("ClaudeCodeExecutionProvider — replayed write-receipt run", () => {
  it("records the trajectory, produced files with sha256, artifacts, usage and cost", async () => {
    const usage: Array<[string, unknown]> = [];
    const before = new Set(jRigTempDirs());
    const out = await provider({ onUsage: (m, u) => usage.push([m, u]) }).execute(
      "FIXTURE write-receipt",
      ctx({ context_hints: { workspace_files: { "inputs/brief.txt": "brief" } } }),
    );

    expect(out.error).toBeUndefined();
    expect(out.tool_calls).toBe(3);
    expect(out.text).toContain("report.md.sha256");
    expect(out.trajectory?.stop).toBe("completed");
    expect(out.trajectory?.turns).toBe(4);
    expect(out.trajectory?.model).toBe("claude-haiku-5-5");
    expect(out.trajectory?.steps.map((s) => [s.tool, s.input_summary])).toEqual([
      ["Skill", "receipt-writer"],
      ["Write", "report.md"],
      ["Bash", "sha256sum report.md > report.md.sha256"],
    ]);
    expect(out.trajectory?.files).toEqual([
      { path: "inputs/brief.txt", sha256: expect.any(String), size_bytes: 5, change: "unchanged" },
      { path: "report.md", sha256: SHA, size_bytes: 11, change: "created" },
      { path: "report.md.sha256", sha256: expect.any(String), size_bytes: 76, change: "created" },
    ]);
    expect(out.artifacts.map((a) => [a.filename, a.type])).toEqual([
      ["report.md", "text"],
      ["report.md.sha256", "text"],
    ]);
    expect(out.meta).toMatchObject({
      input_tokens: 8 + 11316 + 32766,
      output_tokens: 321,
      estimated_cost_usd: 0.00275216,
      timed_out: false,
    });
    // The fake's init reports the real model, so the meter is keyed on it.
    expect(usage).toEqual([
      [
        "claude-code/claude-haiku-5-5",
        {
          inputTokens: 44090,
          outputTokens: 321,
          cachedInputTokens: 32766,
          cacheCreationInputTokens: 11316,
          cacheCreation5mInputTokens: 0,
          cacheCreation1hInputTokens: 11316,
        },
      ],
    ]);
    // Per-case temp dir is removed.
    expect(jRigTempDirs().filter((d) => !before.has(d))).toEqual([]);
  });

  it("feeds the trajectory checks end to end", async () => {
    const out = await provider().execute("FIXTURE write-receipt", ctx());
    const outcome = {
      test_case_id: "t",
      prompt: "p",
      output: out,
      meta: out.meta,
      status: "completed" as const,
    };
    const c = (id: string, check: string, params: Record<string, unknown>) =>
      CriterionSchema.parse({
        id,
        description: id,
        method: "deterministic",
        deterministic_check: check,
        deterministic_check_params: params,
      });
    const results = await judgeCriteria(
      [
        c("uses-skill", "tool_called", { tool: "Skill", input_contains: "receipt-writer" }),
        c("no-edit", "tool_not_called", { tool: "Edit" }),
        c("write-then-sum", "order_before", {
          first: { tool: "Write" },
          then: { tool: "Bash", input_contains: "sha256sum" },
        }),
        c("report", "file_exists", { path: "report.md", produced: true }),
        c("receipt", "file_matches_sha_in", { path: "report.md", in: "{path}.sha256" }),
        c("sum-then-write", "order_before", {
          first: { tool: "Bash" },
          then: { tool: "Write" },
        }),
      ],
      outcome,
      { judge: () => Promise.reject(new Error("unused")) } as never,
    );
    expect(Object.fromEntries(results.map((r) => [r.criterion_id, r.verdict]))).toEqual({
      "uses-skill": "yes",
      "no-edit": "yes",
      "write-then-sum": "yes",
      report: "yes",
      receipt: "yes",
      "sum-then-write": "no",
    });
  });
});

describe("ClaudeCodeExecutionProvider — sandbox", () => {
  it("gives the agent an allowlisted env, a sandbox HOME and an access-only credential", async () => {
    const out = await provider().execute("ENV", ctx());
    const env = JSON.parse(out.artifacts.find((a) => a.filename === "env.json")!.content) as {
      keys: string[];
      home: string;
      configDir: string;
      credentialKeys: string[];
      skillInstalled: boolean;
      skillFiles: string[];
    };
    expect(env.keys).not.toContain("ANTHROPIC_API_KEY");
    expect(env.keys).not.toContain("SECRET");
    expect(env.keys).toEqual(
      expect.arrayContaining(["CLAUDE_CONFIG_DIR", "DISABLE_AUTOUPDATER", "HOME", "PATH"]),
    );
    expect(env.home).toMatch(/j-rig-cc-[^/]+\/home$/);
    expect(env.configDir).toBe(`${env.home}/.claude`);
    expect(env.credentialKeys).toEqual(["accessToken", "expiresAt", "scopes"]);
    expect(env.skillInstalled).toBe(true);
    // The skill copy leaves dotfiles (.env, .git), node_modules and __pycache__ behind.
    expect(env.skillFiles).toEqual(["receipt-writer/SKILL.md", "receipt-writer/scripts/x.sh"]);
    // The skill copy and sandbox home never appear in the produced-file manifest.
    expect(out.trajectory?.files.map((f) => f.path)).toEqual(["env.json", "notes.txt"]);
    expect(out.trajectory?.steps.find((s) => s.is_error)?.input_summary).toBe("missing.txt");
  });

  it("runs the naked baseline without installing the skill", async () => {
    const out = await provider().execute("ENV", ctx({ skill_body: "  " }));
    const env = JSON.parse(out.artifacts.find((a) => a.filename === "env.json")!.content);
    expect(env.skillInstalled).toBe(false);
  });

  it("copies --workspace-fixtures, refuses symlinks in them, and validates workspace_files paths", async () => {
    const fixtures = join(scratch, "fixtures");
    mkdirSync(fixtures, { recursive: true });
    writeFileSync(join(fixtures, "notes.txt"), "alpha line\nbeta line\n");
    const out = await provider({ fixturesDir: fixtures }).execute("FIXTURE read-missing", ctx());
    expect(out.trajectory?.files).toEqual([
      { path: "notes.txt", sha256: expect.any(String), size_bytes: 21, change: "unchanged" },
    ]);
    expect(out.artifacts).toEqual([]);

    const linked = join(scratch, "linked");
    mkdirSync(linked, { recursive: true });
    symlinkSync("/etc/hostname", join(linked, "escape"));
    await expect(
      provider({ fixturesDir: linked }).execute("FIXTURE read-missing", ctx()),
    ).rejects.toThrow(ClaudeCodeRefusedError);
    await expect(
      provider().execute(
        "FIXTURE read-missing",
        ctx({ context_hints: { workspace_files: { "../x": "y" } } }),
      ),
    ).rejects.toThrow(/escapes the workspace/);
    expect(() => safeWorkspacePath("/abs")).toThrow(/must be relative/);
    expect(() => safeWorkspacePath(".claude/skills/x")).toThrow(/targets \.claude/);
    expect(safeWorkspacePath("a/./b.md")).toBe("a/b.md");
  });
});

describe("ClaudeCodeExecutionProvider — billing rule and budgets", () => {
  it("bounds cleanup when an escaped descendant holds the stopped child's pipes", async () => {
    const pidPath = join(scratch, "escaped.pid");
    const execution = provider({ maxTurns: 1, timeoutMs: 60_000 }).execute(
      `ESCAPEDPIPE ${pidPath}`,
      ctx(),
    );
    let deadline: ReturnType<typeof setTimeout> | undefined;
    try {
      await vi.waitFor(() => expect(existsSync(pidPath)).toBe(true), { timeout: 5_000 });
      const out = await Promise.race([
        execution,
        new Promise<null>((resolve) => {
          deadline = setTimeout(() => resolve(null), 5_000);
        }),
      ]);
      expect(
        out,
        "stopped execution must settle even while an escaped process holds pipes",
      ).not.toBeNull();
      expect(out?.trajectory?.stop).toBe("max_turns");
      expect(jRigTempDirs()).toEqual([]);
      expect(out?.artifacts.find((a) => a.filename === "report.md")?.content).toBe("hello j-rig");
    } finally {
      if (deadline) clearTimeout(deadline);
      if (existsSync(pidPath)) {
        try {
          process.kill(Number(readFileSync(pidPath, "utf8")), "SIGKILL");
        } catch {
          /* already exited */
        }
      }
      await execution.catch(() => undefined);
    }
  }, 20_000);

  it("refuses to construct under CI", () => {
    expect(() => provider({ env: { CI: "true" } })).toThrow(/local-subscription only/);
    expect(() => provider({ env: { GITHUB_ACTIONS: "true" } })).toThrow(ClaudeCodeRefusedError);
    expect(() => provider({ env: { JENKINS_URL: "https://ci.example" } })).toThrow(
      ClaudeCodeRefusedError,
    );
    expect(isCiEnvironment({ BUILDKITE: "true" })).toBe(true);
    expect(isCiEnvironment({ CI: "false" })).toBe(false);
    expect(isCiEnvironment({ CI: "0" })).toBe(false);
    expect(isCiEnvironment({})).toBe(false);
  });

  it("aborts a run whose init reports an API key source", async () => {
    await expect(provider().execute("APIKEY", ctx())).rejects.toThrow(/subscription only/);
  });

  it("refuses when the access token would expire inside the case budget, or is absent", async () => {
    await expect(provider({ now: () => NOW + 3_590_000 }).execute("HANG", ctx())).rejects.toThrow(
      /expires in 10s/,
    );
    await expect(
      provider({ credentialsPath: join(scratch, "nope.json") }).execute("HANG", ctx()),
    ).rejects.toThrow(/no Claude subscription credentials/);
  });

  it("kills the process group at the wall-clock budget and marks the case not completed", async () => {
    const out = await provider({ timeoutMs: 300 }).execute("HANG", ctx());
    expect(out.meta.timed_out).toBe(true);
    expect(out.trajectory?.stop).toBe("timeout");
    expect(out.error).toMatch(/wall-clock budget exhausted \(300 ms\)/);
  });

  it("enforces the turn budget, and the truncated case is never judged", async () => {
    const out = await provider({ maxTurns: 1 }).execute("FIXTURE write-receipt", ctx());
    expect(out.trajectory?.stop).toBe("max_turns");
    expect(out.error).toMatch(/turn budget exhausted \(1 turns\)/);
    const outcome = {
      test_case_id: "t",
      prompt: "p",
      output: out,
      meta: out.meta,
      status: "completed" as const,
    };
    // j-rig eval skips it and signs the row `error` (000-docs/037) ...
    expect(isFailedExecution(outcome)).toBe(true);
    expect(
      detectInfrastructureFailure({
        outcomes: [outcome],
        judgments: [],
        executionProvider: "claude-code",
        judgeProvider: "stub",
      })?.message,
    ).toMatch(/turn budget exhausted/);
    // ... and a direct engine caller still cannot pass a check on it.
    const [r] = await judgeCriteria(
      [
        CriterionSchema.parse({
          id: "no-write",
          description: "d",
          method: "deterministic",
          deterministic_check: "tool_not_called",
          deterministic_check_params: { tool: "Edit" },
        }),
      ],
      outcome,
      { judge: () => Promise.reject(new Error("unused")) } as never,
    );
    expect(r?.verdict).toBe("no");
    expect(r?.reasoning).toMatch(/stop "max_turns"/);
  });

  it("maps a CLI that dies without a result to a typed provider failure", async () => {
    const err = await provider()
      .execute("CRASH", ctx())
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).category).toBe("authentication");
  });

  it("builds subscription-only, project-scoped claude args", () => {
    expect(buildClaudeArgs("hi", "haiku", ["Bash", "Read"], 0.5)).toEqual([
      "-p",
      "hi",
      "--model",
      "haiku",
      "--output-format",
      "stream-json",
      "--verbose",
      "--setting-sources",
      "project",
      "--strict-mcp-config",
      "--no-session-persistence",
      "--tools",
      "Bash",
      "Read",
      "--allowedTools",
      "Bash",
      "Read",
      "--max-budget-usd",
      "0.5",
    ]);
    expect(sandboxEnv({ PATH: "/bin", ANTHROPIC_AUTH_TOKEN: "x" }, "/h")).toEqual({
      PATH: "/bin",
      HOME: "/h",
      CLAUDE_CONFIG_DIR: "/h/.claude",
      DISABLE_AUTOUPDATER: "1",
      DISABLE_TELEMETRY: "1",
      DISABLE_ERROR_REPORTING: "1",
    });
  });

  it("diffs manifests into created / modified / unchanged / deleted, sorted", () => {
    const before = new Map([
      ["b", { sha256: "1" }],
      ["c", { sha256: "2" }],
      ["d", { sha256: "3" }],
    ]);
    const after = new Map([
      ["c", { sha256: "2", size: 1 }],
      ["b", { sha256: "9", size: 1 }],
      ["a", { sha256: "4", size: 1 }],
    ]);
    expect(diffManifests(before, after).map((f) => [f.path, f.change])).toEqual([
      ["a", "created"],
      ["b", "modified"],
      ["c", "unchanged"],
      ["d", "deleted"],
    ]);
  });
});

describe("j-rig eval --execution-provider flag resolution", () => {
  it("is off by default and rejects claude-code flags without it", () => {
    expect(resolveClaudeCodeSettings({})).toBeUndefined();
    expect(() => resolveClaudeCodeSettings({ claudeCodeMaxTurns: "3" })).toThrow(
      /require --execution-provider claude-code/,
    );
    expect(() => resolveClaudeCodeSettings({ keepWorkspaces: true })).toThrow(
      /require --execution-provider claude-code/,
    );
    expect(resolveClaudeCodeSettings({ executionProvider: "claude-code" })).toEqual({});
    expect(
      resolveClaudeCodeSettings({ executionProvider: "claude-code", keepWorkspaces: true }),
    ).toEqual({
      keepWorkspaces: true,
    });
  });

  it("parses budgets and refuses incompatible combinations", () => {
    expect(
      resolveClaudeCodeSettings({
        executionProvider: "claude-code",
        claudeCodeMaxTurns: "10",
        claudeCodeTimeoutMs: "60000",
        claudeCodeMaxBudgetUsd: "0.25",
      }),
    ).toEqual({ maxTurns: 10, timeoutMs: 60000, maxBudgetUsd: 0.25 });
    expect(() => resolveClaudeCodeSettings({ executionProvider: "codex" })).toThrow(
      /must be "claude-code"/,
    );
    expect(() =>
      resolveClaudeCodeSettings({ executionProvider: "claude-code", claudeCodeMaxTurns: "2.5" }),
    ).toThrow(/positive integer/);
    expect(() =>
      resolveClaudeCodeSettings({ executionProvider: "claude-code", functional: false }),
    ).toThrow(/requires functional execution/);
    expect(() =>
      resolveClaudeCodeSettings({ executionProvider: "claude-code", mcpConfig: "x.json" }),
    ).toThrow(/cannot be combined/);
  });
});

describe("subscription attempt accounting", () => {
  function metered(over: Partial<ClaudeCodeProviderOptions> = {}) {
    const meter = new EvalCostMeter();
    meter.phase = "execution";
    const execution = provider({
      ...over,
      onAttempt: (model) => {
        const id = meter.begin(model, "claude-code");
        return (m) => meter.finish(id, m.usage, m.outcome, m.reportedModel ?? undefined);
      },
    });
    return { meter, execution };
  }

  it("records intent before the process settles and retains actual identity/cache writes", async () => {
    const { meter, execution } = metered();
    const running = execution.execute("FIXTURE write-receipt", ctx());
    expect(meter.pendingCalls).toBe(1);
    expect(meter.report().usage_evidence.calls[0]).toMatchObject({
      provider: "claude-code",
      requestedModel: "haiku",
      reportedModel: null,
      phase: "execution",
      outcome: "interrupted",
      usage: null,
    });
    await running;
    expect(meter.pendingCalls).toBe(0);
    const report = meter.report();
    expect(report.usage_evidence.calls).toHaveLength(1);
    expect(report.usage_evidence.calls[0]).toMatchObject({
      requestedModel: "haiku",
      reportedModel: "claude-haiku-5-5",
      outcome: "completed",
      usage: {
        inputTokens: 44090,
        outputTokens: 321,
        cachedInputTokens: 32766,
        cacheCreationInputTokens: 11316,
      },
    });
    expect(report.by_model[0]).toMatchObject({
      model: "claude-code/claude-haiku-5-5",
      billed: false,
      usd: null,
    });
  });

  it.each([
    { prompt: "FAIL", outcome: "failed", rejects: false },
    { prompt: "CRASH", outcome: "failed", rejects: true },
    { prompt: "HANG", outcome: "interrupted", rejects: false },
    { prompt: "APIKEY", outcome: "failed", rejects: true },
    { prompt: "MEASUREMENT {}", outcome: "completed", rejects: false },
    { prompt: 'MEASUREMENT {"usage":{"input_tokens":1}}', outcome: "completed", rejects: false },
  ])("retains unknown usage for $prompt ($outcome)", async ({ prompt, outcome, rejects }) => {
    const { meter, execution } = metered({ timeoutMs: 500 });
    const run = execution.execute(prompt, ctx());
    if (rejects) await expect(run).rejects.toThrow();
    else await run;
    expect(meter.pendingCalls).toBe(0);
    expect(meter.report()).toMatchObject({
      unknown_calls: 1,
      usage_complete: false,
      estimated_usd: null,
    });
    expect(meter.report().usage_evidence.calls[0]).toMatchObject({ outcome, usage: null });
  });

  it("retains known usage on a failed process and does not invent a reported model", async () => {
    const { meter, execution } = metered();
    const out = await execution.execute(
      'MEASUREMENT {"usage":{"input_tokens":2,"output_tokens":3},"exitCode":1,"noInit":true}',
      ctx(),
    );
    expect(out.error).toBeDefined();
    expect(meter.report().usage_evidence.calls[0]).toMatchObject({
      outcome: "failed",
      reportedModel: null,
      requestedModel: "haiku",
      usage: { inputTokens: 2, outputTokens: 3 },
    });
  });

  it("records a failed launch but no call for a preflight refusal", async () => {
    const failed = metered({ claudeBin: join(scratch, "absent") });
    await expect(failed.execution.execute("ENV", ctx())).rejects.toThrow();
    expect(failed.meter.report().usage_evidence.calls[0]).toMatchObject({
      outcome: "failed",
      usage: null,
    });
    const refused = metered({ credentialsPath: join(scratch, "absent-credentials") });
    await expect(refused.execution.execute("ENV", ctx())).rejects.toThrow();
    expect(refused.meter.report().total.calls).toBe(0);
  });
  it("counts an in-flight launch toward max_calls and refuses the second launch", async () => {
    const { meter, execution } = metered({ timeoutMs: 500 });
    const budget = new RunBudget({ max_calls: 1 });
    budget.attach(meter, "haiku");
    const guarded = new BudgetGuardedExecutionProvider(execution, budget);
    const first = guarded.execute("HANG", ctx());
    expect(budget.spent().calls).toBe(1);
    await expect(guarded.execute("ENV", ctx())).rejects.toThrow(/budget exhausted/);
    await first;
    expect(meter.report().total.calls).toBe(1);
  });

  it.each([{ max_tokens: 100 }, { max_usd: 1 }])(
    "refuses later launches after unknown settled usage: %j",
    async (limits) => {
      const { meter, execution } = metered({ model: "claude-haiku-4-5" });
      const budget = new RunBudget(limits);
      budget.attach(meter, "claude-haiku-4-5");
      const guarded = new BudgetGuardedExecutionProvider(execution, budget);
      await guarded.execute("MEASUREMENT {}", ctx());
      await expect(guarded.execute("ENV", ctx())).rejects.toThrow(/budget exhausted/);
      expect(meter.report().total.calls).toBe(1);
    },
  );

  it("separates subscription API-equivalent pricing from billed usage", async () => {
    const { meter, execution } = metered({ model: "claude-haiku-4-5" });
    await execution.execute(
      'MEASUREMENT {"noInit":true,"usage":{"input_tokens":10,"output_tokens":2}}',
      ctx(),
    );
    const report = meter.report();
    expect(report.estimated_usd).toBeGreaterThan(0);
    expect(report.billed_usd).toBe(0);
    expect(report.by_model[0]).toMatchObject({ billed: false, rate_key: "claude-haiku-4-5" });
    expect(report.usage_evidence.calls[0]?.reportedModel).toBeNull();
  });
  it("retains measured usage when the turn cap interrupts a result-bearing run", async () => {
    const { meter, execution } = metered({ maxTurns: 1 });
    const out = await execution.execute("FIXTURE write-receipt", ctx());
    expect(out.trajectory?.stop).toBe("max_turns");
    expect(meter.report().usage_evidence.calls[0]).toMatchObject({
      outcome: "interrupted",
      usage: { inputTokens: 44090, outputTokens: 321 },
    });
  });

  it("refuses launch if the before-attempt observer cannot record intent", async () => {
    const observer = vi.fn(() => {
      throw new Error("intent storage failed");
    });
    await expect(
      provider({ onAttempt: observer, claudeBin: join(scratch, "absent") }).execute("ENV", ctx()),
    ).rejects.toThrow("intent storage failed");
    expect(observer).toHaveBeenCalledExactlyOnceWith("haiku");
    expect(jRigTempDirs()).toHaveLength(0);
  });
});

// bd_000-projects-g0ziy.8.7: a hung agent must end at the run's remaining
// max_wall_ms as a budget stop, not at its own (much longer) per-case timeout.
describe("abort signal and the run's wall-clock budget", () => {
  // Well beyond every abort below. On code that ignores the signal the run
  // resolves here as an ordinary case timeout instead of rejecting.
  const CASE_TIMEOUT_MS = 3_000;
  const settle = (run: Promise<unknown>): Promise<unknown> =>
    run.then(
      () => "resolved",
      (error: unknown) => error,
    );

  it("kills a hung agent when its signal aborts and rejects instead of returning output", async () => {
    const controller = new AbortController();
    const run = settle(
      provider({ timeoutMs: CASE_TIMEOUT_MS }).execute("HANG", ctx(), {
        signal: controller.signal,
      }),
    );
    setTimeout(() => controller.abort(new Error("caller gave up")), 300);
    const error = await run;
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({
      category: "network_timeout",
      providerName: "claude-code",
      message: "claude-code run aborted: caller gave up",
    });
    expect(jRigTempDirs()).toHaveLength(0);
  });

  it("ends a hung agent at the remaining max_wall_ms as a budget stop, not a case timeout", async () => {
    const meter = new EvalCostMeter();
    meter.phase = "execution";
    const execution = provider({
      timeoutMs: CASE_TIMEOUT_MS,
      onAttempt: (model) => {
        const id = meter.begin(model, "claude-code");
        return (m) => meter.finish(id, m.usage, m.outcome, m.reportedModel ?? undefined);
      },
    });
    let spentMs = 0;
    const budget = new RunBudget(
      { max_wall_ms: 60_000 },
      { max_wall_ms: "run" },
      () => Date.now() + spentMs,
    );
    budget.attach(meter, "haiku");
    const guarded = new BudgetGuardedExecutionProvider(execution, budget);
    // 59.6 s of the 60 s budget is already spent when the case starts, so the
    // agent gets the remaining 400 ms and not a fresh 60 s.
    spentMs = 59_600;
    const error = await settle(guarded.execute("HANG", ctx()));
    expect(error).toBeInstanceOf(BudgetExceededError);
    expect(budget.stop).toMatchObject({
      limit: "max_wall_ms",
      max: 60_000,
      source: "run",
      phase: "execution",
      reason: expect.stringMatching(/the in-flight call was aborted/),
    });
    expect(budget.stop!.observed).toBeGreaterThanOrEqual(60_000);
    // A wall-clock stop is not a provider failure: no cause to sign as an `error` row.
    expect(budget.stop?.cause).toBeUndefined();
    // The launch is settled as interrupted with unknown usage; nothing stays in flight.
    expect(meter.pendingCalls).toBe(0);
    expect(meter.report().usage_evidence.calls).toHaveLength(1);
    expect(meter.report().usage_evidence.calls[0]).toMatchObject({
      outcome: "interrupted",
      usage: null,
    });
    // Latched: the next case is refused without launching anything.
    await expect(guarded.execute("ENV", ctx())).rejects.toBeInstanceOf(BudgetExceededError);
    expect(meter.report().total.calls).toBe(1);
    expect(jRigTempDirs()).toHaveLength(0);
  });

  it.each([
    { reason: new Error("already over"), text: "already over" },
    { reason: "stopped by the operator", text: "stopped by the operator" },
  ])("launches nothing for a signal that is already aborted ($text)", async ({ reason, text }) => {
    const onAttempt = vi.fn();
    const controller = new AbortController();
    controller.abort(reason);
    const error = await settle(
      provider({ timeoutMs: 1_000, onAttempt }).execute("HANG", ctx(), {
        signal: controller.signal,
      }),
    );
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ message: `claude-code run aborted: ${text}` });
    expect(onAttempt).not.toHaveBeenCalled();
    expect(jRigTempDirs()).toHaveLength(0);
  });

  it("leaves a run that finishes before any abort untouched", async () => {
    const controller = new AbortController();
    const out = await provider().execute("FIXTURE write-receipt", ctx(), {
      signal: controller.signal,
    });
    expect(out.trajectory?.stop).toBe("completed");
    expect(out.error).toBeUndefined();
    // A late abort has nothing left to stop and nothing to reject.
    controller.abort();
  });
});
