import {
  CanvasVersion,
  canvasBrandScheme,
  decodeCanvasVersion,
  CANVAS_MAX_DESIGN_FONTS,
  type CanvasBlock,
  type CanvasDefinition,
  type CanvasDesignFont,
  type CanvasDesignSystem,
} from "@octant/contracts/canvas";
import { CANVAS_SCHEMA_VERSION } from "@octant/contracts/canvas";
import {
  decodeCanvasDesignSystemApplyCommand,
  type CanvasDesignSystemApplyCommand,
} from "@octant/contracts/canvas-board";
import type { UtcTimestamp } from "@octant/contracts";
import { CHART_SCALE_ROLE_IDS, getDefaultToken } from "@octant/theme";
import { REQUEST_INKS } from "@octant/theme/side-panels";
import {
  DESIGN_FRAME_THEME_TOKENS,
  designBrandRoleValues,
  designBrandTokenRefusal,
  designDeclaredFamilies,
  designFrameTokenValueIsSafe,
  type DesignFrameThemeValues,
} from "./canvasDesignFrameKit";
import { validateCanvasDefinition } from "./canvasPolicy";
import type { CanvasDiagramLayoutRevisionAdmitResult } from "./canvasBoardPolicy";

/** How many categorical series colours typed blocks cycle through. */
export const CANVAS_SERIES_COUNT = 6;

/**
 * The colour a typed block's series takes from a design system, or undefined
 * where the design system names none and the reader's theme keeps its own.
 * A design system names its chart palette `color-chart-1` to `color-chart-6`
 * (`chart-1:` under `colors:` in DESIGN.md); without one, its primary colour
 * leads and its secondary follows. Status tones (success, warning, danger)
 * and text stay the theme's, because they are tuned for contrast on the
 * reader's light or dark scheme and a brand's are usually tuned for one. A
 * look is drawn whole on its own scheme, so it gives every series a colour.
 */
export function canvasDesignSystemSeries(
  brand: Readonly<Record<string, string>>,
): ReadonlyArray<string | undefined> {
  // A look draws all six: the chart colours it names, and its scheme's own
  // for any it leaves out, exactly as `canvasLookProperties` writes them for
  // the window, so an export draws the series the window does.
  if (canvasBrandScheme(brand) !== undefined) {
    const roles = designBrandRoleValues(brand);
    // A base series may name another role (`var(--oct-accent)`), which a page
    // resolves; a picture drawn apart from the page gets the role's value.
    const resolved = (value: string | undefined): string | undefined => {
      const named = value === undefined ? undefined : /^var\((--[a-z0-9-]+)\)$/.exec(value)?.[1];
      return named === undefined ? value : roles.get(named);
    };
    return Array.from({ length: CANVAS_SERIES_COUNT }, (_, index) =>
      resolved(roles.get(`--oct-series-${String(index + 1)}`)),
    );
  }
  const safe = (name: string): string | undefined => {
    const value = brand[name];
    return value === undefined || designBrandTokenRefusal(name, value) !== undefined
      ? undefined
      : value.trim();
  };
  return Array.from({ length: CANVAS_SERIES_COUNT }, (_, index) => {
    const chart = safe(`color-chart-${String(index + 1)}`);
    if (chart !== undefined) return chart;
    if (index === 0) return safe("color-primary");
    if (index === 1) return safe("color-secondary");
    return undefined;
  });
}

/**
 * The custom properties a Canvas sets on its typed blocks so they draw with
 * its design system. A look (a brand that names its scheme) sets every role:
 * see `canvasLookProperties`. Any other design system sets each series colour
 * it names, and its primary colour as the accent callout edges, diagram
 * strokes, and highlighted marks take. Every value passes the brand rule
 * again, wherever it came from, so nothing written can end a declaration.
 */
export function canvasDesignSystemProperties(
  designSystem: Pick<CanvasDesignSystem, "brand" | "fonts"> | undefined,
): ReadonlyArray<readonly [name: string, value: string]> {
  if (designSystem === undefined) return [];
  if (canvasBrandScheme(designSystem.brand) !== undefined) {
    return canvasLookProperties(designSystem.brand, designDeclaredFamilies(designSystem.fonts));
  }
  const properties: Array<readonly [string, string]> = [];
  canvasDesignSystemSeries(designSystem.brand).forEach((value, index) => {
    if (value !== undefined) properties.push([`--oct-series-${String(index + 1)}`, value]);
  });
  const primary = designSystem.brand["color-primary"];
  if (primary !== undefined && designBrandTokenRefusal("color-primary", primary) === undefined) {
    properties.push(["--oct-accent", primary.trim()]);
  }
  return properties;
}

