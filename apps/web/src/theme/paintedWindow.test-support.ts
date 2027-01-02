import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";
import { parseHexColor } from "@octant/theme/color";
import { cleanup, render } from "@testing-library/react";
import { createElement, Fragment } from "react";
import { ShellFrame } from "../shell/ShellFrame";

/**
 * The window as it is painted: the real shell under the real theme provider,
 * with the cascade run over the shipped stylesheets, so a contract reads the
 * colour a surface ends up with and not the text of the rule meant to set it.
 */
export interface WindowState {
  readonly mode: "dark" | "light";
  /** Which part the host's glass is under: none, the sidebar alone, or the window at a level. */
  readonly glass: "off" | "sidebar" | "subtle" | "strong";
  readonly tint?: number;
  readonly sidebar?: "open" | "hidden" | "hidden, with its rail";
  readonly width?: number;
  /** Runs the application ground behind every page. */
  readonly picture?: boolean;
  readonly asks?:
    | "reduced transparency"
    | "the system's reduced transparency"
    | "increased contrast";
  /** Before the provider has a theme to write. */
  readonly unthemed?: boolean;
}

/** One flat colour, and how much of it there is, in percent. */
export interface Coat {
  readonly color: string;
  readonly percent: number;
}

export interface PaintedWindow {
  /** What the rail and the list stand on, and what the stage does. */
  readonly sidebar: Coat;
  readonly page: Coat;
  /** Where the sidebar's ground ends, as the stylesheet works it out. */
  readonly edge: string;
  /** A custom property as the shell reads it, every `var()` in it followed. */
  readonly token: (name: string) => string | undefined;
  /** The same on the document's root, where the provider writes. */
  readonly written: (name: string) => string | undefined;
  /**
   * Every box inside the shell that paints a background, by its class, with
   * what it paints. Read before the next window is painted.
   */
  readonly panes: () => ReadonlyMap<string, string>;
}

/** In the order the app loads them (`styles.css` imports the first three). */
const STYLESHEETS = [
  "styles/octant.css",
  "styles/octant-bridge.css",
  "styles/surface.css",
  "styles/ground.css",
  "styles.css",
  "styles/shell.css",
  "styles/dock.css",
  "styles/components.css",
].map((name) =>
  readFileSync(join(process.cwd(), "src", name), "utf8").replace(/\/\*[\s\S]*?\*\//g, ""),
);

/** Splits on commas that are not inside parentheses. */
function topLevel(value: string): ReadonlyArray<string> {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === "(") depth += 1;
    else if (value[index] === ")") depth -= 1;
    else if (value[index] === "," && depth === 0) {
      parts.push(value.slice(start, index).trim());
      start = index + 1;
    }
  }
  parts.push(value.slice(start).trim());
  return parts;
}

/**
 * Whether a media query holds: the window's width and the system's reduced
 * transparency are what this window has. Anything else (a pointer, motion,
 * forced colours) says nothing about these colours and is left out.
 */
function holds(query: string, width: number, systemReduces: boolean): boolean {
  return topLevel(query).some((one) =>
    one.split(/\band\b/).every((feature) => {
      const [, bound, limit] = /^\s*\((min|max)-width: (\d+)px\)\s*$/.exec(feature) ?? [];
      if (limit !== undefined) {
        return bound === "min" ? width >= Number(limit) : width <= Number(limit);
      }
      const asked = /^\s*\(prefers-reduced-transparency: ([a-z-]+)\)\s*$/.exec(feature)?.[1];
      return asked !== undefined && (asked === "reduce") === systemReduces;
    }),
  );
}

/** The rules in force, with every at-rule opened or dropped. A layer loses to every rule here. */
function rulesInForce(
  css: string,
  width: number,
  systemReduces: boolean,
): ReadonlyArray<readonly [selector: string, body: string]> {
  const rules: Array<readonly [string, string]> = [];
  for (let at = 0; ;) {
    const open = css.indexOf("{", at);
    if (open < 0) return rules;
    let end = open + 1;
    for (let depth = 1; depth > 0 && end < css.length; end += 1) {
      if (css[end] === "{") depth += 1;
      else if (css[end] === "}") depth -= 1;
    }
    // A statement before a rule (an `@import`) ends in a semicolon.
    const prelude = (css.slice(at, open).split(";").at(-1) ?? "").trim();
    const body = css.slice(open + 1, end - 1);
    at = end;
    if (!prelude.startsWith("@")) {
      // One rule per selector, so each one weighs what it weighs itself.
      for (const selector of topLevel(prelude)) rules.push([selector, body]);
    } else if (
      /^@supports (?!not)/.test(prelude) ||
      (prelude.startsWith("@media") && holds(prelude.slice(6), width, systemReduces))
    ) {
      rules.push(...rulesInForce(body, width, systemReduces));
    }
  }
}

