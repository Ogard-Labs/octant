import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const panels = readFileSync(resolve(import.meta.dirname, "../styles/panels.css"), "utf8");
const app = readFileSync(resolve(import.meta.dirname, "../App.tsx"), "utf8");

function rule(selector: string): string {
  const from = panels.indexOf(`\n${selector} {`);
  expect(from, `${selector} has a rule`).toBeGreaterThanOrEqual(0);
  return panels.slice(from, panels.indexOf("}", from));
}

describe("dock panel layout", () => {
  it("loads after the dock's own rules so it wins their ties", () => {
    expect(app.indexOf('"./styles/panels.css"')).toBeGreaterThan(
      app.indexOf('"./styles/dock.css"'),
    );
  });

  it("lets the hunk selector scroll inside itself rather than draw over the diff", () => {
    const selector = rule(".code-diff-pane > .code-diff-pane__hunk-selection");
    expect(selector).toMatch(/overflow:\s*auto/);
    expect(selector).toMatch(/min-height:\s*0/);
  });
});
