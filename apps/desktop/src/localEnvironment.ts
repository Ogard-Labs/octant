import type { AppUpdateState } from "@octant/contracts/app-updates";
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
  writeChoice(path, next);
  return next;
}

function writeChoice(path: string, value: unknown) {
  const staged = path + "." + randomUUID() + ".tmp";
  writeFileSync(staged, JSON.stringify(value), { mode: 0o600, flag: "wx" });
  renameSync(staged, path);
}

/** The client cannot consult the host journal while the local environment is off. */
export function pairedUpdatePreferences(
  directory: string,
  next?: Pick<AppUpdateState, "ring" | "automaticChecks">,
) {
  const path = join(directory, "desktop-paired-updates.json");
  if (next) {
    writeChoice(path, { ring: next.ring, automaticChecks: next.automaticChecks });
    return;
  }
  try {
    const saved: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (
      saved &&
      typeof saved === "object" &&
      "ring" in saved &&
      (saved.ring === "stable" || saved.ring === "candidate") &&
      "automaticChecks" in saved &&
      typeof saved.automaticChecks === "boolean"
    ) {
      return { ring: saved.ring, automaticChecks: saved.automaticChecks } as const;
    }
  } catch {
    // No saved opt-in means no automatic request.
  }
  return undefined;
}