interface WornSheet {
  readonly key: string;
  readonly element: HTMLStyleElement;
  /** Which selectors set each custom property. */
  readonly setters: ReadonlyMap<string, ReadonlyArray<string>>;
}

let sheet: WornSheet | undefined;

/** The document wears one window's stylesheet at a time; the next of the same shape reuses it. */
function wearStylesheet(width: number, systemReduces: boolean): void {
  const key = `${width} ${systemReduces}`;
  if (sheet?.key === key && sheet.element.isConnected) return;
  sheet?.element.remove();
  const element = document.createElement("style");
  document.head.append(element);
  const setters = new Map<string, string[]>();
  for (const css of STYLESHEETS) {
    for (const [selector, body] of rulesInForce(css, width, systemReduces)) {
      element.sheet?.insertRule(`${selector} {${body}}`, element.sheet.cssRules.length);
      // A pseudo-element's own properties are not its element's.
      if (selector.includes("::")) continue;
      for (const [, name = ""] of body.matchAll(/(--[\w-]+)\s*:/g)) {
        const known = setters.get(name);
        if (known === undefined) setters.set(name, [selector]);
        else known.push(selector);
      }
    }
  }
  sheet = { key, element, setters };
}

function declares(element: Element, name: string): boolean {
  return (
    (element instanceof HTMLElement && element.style.getPropertyValue(name) !== "") ||
    (sheet?.setters.get(name) ?? []).some((selector) => element.matches(selector))
  );
}

/**
 * A custom property as the browser reads it on `element`: worked out on the
 * element that declares it, and unset where a rule clears it.
 */
function token(element: Element, name: string): string | undefined {
  const parent = element.parentElement;
  if (parent !== null && !declares(element, name)) return token(parent, name);
  const declared = getComputedStyle(element).getPropertyValue(name).trim();
  return declared === "" ? undefined : followed(element, declared);
}

/** `value` with every `var()` in it replaced by what it stands for on `element`. */
function followed(element: Element, value: string): string {
  const start = value.indexOf("var(");
  if (start < 0) return value.trim().replace(/\s+/g, " ");
  let end = start + "var(".length;
  for (let depth = 1; depth > 0 && end < value.length; end += 1) {
    if (value[end] === "(") depth += 1;
    else if (value[end] === ")") depth -= 1;
  }
  const [name = "", ...fallback] = topLevel(value.slice(start + "var(".length, end - 1));
  const read = token(element, name) ?? (fallback.length > 0 ? fallback.join(", ") : undefined);
  if (read === undefined) throw new Error(`${name} is unset and has no fallback in "${value}"`);
  return followed(element, value.slice(0, start) + read + value.slice(end));
}

