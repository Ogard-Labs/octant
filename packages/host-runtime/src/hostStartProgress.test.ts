import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createHostStartProgressWriter, readHostStartProgressToken } from "./hostStartProgress";

const directories: Array<string> = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "octant-start-progress-"));
  directories.push(directory);
  return directory;
}

describe("host start progress", () => {
  it("writes at most twice a second within a phase and at once when the phase changes", () => {
    const directory = temporaryDirectory();
    let now = 1_000;
    const writer = createHostStartProgressWriter(directory, { now: () => now });

    writer.report("verifying", 1, 100);
    const first = readHostStartProgressToken(directory);
    now += 100;
    writer.report("verifying", 2, 100);
    expect(readHostStartProgressToken(directory)).toBe(first);
    now += 500;
    writer.report("verifying", 3, 100);
    expect(readHostStartProgressToken(directory)).not.toBe(first);
    const second = readHostStartProgressToken(directory);
    writer.report("catching-up", 0, 5);
    expect(readHostStartProgressToken(directory)).not.toBe(second);
  });

  it("leaves no record once the start is over", () => {
    const directory = temporaryDirectory();
    const writer = createHostStartProgressWriter(directory);

    writer.report("migrating", 0, 0);
    writer.clear();

    expect(readHostStartProgressToken(directory)).toBeUndefined();
  });
});
