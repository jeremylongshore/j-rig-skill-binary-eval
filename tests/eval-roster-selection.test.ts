import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
// @ts-expect-error — plain .mjs script with no type declarations
import { loadRoster } from "../eval-roster/run-roster.mjs";

// Fixture-specific digest. The CLI owns validation of the canonical text-only prefix.
const reviewedProfile = { id: "text-only-v1", sha256: "sha256:" + "a".repeat(64) };
const dirs: string[] = [];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function roster(key = "plugin-brain", ref = "a".repeat(40)) {
  return {
    source: { githubRepo: "fixture/brain", ref },
    provider: "minimax",
    models: "MiniMax-M3",
    samples: 5,
    skills: [{ key, path: "skills/brain" }],
  };
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "jrig-roster-selection-"));
  dirs.push(root);
  mkdirSync(join(root, "eval-roster"));
  mkdirSync(join(root, "packages/cli/dist"), { recursive: true });
  mkdirSync(join(root, "source/skills/brain"), { recursive: true });
  cpSync(
    new URL("../eval-roster/run-roster.mjs", import.meta.url),
    join(root, "eval-roster/run-roster.mjs"),
  );

  writeFileSync(join(root, "source/skills/brain/SKILL.md"), "Synthetic skill only\n");
  writeFileSync(
    join(root, "source/skills/brain/eval-spec.yaml"),
    "Synthetic spec consumed only by the test child\n",
  );
  writeFileSync(
    join(root, "packages/cli/dist/index.js"),
    `const fs=require('node:fs');
const args=process.argv.slice(2);const at=(name)=>args[args.indexOf(name)+1];
fs.writeFileSync(at('--emit-bundle'),JSON.stringify([{predicate:{gate_decision:'pass'}}]));
if (process.env.REPLACE_ORIGINAL) fs.writeFileSync(process.env.REPLACE_ORIGINAL, "changed");
const prior=args.includes('--regression-baseline') ? fs.readFileSync(at('--regression-baseline'),'utf8') : undefined;
process.stdout.write(JSON.stringify({args,prior}));`,
  );
  const source = join(root, "source");
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", source, ...args], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  git("init", "--initial-branch=main");
  git("config", "user.name", "Synthetic fixture");
  git("config", "user.email", "fixture@example.invalid");
  git("remote", "add", "origin", "https://github.com/fixture/brain.git");
  git("add", "skills");
  git("-c", "core.hooksPath=/dev/null", "commit", "-m", "synthetic skill fixture");
  writeFileSync(
    join(root, "eval-roster/roster.json"),
    JSON.stringify(roster("default-brain", git("rev-parse", "HEAD"))),
  );
  return root;
}

function sourceRef(root: string): string {
  return JSON.parse(readFileSync(join(root, "eval-roster/roster.json"), "utf8")).source.ref;
}

function invoke(root: string, extra: string[] = [], extraEnv: Record<string, string> = {}) {
  return spawnSync(
    process.execPath,
    [
      join(root, "eval-roster/run-roster.mjs"),
      "--src",
      join(root, "source"),
      "--out",
      join(root, "output"),
      ...extra,
    ],
    { cwd: root, encoding: "utf8", env: { PATH: process.env.PATH, ...extraEnv } },
  );
}