/** Reads a hex colour, two of them mixed, or a share of one over nothing. */
export function coat(value: string): Coat {
  if (/^#[0-9a-f]{6}$/i.test(value)) return { color: value.toLowerCase(), percent: 100 };
  const share =
    /^color-mix\(\s*in srgb\s*,\s*(#[0-9a-f]{6})\s+([\d.]+)%\s*,\s*transparent\s*\)$/i.exec(value);
  const blend =
    /^color-mix\(\s*in srgb\s*,\s*(#[0-9a-f]{6})\s+([\d.]+)%\s*,\s*(#[0-9a-f]{6})\s*\)$/i.exec(
      value,
    );
  if (blend !== null) {
    const [one, other] = [parseHexColor(blend[1] ?? ""), parseHexColor(blend[3] ?? "")];
    const share = Number(blend[2]) / 100;
    const channel = (key: "r" | "g" | "b") =>
      Math.round(one[key] * share + other[key] * (1 - share))
        .toString(16)
        .padStart(2, "0");
    return { color: `#${channel("r")}${channel("g")}${channel("b")}`, percent: 100 };
  }
  if (share === null) throw new Error(`Not a colour or a share of one: "${value}"`);
  return { color: (share[1] ?? "").toLowerCase(), percent: Number(share[2]) };
}

const box = (className: string, ...children: ReadonlyArray<ReturnType<typeof createElement>>) =>
  createElement("div", { className, key: className }, ...children);

export function paintWindow(state: WindowState): PaintedWindow {
  cleanup();
  const { mode, glass, tint, sidebar = "open", width = 1440, asks } = state;
  const root = document.documentElement;
  wearStylesheet(width, asks === "the system's reduced transparency");
  root.dataset.octantHostVibrancy = glass === "off" ? "off" : "active";
  if (asks === "increased contrast") root.dataset.octantIncreasedContrast = "true";
  else delete root.dataset.octantIncreasedContrast;
  const hidden = sidebar !== "open";
  const { container } = render(
    createElement(ShellFrame, {
      chrome: box("window-chrome"),
      contextSidebarWidth: 360,
      material: glass === "off" ? "opaque" : "translucent",
      workspaceMaterial: glass === "sidebar" ? "opaque" : "system",
      navigatorPanel: box("navigator-side-panel"),
      onCommitSidebarWidth: () => undefined,
      onPreviewSidebarWidth: () => undefined,
      sidebar: createElement(
        Fragment,
        null,
        box("sidebar-rail"),
        ...(hidden ? [] : [box("sidebar")]),
      ),
      sidebarCollapsed: hidden,
      sidebarRail: sidebar === "hidden, with its rail",
      sidebarResizable: false,
      sidebarVibrancyMode: glass === "off" ? "off" : glass === "strong" ? "strong" : "subtle",
      sidebarWidth: 240,
      wideContextOpen: false,
      workspace: createElement(
        Fragment,
        null,
        box(
          "primary-workspace-layer",
          box("workspace", box("workspace-pane", box("conversation-workspace"), box("surface"))),
        ),
        box("right-utility-dock", box("right-utility-dock__surface", box("dock-tile"))),
        box("bottom-utility-panel"),
      ),
      ...(state.picture === true ? { backdrop: box("app-backdrop") } : {}),
      ...(state.unthemed === true
        ? {}
        : {
            theme: {
              ...DEFAULT_THEME_SETTINGS,
              mode,
              reducedTransparency: asks === "reduced transparency",
              increasedContrast: asks === "increased contrast",
              ...(tint === undefined ? {} : { glassTint: tint }),
            },
          }),
    }),
  );
  const shell = container.querySelector(".shell");
  if (shell === null) throw new Error("The window drew no shell.");
  // The one place a ground is painted: two flat colours that meet at the edge.
  const painted = getComputedStyle(shell).background.replace(/\s+/g, " ");
  const grounds =
    /^linear-gradient\( ?to right, (.+) var\((--[\w-]+), 0px\), (.+) 0 ?\)$/.exec(painted) ?? [];
  const [, before, edge, after] = grounds;
  if (before === undefined || edge === undefined || after === undefined) {
    throw new Error(`The window is not painted as two grounds: "${painted}"`);
  }
  const panes = () => {
    const found = new Map<string, string>();
    for (const pane of shell.querySelectorAll("[class]")) {
      const style = getComputedStyle(pane);
      const own = [style.background, style.backgroundColor].find(
        (value) => value !== "" && value !== "none" && value !== "rgba(0, 0, 0, 0)",
      );
      if (own !== undefined) found.set(`.${pane.classList.item(0) ?? ""}`, followed(pane, own));
    }
    return found;
  };
  return {
    sidebar: coat(followed(shell, before)),
    page: coat(followed(shell, after)),
    edge: token(shell, edge) ?? "0px",
    token: (name) => token(shell, name),
    written: (name) => token(root, name),
    panes,
  };
}

/** Leaves the document as it was found. */
export function clearPaintedWindow(): void {
  cleanup();
  sheet?.element.remove();
  sheet = undefined;
  delete document.documentElement.dataset.octantHostVibrancy;
  delete document.documentElement.dataset.octantIncreasedContrast;
}
