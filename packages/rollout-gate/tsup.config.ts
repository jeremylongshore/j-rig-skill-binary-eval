import { fileURLToPath } from "node:url";
import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  dts: { resolve: ["@j-rig/core"] },
  clean: true,
  // Bundle the PRIVATE workspace dep into the published artifact —
  // consumers cannot install @j-rig/core from npm. zod stays external.
  // The workspace barrel also initializes telemetry. Bundle only its existing
  // evidence exports so a plain Node ESM consumer needs no tracing runtime.
  esbuildOptions(options) {
    options.alias = {
      "@j-rig/core": fileURLToPath(new URL("../core/src/evidence/index.ts", import.meta.url)),
    };
  },
  noExternal: ["@j-rig/core"],
  external: ["zod"],
});
