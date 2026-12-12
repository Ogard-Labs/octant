import { contrastRatio, parseHexColor, relativeLuminance, type RgbChannels } from "./color";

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

function mixHex(base: string, toward: string, amount: number): string {
  const a = parseHexColor(base);
  const b = parseHexColor(toward);
  const t = Math.min(1, Math.max(0, amount));
  return toHex({
    r: a.r + (b.r - a.r) * t,
    g: a.g + (b.g - a.g) * t,
    b: a.b + (b.b - a.b) * t,
  });
}

interface PresetContrastRoleSpec {
  readonly role: string;
  readonly sharpen: number;
  readonly soften: number;
  readonly floor?: ContrastLevel;
}

const PRESET_CONTRAST_ROLES: ReadonlyArray<PresetContrastRoleSpec> = [
  { role: "border", sharpen: 0.2, soften: 0.35 },
  { role: "border-strong", sharpen: 0.24, soften: 0.32 },
  { role: "divider-strong", sharpen: 0.26, soften: 0.25 },
  { role: "control", sharpen: 0.1, soften: 0.25 },
  { role: "control-hover", sharpen: 0.12, soften: 0.24 },
  { role: "control-pressed", sharpen: 0.14, soften: 0.22 },
  { role: "selection", sharpen: 0.12, soften: 0.25 },
  { role: "text-secondary", sharpen: 0.24, soften: 0.16, floor: "normal-text" },
  { role: "text-muted", sharpen: 0.28, soften: 0.14, floor: "normal-text" },
  { role: "text-faint", sharpen: 0.22, soften: 0.12 },
];

/**
 * Smoothly adjusts border strength, control separation, and quiet text
 * legibility across any built-in preset from a 0–100 slider (50 is an exact
 * identity no-op). Softening below 50 never lets readable text roles dip
 * beneath their WCAG contrast floor against the workspace, opaque sidebar, or
 * mixed sidebar row surfaces.
 */
export function applyPresetContrast(
  tokens: Readonly<Record<string, string>>,
  contrast: number,
): Record<string, string> {
  const clamped = Math.min(100, Math.max(0, Math.round(contrast)));
  const out: Record<string, string> = { ...tokens };
  if (clamped === 50) return out;
  const ground = tokens["workspace"] ?? tokens["app-background"];
  const ink = tokens["text-strong"] ?? tokens["text-primary"];
  if (ground === undefined || ink === undefined) return out;

  const isLight = relativeLuminance(parseHexColor(ground)) > relativeLuminance(parseHexColor(ink));
  const sidebar = tokens["sidebar"];
  const sidebarGround =
    sidebar === undefined
      ? undefined
      : isLight
        ? mixHex(sidebar, ink, 0.03)
        : mixHex(sidebar, ground, 0.35);
  const floorGroundsFor = (role: string): ReadonlyArray<string> => {
    const grounds: string[] = [ground];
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
    if (base === undefined) continue;
    if (delta > 0) {
      out[spec.role] = mixHex(base, ink, spec.sharpen * delta);
      continue;
    }
    const maxSoften = spec.soften * -delta;
    const candidate = mixHex(base, ground, maxSoften);
    if (spec.floor === undefined) {
      out[spec.role] = candidate;
      continue;
    }
    const floor = spec.floor;
    const floorGrounds = floorGroundsFor(spec.role);
    const passesAll = (color: string) =>
      floorGrounds.every((surface) => meetsContrast(color, surface, floor));
    if (passesAll(candidate)) {
      out[spec.role] = candidate;
      continue;
    }
    // Preserve WCAG legibility floor across workspace and sidebar surfaces by
    // backing off softening via binary search.
    if (!passesAll(base)) {
      out[spec.role] = base;
      continue;
    }
    let low = 0;
    let high = maxSoften;
    for (let step = 0; step < 10; step += 1) {
      const mid = (low + high) / 2;
      if (passesAll(mixHex(base, ground, mid))) low = mid;
      else high = mid;
    }
    out[spec.role] = mixHex(base, ground, low);
  }
  return out;
}
