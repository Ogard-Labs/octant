import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const systemStyles = readFileSync(resolve(import.meta.dirname, "../styles/octant.css"), "utf8");

describe("shared elevation", () => {
  it("chooses light or dark inside an elevation's colours, never round a whole shadow", () => {
    // `light-dark()` takes colours alone. Round a shadow it is invalid, and the
    // browser drops the declaration without a word.
    const from = systemStyles.indexOf("--oct-elev-subtle:");
    const to = systemStyles.indexOf("--oct-focus-ring:", from);
    expect(from).toBeGreaterThanOrEqual(0);
    expect(to).toBeGreaterThan(from);

    expect(systemStyles.slice(from, to)).not.toMatch(/light-dark\(\s*\d/);
  });
});
