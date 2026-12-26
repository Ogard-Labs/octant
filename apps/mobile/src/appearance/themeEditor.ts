import { createContext } from "react";
import type { MobileCustomTheme } from "../../design-system";

/** The theme editor on screen: what it opened on, and what it holds now. */
export interface ThemeEditor {
  readonly key: string;
  readonly start: MobileCustomTheme;
  readonly draft: MobileCustomTheme;
  readonly saved: boolean;
}

/**
 * The open editor, kept above the pages. Turning the phone or unfolding it
 * draws the page again in the other layout, and a theme not saved yet went
 * with the old one.
 */
export const ThemeEditorSlot = createContext<{ current: ThemeEditor | undefined } | undefined>(
  undefined,
);
