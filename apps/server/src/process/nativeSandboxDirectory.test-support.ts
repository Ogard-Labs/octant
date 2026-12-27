import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * A new folder for a test that starts the real sandbox launcher.
 *
 * On a Mac the launcher is a launchd job of its own, so macOS asks the person
 * about it, and holds it until they answer, when it opens a file on an external
 * drive. A temporary folder can be on one, and no test may wait on that
 * question, so these stay on the startup disk.
 */
export function nativeSandboxTestDirectory(prefix: string): string {
  const parent = process.platform === "darwin" ? "/private/tmp" : tmpdir();
  return realpathSync(mkdtempSync(join(parent, prefix)));
}
