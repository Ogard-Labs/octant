import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const webRoot = join(process.cwd(), "src");

describe("the pill corner", () => {
  it("is written once, in the token, and never as a number of its own", () => {
    const literal = /\b9999?9px\b/g;
    const written = readdirSync(webRoot, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".css"))
      .flatMap((file) => {
        const css = readFileSync(join(webRoot, file), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
        return [...css.matchAll(literal)].map(() => file);
      });
    expect(written).toEqual(["styles/octant.css"]);
  });
});
