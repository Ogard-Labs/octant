import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const styles = readFileSync(resolve(process.cwd(), "src/styles/settings.css"), "utf8");

function rule(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`, "s").exec(styles);
  if (match === null) throw new Error(`no rule for ${selector}`);
  return match[1] ?? "";
}

describe("a settings section", () => {
  it("never clips, because its rows hold menus that open past its edge", () => {
    const flat = styles.replace(/\s+/g, " ");
    expect(rule(".settings-card-section")).toMatch(/overflow:\s*visible/);
    const groups = [
      ...flat.matchAll(
        /> :is\(\.setgroup, \.settings-fact-list, \.settings-panel__body\) \{([^}]*)\}/g,
      ),
    ].map((match) => match[1] ?? "");
    expect(groups.length).toBeGreaterThan(0);
    for (const group of groups)
      expect(group).not.toMatch(/overflow:\s*(?:hidden|clip|auto|scroll)/);
  });

  it("takes a row's height and its room from the Density the person chose", () => {
    const flat = styles.replace(/\s+/g, " ");
    expect(flat).toMatch(
      /\.setgroup > \.setgroup-note \+ \.setrow \{ min-height: var\(--oct-settings-section-row-h[,)][^}]*padding: var\(--oct-settings-row-pad[,)]/,
    );
    for (const sheet of [
      "src/styles/settings.css",
      "src/styles/settings-specialty.css",
      "src/styles/provider-settings.css",
      "src/settings/system-settings.css",
      "src/settings/settings-skeleton.css",
      "src/remote/deviceRows.css",
    ]) {
      const css = readFileSync(resolve(process.cwd(), sheet), "utf8");
      expect(css, sheet).toMatch(/var\(--oct-settings-section-row-h[,)]/);
    }
    expect(flat).toMatch(
      /\.settings-navigation \.setnav-item \{[^}]*min-height: var\(--oct-nav-row-h\)/,
    );
  });
});