/**
 * The properties a Canvas wearing a look sets on its document, so every typed
 * block draws in the look rather than the workspace theme: its scheme, the
 * `--oct-*` roles the blocks read, and the app and control roles a few of
 * them read directly. The app derives its fills, hairlines, and chart chrome from its
 * own ink where they are declared, so a look restates each of them from its
 * own colours; inheriting them would keep the workspace's.
 */
export function canvasLookProperties(
  brand: Readonly<Record<string, string>>,
  /** The families the look declares faces for, which its stacks may name. */
  declared?: ReadonlySet<string>,
): ReadonlyArray<readonly [name: string, value: string]> {
  const scheme = canvasBrandScheme(brand);
  if (scheme === undefined) return [];
  const roles = designBrandRoleValues(brand, declared);
  const role = (name: string): string => roles.get(name) ?? "";
  const bg = role("--oct-bg");
  const surface = role("--oct-surface");
  const control = role("--oct-surface-warm");
  const strong = role("--oct-fg-strong");
  const text = role("--oct-fg");
  const muted = role("--oct-muted");
  const meta = role("--oct-meta");
  const border = role("--oct-border");
  const accent = role("--oct-accent");
  const accentText = role("--oct-accent-fg");
  const onAccent = role("--oct-accent-on");
  const success = role("--oct-success-fg");
  const warning = role("--oct-warn-fg");
  const danger = role("--oct-danger-fg");
  const ink = (percent: number) =>
    `color-mix(in oklab, ${strong} ${String(percent)}%, transparent)`;
  const tint = (color: string, percent: number) =>
    `color-mix(in oklab, ${color} ${String(percent)}%, transparent)`;
  const deepened = (percent: number) =>
    scheme === "light"
      ? `color-mix(in oklab, ${accent}, black ${String(percent)}%)`
      : `color-mix(in oklab, ${accent}, white ${String(percent + 2)}%)`;
  const properties: Array<readonly [string, string]> = [
    ["color-scheme", scheme],
    // The app roles the Canvas stylesheets read by name.
    ["--octant-workspace", bg],
    ["--octant-card", surface],
    ["--octant-floating", surface],
    ["--octant-control", control],
    ["--octant-control-hover", ink(11)],
    ["--octant-control-pressed", ink(15)],
    ["--octant-well", scheme === "light" ? tint(control, 65) : "rgb(0 0 0 / 34%)"],
    ["--octant-divider-strong", `color-mix(in oklab, ${strong} 55%, ${bg})`],
    ["--octant-text-strong", strong],
    ["--octant-text-primary", text],
    ["--octant-text-secondary", muted],
    ["--octant-text-muted", meta],
    ["--octant-border", border],
    ["--octant-border-strong", border],
    ["--octant-accent", accent],
    ["--octant-accent-text", accentText],
    ["--octant-accent-foreground", onAccent],
    ["--octant-success-text", success],
    ["--octant-success-surface", tint(success, 14)],
    ["--octant-warning-text", warning],
    ["--octant-warning-surface", tint(warning, 14)],
    ["--octant-danger-text", danger],
    // The names the app's shared controls read (a table's filter and
    // grouping), which the app also resolves at the root.
    ["--background", bg],
    ["--foreground", text],
    ["--card", surface],
    ["--card-foreground", text],
    ["--primary", accent],
    ["--primary-foreground", onAccent],
    ["--secondary", control],
    ["--secondary-foreground", text],
    ["--muted", control],
    ["--muted-foreground", meta],
    ["--accent", ink(11)],
    ["--accent-foreground", text],
    ["--destructive", danger],
    ["--border", border],
    ["--input", border],
    ["--ring", `color-mix(in srgb, ${text} 62%, transparent)`],
    // The roles typed blocks draw with.
    ["--oct-bg", bg],
    ["--oct-surface", surface],
    ["--oct-surface-warm", control],
    ["--oct-fg-strong", strong],
    ["--oct-fg", text],
    ["--oct-fg-2", muted],
    ["--oct-muted", muted],
    ["--oct-meta", meta],
    ["--oct-fg-faint", role("--oct-fg-faint")],
    ["--oct-fg-soft", ink(7)],
    ["--oct-border", border],
    ["--oct-field-hint", meta],
    ["--oct-border-soft", `color-mix(in oklab, ${border} 55%, ${bg})`],
    ["--oct-selection", tint(accent, 24)],
    ["--oct-focus-edge", `color-mix(in srgb, ${text} 62%, transparent)`],
    // The ink the stylesheets mix their own faint lines and fills from: a
    // chart's gridlines, a card's edge, a bar's track.
    ["--oct-wash-ink", strong],
    ["--oct-held-mark", `oklch(from ${warning} max(l, 0.6) calc(c * 1.25) h)`],
    ["--oct-fill-1", ink(14)],
    ["--oct-fill-2", ink(8)],
    ["--oct-fill-3", ink(6)],
    ["--oct-fill-4", ink(4)],
    ["--oct-tray", ink(scheme === "light" ? 8 : 6)],
    ["--oct-tray-thumb", scheme === "light" ? bg : ink(14)],
    ["--oct-tray-thumb-shadow", scheme === "light" ? `0 1px 2px ${ink(16)}` : "none"],
    ["--oct-wash-hover", ink(4.5)],
    ["--oct-wash-selected", ink(9.5)],
    ["--oct-wash-pressed", ink(12.5)],
    ["--oct-hairline", ink(8)],
    ["--oct-hairline-strong", ink(13)],
    ["--oct-chart-grid", `color-mix(in oklab, ${border} 70%, ${bg})`],
    ["--oct-chart-axis", border],
    // A link keeps the app's blue, in the one its own scheme reads: a side panel
    // over a picture has a blue for the window's.
    ["--oct-link", REQUEST_INKS[scheme].link],
    ["--oct-accent", accent],
    ["--oct-accent-fg", accentText],
    ["--oct-accent-on", onAccent],
    ["--oct-accent-hover", deepened(10)],
    ["--oct-accent-active", deepened(18)],
    ["--oct-accent-soft", tint(accentText, 14)],
    ["--oct-accent-tint", tint(accent, 13)],
    ["--oct-success", success],
    ["--oct-success-fg", success],
    ["--oct-success-soft", tint(success, 14)],
    ["--oct-warn", warning],
    ["--oct-warn-fg", warning],
    ["--oct-warn-soft", tint(warning, 14)],
    ["--oct-danger", danger],
    ["--oct-danger-fg", danger],
    ["--oct-danger-soft", tint(danger, 20)],
    ...Array.from({ length: CANVAS_SERIES_COUNT }, (_, index) => {
      const name = `--oct-series-${String(index + 1)}`;
      return [name, role(name)] as const;
    }),
    // A look names no scale for ordered data, so a sheet's bars, a heat
    // column and a heatmap take the app's own for the look's scheme.
    ...CHART_SCALE_ROLE_IDS.map((id) => [`--octant-${id}`, getDefaultToken(id, scheme)] as const),
    ["--oct-font-body", role("--oct-font-body")],
    ["--oct-font-mono", role("--oct-font-mono")],
    ["--oct-radius-sm", role("--oct-radius-sm")],
    ["--oct-radius-md", role("--oct-radius-md")],
  ];
  const heading = roles.get("--oct-font-heading");
  if (heading !== undefined) properties.push(["--oct-font-heading", heading]);
  return properties.filter(([, value]) => value.length > 0);
}

