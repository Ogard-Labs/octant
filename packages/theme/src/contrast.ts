import {
  contrastRatio,
  hexToOklch,
  moveWithGround,
  oklchToHex,
  parseHexColor,
  relativeLuminance,
  type RgbChannels,
} from "./color";
import { getDefaultToken } from "./tokens";

export type ContrastLevel = "normal-text" | "large-text" | "ui" | "non-text";

export const MINIMUM_CONTRAST: Readonly<Record<ContrastLevel, number>> = {
  "normal-text": 4.5,
  "large-text": 3,
  ui: 3,
  "non-text": 3,
};

export function meetsContrast(
  foreground: string,
  background: string,
  level: ContrastLevel,
): boolean {
  return contrastRatio(foreground, background) >= MINIMUM_CONTRAST[level];
}

const toHex = (channels: RgbChannels): string =>
  `#${[channels.r, channels.g, channels.b]
    .map((value) =>
      Math.round(Math.min(255, Math.max(0, value)))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;

export function mixHex(base: string, toward: string, amount: number): string {
  const a = parseHexColor(base);
  const b = parseHexColor(toward);
  const t = Math.min(1, Math.max(0, amount));
  return toHex({
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  });
}

/** The opaque fills behind workspace labels, including the fallback when glass is off. */
export function workspaceSurfaces(
  tokens: Readonly<Record<string, string>>,
  mode: "light" | "dark",
  options: {
    readonly presetId?: string | undefined;
    readonly increasedContrast?: boolean;
    readonly overrides?: ReadonlySet<string>;
  } = {},
) {
  const light = mode === "light";
  const workspace = tokens.workspace ?? getDefaultToken("workspace", mode);
  const ink = tokens["text-primary"] ?? getDefaultToken("text-primary", mode);
  const oled = !light && ["ink", "obsidian", "onyx"].includes(options.presetId ?? "");
  let base = workspace;
  if (!options.increasedContrast && !oled && !options.overrides?.has("workspace")) {
    if (workspace === getDefaultToken("workspace", mode)) {
      base = light ? "#fcfcfb" : "#232322";
    } else if (!light) {
      base = mixHex(workspace, "#ffffff", 0.045);
    }
  }
  const cardOverride = options.overrides?.has("floating") ? tokens.floating : undefined;
  const popup = cardOverride ?? mixHex(base, "#ffffff", light ? 0.75 : 0.04);
  return {
    base,
    cardOverride,
    popup,
    // The desktop can show through 4% of a menu. Score the least favourable backdrop.
    popupLimit: mixHex(popup, light ? "#000000" : "#ffffff", 0.04),
    selected: options.increasedContrast ? (tokens.selection ?? base) : mixHex(base, ink, 0.11),
    // The page is the lightest thing in light, so a card there is a step of
    // the ground down, and a step up in dark.
    card: cardOverride ?? (light ? mixHex(base, "#000000", 0.03) : mixHex(base, "#ffffff", 0.035)),
    decision: cardOverride ?? mixHex(base, "#ffffff", light ? 0.76 : 0.035),
    composer: mixHex(base, "#ffffff", light ? 0.9 : 0.062),
  } as const;
}

export type WorkspaceSurfaces = ReturnType<typeof workspaceSurfaces>;

/** The roles that are the page itself, wherever a page is painted. */
const PAGE_ROLES = ["app-background", "chrome", "workspace"] as const;

/** Fills and lines chosen as a step from the workspace colour. */
const STEP_ROLES = [
  "sidebar",
  "floating",
  "control",
  "control-hover",
  "control-pressed",
  "selection",
  "border",
  "border-strong",
] as const;

/** Inks that speak in words, with the hue they must keep while they deepen. */
const HUED_TEXT_ROLES = [
  "accent-text",
  "success-text",
  "danger-text",
  "warning-text",
  "addition-text",
  "deletion-text",
] as const;

/**
 * The least OKLab lightness between the page and the sidebar beside it. The
 * two have only their tones and one line to part them, and a preset that drew
 * them closer read as a single sheet.
 */
const SIDEBAR_STEP = 0.03;

/** `sidebar` at least `SIDEBAR_STEP` darker than the page, in its own hue. */
function sidebarBeside(sidebar: string, page: string): string {
  const own = hexToOklch(sidebar);
  const limit = hexToOklch(page).l - SIDEBAR_STEP;
  return own.l <= limit ? sidebar : oklchToHex({ ...own, l: Math.max(0, limit) });
}

/**
 * The colours the window paints. A theme's roles are chosen against its
 * workspace colour, and the page is painted a step off that colour
 * (`workspaceSurfaces`), so each fill and line moves with the page and keeps
 * the step it was drawn with. Painted as written they stood on the wrong
 * ground: a dark control measured 1.01:1 against the page under it. A role the
 * person set themselves is painted as they set it.
 */
export function paintedRoles(
  tokens: Readonly<Record<string, string>>,
  surfaces: WorkspaceSurfaces,
  mode: "light" | "dark",
  overrides?: ReadonlySet<string>,
): Record<string, string> {
  const painted: Record<string, string> = { ...tokens };
  const workspace = tokens.workspace ?? surfaces.base;
  for (const role of PAGE_ROLES) {
    if (!overrides?.has(role)) painted[role] = surfaces.base;
  }
  if (surfaces.base !== workspace) {
    for (const role of STEP_ROLES) {
      const color = tokens[role];
      if (color === undefined || overrides?.has(role)) continue;
      painted[role] = moveWithGround(color, workspace, surfaces.base);
    }
  }
  if (painted.sidebar !== undefined && !overrides?.has("sidebar")) {
    painted.sidebar = sidebarBeside(painted.sidebar, surfaces.base);
  }
  const ink = painted["text-primary"] ?? getDefaultToken("text-primary", mode);
  const grounds = (...roles: ReadonlyArray<string>): ReadonlyArray<string> =>
    roles.flatMap((role) => painted[role] ?? []);
  const quiet = [
    surfaces.base,
    surfaces.card,
    surfaces.decision,
    ...grounds("sidebar", "floating"),
  ];
  const spoken = [
    ...labelSurfaces(surfaces),
    ...grounds("sidebar", "floating", "control", "selection"),
  ];
  for (const [role, under] of [
    ["text-muted", quiet],
    ["text-secondary", spoken],
  ] as const) {
    const color = tokens[role];
    if (color === undefined || overrides?.has(role)) continue;
    painted[role] = readableText(color, ink, under);
  }
  for (const role of HUED_TEXT_ROLES) {
    const color = tokens[role];
    if (color === undefined || overrides?.has(role)) continue;
    painted[role] = readableAccent(color, mode, quiet);
  }
  return painted;
}

/**
 * The two colours window glass is tinted with: the theme's own, where the
 * opaque window paints a step off them. They are darker than the painted page
 * in dark and lighter in light, so text keeps the contrast it is held to over
 * the worst desktop.
 */
export function glassGrounds(
  tokens: Readonly<Record<string, string>>,
  mode: "light" | "dark",
  overrides?: ReadonlySet<string>,
): { readonly workspace: string; readonly sidebar: string } {
  const workspace = tokens.workspace ?? getDefaultToken("workspace", mode);
  const sidebar = tokens.sidebar ?? getDefaultToken("sidebar", mode);
  return {
    workspace,
    sidebar: overrides?.has("sidebar") === true ? sidebar : sidebarBeside(sidebar, workspace),
  };
}

export function labelSurfaces(paint: WorkspaceSurfaces): ReadonlyArray<string> {
  return [
    paint.base,
    paint.card,
    paint.decision,
    paint.composer,
    paint.selected,
    paint.popup,
    paint.popupLimit,
  ];
}

// Leave enough room for the renderer to round a mixed channel either way.
function readableInk(
  candidate: string,
  surfaces: ReadonlyArray<string>,
  strengthen: (amount: number) => string,
): string {
  const passes = (color: string) =>
    surfaces.every((surface) => contrastRatio(color, surface) >= 4.55);
  if (passes(candidate)) return candidate;
  if (!passes(strengthen(1))) return candidate;
  let low = 0;
  let high = 1;
  for (let step = 0; step < 10; step += 1) {
    const mid = (low + high) / 2;
    if (passes(strengthen(mid))) high = mid;
    else low = mid;
  }
  return strengthen(high);
}

export function readableText(
  candidate: string,
  ink: string,
  surfaces: ReadonlyArray<string>,
): string {
  return readableInk(candidate, surfaces, (amount) => mixHex(candidate, ink, amount));
}

export function readableAccent(
  fill: string,
  mode: "light" | "dark",
  surfaces: ReadonlyArray<string>,
): string {
  const colour = hexToOklch(fill);
  const target = mode === "light" ? 0 : 1;
  return readableInk(fill, surfaces, (amount) =>
    oklchToHex({ ...colour, l: colour.l + (target - colour.l) * amount }),
  );
}

interface PresetContrastRoleSpec {
  readonly role: string;
  readonly sharpen: number;
  readonly soften: number;
  readonly readable?: boolean;
}

const PRESET_CONTRAST_ROLES: ReadonlyArray<PresetContrastRoleSpec> = [
  { role: "border", sharpen: 0.2, soften: 0.35 },
  { role: "border-strong", sharpen: 0.24, soften: 0.32 },
  { role: "divider-strong", sharpen: 0.26, soften: 0.25 },
  { role: "control", sharpen: 0.1, soften: 0.25 },
  { role: "control-hover", sharpen: 0.12, soften: 0.24 },
  { role: "control-pressed", sharpen: 0.14, soften: 0.22 },
  { role: "selection", sharpen: 0.12, soften: 0.25 },
  { role: "text-secondary", sharpen: 0.24, soften: 0.16, readable: true },
  { role: "text-muted", sharpen: 0.28, soften: 0.14, readable: true },
  { role: "text-faint", sharpen: 0.22, soften: 0.12 },
];

/**
 * Smoothly adjusts border strength, control separation, and quiet text
 * legibility across any built-in preset from a 0–100 slider (50 is an exact
 * identity no-op). Softening below 50 never lets readable text roles dip
 * beneath their contrast floor on the painted surface that carries them.
 */
export function applyPresetContrast(
  tokens: Readonly<Record<string, string>>,
  contrast: number,
  surfaces?: WorkspaceSurfaces,
  overrides?: ReadonlySet<string>,
): Record<string, string> {
  const clamped = Math.min(100, Math.max(0, Math.round(contrast)));
  const out: Record<string, string> = { ...tokens };
  if (clamped === 50) return out;
  const ground = tokens["workspace"] ?? tokens["app-background"];
  const ink = tokens["text-strong"] ?? tokens["text-primary"];
  if (ground === undefined || ink === undefined) return out;

  const isLight = relativeLuminance(parseHexColor(ground)) > relativeLuminance(parseHexColor(ink));
  const paint = surfaces ?? workspaceSurfaces(tokens, isLight ? "light" : "dark");
  const sidebar = tokens["sidebar"];
  const sidebarGround =
    sidebar === undefined
      ? undefined
      : isLight
        ? mixHex(sidebar, ink, 0.03)
        : mixHex(sidebar, ground, 0.35);
  const floorGroundsFor = (role: string): ReadonlyArray<string> => {
    const grounds = [ground];
    if (role === "text-secondary") grounds.push(...labelSurfaces(paint));
    else grounds.push(paint.base);
    if (sidebar !== undefined) grounds.push(sidebar);
    if (sidebarGround !== undefined) {
      grounds.push(sidebarGround);
      if (role === "text-secondary") {
        grounds.push(mixHex(sidebarGround, ink, 0.07));
      }
    }
    return grounds;
  };

  const delta = (clamped - 50) / 50;
  for (const spec of PRESET_CONTRAST_ROLES) {
    const base = tokens[spec.role];
    if (base === undefined || overrides?.has(spec.role)) continue;
    if (delta > 0) {
      out[spec.role] = mixHex(base, ink, spec.sharpen * delta);
      continue;
    }
    const candidate = mixHex(base, ground, spec.soften * -delta);
    out[spec.role] = spec.readable
      ? readableText(candidate, ink, floorGroundsFor(spec.role))
      : candidate;
  }
  return out;
}
