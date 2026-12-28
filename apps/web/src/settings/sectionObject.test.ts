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
  it("leaves the label on the page rather than boxing the whole section", () => {
    const body = rule(".settings-card-section");
    expect(body).toMatch(/border:\s*0/);
    expect(body).toMatch(/background:\s*transparent/);
  });

  it("leaves the base row group unboxed for first run, which shares it outside Settings", () => {
    // Settings and the first-run wizard draw the card under their own roots;
    // the unscoped rule stays unboxed everywhere else.
    const body = rule(".settings-card-section--open > .setgroup");
    expect(body).toMatch(/padding:\s*0/);
    expect(body).toMatch(/border:\s*0/);
    expect(body).toMatch(/background:\s*transparent/);
    expect(styles).not.toMatch(/border-inline:\s*1px solid/);
  });

  it("stands a section's rows on the page: one hairline under the heading, no fill, outline or corner", () => {
    const flat = styles.replace(/\s+/g, " ");
    const group =
      /\} \.settings-view \.settings-card-section--open > :is\(\.setgroup, \.settings-fact-list, \.settings-panel__body\) \{([^}]*)\}/.exec(
        flat,
      )?.[1] ?? "";
    expect(group).toMatch(/background:\s*none/);
    expect(group).toMatch(/border:\s*0;/);
    expect(group).toMatch(/border-top:\s*1px solid var\(--oct-hairline\)/);
    expect(group).toMatch(/border-radius:\s*0/);
    expect(group).not.toMatch(/box-shadow|outline/);
    // Menus and popovers inside a row have to escape the group, so it never clips.
    expect(group).toMatch(/overflow:\s*visible/);
    // Its rows' text stands on the heading's own left edge, and what a pointer
    // washes runs a little past it instead.
    const view = rule(".settings-view");
    expect(view).toMatch(/--oct-settings-row-inset:\s*0px/);
    expect(view).toMatch(/--oct-settings-row-bleed:\s*8px/);
  });

  it("draws a box only for a boxed section and first run: the card radius, the card fill, and one hairline outline", () => {
    const flat = styles.replace(/\s+/g, " ");
    const card =
      /:is\(\.settings-view \[data-boxed="true"\], \.first-run \.settings-card-section--open\) > :is\(\.setgroup, \.settings-fact-list, \.settings-panel__body\) \{([^}]*)\}/.exec(
        flat,
      )?.[1] ?? "";
    expect(card).toMatch(/background:\s*var\(--oct-settings-card-fill\)/);
    // The edge is one hairline outline, drawn inside the box so it takes no
    // room, where a border put every row's 16px inset at 17px from the edge.
    expect(card).toMatch(/border:\s*0;/);
    expect(card).toMatch(/outline:\s*1px solid var\(--oct-hairline\)/);
    expect(card).toMatch(/outline-offset:\s*-1px/);
    expect(card).toMatch(/border-radius:\s*var\(--oct-radius-md\)/);
    expect(card).not.toMatch(/box-shadow/);
    // Menus and popovers inside a row have to escape the card, so it never clips.
    expect(card).toMatch(/overflow:\s*visible/);
    expect(card).not.toMatch(/overflow:\s*hidden/);
    expect(flat).toMatch(
      /--oct-settings-card-fill: color-mix\(in srgb, var\(--oct-wash-ink\) 2%, transparent\)/,
    );
  });

  it("rounds the first and last row to the card instead of clipping them", () => {
    const flat = styles.replace(/\s+/g, " ");
    expect(flat).toMatch(/> :first-child \{ border-start-start-radius: inherit;/);
    // A card that ends a section keeps the corner of its own.
    expect(flat).toMatch(/> :last-child:not\(\.octant-card\) \{ border-end-start-radius: inherit;/);
  });

  it("divides rows with a hairline on their text edge, 16px in only inside a box", () => {
    const flat = styles.replace(/\s+/g, " ");
    expect(rule('.settings-view .settings-card-section--open[data-boxed="true"]')).toMatch(
      /--oct-settings-row-inset:\s*16px/,
    );
    expect(flat).toMatch(/\.first-run \{[^}]*--oct-settings-row-inset: 16px/);
    expect(flat).toMatch(
      /> :is\(\.setgroup, \.settings-fact-list\) > \* \+ \* \{ background-image: linear-gradient\(var\(--oct-hairline\), var\(--oct-hairline\)\);[^}]*background-size: calc\(100% - 2 \* var\(--oct-settings-row-inset\)\) 1px;/,
    );
  });

  // Each row rule stated its own 52px and 12px, so Compact and Spacious moved
  // the lists beside Settings and nothing in it.
  it("takes a row's height and its room from Density, 52px and 12px at Comfortable", () => {
    const flat = styles.replace(/\s+/g, " ");
    expect(flat).toMatch(
      /\.setgroup > \.setgroup-note \+ \.setrow \{ min-height: var\(--oct-settings-section-row-h, 52px\); padding: var\(--oct-settings-row-pad, var\(--oct-space-3\)\) var\(--oct-settings-row-inset\);/,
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
      expect(css, sheet).toContain("var(--oct-settings-section-row-h, 52px)");
      expect(css, sheet).not.toMatch(/height:\s*52px/);
    }
    // A fold's head and an empty line stay a step under the rows beside them,
    // and the page list takes the navigation row every other list takes.
    const step = "min-height: calc(var(--oct-settings-section-row-h, 52px) - var(--oct-space-2));";
    expect(flat).toContain(`.setfold > .setfold__head { ${step}`);
    expect(flat).toContain(
      `.settings-view .settings-card-section--open > .setgroup > .setempty { ${step}`,
    );
    expect(flat).toContain(
      ".settings-navigation .setnav-item { min-height: var(--oct-nav-row-h); justify-content: flex-start; }",
    );
  });

  it("keeps its overflow visible, because its rows hold menus that escape it", () => {
    expect(rule(".settings-card-section")).toMatch(/overflow:\s*visible/);
  });

  it("leaves the group inside it unboxed, so the edges do not double up", () => {
    const body = rule(".setgroup");
    expect(body).toMatch(/border:\s*0/);
    expect(body).toMatch(/background:\s*transparent/);
  });
});