/**
 * The theme a design that follows the workspace is drawn in inside a Canvas
 * wearing a look: the look's scheme and roles in place of the window's, so
 * a themed document or screen in the Canvas matches the blocks around it, in
 * the window and in every export. Undefined when the design system is not a
 * look, and the window's theme applies as before.
 */
export function canvasLookFrameTheme(
  designSystem: Pick<CanvasDesignSystem, "brand" | "fonts"> | undefined,
): DesignFrameThemeValues | undefined {
  const scheme = canvasBrandScheme(designSystem?.brand);
  if (designSystem === undefined || scheme === undefined) return undefined;
  const frameTokens = new Set(DESIGN_FRAME_THEME_TOKENS);
  return {
    scheme,
    tokens: canvasLookProperties(
      designSystem.brand,
      designDeclaredFamilies(designSystem.fonts),
    ).filter(([name, value]) => frameTokens.has(name) && designFrameTokenValueIsSafe(value)),
  };
}

/**
 * The definition with a design system applied: the Canvas follows it (or,
 * with undefined, none), and every design already drawn in a brand is redrawn
 * in the new one, so a swap changes the whole document at once. A design that
 * keeps the workspace theme or its own palette is left as its author made it.
 * Swapping to none leaves brand designs as they are: their brand is theirs.
 */
