import { sqliteTable, text, integer, real, uniqueIndex } from "drizzle-orm/sqlite-core";

/**
 * Creation time for a new row: an ISO-8601 UTC instant supplied by the
 * application, in the same form as `started_at`, `completed_at` and `sealed_at`.
 *
 * Do not replace this with `.default("(datetime('now'))")`. Drizzle sends a
 * string default as the column value, so every row would store that literal
 * text instead of a time. Rows written before this helper existed carry exactly
 * that text; readers must treat an unparseable `created_at` as an unknown time.
 */
function creationTimestamp(): string {
  return new Date().toISOString();
}

/**
 * Skill versions — tracks distinct versions of a skill.
 */
export const skillVersions = sqliteTable("skill_versions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  skill_name: text("skill_name").notNull(),
  version: text("version").notNull(),
  skill_md_hash: text("skill_md_hash").notNull(),
  created_at: text("created_at").notNull().$defaultFn(creationTimestamp),
});

/**
 * Run lifecycle states:
 * - pending: created, not yet started
 * - running: actively executing checks
 * - completed: finished successfully (may have warnings/failures)
 * - failed: execution error (not a check failure — a system error)
 * - timed_out: exceeded time limit
 * - canceled: manually stopped
 */
export type RunStatus = "pending" | "running" | "completed" | "failed" | "timed_out" | "canceled";

/**
 * Raw runner outcomes. A completed row may still contain a poor model output;
 * runner_error and timed_out mean the harness itself did not produce a normal
 * observation and must remain distinct in reports.
 */
export type RawRunStatus = "pending" | "running" | "completed" | "runner_error" | "timed_out";

/**
 * Evaluation runs — one per evaluation execution.
 */
export const runs = sqliteTable("runs", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  skill_version_id: integer("skill_version_id").notNull(),
  status: text("status").notNull().$type<RunStatus>().default("pending"),
  run_type: text("run_type").notNull().default("deterministic"),
  model: text("model"),
  started_at: text("started_at"),
  completed_at: text("completed_at"),
  duration_ms: integer("duration_ms"),
  created_at: text("created_at").notNull().$defaultFn(creationTimestamp),
  error_message: text("error_message"),
});

/**
 * Generic, ungraded execution ledger.
 *
 * This is intentionally separate from the historical skill-specific `runs`
 * table. The old table remains the compatibility store for Evidence Bundle
 * production; `raw_runs` is the substrate that arbitrary task/config/model
 * executions and future Graders consume.
 */
export const rawRuns = sqliteTable(
  "raw_runs",
  {
    id: text("id").primaryKey(),
    task_id: text("task_id").notNull(),
    task_version: text("task_version").notNull(),
    config_id: text("config_id").notNull(),
    config_version: text("config_version").notNull(),
    model: text("model").notNull(),
    sample_index: integer("sample_index").notNull(),
    status: text("status").notNull().$type<RawRunStatus>(),
    task_json: text("task_json").notNull(),
    config_json: text("config_json").notNull(),
    request_json: text("request_json").notNull(),
    stdout: text("stdout"),
    stderr: text("stderr"),
    exit_code: integer("exit_code"),
    signal: text("signal"),
    started_at: text("started_at"),
    completed_at: text("completed_at"),
    duration_ms: integer("duration_ms"),
    error_message: text("error_message"),
    created_at: text("created_at").notNull().$defaultFn(creationTimestamp),
    sealed_at: text("sealed_at"),
  },
  (table) => ({
    lineage: uniqueIndex("uq_raw_runs_lineage").on(
      table.task_id,
      table.task_version,
      table.config_id,
      table.config_version,
      table.model,
      table.sample_index,
    ),
  }),
);

/** Immutable artifact manifest entries attached to a sealed raw run. */
export const rawRunArtifacts = sqliteTable(
  "raw_run_artifacts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    run_id: text("run_id")
      .notNull()
      .references(() => rawRuns.id),
    name: text("name").notNull(),
    relative_path: text("relative_path").notNull(),
    media_type: text("media_type"),
    size_bytes: integer("size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    created_at: text("created_at").notNull().$defaultFn(creationTimestamp),
  },
  (table) => ({
    runPath: uniqueIndex("uq_raw_run_artifacts_path").on(table.run_id, table.relative_path),
  }),
);

export type StoredGradeVerdict = "pass" | "fail";

/**
 * Immutable evaluation output over one sealed raw Run.
 *
 * The grader definition and its digest are stored with every Grade so a later
 * regrade can coexist with, rather than overwrite, an earlier judgment.
 */
