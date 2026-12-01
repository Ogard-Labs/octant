import { createContext } from "react";
import type { CitedFile } from "./citedFile";

/**
 * provider the anchor still copies its URL and opens in a browser tab.
 */
export interface MarkdownLinkActions {
  readonly openInApp?: (url: string) => void;
  readonly openExternal: (url: string) => void;
}

export const MarkdownLinkActionsContext = createContext<MarkdownLinkActions | undefined>(undefined);

/**
 * Opens a file a reply cites. A thread surface that can show the thread's
 * files provides it; elsewhere a cited path stays plain text, never a link
 * the browser would resolve against the app's own address.
 */
export interface MarkdownFileActions {
  readonly openCitedFile: (file: CitedFile) => void;
}

export const MarkdownFileActionsContext = createContext<MarkdownFileActions | undefined>(undefined);