export function applyCanvasDesignSystem(
  definition: CanvasDefinition,
  designSystem: CanvasDesignSystem | undefined,
): CanvasDefinition {
  const { designSystem: previous, ...rest } = definition;
  if (designSystem === undefined) return rest;
  return {
    ...rest,
    schemaVersion: CANVAS_SCHEMA_VERSION,
    designSystem,
    blocks: definition.blocks.map((block) =>
      canvasDesignWearingLook(block, designSystem, previous),
    ),
  };
}

/**
 * A design drawn in the brand theme, dressed in a design system: it takes the
 * brand, and the faces a look declares join the design's own fonts, so the
 * design names them and every surface that draws it loads them as it loads
 * any declared face. Faces the previous look brought are taken out first, so
 * switching looks does not pile them up. Any other block is returned as is.
 */
export function canvasDesignWearingLook<Block extends CanvasBlock>(
  block: Block,
  designSystem: Pick<CanvasDesignSystem, "brand" | "fonts">,
  previous?: Pick<CanvasDesignSystem, "fonts">,
): Block {
  if (block.kind !== "design" || block.theme !== "brand") return block;
  const brought = designDeclaredFamilies(previous?.fonts);
  const own = (block.fonts ?? []).filter((font) => !brought.has(font.family.trim().toLowerCase()));
  const ownFamilies = designDeclaredFamilies(own);
  const looks = (designSystem.fonts ?? []).filter(
    (font) => !ownFamilies.has(font.family.trim().toLowerCase()),
  );
  const fonts: ReadonlyArray<CanvasDesignFont> = [...own, ...looks].slice(
    0,
    CANVAS_MAX_DESIGN_FONTS,
  );
  const { fonts: _fonts, ...rest } = block;
  return {
    ...rest,
    brand: designSystem.brand,
    ...(fonts.length === 0 ? {} : { fonts }),
  } as Block;
}

/**
 * Admit a person's switch of the Canvas's design system as a new version of
 * the head it targets. The host has already read the chosen file into
 * `designSystem`; this checks the request against the head and revalidates
 * the whole definition, so the switch journals only what a person could have
 * written by hand.
 */
export function admitCanvasDesignSystemApply(
  input: unknown,
  current: CanvasVersion,
  designSystem: CanvasDesignSystem | undefined,
  now: UtcTimestamp,
): CanvasDiagramLayoutRevisionAdmitResult {
  let command: CanvasDesignSystemApplyCommand;
  try {
    command = decodeCanvasDesignSystemApplyCommand(input);
  } catch {
    return reject("malformed-request", "Artifact design system switch is malformed.");
  }
  if (command.actor.kind !== "local-user" && command.actor.kind !== "agent") {
    return reject(
      "unauthorized",
      "Artifact design system switch must be authored by a user or agent.",
    );
  }
  if (command.expectedSequence !== current.sequence) {
    return reject(
      "stale-version",
      "Artifact design system switch targets a stale artifact sequence.",
    );
  }
  if (
    String(command.canvasId) !== String(current.canvasId) ||
    String(command.versionId) === String(current.versionId)
  ) {
    return reject("malformed-request", "Artifact design system switch targets the wrong version.");
  }
  if ((command.designSystem === null) !== (designSystem === undefined)) {
    return reject("malformed-request", "Artifact design system switch was not resolved.");
  }
  if (designSystem === undefined && current.definition.designSystem === undefined) {
    return reject("malformed-request", "This artifact follows no design system already.");
  }
  let definition: CanvasDefinition;
  try {
    definition = validateCanvasDefinition(
      applyCanvasDesignSystem(current.definition, designSystem),
    );
  } catch (error) {
    return reject(
      "malformed-request",
      error instanceof Error ? error.message : "Artifact design system switch failed validation.",
    );
  }
  const next: CanvasVersion = {
    schemaVersion: current.schemaVersion,
    canvasId: current.canvasId,
    versionId: command.versionId,
    sequence: current.sequence + 1,
    definition,
    createdBy: command.actor,
    createdAt: now,
  };
  try {
    decodeCanvasVersion(next);
  } catch {
    return reject(
      "malformed-request",
      "Artifact design system switch produced an invalid version.",
    );
  }
  return { kind: "accepted", next };
}

function reject(
  code: "malformed-request" | "stale-version" | "unauthorized",
  message: string,
): CanvasDiagramLayoutRevisionAdmitResult {
  return { kind: "rejected", code, message };
}
