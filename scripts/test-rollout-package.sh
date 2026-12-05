#!/usr/bin/env bash
# Exercise the published surface with only its declared runtime dependency.
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
package="$root/packages/rollout-gate"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/archives" "$work/client"
export npm_config_offline=true
export npm_config_cache="$work/npm-cache"
export npm_config_update_notifier=false

(cd "$package" && pnpm pack --pack-destination "$work/archives" >/dev/null)
# Pack exactly the Zod version resolved by the frozen workspace install. An
# empty npm cache plus --offline prevents registry or workspace fallback.
npm pack --offline --ignore-scripts --silent --pack-destination "$work/archives" \
  "$(realpath "$package/node_modules/zod")" >/dev/null

cd "$work/client"
printf '%s\n' '{"name":"rollout-package-consumer","private":true,"type":"module"}' > package.json
npm install --offline --ignore-scripts --no-audit --no-fund --no-package-lock \
  "$work"/archives/intentsolutions-rollout-gate-*.tgz "$work"/archives/zod-*.tgz

cat > consumer.ts <<'TS'
import {
  decide, decideAuthenticated, parsePolicy, type GateResult, type RolloutPolicy,
} from "@intentsolutions/rollout-gate";

const legacy: RolloutPolicy = {
  required_gates: [], forbid_decisions: ["fail", "error"], advisory_blocks: false,
  allow_unknown_gates: true, forbid_providers: ["stub"], require_ground_truth: true,
};
const scoped: RolloutPolicy = { ...legacy, descriptive_metadata_gates: ["audit:ci:inventory"] };
const gateDecision: GateResult = "pass";
if (gateDecision !== "pass" || parsePolicy(legacy).descriptive_metadata_gates.length !== 0)
  throw Error("legacy policy defaults changed");
const raw = decide([], scoped);
const authenticated = decideAuthenticated([], scoped);
if (raw.decision !== "block" || authenticated.decision !== "block" || raw.reasons[0] === authenticated.reasons[0])
  throw Error("raw and authenticated entrypoint guards did not execute");
TS

"$root/node_modules/.bin/tsc" --strict --skipLibCheck false --target ES2022 \
  --module NodeNext --moduleResolution NodeNext consumer.ts
node consumer.js