function profileFixture(metadataPatch: Record<string, unknown> = {}) {
  const root = fixture();
  const key = "default-brain";
  const config = roster(key, sourceRef(root));
  const file = join(root, "eval-roster/baselines", key + ".json");
  mkdirSync(join(root, "eval-roster/baselines"));
  // The CLI validates full statements. Its stand-in here captures the admitted input bytes.
  const bytes =
    JSON.stringify(
      [
        {
          predicate: {
            metadata: {
              skill: { name: key },
              provider: config.provider,
              model: config.models,
              execution_capability_profile: reviewedProfile,
              ...metadataPatch,
            },
          },
        },
      ],
      null,
      2,
    ) + "\n";
  writeFileSync(file, bytes);
  const pin = {
    provider: config.provider,
    model: config.models,
    specSha256: createHash("sha256")
      .update(readFileSync(join(root, "source/skills/brain/eval-spec.yaml")))
      .digest("hex"),
    sha256: createHash("sha256").update(bytes).digest("hex"),
    executionCapabilityProfile: reviewedProfile.id,
    executionCapabilityProfileSha256: reviewedProfile.sha256.slice("sha256:".length),
  };
  const rosterPath = join(root, "eval-roster/roster.json");
  function save(patch: Record<string, unknown> = {}) {
    Object.assign(config.skills[0]!, { regressionBaseline: { ...pin, ...patch } });
    writeFileSync(rosterPath, JSON.stringify(config));
  }
  save();
  return { root, file, bytes, pin, save, rosterPath };
}

describe("reviewed execution profile enrollment without provider execution", () => {
  it("hands the child one verified snapshot and records the profile and baseline digests", () => {
    const { root, file, bytes, pin } = profileFixture();
    expect(invoke(root, [], { REPLACE_ORIGINAL: file }).status).toBe(0);
    const { args, prior } = JSON.parse(
      readFileSync(join(root, "output/default-brain.result.json"), "utf8"),
    );
    expect(args[args.indexOf("--execution-capability-profile") + 1]).toBe(reviewedProfile.id);
    const snapshot = args[args.indexOf("--regression-baseline") + 1];
    expect(snapshot).not.toBe(file);
    expect(existsSync(snapshot)).toBe(false);
    expect(readFileSync(file, "utf8")).toBe("changed");
    expect(prior).toBe(bytes);
    const [row] = JSON.parse(readFileSync(join(root, "output/roster-summary.json"), "utf8"));
    expect(row.reviewedExecutionProfile).toEqual({
      ...reviewedProfile,
      baselineSha256: "sha256:" + pin.sha256,
    });
  });

  it.each([
    ["--provider", "other"],
    ["--models", "other"],
  ])("omits both inputs for another %s", (flag, value) => {
    const { root } = profileFixture();
    expect(invoke(root, [flag, value]).status).toBe(0);
    const { args } = JSON.parse(
      readFileSync(join(root, "output/default-brain.result.json"), "utf8"),
    );
    expect(args).not.toContain("--execution-capability-profile");
    expect(args).not.toContain("--regression-baseline");
    const [row] = JSON.parse(readFileSync(join(root, "output/roster-summary.json"), "utf8"));
    expect(row).not.toHaveProperty("reviewedExecutionProfile");
  });

  it.each([
    { provider: "other" },
    { model: "other" },
    { skill: { name: "other" } },
    { execution_capability_profile: { id: "other", sha256: reviewedProfile.sha256 } },
    { execution_capability_profile: { ...reviewedProfile, sha256: "sha256:" + "0".repeat(64) } },
  ])("rejects misbound prior metadata %o and retains the expectation", (patch) => {
    const { root, pin } = profileFixture(patch);
    const run = invoke(root);
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("differs from the enrolled skill");
    const [row] = JSON.parse(readFileSync(join(root, "output/roster-summary.json"), "utf8"));
    expect(row).toMatchObject({
      status: "error",
      reviewedExecutionProfile: { ...reviewedProfile, baselineSha256: "sha256:" + pin.sha256 },
    });
    expect(existsSync(join(root, "output/default-brain.result.json"))).toBe(false);
  });

  it.each(["LLM_MODEL", "LLM_BASE_URL"])(
    "refuses a generic %s override on the enrolled tuple",
    (key) => {
      const { root } = profileFixture();
      const run = invoke(root, [], { [key]: "override" });
      expect(run.status).toBe(1);
      expect(run.stderr).toContain("requires the reviewed provider and model");
    },
  );

  it("retains the expected profile on a reviewed spec or baseline digest mismatch", () => {
    const { root, save } = profileFixture();
    for (const field of ["sha256", "specSha256"]) {
      save({ [field]: "0".repeat(64) });
      const run = invoke(root);
      expect(run.status).toBe(1);
      expect(run.stderr).toContain("baseline or evaluation spec digest mismatch");
      const [row] = JSON.parse(readFileSync(join(root, "output/roster-summary.json"), "utf8"));
      expect(row).toMatchObject({ status: "error", reviewedExecutionProfile: reviewedProfile });
    }
  });

  it("requires paired, recognized profile fields and a regular baseline file", () => {
    const { root, file, save, rosterPath } = profileFixture();
    for (const invalid of [
      { executionCapabilityProfileSha256: undefined },
      { executionCapabilityProfile: undefined },
      { executionCapabilityProfile: "unknown" },
      { provider: "MINIMAX" },
      { model: "one,two" },
      { executionCapabilityProfileSha256: "x" },
    ]) {
      save(invalid);
      expect(() => loadRoster(rosterPath)).toThrow(/baseline pin/);
    }
    save();
    rmSync(file);
    symlinkSync(join(root, "source/skills/brain/SKILL.md"), file);
    expect(invoke(root).stderr).toContain("must be a regular file");
  });
});