export const grades = sqliteTable(
  "grades",
  {
    id: text("id").primaryKey(),
    raw_run_id: text("raw_run_id")
      .notNull()
      .references(() => rawRuns.id),
    grader_id: text("grader_id").notNull(),
    grader_version: text("grader_version").notNull(),
    grader_kind: text("grader_kind").notNull(),
    grader_snapshot_json: text("grader_snapshot_json").notNull(),
    grader_snapshot_sha256: text("grader_snapshot_sha256").notNull(),
    verdict: text("verdict").notNull().$type<StoredGradeVerdict>(),
    score: real("score").notNull(),
    checks_json: text("checks_json").notNull(),
    metadata_json: text("metadata_json"),
    created_at: text("created_at").notNull().$defaultFn(creationTimestamp),
  },
  (table) => ({
    identity: uniqueIndex("uq_grades_identity").on(
      table.raw_run_id,
      table.grader_id,
      table.grader_version,
      table.grader_snapshot_sha256,
    ),
  }),
);

/**
 * Criterion results — one per criterion per run.
 */
export const criterionResults = sqliteTable("criterion_results", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  run_id: integer("run_id").notNull(),
  criterion_id: text("criterion_id").notNull(),
  passed: integer("passed", { mode: "boolean" }).notNull(),
  severity: text("severity").notNull(),
  message: text("message").notNull(),
  details: text("details"),
  method: text("method"),
});

/**
 * Run summaries — aggregate counts per run.
 */
export const runSummaries = sqliteTable("run_summaries", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  run_id: integer("run_id").notNull().unique(),
  total: integer("total").notNull(),
  passed: integer("passed").notNull(),
  warnings: integer("warnings").notNull(),
  errors: integer("errors").notNull(),
  score: real("score"),
});

/**
 * Artifacts — file-based evidence linked to a run.
 * Actual content is on the filesystem; this tracks metadata.
 *
 * `sha256` is the content digest of the file at record time (`sha256:`-prefixed,
 * matching the platform digest convention of `input_hash`). It binds the DB row
 * to the exact bytes it points at — without it the row is a mutable pointer and
 * the tamper-evident layer (git+Rekor) has nothing to anchor to. NULLABLE:
 * rows recorded before the column shipped (and callers without a digest) stay valid.
 */
export const artifacts = sqliteTable("artifacts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  run_id: integer("run_id").notNull(),
  artifact_type: text("artifact_type").notNull(),
  filename: text("filename").notNull(),
  relative_path: text("relative_path").notNull(),
  size_bytes: integer("size_bytes"),
  sha256: text("sha256"),
  created_at: text("created_at").notNull().$defaultFn(creationTimestamp),
});

/**
 * Skill usage events — local intake fact table for the `j-rig ingest-skill` verb
 * (epic intent-eval-lab#206, ISEDC DR-103 D1/D2/D5).
 *
 * Append-only. Every row carries a CASS session-quality verdict (`cass_score` +
 * `cass_passed`): a row that FAILS the gate is PERSISTED (`cass_passed = false`)
 * but EXCLUDED from adoption rollups — the persist-but-exclude discipline that
 * makes load-to-inflate visible (spec Item 5). `source` is the anti-gaming
 * provenance split (`ci` gate-anchored vs `plugin` unverified, DR-103 D5 B5.3).
 * `tenant_id` is OPTIONAL (NULL = the single-tenant/global bucket, never pooled
 * cross-tenant — DR-103 D2 B2.2) and lands in the FIRST CREATE TABLE per B2.1.
 */
export const skillUsageEvents = sqliteTable("skill_usage_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  skill_id: text("skill_id").notNull(),
  session_id: text("session_id").notNull(),
  source: text("source").notNull().$type<"ci" | "plugin">(),
  cass_score: real("cass_score").notNull(),
  cass_passed: integer("cass_passed", { mode: "boolean" }).notNull(),
  tenant_id: text("tenant_id"),
  recorded_at: text("recorded_at").notNull(),
});

/**
 * Skill human reviews — local intake fact table for the `j-rig review` verb.
 *
 * Append-only CURATED-SIGNAL rows: a developer thumb + open-ended NON-COMPARABLE
 * free-text rationale (DR-103 C3 B6.3). `governance_class` is always
 * `"curated-signal"` — explicitly NOT the signed in-toto `human-review/v1`
 * predicate and never a trust root (DR-103 D3 B3.2 / doc 072 R6). `tenant_id`
 * OPTIONAL, NULL = global bucket; lands in the FIRST CREATE TABLE per B2.1.
 */
export const skillHumanReviews = sqliteTable("skill_human_reviews", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  skill_id: text("skill_id").notNull(),
  thumbs_up: integer("thumbs_up", { mode: "boolean" }).notNull(),
  rationale: text("rationale"),
  reviewer: text("reviewer").notNull(),
  governance_class: text("governance_class").notNull().$type<"curated-signal">(),
  tenant_id: text("tenant_id"),
  recorded_at: text("recorded_at").notNull(),
});
