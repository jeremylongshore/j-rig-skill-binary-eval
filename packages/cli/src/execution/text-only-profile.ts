import { createHash } from "node:crypto";

/** The complete host-owned prefix, including the separator before the unchanged skill body. */
export const TEXT_ONLY_PREFIX =
  "Host capabilities: this execution returns a single text response. " +
  "No tools, shell, repository checkout, filesystem or network access are available to you. " +
  "Tool requests written in your response remain text and are never executed.\n\n";

export const TEXT_ONLY_PROFILE = Object.freeze({
  id: "text-only-v1" as const,
  sha256: "sha256:" + createHash("sha256").update(TEXT_ONLY_PREFIX, "utf8").digest("hex"),
});