describe("explicit roster selection without provider execution", () => {
  it("preserves the default roster and existing review/self-test options", () => {
    const root = fixture();
    expect(invoke(root).status).toBe(0);
    const rows = JSON.parse(readFileSync(join(root, "output/roster-summary.json"), "utf8"));
    expect(rows.map((row: { key: string }) => row.key)).toEqual(["default-brain"]);
    const { args } = JSON.parse(
      readFileSync(join(root, "output/default-brain.result.json"), "utf8"),
    );
    expect(args).toContain("--require-reviewed");
    expect(args).toContain("--run-self-test");
  });

  it("verifies a separately pinned source and compares only the matching baseline", () => {
    const root = fixture();
    const ref = sourceRef(root);
    const selected = roster("brain", "f".repeat(40));
    const revisions = join(root, "revisions");
    mkdirSync(revisions);
    cpSync(join(root, "source"), join(revisions, ref), { recursive: true });
    const bytes = '[{"criterion_id":"diagnosis","verdict":"yes"}]';
    const hash = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");
    const baseline = join(root, "eval-roster/baselines/brain.json");
    mkdirSync(join(root, "eval-roster/baselines"));
    writeFileSync(baseline, bytes);
    Object.assign(selected.skills[0]!, {
      sourceRef: ref,
      regressionBaseline: {
        provider: "minimax",
        model: "MiniMax-M3",
        sha256: hash(bytes),
        specSha256: hash(readFileSync(join(revisions, ref, "skills/brain/eval-spec.yaml"))),
      },
    });
    writeFileSync(join(root, "selected.json"), JSON.stringify(selected));
    const args = ["--roster", "selected.json", "--revisions-dir", revisions];
    expect(invoke(root, args).status).toBe(0);
    const result = () => JSON.parse(readFileSync(join(root, "output/brain.result.json"), "utf8"));
    expect(result().args).toContain(baseline);
    expect(result().args).toContain(join(revisions, ref, "skills/brain"));
    const summary = JSON.parse(readFileSync(join(root, "output/roster-summary.json"), "utf8"));
    expect(summary[0].skillsCommit).toBe(ref);
    expect(invoke(root, [...args, "--models", "other-model"]).status).toBe(0);
    expect(result().args).not.toContain("--regression-baseline");
    expect(invoke(root, args, { LLM_MODEL: "other-model" }).status).toBe(0);
    expect(result().args).not.toContain("--regression-baseline");
    writeFileSync(baseline, "[]");
    expect(invoke(root, args).status).toBe(1);
    expect(invoke(root, ["--roster", "selected.json"]).status).toBe(1);
    expect(invoke(root, ["--revisions-dir", "--out"]).stderr).toContain("--revisions-dir requires");
  });

  it("selects a relative per-repo roster and retains explicit provider/model overrides", () => {
    const root = fixture();
    writeFileSync(
      join(root, "registrar.json"),
      JSON.stringify(roster("registrar-brain", sourceRef(root))),
    );
    expect(
      invoke(root, [
        "--roster",
        "registrar.json",
        "--provider",
        "fixture",
        "--models",
        "fixture-model",
      ]).status,
    ).toBe(0);
    const [row] = JSON.parse(readFileSync(join(root, "output/roster-summary.json"), "utf8"));
    expect(row).toMatchObject({
      key: "registrar-brain",
      skillsCommit: sourceRef(root),
      status: "ok",
    });
    expect(existsSync(join(root, "output/default-brain.result.json"))).toBe(false);
    const { args } = JSON.parse(
      readFileSync(join(root, "output/registrar-brain.result.json"), "utf8"),
    );
    expect(args[args.indexOf("--provider") + 1]).toBe("fixture");
    expect(args[args.indexOf("--models") + 1]).toBe("fixture-model");
    expect(args[args.indexOf("--samples") + 1]).toBe("5");
  });

  it.each([{ suffix: [] }, { suffix: ["--provider", "fixture"] }])(
    "refuses a missing --roster value before writing output: %j",
    ({ suffix }) => {
      const root = fixture();
      const result = invoke(root, ["--roster", ...suffix]);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("--roster requires a file path");
      expect(existsSync(join(root, "output"))).toBe(false);
    },
  );

  it.each(["missing.json", "malformed.json"])(
    "refuses unreadable/invalid selected configuration %s",
    (name) => {
      const root = fixture();
      writeFileSync(join(root, "malformed.json"), "{not-json");
      expect(invoke(root, ["--roster", name]).status).toBe(1);
      expect(existsSync(join(root, "output"))).toBe(false);
    },
  );

  it.each([
    ["moving ref", { ...roster(), source: { ref: "main" } }],
    ["ref newline", roster("brain", "a".repeat(40) + "\n")],
    ["duplicate keys", { ...roster(), skills: [...roster().skills, ...roster().skills] }],
    ["key traversal", roster("../outside")],
    ["numeric key", { ...roster(), skills: [{ key: 12, path: "skills/brain" }] }],
    ["boolean key", { ...roster(), skills: [{ key: true, path: "skills/brain" }] }],
    ["key newline", roster("brain\n")],
    ["path traversal", { ...roster(), skills: [{ key: "brain", path: "../outside" }] }],
    ["empty roster", { ...roster(), skills: [] }],
    ["bad samples", { ...roster(), samples: 0 }],
  ])("refuses %s before evaluator or output effects", (_name, value) => {
    const root = fixture();
    const path = join(root, "selected.json");
    writeFileSync(path, JSON.stringify(value));
    expect(() => loadRoster(path)).toThrow();
    expect(invoke(root, ["--roster", path]).status).toBe(1);
    expect(existsSync(join(root, "output"))).toBe(false);
  });
  it.each(["head", "origin", "dirty-skill", "untracked-spec-neighbor"])(
    "refuses source %s mismatch without evaluator effects",
    (kind) => {
      const root = fixture();
      if (kind === "head") {
        writeFileSync(join(root, "selected.json"), JSON.stringify(roster("brain", "b".repeat(40))));
      } else if (kind === "origin") {
        execFileSync("git", [
          "-C",
          join(root, "source"),
          "remote",
          "set-url",
          "origin",
          "https://github.com/fixture/other.git",
        ]);
      } else {
        writeFileSync(
          join(root, "source/skills/brain", kind === "dirty-skill" ? "SKILL.md" : "new-input.txt"),
          "changed bytes",
        );
      }
      expect(invoke(root, kind === "head" ? ["--roster", "selected.json"] : []).status).toBe(1);
      expect(existsSync(join(root, "output"))).toBe(false);
    },
  );

  it("refuses a committed skill-directory symlink outside the source checkout", () => {
    const root = fixture();
    mkdirSync(join(root, "outside"));
    symlinkSync(join(root, "outside"), join(root, "source/skills/escaped"));
    execFileSync("git", ["-C", join(root, "source"), "add", "skills/escaped"]);
    execFileSync("git", [
      "-C",
      join(root, "source"),
      "-c",
      "core.hooksPath=/dev/null",
      "commit",
      "-m",
      "synthetic escaping path",
    ]);
    const ref = execFileSync("git", ["-C", join(root, "source"), "rev-parse", "HEAD"], {
      encoding: "utf8",
    }).trim();
    const selected = {
      ...roster("escaped", ref),
      skills: [{ key: "escaped", path: "skills/escaped" }],
    };
    writeFileSync(join(root, "selected.json"), JSON.stringify(selected));
    const result = invoke(root, ["--roster", "selected.json"]);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("escapes the source checkout");
    expect(existsSync(join(root, "output"))).toBe(false);
  });

  it("ignores inherited Git routing variables when verifying the selected checkout", () => {
    const root = fixture();
    expect(
      invoke(root, [], { GIT_DIR: join(root, "absent.git"), GIT_WORK_TREE: join(root, "outside") })
        .status,
    ).toBe(0);
  });
  it("does not let a local replacement commit authenticate changed skill bytes under the original pin", () => {
    const root = fixture();
    const source = join(root, "source");
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", source, ...args], { encoding: "utf8" }).trim();
    const original = sourceRef(root);
    writeFileSync(join(source, "skills/brain/SKILL.md"), "Replacement bytes, not the pinned skill");
    git("add", "skills/brain/SKILL.md");
    git("-c", "core.hooksPath=/dev/null", "commit", "-m", "synthetic replacement");
    const replacement = git("rev-parse", "HEAD");
    git("replace", original, replacement);
    git("checkout", "--detach", original);
    expect(git("rev-parse", "HEAD")).toBe(original);
    expect(git("status", "--porcelain")).toBe("");
    expect(readFileSync(join(source, "skills/brain/SKILL.md"), "utf8")).toBe(
      "Replacement bytes, not the pinned skill",
    );
    const result = invoke(root);
    expect(result.status).toBe(1);
    expect(existsSync(join(root, "output"))).toBe(false);
  });
});

