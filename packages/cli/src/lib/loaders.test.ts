import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, stringify } from "yaml";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SkillEvalSpecSchema } from "@j-rig/core";
import { evalSpecWarnings, loadSkillEvalSpec } from "./loaders.js";

// bd_000-projects-g0ziy.8.7: `trigger_thresholds.min_recall` on a spec with no
// should_trigger case has nothing to measure (bd_000-projects-g0ziy.8.9: the run
// reports the gate as not_measured). Loading it must say so, and change nothing else.
const FIXTURE = fileURLToPath(
  new URL("../../../core/fixtures/valid/eval-spec.yaml", import.meta.url),
);

interface RawCase {
  trigger_expectation?: string;
}
interface RawSpec {
  trigger_thresholds?: Record<string, number>;
  test_cases: RawCase[];
}

let directory: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "loaders-test-"));
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(directory, { recursive: true, force: true });
});

/** The valid fixture spec, edited, written to its own file. */
function specFile(name: string, edit: (spec: RawSpec) => void): { path: string; raw: RawSpec } {
  const raw = parse(readFileSync(FIXTURE, "utf8")) as RawSpec;
  edit(raw);
  const path = join(directory, name);
  writeFileSync(path, stringify(raw));
  return { path, raw };
}

/** Every case that expected a trigger now expects none: zero positive cases. */
const noPositiveCases = (spec: RawSpec): void => {
  for (const tc of spec.test_cases) {
    if (tc.trigger_expectation === "should_trigger") tc.trigger_expectation = "should_not_trigger";
  }
};

const MESSAGE =
  /^trigger_thresholds\.min_recall 0\.8 cannot be tested: no test case has trigger_expectation: should_trigger, so recall has nothing to measure and the run reports the trigger gate as not_measured\. Add a should_trigger case or remove min_recall\.$/;

describe("loadSkillEvalSpec warnings", () => {
  it("warns when min_recall is declared with zero should_trigger cases, and still loads the spec unchanged", () => {
    const { path, raw } = specFile("vacuous.yaml", (spec) => {
      noPositiveCases(spec);
      spec.trigger_thresholds = { min_recall: 0.8 };
    });
    const onWarning = vi.fn();
    const spec = loadSkillEvalSpec(path, undefined, onWarning);
    expect(onWarning).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(MESSAGE), path);
    // A warning, not a refusal: the loaded spec is exactly what the schema yields.
    expect(spec).toEqual(SkillEvalSpecSchema.parse(raw));
    expect(spec.trigger_thresholds).toEqual({ min_recall: 0.8 });
  });

  it.each([
    [
      "a should_trigger case exists",
      (spec: RawSpec) => void (spec.trigger_thresholds = { min_recall: 0.8 }),
    ],
    [
      "only min_precision is declared",
      (spec: RawSpec) => {
        noPositiveCases(spec);
        spec.trigger_thresholds = { min_precision: 0.9 };
      },
    ],
    ["no thresholds are declared", noPositiveCases],
  ])("does not warn when %s", (_label, edit) => {
    const { path } = specFile("quiet.yaml", edit);
    const onWarning = vi.fn();
    loadSkillEvalSpec(path, undefined, onWarning);
    expect(onWarning).not.toHaveBeenCalled();
  });

  it("writes the warning to stderr by default, once per file, and never to stdout", () => {
    const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const stdout = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const { path } = specFile("default-sink.yaml", (spec) => {
      noPositiveCases(spec);
      spec.trigger_thresholds = { min_recall: 0.8 };
    });
    loadSkillEvalSpec(path);
    // eval-batch loads the same spec several times in one process.
    loadSkillEvalSpec(path);
    const written = stderr.mock.calls.map((args) => String(args[0]));
    expect(written).toEqual([
      expect.stringMatching(
        /^Warning: eval spec .*default-sink\.yaml: trigger_thresholds\.min_recall 0\.8 cannot be tested: .*\n$/,
      ),
    ]);
    expect(written[0]).toContain(path);
    expect(stdout).not.toHaveBeenCalled();
  });
});

describe("evalSpecWarnings", () => {
  const cases = (...expectations: Array<"should_trigger" | "should_not_trigger" | undefined>) =>
    expectations.map((trigger_expectation, i) => ({
      id: `c${i}`,
      description: "d",
      tier: "core" as const,
      prompt: "p",
      ...(trigger_expectation ? { trigger_expectation } : {}),
    }));

  it("counts only should_trigger cases as positives", () => {
    const thresholds = { min_recall: 0.5 };
    // A case with no trigger_expectation never reaches the trigger layer.
    expect(
      evalSpecWarnings({
        trigger_thresholds: thresholds,
        test_cases: cases("should_not_trigger", undefined),
      }),
    ).toHaveLength(1);
    expect(
      evalSpecWarnings({
        trigger_thresholds: thresholds,
        test_cases: cases("should_not_trigger", "should_trigger"),
      }),
    ).toEqual([]);
  });

  it("warns for a min_recall of 0 as well: it is still a threshold nothing can test", () => {
    expect(
      evalSpecWarnings({ trigger_thresholds: { min_recall: 0 }, test_cases: cases(undefined) }),
    ).toEqual([expect.stringMatching(/^trigger_thresholds\.min_recall 0 cannot be tested/)]);
  });

  it("is silent without thresholds", () => {
    expect(evalSpecWarnings({ test_cases: cases("should_not_trigger") })).toEqual([]);
  });
});
