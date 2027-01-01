import { mixHex, readableAccent, readableText } from "@octant/theme/contrast";
import type { ThemeColors, ThemeScheme } from "./tokens";

/** The desktop's `unified-diff.css`: how much of its ink a changed line's ground has, and of the text's its sign. */
const LINE = 0.13;
const SIGN = 0.2;

export interface ChangedLineColors {
  /** The ground its code lies on. */
  readonly fill: string;
  /** The plus or minus before it. */
  readonly sign: string;
  readonly number: string;
}

/**
 * How a card shows a line that was added and one that was removed. The sign and
 * the number are checked on the tint itself: both read too weak there in the
 * inks they have beside an unchanged line.
 */
export function diffColors(
  colors: ThemeColors,
  scheme: ThemeScheme,
  /** A pull request's own green and red are its host's, as on the rest of its page. */
  request = false,
): { readonly added: ChangedLineColors; readonly removed: ChangedLineColors } {
  const line = (ink: string): ChangedLineColors => {
    const fill = mixHex(colors.surfaceSolid, ink, LINE);
    return {
      fill,
      sign: readableAccent(mixHex(ink, colors.textPrimary, SIGN), scheme, [fill]),
      number: readableText(colors.textSecondary, colors.textStrong, [fill]),
    };
  };
  return {
    added: line(request ? colors.forgeOpen : colors.success),
    removed: line(request ? colors.forgeClosed : colors.danger),
  };
}
