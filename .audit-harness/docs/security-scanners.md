# Security scanner contracts

`audit-harness scan` distinguishes policy findings from an unmeasured gate.
The profile selects applicable tools; the harness does not choose or download
new scanner rules. `--fail-closed` requires security gates whose applicability is
`required` or whose enforcement is `blocking`. Missing executables, execution
errors, unsupported adapters, invalid reports and incomplete analysis produce `FAIL` with
`metadata.indeterminate: true` in that mode. Optional gates remain advisory.
An explicitly waived gate returns `NOT_APPLICABLE` without running its tool.

| Tool | Measured result | Operational failure |
|---|---|---|
| Gitleaks | JSON array; exit 0 with no findings, reserved exit 10 with findings | Any other exit, malformed rows, or exit/report disagreement |
| Semgrep | JSON `results` and `errors` arrays; exit 0 clean, exit 1 with findings | Other exits, malformed rows, or any reported analysis errors |
| Syft | Syft JSON with artifacts, source, descriptor and schema metadata | Nonzero exit, malformed SBOM, or a required artifact that cannot be preserved |

Findings stay `ADVISORY` by default. `--strict`, profile `blocking` enforcement,
or a required gate under `--fail-closed` makes them `FAIL`. Operational failure
stays distinct: an unavailable scanner is not proof of either clean code or a
vulnerability. Existing OSV severity/exposure rules remain documented in
[dependency scanning](dependency-scanning.md).

The Gitleaks adapter sets `--exit-code 10` because its default exit 1 also
represents errors. It requests a redacted JSON report in a private temporary
directory outside the audited repository and removes that directory after the
attempt. The adapter reads that bounded regular file; stdout is not a report
fallback. This avoids depending on version-specific `--report-path -` support
or creating a literal `-` file in the subject. The evidence command uses
`<private-report>` in place of the temporary path. If the configured temporary
directory lies inside the subject, capture refuses before creating the report.
Semgrep runs with JSON,
`--error`, metrics disabled and version checking disabled. Evidence rows retain
the command, bounded version identifier, exit code and finding count; they never
copy scanner stderr, secrets, matched source lines or rule messages. Reports
larger than 16 MiB are refused. The execution deadline is 300 seconds. A local
tool build without version metadata reports `unknown`; the adapter does not
substitute compiler or SBOM schema versions.

## Bind scanner policy inputs

Gitleaks and Semgrep rows include `metadata.policy_binding`, a
`scanner-policy-binding/v1` manifest. Its source records contain kind codes,
selector hashes and byte hashes; configuration values, environment names/values
and filesystem paths are not copied into the manifest. Hashes are not a confidentiality
guarantee: someone who knows a candidate value can test it by dictionary
confirmation. The hash of the whole
inherited environment is included, so unrelated environment changes can also
change the policy identity. `policy_hash` binds this manifest in addition to the
existing adapter command and enforcement settings. Syft is outside this policy
binding contract.

The adapter observes policy inputs before and after the scan. It invokes the
selected executable by its resolved PATH selection with the captured environment.
Its file bytes are hashed separately (128 MiB maximum); this identifies the
launcher, not an entire interpreter/package installation. Configuration reads
require regular leaves and refuse symlinks, unstable reads, more than 256 source
records, more than 1 MiB per file or more than 4 MiB of configuration bytes.
These are check-based observations, not an atomic filesystem snapshot or a
sandbox against a concurrent writer that restores bytes between observations.

Supported Gitleaks selection follows its existing precedence:
`GITLEAKS_CONFIG`, inline `GITLEAKS_CONFIG_TOML`, target `.gitleaks.toml`, then
binary-embedded defaults. The harness adds no configuration flag. It binds the
effective TOML bytes, cwd-relative `extend.path` dependencies (at most two
extension levels), the selected executable for embedded defaults, and presence
or bytes of root `.gitleaksignore`. Python without `tomllib`, malformed or missing
configuration, alternate extension-key case/dotted grammar, unsupported
extension structure and dependency limits leave the
binding unresolved. This does not validate rules or replace Gitleaks' parser.

Supported Semgrep binding is intentionally narrower: `SEMGREP_RULES` must name
an existing local file or directory of `.yaml`/`.yml` rules, using an
absolute path or explicit `./` or `../` relative path. Bare selectors remain
unresolved even if a same-named local file exists. The subject must have
an explicit root `.semgrepignore`. Rule directory enumeration and ignore
inspection are each capped at 10,000 entries. **Ordinary Git checkouts remain unresolved**, including a subject below an
ancestor Git root. A symlink at the subject directory or in its ancestry also
leaves binding unresolved, including aliases to subdirectories of a Git checkout.
The adapter compares physical and lexical subject paths for this refusal; it
does not change the scanner cwd or claim race-proof directory custody.
Git-related environment overrides and other `SEMGREP_*`
settings beyond the supported rules selector also remain unresolved. Git
targeting, nested ignore files,
`:include` directives, symlinked target directories, implicit ignore defaults,
unspecified rules, remote URLs, registry selectors and `auto` remain unresolved.
The harness does not silently choose local rules or enable remote downloads.
Semgrep selection differs by version: current upstream CLI defaults unspecified
rules to `auto`, which it rejects with metrics disabled. Hashing a presumed
`.semgrep.yml` would not establish what this command ran.

An unresolved or changed binding cannot produce a clean `PASS`: a clean report
becomes an indeterminate advisory, or `FAIL` when the gate is required under
`--fail-closed`. Valid findings retain their existing finding count and severity,
even when binding is unresolved; they do not establish a complete policy scan.
Policy drift is recorded as unresolved and the post-scan manifest hash is retained.
No report text, raw rules or environment values are emitted. Source suppression
comments and historical Git scan contents remain subject inputs, not a claim of
complete source/input identity (`input_hash` for these adapters is unchanged).

Primary selection references: [Gitleaks configuration and extensions](https://github.com/gitleaks/gitleaks#configuration),
[Semgrep CLI selection](https://github.com/semgrep/semgrep/blob/develop/src/osemgrep/cli_scan/Scan_CLI.ml),
and [Semgrep ignore sources](https://docs.semgrep.dev/semgrepignore-v2-reference).
The fake-scanner tests verify harness behavior; they do not certify an installed
Gitleaks or Semgrep version.

## Preserve a Syft SBOM

Create an output directory outside the audited repository, then pass its path:

```bash
mkdir -p /tmp/harness-evidence
audit-harness scan --fail-closed --sbom-output /tmp/harness-evidence/sbom.json .
```

The profile must include the `syft` gate; this flag does not add one. A valid
report is saved atomically, with a `file:` URI and exact-byte `sha256:` digest in
the row. Archive that file with the gate-result JSON in CI. Invalid reports,
symlinked output files, and targets inside the audited repository are refused;
existing artifacts survive a failed scan. Parent directories must already exist.
A required Syft gate needs this output path. In ordinary advisory mode, an
omitted path preserves only the digest and package count in the row.

The synthetic CLI fixtures run with `bash tests/scan/run-scan-tests.sh`, also
included in `npm run check`. They cover clean results, findings, missing tools,
crashes, incomplete/malformed reports, sensitive-output suppression, and SBOM
preservation/refusal.

Contract references: [Gitleaks exit codes](https://github.com/gitleaks/gitleaks#exit-codes),
[Semgrep CLI reference](https://docs.semgrep.dev/cli-reference), and
[Syft output formats](https://oss.anchore.com/docs/guides/sbom/getting-started/).
