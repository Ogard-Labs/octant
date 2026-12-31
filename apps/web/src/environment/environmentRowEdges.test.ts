import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const styles = readFileSync(resolve(process.cwd(), "src/styles/environment.css"), "utf8").replace(
  /\/\*[\s\S]*?\*\//g,
  "",
);

function rule(selector: string): string {
  const at = styles.indexOf(`\n${selector} {`);
  if (at < 0) return "";
  return styles.slice(at, styles.indexOf("}", at));
}

describe("the Environment list", () => {
  it("hides an agent's menu only where a pointer hovers, and shows it again on keyboard focus", () => {
    const hover = styles.slice(
      styles.lastIndexOf("@media", styles.indexOf(".environment-subagent-item:hover >")),
      styles.indexOf(".environment-subagents__mark {"),
    );
    expect(hover).toMatch(/^@media \(hover: hover\)/);
    // A menu drawn as nothing takes no press meant for the row.
    expect(hover).toMatch(
      /\.environment-subagent-item__more \{[^}]*opacity: 0;[^}]*pointer-events: none;/,
    );
    expect(hover).toMatch(
      /\.environment-subagent-item__more:has\(:focus-visible[^{]*\{[^}]*opacity: 1;[^}]*pointer-events: auto;/,
    );
    // Focus on the row leaves its state in view; only the menu's own takes its place.
    expect(hover).not.toContain(":focus-within");
    // Without a pointer that hovers, the state and the menu stand side by side.
    expect(rule(".environment-subagent-item__more")).not.toMatch(/position: absolute|opacity/);
  });

  it("gives a long branch name a second line before it is cut", () => {
    const name = rule(".environment-branch .environment-row__title");
    expect(name).toContain("white-space: normal");
    expect(name).toContain("-webkit-line-clamp: 2");
  });

  it("cuts a long name before the value, and stretches no row past the card", () => {
    expect(rule(".environment-row__title")).toContain("text-overflow: ellipsis");
    expect(rule(".environment-row__detail")).toContain("flex: 0 0 auto");
    expect(rule(".environment-list")).toContain("grid-template-columns: minmax(0, 1fr)");
  });
});
