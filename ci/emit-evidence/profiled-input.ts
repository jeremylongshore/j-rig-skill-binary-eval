import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TEXT_ONLY_PROFILE } from "../../packages/cli/src/execution/text-only-profile.ts";

export interface ReviewedProfile {
  id: string;
  sha256: string;
  baselineSha256: string;
}

interface BaselinePin {
  provider: string;
  model: string;
  specSha256: string;
  sha256: string;
  executionCapabilityProfile?: string;
  executionCapabilityProfileSha256?: string;
}
export interface ReviewedRoster {
  provider: string;
  models?: string;
  source: { ref: string };
  skills: { key: string; path: string; sourceRef?: string; regressionBaseline?: BaselinePin }[];
}
export interface ProfileRow {
  key: string;
  path: string;
  skillsCommit: string;
  specSha256: string | null;
  status: "ok" | "error";
  decisions: readonly string[];
  reviewedExecutionProfile?: ReviewedProfile;
}

function digest(bytes: Buffer | string): string {
  return "sha256:" + createHash("sha256").update(bytes).digest("hex");
}

function record(raw: unknown): Record<string, unknown> {
  return raw && typeof raw === "object" && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

function onePredicate(raw: unknown): Record<string, unknown> {
  if (!Array.isArray(raw) || raw.length !== 1)
    throw new Error("expected one profiled rollout statement");
  const statement = record(raw[0]);
  const predicate = record(statement.predicate);
  const subject =
    Array.isArray(statement.subject) && statement.subject.length === 1
      ? record(statement.subject[0])
      : {};
  if (
    statement._type !== "https://in-toto.io/Statement/v1" ||
    statement.predicateType !== "https://evals.intentsolutions.io/gate-result/v1" ||
    predicate.gate_name !== "rollout" ||
    typeof predicate.gate_id !== "string" ||
    subject.name !== predicate.gate_id ||
    !/^[a-f0-9]{64}$/.test(String(record(subject.digest).sha256)) ||
    predicate.input_hash !== "sha256:" + record(subject.digest).sha256
  ) {
    throw new Error("invalid profiled rollout statement identity");
  }
  return predicate;
}

function checkedGrader(
  predicate: Record<string, unknown>,
  pin: BaselinePin,
  row: ProfileRow,
): string {
  const meta = record(predicate.metadata);
  const profile = record(meta.execution_capability_profile);
  const grader = record(meta.selected_grader).grader_snapshot_sha256;
  if (
    meta.ground_truth !== true ||
    pin.provider === "stub" ||
    meta.provider !== pin.provider ||
    meta.model !== pin.model ||
    profile.id !== TEXT_ONLY_PROFILE.id ||
    profile.sha256 !== TEXT_ONLY_PROFILE.sha256 ||
    meta.schema !== "j-rig/skill-promotion/v1" ||
    record(meta.skill).name !== row.key ||
    typeof predicate.policy_hash !== "string" ||
    !/^sha256:[0-9a-f]{64}$/.test(predicate.policy_hash) ||
    record(meta.eval_spec).profile_sha256 !== predicate.policy_hash ||
    !Array.isArray(meta.criteria) ||
    !meta.criteria.length ||
    meta.criteria.length !== meta.total_criteria ||
    typeof grader !== "string" ||
    !/^sha256:[0-9a-f]{64}$/.test(grader)
  ) {
    throw new Error("incomplete or mismatched profiled grader evidence");
  }
  return grader;
}

function criterionIdentities(predicate: Record<string, unknown>): Set<string> {
  const criteria = record(predicate.metadata).criteria;
  const identities = new Set<string>();
  if (!Array.isArray(criteria)) throw new Error("missing profiled criteria");
  for (const item of criteria) {
    const { test_case_id, criterion_id, verdict } = record(item);
    if (
      typeof criterion_id !== "string" ||
      !criterion_id ||
      (test_case_id !== undefined && typeof test_case_id !== "string") ||
      !["yes", "no", "unsure"].includes(String(verdict))
    )
      throw new Error("invalid profiled criterion evidence");
    identities.add(JSON.stringify([test_case_id ?? null, criterion_id]));
  }
  if (identities.size !== criteria.length) throw new Error("duplicate profiled criterion");
  return identities;
}

export function checkedInput(
  row: ProfileRow,
  roster: ReviewedRoster,
  effective: { provider: string; models?: string | null },
  baselineDir: string,
  richBytes: Buffer | undefined,
  statements: unknown,
): string | undefined {
  const skill = roster.skills.find((s) => s.key === row.key);
  if (
    !skill ||
    row.path !== skill.path ||
    row.skillsCommit !== (skill.sourceRef ?? roster.source.ref)
  )
    throw new Error("roster source or identity mismatch");
  const pin = skill.regressionBaseline;
  const selected =
    pin?.executionCapabilityProfile !== undefined ||
    pin?.executionCapabilityProfileSha256 !== undefined;
  if (
    selected &&
    (pin.executionCapabilityProfile !== TEXT_ONLY_PROFILE.id ||
      "sha256:" + pin.executionCapabilityProfileSha256 !== TEXT_ONLY_PROFILE.sha256 ||
      ![pin.sha256, pin.specSha256].every((hash) => /^[a-f0-9]{64}$/.test(hash)))
  )
    throw new Error("invalid reviewed roster profile pin");
  if (!selected || pin.provider !== effective.provider || pin.model !== effective.models) {
    if (
      row.reviewedExecutionProfile !== undefined ||
      (Array.isArray(statements) &&
        statements.some(
          (s) =>
            record(record(record(s).predicate).metadata).execution_capability_profile !== undefined,
        ))
    )
      throw new Error("unexpected profile outside reviewed roster selection");
    if (selected && row.status === "ok" && row.decisions.includes("pass"))
      throw new Error("an alternate tuple cannot qualify the profiled row");
    return undefined;
  }
  const expectedBaseline = "sha256:" + pin.sha256;
  const reported = row.reviewedExecutionProfile;
  if (
    reported?.id !== TEXT_ONLY_PROFILE.id ||
    reported.sha256 !== TEXT_ONLY_PROFILE.sha256 ||
    reported.baselineSha256 !== expectedBaseline
  )
    throw new Error("missing or incorrect reviewed profile expectation");
  if (row.status === "ok") {
    if (row.specSha256 !== pin.specSha256 || !richBytes)
      throw new Error("missing profiled evidence or mismatching spec");
    const bytes = readFileSync(join(baselineDir, skill.key + ".json"));
    if (digest(bytes) !== expectedBaseline) throw new Error("reviewed baseline bytes mismatch");
    const prior = onePredicate(JSON.parse(bytes.toString("utf8")));
    const current = onePredicate(statements);
    const grader = checkedGrader(prior, pin, row);
    const meta = record(current.metadata);
    const regression = record(meta.regression);
    const priorCases = criterionIdentities(prior);
    const currentCases = criterionIdentities(current);
    if (
      !["pass", "fail", "advisory"].includes(String(prior.gate_decision)) ||
      checkedGrader(current, pin, row) !== grader ||
      current.policy_hash !== prior.policy_hash ||
      currentCases.size !== priorCases.size ||
      [...priorCases].some((key) => !currentCases.has(key)) ||
      regression.enabled !== true ||
      !["no-regressions", "regressions-found"].includes(String(regression.result)) ||
      (current.gate_decision === "pass" &&
        (regression.result !== "no-regressions" || regression.count !== 0)) ||
      regression.baseline_sha256 !== expectedBaseline ||
      !["pass", "fail", "advisory"].includes(String(current.gate_decision)) ||
      row.decisions.length !== 1 ||
      current.gate_decision !== row.decisions[0] ||
      meta.gate_decision !== current.gate_decision
    )
      throw new Error("profiled result disagrees with its reviewed comparator or decision");
  } else if (richBytes && onePredicate(statements).gate_decision !== "error") {
    throw new Error("failed profiled run contains a non-error statement");
  }
  return digest(
    JSON.stringify([
      "jrig-nightly-profiled-input/v1",
      row.skillsCommit,
      row.key,
      "sha256:" + (row.specSha256 ?? "0".repeat(64)),
      TEXT_ONLY_PROFILE.id,
      TEXT_ONLY_PROFILE.sha256,
      expectedBaseline,
      richBytes ? digest(richBytes) : null,
    ]),
  );
}
