import {
  contrastRatio,
  hexToOklch,
  luminanceContrast,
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

/**
 * The fills a window paints, all steps of one page: a card and a float in dark
 * stand between the page and the theme's own control fill, so every preset gets
 * the ladder in its own hue, and in light a card steps down from the page the
 * same way while a float is lifted to white. A control colour the person set
 * says nothing about cards, so there the steps are plain white or black.
 */
export function workspaceSurfaces(
  tokens: Readonly<Record<string, string>>,
  mode: "light" | "dark",
  options: {
    readonly increasedContrast?: boolean;
    readonly overrides?: ReadonlySet<string>;
  } = {},
) {
  const light = mode === "light";
  const base = tokens.workspace ?? getDefaultToken("workspace", mode);
  const ink = tokens["text-primary"] ?? getDefaultToken("text-primary", mode);
  const control = options.overrides?.has("control") ? undefined : tokens.control;
  const step = (share: number): string =>
    control === undefined
      ? mixHex(base, light ? "#000000" : "#ffffff", share * 0.08)
      : mixHex(base, control, share);
  // A floating colour the person set is the colour of every raised surface.
  const raised = options.overrides?.has("floating") ? tokens.floating : undefined;
  const popup = raised ?? (light ? mixHex(base, "#ffffff", 0.75) : step(0.72));
  return {
    base,
    popup,
    /** A pointed-at row on a float, where a secondary label must still read. */
    popupRow: mixHex(popup, tokens["text-strong"] ?? ink, 0.04),
    selected: options.increasedContrast ? (tokens.selection ?? base) : mixHex(base, ink, 0.11),
    card: raised ?? step(light ? 0.55 : 0.4),
    composer: light ? mixHex(base, "#ffffff", 0.9) : step(0.4),
  } as const;
}

export type WorkspaceSurfaces = ReturnType<typeof workspaceSurfaces>;

/** The roles that are the page itself, wherever a page is painted. */
const PAGE_ROLES = ["app-background", "chrome", "workspace"] as const;

/** Inks that speak in words, with the hue they must keep while they deepen. */
export const HUED_TEXT_ROLES = [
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
const SIDEBAR_STEP = 0.026;

/** `sidebar` at least `SIDEBAR_STEP` darker than the page, in its own hue. */
function sidebarBeside(sidebar: string, page: string): string {
  const own = hexToOklch(sidebar);
  const limit = hexToOklch(page).l - SIDEBAR_STEP;
  return own.l <= limit ? sidebar : oklchToHex({ ...own, l: Math.max(0, limit) });
}

/**
 * The colours the window paints: the theme's own, with the standalone pages in
 * the workspace colour, the sidebar held a step darker than the page, and each
 * ink deepened or lifted until it reads on every surface it stands on. A role
 * the person set themselves is painted as they set it.
 */
export function paintedRoles(
  tokens: Readonly<Record<string, string>>,
  surfaces: WorkspaceSurfaces,
  mode: "light" | "dark",
  overrides?: ReadonlySet<string>,
): Record<string, string> {
  const painted: Record<string, string> = { ...tokens };
  for (const role of PAGE_ROLES) {
    if (!overrides?.has(role)) painted[role] = surfaces.base;
  }
  if (painted.sidebar !== undefined && !overrides?.has("sidebar")) {
    painted.sidebar = sidebarBeside(painted.sidebar, surfaces.base);
  }
  const ink = painted["text-primary"] ?? getDefaultToken("text-primary", mode);
  const grounds = (...roles: ReadonlyArray<string>): ReadonlyArray<string> =>
    roles.flatMap((role) => painted[role] ?? []);
  const quiet = [surfaces.base, surfaces.card, surfaces.popup, ...grounds("sidebar", "floating")];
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
  for (const [role, under] of [
    ...HUED_TEXT_ROLES.map((role) => [role, quiet] as const),
    // A thread at work says so on the open row too.
    ["progress-text", spoken] as const,
  ]) {
    const color = tokens[role];
    if (color === undefined || overrides?.has(role)) continue;
    painted[role] = readableAccent(color, mode, under);
  }
  return painted;
}

/**
 * The two quiet inks over the window's glass. A bright desktop behind a dark
 * window, or a dark one behind a light window, moves the ground toward the ink,
 * so both inks move toward the reading ink as far as the muted one needs to read
 * on the page and on the sidebar at this density, over the worst desktop. A
 * dense window keeps them close to the theme's own.
 */
export function inksOverGlass(
  tokens: Readonly<Record<string, string>>,
  mode: "light" | "dark",
  density: number,
): QuietInks {
  const desktop = mode === "light" ? "#000000" : "#ffffff";
  const grounds = ["workspace", "sidebar"].map((role) =>
    mixHex(desktop, tokens[role] ?? getDefaultToken(role, mode), density / 100),
  );
  return quietInksOn(tokens, mode, grounds);
}

export interface QuietInks {
  readonly secondary: string;
  readonly muted: string;
}

/**
 * The two quiet inks moved toward the reading ink by one share, as far as the
 * muted one needs to read on every one of these grounds. One share keeps the two
 * a step apart however thin the glass under them is.
 */
export function quietInksOn(
  tokens: Readonly<Record<string, string>>,
  mode: "light" | "dark",
  grounds: ReadonlyArray<string>,
): QuietInks {
  const own = (role: string): string => tokens[role] ?? getDefaultToken(role, mode);
  const ink = own("text-primary");
  const muted = own("text-muted");
  const share = inkShare((amount) => mixHex(muted, ink, amount), grounds) ?? 1;
  return {
    secondary: mixHex(own("text-secondary"), ink, share),
    muted: mixHex(muted, ink, share),
  };
}

export function labelSurfaces(paint: WorkspaceSurfaces): ReadonlyArray<string> {
  return [paint.base, paint.card, paint.composer, paint.selected, paint.popup, paint.popupRow];
}

/**
 * How far an ink has to be strengthened, from 0 to 1, to read on every surface;
 * undefined when even the whole way falls short. It leaves enough room for the
 * renderer to round a mixed channel either way.
 */
function inkShare(
  strengthen: (amount: number) => string,
  surfaces: ReadonlyArray<string>,
  level: ContrastLevel = "normal-text",
): number | undefined {
  const luminance = (color: string) => relativeLuminance(parseHexColor(color));
  const grounds = surfaces.map(luminance);
  const passes = (amount: number) => {
    const ink = luminance(strengthen(amount));
    return grounds.every(
      (ground) => luminanceContrast(ink, ground) >= MINIMUM_CONTRAST[level] + 0.05,
    );
  };
  if (passes(0)) return 0;
  if (!passes(1)) return undefined;
  let low = 0;
  let high = 1;
  for (let step = 0; step < 10; step += 1) {
    const mid = (low + high) / 2;
    if (passes(mid)) high = mid;
    else low = mid;
  }
  return high;
}

function readableInk(
  candidate: string,
  surfaces: ReadonlyArray<string>,
  strengthen: (amount: number) => string,
  level?: ContrastLevel,
): string {
  const share = inkShare(
    (amount) => (amount === 0 ? candidate : strengthen(amount)),
    surfaces,
    level,
  );
  return share === undefined || share === 0 ? candidate : strengthen(share);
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
  level?: ContrastLevel,
): string {
  const colour = hexToOklch(fill);
  const target = mode === "light" ? 0 : 1;
  return readableInk(
    fill,
    surfaces,
    (amount) => oklchToHex({ ...colour, l: colour.l + (target - colour.l) * amount }),
    level,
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
