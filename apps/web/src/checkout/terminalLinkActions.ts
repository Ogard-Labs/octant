import { createContext } from "react";
import type { CitedFile } from "../markdown/citedFile";

/**
 * Where a click on a printed path opens it, given by the place the terminal
 * is shown in: a checkout thread's terminal opens it in the thread's Files tab, a
 * Project terminal in the person's editor or Work's own file view. `modified`
 * is Mod+click. A URL needs no place: it opens as a reply's link does.
 */
export interface TerminalLinkActions {
  /**
   * Opens a printed path at its line. Resolves to one line saying why nothing
   * opened (refused, missing, no file view here), or `undefined` when it did.
   */
  readonly openPath: (file: CitedFile, modified: boolean) => Promise<string | undefined>;
  /**
   * The network name a `file:` link to a file on the terminal's own computer
   * carries, or "" while the host has not said (then only a link with no host
   * name, or `localhost`, counts). Absent for a login on a server: its `file:`
   * links name the server's files, so none of them is a link here.
   */
  readonly fileLinkHost?: string;
}

export const TerminalLinkActionsContext = createContext<TerminalLinkActions | undefined>(undefined);

/** Said where a terminal has no place of its own to open a printed path. */
export const NO_FILE_VIEW_NOTICE = "Octant has no file view for this terminal.";
