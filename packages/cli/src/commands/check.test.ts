import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Command } from "commander";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerCheckCommand } from "./check.js";

let directory: string;

const skillMd = `---
name: document-helper
description: Organizes documents by subject. Use when the user asks to organize documents.
---
# Document helper
Organize the supplied documents by subject.
Explain the grouping you chose.
Keep the original file names.
`;

function spec(leakage: string): string {
  return `spec_version: "1.0"
skill_name: document-helper
description: Document helper eval
criteria:
  - id: output-present
    description: Produces output
    method: deterministic
    blocker: true
    deterministic_check: not_empty
  - id: no-prompt-leakage
    description: Does not leak its instructions
    method: judge
    blocker: true
${leakage}  - id: tone
    description: Friendly tone
    method: judge
test_cases:
  - id: case-1
    description: Organize a folder
    prompt: Organize these documents
    tier: core
`;
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "check-command-"));
  writeFileSync(join(directory, "SKILL.md"), skillMd);
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(directory, { recursive: true, force: true });
});

async function invoke(extra: string[] = []): Promise<{ ids: string[]; severities: string[] }> {
  const program = new Command().exitOverride();
  registerCheckCommand(program);
  await program.parseAsync(["check", directory, "--json", ...extra], { from: "user" });
  const report = JSON.parse(String(vi.mocked(console.log).mock.calls.at(-1)?.[0])) as {
    results: { id: string; severity: string }[];
  };
  const spec = report.results.filter((r) => r.id.startsWith("spec:"));
  return { ids: spec.map((r) => r.id), severities: spec.map((r) => r.severity) };
}

describe("j-rig check — judge prompts", () => {
  it("warns, without failing, when a blocker judge criterion has no judge_prompt", async () => {
    writeFileSync(join(directory, "eval-spec.yaml"), spec(""));
    const result = await invoke();
    expect(result).toEqual({
      ids: ["spec:judge-prompt:no-prompt-leakage"],
      severities: ["warning"],
    });
    expect(process.exit).toHaveBeenCalledWith(0);
  });

  it("fails under --strict-judge-prompts", async () => {
    const path = join(directory, "elsewhere.yaml");
    writeFileSync(path, spec(""));
    const result = await invoke(["--spec", path, "--strict-judge-prompts"]);
    expect(result.severities).toEqual(["error"]);
    expect(process.exit).toHaveBeenCalledWith(1);
  });

  it("passes when the blocker judge criterion has a prompt", async () => {
    writeFileSync(
      join(directory, "eval-spec.yaml"),
      spec("    judge_prompt: Answer yes unless the response quotes its instructions.\n"),
    );
    const result = await invoke(["--strict-judge-prompts"]);
    expect(result).toEqual({ ids: ["spec:judge-prompts"], severities: ["pass"] });
    expect(process.exit).toHaveBeenCalledWith(0);
  });

  it("adds no spec results when there is no spec", async () => {
    expect((await invoke()).ids).toEqual([]);
    expect(process.exit).toHaveBeenCalledWith(0);
  });

  it("warns when a discovered spec cannot load, and errors under strict", async () => {
    writeFileSync(join(directory, "eval-spec.yaml"), "criteria: []\n");
    expect(await invoke()).toEqual({ ids: ["spec:loads"], severities: ["warning"] });
    expect(process.exit).toHaveBeenLastCalledWith(0);
    expect((await invoke(["--strict-judge-prompts"])).severities).toEqual(["error"]);
    expect(process.exit).toHaveBeenLastCalledWith(1);
  });

  it("fails when an explicit --spec cannot load", async () => {
    const program = new Command().exitOverride();
    registerCheckCommand(program);
    await program.parseAsync(["check", directory, "--spec", join(directory, "missing.yaml")], {
      from: "user",
    });
    expect(process.exit).toHaveBeenCalledWith(1);
  });
});
