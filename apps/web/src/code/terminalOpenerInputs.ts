import { createContext } from "react";
import type { OpenInApplicationId } from "@octant/contracts/shell";
import type { OctantHostBridge } from "../shell/hostBridge";
import type { PreviewTabInput } from "../shell/useShellController";

/**
 * What a terminal needs from the window to open a printed path: the bridge
 * that launches an editor, the person's "Open in" order, and the route to
 * Work's file preview. Only these inputs live at the window's root; the code
 * that uses them loads with the terminal, so a window that never shows one
 * does not carry it.
 */
export interface TerminalOpenerInputs {
  readonly hostBridge:
    | Pick<OctantHostBridge, "listOpenInApplications" | "openTerminalPathInApplication">
    | undefined;
  readonly applications: ReadonlyArray<OpenInApplicationId>;
  readonly serverUrl: string | undefined;
  readonly windowCapability: string | undefined;
  /** The window's own preview opener, as a reply's preview opens. */
  readonly openPreview: (tab: PreviewTabInput) => Promise<void>;
}

export const TerminalOpenerInputsContext = createContext<TerminalOpenerInputs | undefined>(
  undefined,
);
