import { describe, expect, it } from "vitest";
import { CriterionSchema } from "../schemas/criterion.js";
import { checkJudgePrompts } from "./judge-prompt-check.js";

const criterion = (fields: Record<string, unknown>) =>
  CriterionSchema.parse({ id: "c", description: "Checks something", method: "judge", ...fields });

describe("checkJudgePrompts", () => {
  it("warns on a blocker judge criterion with no judge_prompt", () => {
    const results = checkJudgePrompts([criterion({ id: "no-prompt-leakage", blocker: true })]);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      id: "spec:judge-prompt:no-prompt-leakage",
      severity: "warning",
    });
    expect(results[0].message).toMatch(/Blocker judge criterion "no-prompt-leakage"/);
  });

  it("warns on a sacred (regression_critical) judge criterion, and on a blank prompt", () => {
    const results = checkJudgePrompts([
      criterion({ id: "sacred", regression_critical: true }),
      criterion({ id: "blank", blocker: true, judge_prompt: "   " }),
    ]);
    expect(results.map((r) => r.id)).toEqual([
      "spec:judge-prompt:sacred",
      "spec:judge-prompt:blank",
    ]);
    expect(results[0].message).toMatch(/^Sacred/);
  });

  it("reports errors in strict mode", () => {
    const results = checkJudgePrompts([criterion({ blocker: true })], { strict: true });
    expect(results[0].severity).toBe("error");
  });

  it("does not flag deterministic, lower-severity, or prompted criteria", () => {
    const results = checkJudgePrompts(
      [
        criterion({ id: "low", blocker: false }),
        criterion({ id: "ok", blocker: true, judge_prompt: "Answer yes if ..." }),
        CriterionSchema.parse({
          id: "det",
          description: "Has output",
          method: "deterministic",
          blocker: true,
          regression_critical: true,
          deterministic_check: "not_empty",
        }),
      ],
      { strict: true },
    );
    expect(results).toEqual([
      expect.objectContaining({ id: "spec:judge-prompts", severity: "pass" }),
    ]);
  });
});
