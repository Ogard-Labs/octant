import { createContext, useContext } from "react";
import { StyleSheet, useWindowDimensions, type StyleProp, type TextStyle } from "react-native";

/** What the person made each kind of text on this device, over the system's own size. */
export interface TextSizes {
  readonly interface: number;
  readonly code: number;
  readonly terminal: number;
}

export const USUAL_TEXT_SIZES: TextSizes = { interface: 1, code: 1, terminal: 1 };

export const TextSizesContext = createContext<TextSizes>(USUAL_TEXT_SIZES);

/**
 * How much larger than its design a kind of text is drawn: the system text size
 * times the person's own. Anything laid out around text by hand uses this and
 * not the window's `fontScale`, which knows the system's part only.
 */
export function useTextScale(kind: keyof TextSizes = "interface"): number {
  const { fontScale } = useWindowDimensions();
  return fontScale * useContext(TextSizesContext)[kind];
}

/** The terminal's text at its usual size. */
export const TERMINAL_FONT_SIZE = 12;

/** What the system draws text at where a style names no size. */
const SYSTEM_FONT_SIZE = 14;

/**
 * A text's style at the person's size. `limit` is the most the element lets text
 * grow: it holds for the two sizes together, so a bar that stops the system at
 * 1.3 does not grow to 1.3 of a text already made larger here.
 */
export function sizedText<Style extends TextStyle>(input: {
  readonly style: StyleProp<Style>;
  readonly size: number;
  readonly limit: number | undefined;
  /** Text inside text takes its parent's size unless it names one. */
  readonly inside: boolean;
}): { readonly style: StyleProp<Style>; readonly limit: number | undefined } {
  const { limit, style } = input;
  const capped = typeof limit === "number" && limit >= 1;
  const size = capped ? Math.min(input.size, limit) : input.size;
  if (size === 1) return { style, limit };
  const flat = StyleSheet.flatten(style) as TextStyle | undefined;
  const fontSize = flat?.fontSize ?? (input.inside ? undefined : SYSTEM_FONT_SIZE);
  const lineHeight = flat?.lineHeight;
  const sized = {
    ...flat,
    ...(typeof fontSize === "number" ? { fontSize: fontSize * size } : {}),
    ...(typeof lineHeight === "number" ? { lineHeight: lineHeight * size } : {}),
  } as Style;
  return { style: sized, limit: capped ? limit / size : limit };
}
