import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      parserOptions: {
        projectService: {
          allowDefaultProject: [
            "eslint.config.mjs",
            "ci/node20-vitest/vitest.config.mjs",
            // Plain-JS CI driver — standalone, outside any tsconfig project.
            "eval-roster/*.mjs",
            "examples/generic-run/*.mjs",
            // Self-check of the pull-request escape-scan (node:test, no build).
            "scripts/test-escape-scan-change.mjs",
            "packages/cli/src/execution/__fixtures__/mcp-server.mjs",
            "packages/cli/src/providers/__fixtures__/claude-code/fake-claude.mjs",
          ],
        },
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    // Plain-JS Node script (no build step) — give it the Node globals the
    // typed packages get from @types/node.
    files: [
      "eval-roster/*.mjs",
      "examples/generic-run/*.mjs",
      "packages/cli/src/execution/__fixtures__/mcp-server.mjs",
      "packages/cli/src/providers/__fixtures__/claude-code/fake-claude.mjs",
    ],
    languageOptions: {
      globals: { process: "readonly", console: "readonly" },
    },
  },
  {
    ignores: [
      "dist/",
      "packages/*/dist/",
      "coverage/",
      "node_modules/",
      "000-docs/",
      "eval-packs/",
      ".audit-harness/",
      ".ci-crap-provider/",
      ".ci-skill-gates-provider/",
    ],
  },
);
