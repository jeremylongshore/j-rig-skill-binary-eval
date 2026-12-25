import { InvalidArgumentError, type Command } from "commander";
import chalk from "chalk";
import { needsReevaluation } from "@j-rig/core";
import { getRecentRuns } from "@j-rig/db";
import { openDb } from "../lib/db.js";
import { header } from "../lib/output.js";

/**
 * Register the `drift` command on the given Commander program.
 *
 * Checks whether a skill's last evaluation run is older than `--max-age` days.
 * Exits 0 in all non-error paths; the stale flag is communicated through
 * output text (or the JSON `stale` field) rather than the exit code.
 */
export function registerDriftCommand(program: Command): void {
  program
    .command("drift")
    .description("Check if a skill needs reevaluation")
    .requiredOption("--skill <name>", "Skill name to check")
    .option("--db <path>", "SQLite DB path", "j-rig.db")
    .option("--max-age <days>", "Days before flagging stale", parseMaxAgeDays, 30)
    .option("--json", "Output as JSON")
    .action(async (opts: { skill: string; db: string; maxAge: number; json?: boolean }) => {
      try {
        const database = openDb(opts.db);
        const runs = getRecentRuns(database, { skillName: opts.skill, limit: 2 });

        if (runs.length === 0) {
          if (opts.json) {
            console.log(JSON.stringify({ skill: opts.skill, status: "no_data", stale: true }));
          } else {
            console.log(header(`Drift Check: ${opts.skill}`));
            console.log(chalk.yellow("\n  No evaluation history found."));
            console.log(chalk.dim("  Run: j-rig eval <skill-dir>"));
          }
          process.exit(0);
          return;
        }

        const latest = runs[0].runs;
        // Rows written before creation times were recorded hold unparseable
        // text in created_at. Use the run's own completion or start time for
        // those; if none can be read the age is unknown, and unknown is stale.
        const lastEval = firstReadableTimestamp([
          latest.created_at,
          latest.completed_at,
          latest.started_at,
        ]);
        const stale = lastEval === null ? true : needsReevaluation(lastEval, opts.maxAge);
        const daysAgo =
          lastEval === null
            ? null
            : Math.floor((Date.now() - new Date(lastEval).getTime()) / 86_400_000);

        if (opts.json) {
          console.log(
            JSON.stringify(
              {
                skill: opts.skill,
                lastEval,
                daysAgo,
                stale,
                maxAge: opts.maxAge,
                status: latest.status,
                ...(lastEval === null ? { ageUnknown: true } : {}),
              },
              null,
              2,
            ),
          );
        } else {
          console.log(header(`Drift Check: ${opts.skill}`));
          console.log(
            lastEval === null
              ? "\n  Last Eval: unknown (the last run has no readable timestamp)"
              : `\n  Last Eval: ${lastEval.slice(0, 10)} (${daysAgo} days ago)`,
          );
          console.log(
            `  Status: ${stale ? chalk.red("STALE") : chalk.green("CURRENT")} ` +
              `(threshold: ${opts.maxAge} days)`,
          );
          console.log(`  Last Run: #${latest.id} (${latest.status})`);

          if (stale) {
            console.log(chalk.yellow("\n  Recommendation: Re-run evaluation with `j-rig eval`"));
          }
        }
      } catch (err) {
        console.error(`Error: ${err instanceof Error ? err.message : err}`);
        process.exit(1);
      }
    });
}

/** First value that parses as a date, or null when none does. */
function firstReadableTimestamp(values: readonly (string | null | undefined)[]): string | null {
  for (const value of values) {
    if (typeof value === "string" && !Number.isNaN(new Date(value).getTime())) return value;
  }
  return null;
}

/**
 * Parse `--max-age` as a whole number of days.
 *
 * Commander calls an option parser with (value, previous). Passing `parseInt`
 * directly made the default, 30, the radix: `--max-age 45` meant 125 days, and
 * a non-numeric value became NaN, which no run age ever exceeds.
 */
function parseMaxAgeDays(value: string): number {
  const days = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(days)) {
    throw new InvalidArgumentError("--max-age must be a whole number of days");
  }
  return days;
}
