import type { ProviderDriverKind } from "@octant/contracts";
import { PROVIDER_GLYPH_COLOR_FALLBACKS, providerGlyphColorForKind } from "@octant/theme";
import type { CSSProperties, ReactNode } from "react";
import { PROVIDER_LOGOS } from "./providerLogoPaths";

export interface ProviderGlyphProps {
  readonly driverKind: ProviderDriverKind | string;
  readonly displayName: string;
  readonly size?: number;
  readonly className?: string;
}

interface GlyphSpec {
  readonly mark: ReactNode;
  readonly viewBox?: string;
}

// Generic endpoint and Octant-owned fallback marks. They draw on a 16×16 grid
// with `currentColor`; named provider identities live in the licensed
// `PROVIDER_LOGOS` table.
const GLYPHS: Readonly<Record<string, GlyphSpec>> = {
  "octant-harness": {
    viewBox: "0 0 100 100",
    mark: <use href="./icons.svg#aperture" />,
  },
};

export function providerGlyphColor(driverKind: string): string {
  return providerGlyphColorForKind(driverKind);
}

/** Whether a provider has a drawn logo rather than a monogram. */
export function hasProviderLogo(driverKind: string): boolean {
  return PROVIDER_LOGOS[driverKind] !== undefined || GLYPHS[driverKind] !== undefined;
}

export function ProviderGlyph(props: ProviderGlyphProps) {
  const size = props.size ?? 16;
  const spec = PROVIDER_LOGOS[props.driverKind] ?? GLYPHS[props.driverKind];
  const className = `provider-glyph${props.className === undefined ? "" : ` ${props.className}`}`;
  if (spec === undefined) {
    return (
      <span
        aria-hidden="true"
        className={`${className} provider-glyph--monogram`}
        data-driver-kind={props.driverKind}
        style={
          {
            "--provider-glyph-size": `${size}px`,
            fontSize: Math.max(7, Math.round(size * 0.42)),
          } as CSSProperties
        }
      >
        {monogram(props.displayName)}
      </span>
    );
  }
  return (
    <svg
      aria-hidden="true"
      className={className}
      data-driver-kind={props.driverKind}
      // A logo with no colour of its own says so, so a surface whose own icons
      // are brighter than the secondary ink can give it theirs.
      {...(PROVIDER_GLYPH_COLOR_FALLBACKS[props.driverKind] === undefined
        ? { "data-ink-mark": "" }
        : {})}
      focusable="false"
      height={size}
      style={{ "--provider-glyph-color": providerGlyphColor(props.driverKind) } as CSSProperties}
      viewBox={spec.viewBox ?? "0 0 16 16"}
      width={size}
    >
      {spec.mark}
    </svg>
  );
}

/**
 * Two letters for a name with no drawn mark. A trailing "API" says how it is
 * reached, not whose it is, so it gives no letter: "OpenAI API" and
 * "OpenRouter API" both read "OA" when it did. A one-word name takes its
 * second capital, so "OpenRouter" is "OR" and "OpenAI" is "OA".
 */
export function monogram(displayName: string): string {
  const words = displayName
    .trim()
    .split(/\s+/)
    .filter((word, index) => index === 0 || word.toUpperCase() !== "API");
  const first = words[0]?.[0] ?? "?";
  const second = words[1]?.[0] ?? /^.[^A-Z]*([A-Z])/.exec(words[0] ?? "")?.[1] ?? "";
  return `${first}${second}`.toUpperCase();
}
