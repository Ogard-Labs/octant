import {
  contrastRatio,
  hexToOklch,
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
      base = light ? "#f7f7f6" : "#232322";
    } else {
      base = light ? mixHex(workspace, "#000000", 0.024) : mixHex(workspace, "#ffffff", 0.045);
    }
  }
  const floating = tokens.floating ?? getDefaultToken("floating", mode);
  const cardOverride = options.overrides?.has("floating") ? tokens.floating : undefined;
  return {
    base,
    cardOverride,
    // A desktop popup is 96% opaque. In dark, also allow for the 4% lift
    // toward strong ink, bounded by white over the lightest possible desktop.
    popupLimit: mixHex(floating, light ? "#000000" : "#ffffff", light ? 0.04 : 0.08),
    selected: options.increasedContrast ? (tokens.selection ?? base) : mixHex(base, ink, 0.11),
    card: cardOverride ?? mixHex(base, "#ffffff", light ? 0.6 : 0.025),
    decision: cardOverride ?? mixHex(base, "#ffffff", light ? 0.76 : 0.035),
    composer: mixHex(base, "#ffffff", light ? 0.9 : 0.062),
  } as const;
}

export type WorkspaceSurfaces = ReturnType<typeof workspaceSurfaces>;

export function labelSurfaces(paint: WorkspaceSurfaces): ReadonlyArray<string> {
  return [paint.base, paint.card, paint.decision, paint.composer, paint.selected, paint.popupLimit];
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
