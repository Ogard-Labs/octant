import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const webRoot = join(process.cwd(), "src");

/** The two that write a clock time: the shared writer, and the snooze line's own form of it. */
const WRITERS = new Set(["theme/timestampFormat.ts", "pendingRequests/snoozedUntil.ts"]);

const sources = readdirSync(webRoot, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name) && !entry.name.includes(".test."))
  .map((entry) => join(entry.parentPath, entry.name))
  .map((path) => ({ name: relative(webRoot, path), text: readFileSync(path, "utf8") }));

/**
 * A date left to the browser ignores the 12 or 24-hour setting and adds the
 * seconds nobody asked for. `lib/relativeTime.ts` has the forms the app uses.
 */
describe("clock times", () => {
  it("are written by the shared writer, never by the browser's own form", () => {
    const bare = sources
      .filter(({ name }) => !WRITERS.has(name))
      .flatMap(({ name, text }) =>
        [...text.matchAll(/\.toLocaleTimeString\(|\bDate\([^()]*\)\s*\.toLocaleString\(/g)].map(
          (match) => `${name}: ${match[0]}`,
        ),
      );
    expect(sources.length).toBeGreaterThan(1000);
    expect(bare).toEqual([]);
  });
});