// The pure helper is unit-tested; this proves the runner really hands its
// result to the CLI, and withholds it when the run is not the roster's own.
describe("nightly roster — reviewed reasoning effort reaches the CLI", () => {
  function effortFixture() {
    const root = fixture();
    const config = roster("default-brain", sourceRef(root));
    Object.assign(config.skills[0]!, { executionReasoningEffort: "none" });
    writeFileSync(join(root, "eval-roster/roster.json"), JSON.stringify(config));
    return root;
  }
  const args = (root: string): string[] =>
    JSON.parse(readFileSync(join(root, "output/default-brain.result.json"), "utf8")).args;

  it("passes the flag and value on the roster's own provider and model", () => {
    const root = effortFixture();
    expect(invoke(root).status).toBe(0);
    const argv = args(root);
    const at = argv.indexOf("--execution-reasoning-effort");
    expect(at).toBeGreaterThan(-1);
    expect(argv[at + 1]).toBe("none");
  });

  it("omits the flag for a skill with no reviewed setting", () => {
    const root = fixture();
    expect(invoke(root).status).toBe(0);
    expect(args(root)).not.toContain("--execution-reasoning-effort");
  });

  it.each([
    ["another provider", ["--provider", "other"], {}],
    ["another model", ["--models", "other"], {}],
    ["a model override in the environment", [], { LLM_MODEL: "other" }],
    ["a gateway override in the environment", [], { LLM_BASE_URL: "https://gateway.example/v1" }],
  ])("omits the flag for %s", (_label, extra, env) => {
    const root = effortFixture();
    expect(invoke(root, extra as string[], env as Record<string, string>).status).toBe(0);
    expect(args(root)).not.toContain("--execution-reasoning-effort");
  });
});
