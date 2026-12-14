import { randomUUID } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** A desktop launch preference only. A missing file preserves existing launches.
 * An unreadable choice must not accidentally start a private listener. */
export function localEnvironment(directory: string, next?: unknown): boolean {
  const path = join(directory, "desktop-local-environment.json");
  if (next === undefined) {
    try {
      return readFileSync(path, "utf8").trim() === "true";
    } catch (error) {
      return error instanceof Error && "code" in error && error.code === "ENOENT";
    }
  }
  if (typeof next !== "boolean") throw new TypeError("Expected a local environment choice.");
  const staged = path + "." + randomUUID() + ".tmp";
  writeFileSync(staged, JSON.stringify(next), { mode: 0o600, flag: "wx" });
  renameSync(staged, path);
  return next;
}
