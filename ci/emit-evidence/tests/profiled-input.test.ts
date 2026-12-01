import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { TEXT_ONLY_PROFILE } from "../../../packages/cli/src/execution/text-only-profile.ts";
import { buildRows, collectOutcomes } from "../emit-evidence.ts";

const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const key = "synthetic";
const skillsCommit = "d".repeat(40);
const specSha256 = "c".repeat(64);
const path = "skills/synthetic";
const subjectHash = "e".repeat(64);
const meta = {
  ground_truth: true,
  provider: "minimax",
  model: "model",
  execution_capability_profile: TEXT_ONLY_PROFILE,
  schema: "j-rig/skill-promotion/v1",
  skill: { name: key },
  eval_spec: { profile_sha256: "sha256:" + specSha256 },
  criteria: [{ criterion_id: "sample", verdict: "yes" }],
  total_criteria: 1,
  gate_decision: "pass",
  selected_grader: { grader_snapshot_sha256: "sha256:" + "a".repeat(64) },
};
function rich(metadata: unknown, decision = "pass") {
  return (
    JSON.stringify(
      [
        {
          _type: "https://in-toto.io/Statement/v1",
          subject: [{ name: "j-rig:local:synthetic.model", digest: { sha256: subjectHash } }],
          predicateType: "https://evals.intentsolutions.io/gate-result/v1",
          predicate: {
            gate_name: "rollout",
            gate_id: "j-rig:local:synthetic.model",
            input_hash: "sha256:" + subjectHash,
            policy_hash: "sha256:" + specSha256,
            gate_decision: decision,
            metadata,
          },
        },
      ],
      null,
      2,
    ) + "\n"
  );
}
const baseline = rich(meta, "advisory");
const pin = {
  sha256: hash(baseline),
  specSha256,
  model: "model",
  provider: "minimax",
  executionCapabilityProfile: TEXT_ONLY_PROFILE.id,
  executionCapabilityProfileSha256: TEXT_ONLY_PROFILE.sha256.slice(7),
};
const reviewed = { ...TEXT_ONLY_PROFILE, baselineSha256: "sha256:" + pin.sha256 };
const currentMeta = {
  ...meta,
  regression: {
    enabled: true,
    baseline_sha256: reviewed.baselineSha256,
    result: "no-regressions",
    count: 0,
  },
};
const current = rich(currentMeta);
const roster = {
  provider: "minimax",
  models: "model",
  source: { ref: skillsCommit },
  skills: [{ key, path, regressionBaseline: pin }],
};
const row = {
  key,
  path,
  skillsCommit,
  specSha256,
  reviewedExecutionProfile: reviewed,
  statementsFile: key + ".statements.json",
  status: "ok",
  decisions: ["pass"],
};
function fixture(t: { after(fn: () => void): unknown }) {
  const dir = mkdtempSync(join(tmpdir(), "nightly-binding-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "baselines"));
  const write = (file: string, bytes: string) => writeFileSync(join(dir, file), bytes);
  write("roster.json", JSON.stringify(roster));
  write("baselines/" + key + ".json", baseline);
  write("roster-summary.json", JSON.stringify([row]));
  write(key + ".statements.json", current);
  const emit = (overrides?: { provider?: string; models?: string }) =>
    buildRows(collectOutcomes(dir, dir, overrides), {
      nowIso: "2026-12-01T12:00:00Z",
      nowMs: Date.UTC(2026, 11, 1, 12),
      sourceSha: skillsCommit,
      runnerVersion: "1.0.0",
      rand16: () => new Uint8Array(16),
    })[0]!.evidencePayload[0]!;
  return { dir, write, emit };
}
function independentHash(raw: string | null) {
  return hash(
    JSON.stringify([
      "jrig-nightly-profiled-input/v1",
      skillsCommit,
      key,
      "sha256:" + specSha256,
      TEXT_ONLY_PROFILE.id,
      TEXT_ONLY_PROFILE.sha256,
      "sha256:" + hash(baseline),
      raw === null ? null : "sha256:" + hash(raw),
    ]),
  );
}
test("exact-v1 subject independently reproduces rich byte hash, even for whitespace", (t) => {
  const { write, emit } = fixture(t);
  for (const raw of [
    current,
    current + "\n",
    rich({
      ...currentMeta,
      criteria: [{ criterion_id: "sample", verdict: "yes", sample_latencies_ms: [3] }],
    }),
  ]) {
    write(key + ".statements.json", raw);
    const st = emit();
    assert.equal(st.predicate.input_hash, "sha256:" + independentHash(raw));
    assert.equal(st.subject[0]!.digest.sha256, independentHash(raw));
    assert.equal("metadata" in st.predicate, false);
  }
});
test("legacy row retains byte-for-byte preimage", (t) => {
  const { write, emit } = fixture(t);
  write("roster.json", JSON.stringify({ ...roster, skills: [{ key, path }] }));
  write("roster-summary.json", JSON.stringify([{ ...row, reviewedExecutionProfile: undefined }]));
  write(key + ".statements.json", rich({ ...meta, execution_capability_profile: undefined }));
  assert.equal(
    emit().predicate.input_hash,
    "sha256:" + hash(skillsCommit + ":" + key + ":sha256:" + specSha256),
  );
});
test("profiled errors bind available bytes or null without a qualifying verdict", (t) => {
  const { dir, write, emit } = fixture(t);
  write(
    "roster-summary.json",
    JSON.stringify([{ ...row, status: "error", statementsFile: null, decisions: [] }]),
  );
  const raw = rich(
    { ...meta, gate_decision: undefined, error_detail: { type: "provider_failure" } },
    "error",
  );
  write(key + ".statements.json", raw);
  assert.equal(emit().subject[0]!.digest.sha256, independentHash(raw));
  rmSync(join(dir, key + ".statements.json"));
  assert.equal(emit().predicate.gate_decision, "error");
  assert.equal(emit().predicate.input_hash, "sha256:" + independentHash(null));
});
test("enrollment cannot be omitted, renamed, downgraded, or invented by a successful artifact", (t) => {
  const { write, emit } = fixture(t);
  for (const bad of [
    { ...row, reviewedExecutionProfile: undefined },
    { ...row, reviewedExecutionProfile: { ...reviewed, sha256: "bad" } },
    { ...row, specSha256: null },
    { ...row, key: "other" },
    { ...row, decisions: ["advisory"] },
    { ...row, statementsFile: null },
  ]) {
    write("roster-summary.json", JSON.stringify([bad]));
    assert.throws(() => emit());
  }
  write("roster-summary.json", JSON.stringify([row]));
  for (const bad of [
    { ...currentMeta, ground_truth: false },
    { ...currentMeta, criteria: [{ criterion_id: "different-case", verdict: "yes" }] },
    { ...currentMeta, execution_capability_profile: undefined },
    { ...currentMeta, regression: { enabled: false } },
    { ...currentMeta, selected_grader: { grader_snapshot_sha256: "sha256:" + "b".repeat(64) } },
    { ...currentMeta, provider: "stub" },
  ]) {
    write(key + ".statements.json", rich(bad));
    assert.throws(() => emit());
  }
  write(key + ".statements.json", current);
  write("baselines/" + key + ".json", baseline + " ");
  assert.throws(() => emit(), /baseline bytes/);
});
test("alternate tuple cannot claim a reviewed pass", (t) => {
  const { write, emit } = fixture(t);
  assert.throws(() => emit({ models: "different" }), /unexpected profile/);
  write("roster-summary.json", JSON.stringify([{ ...row, reviewedExecutionProfile: undefined }]));
  write(key + ".statements.json", rich({ ...meta, execution_capability_profile: undefined }));
  assert.throws(() => emit({ models: "different" }), /alternate tuple/);
  write(
    "roster-summary.json",
    JSON.stringify([{ ...row, reviewedExecutionProfile: undefined, decisions: ["advisory"] }]),
  );
  write(
    key + ".statements.json",
    rich({ ...meta, execution_capability_profile: undefined }, "advisory"),
  );
  assert.equal(emit({ models: "different" }).predicate.gate_decision, "advisory");
});

test("preserves the raw YAML pin while matching rich semantic spec digests against the attested prior", (t) => {
  const { write, emit } = fixture(t);
  const semantic = "sha256:" + "1".repeat(64);
  const rawPin = "sha256:" + specSha256;
  const richPrior = baseline.replaceAll(rawPin, semantic);
  const baselineHash = hash(richPrior);
  write("baselines/" + key + ".json", richPrior);
  write(
    "roster.json",
    JSON.stringify({
      ...roster,
      skills: [{ key, path, regressionBaseline: { ...pin, sha256: baselineHash } }],
    }),
  );
  write(
    "roster-summary.json",
    JSON.stringify([
      {
        ...row,
        reviewedExecutionProfile: { ...reviewed, baselineSha256: "sha256:" + baselineHash },
      },
    ]),
  );
  const candidate = current.replaceAll(rawPin, semantic).replaceAll(pin.sha256, baselineHash);
  write(key + ".statements.json", candidate);
  const normalized = emit();
  assert.equal(normalized.predicate.policy_hash, rawPin);
  assert.equal(
    normalized.predicate.input_hash,
    "sha256:" +
      hash(
        JSON.stringify([
          "jrig-nightly-profiled-input/v1",
          skillsCommit,
          key,
          rawPin,
          TEXT_ONLY_PROFILE.id,
          TEXT_ONLY_PROFILE.sha256,
          "sha256:" + baselineHash,
          "sha256:" + hash(candidate),
        ]),
      ),
  );
  write(key + ".statements.json", candidate.replaceAll(semantic, rawPin));
  assert.throws(() => emit(), /reviewed comparator/);
});
