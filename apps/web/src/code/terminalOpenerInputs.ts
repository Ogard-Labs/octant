import { createContext } from "react";
import type { OpenInApplicationId } from "@octant/contracts/shell";
import type { PreviewHostId, PreviewOpaqueRef, PreviewTargetId } from "@octant/contracts/previews";
import type { ProjectId } from "@octant/contracts/projects";
import type { OctantHostBridge } from "../shell/hostBridge";

/** A Work file preview the host resolved for a path a Project terminal printed. */
export interface ProjectFilePreview {
  readonly targetId: PreviewTargetId;
  readonly opaqueRef: PreviewOpaqueRef;
  readonly hostId: PreviewHostId;
  readonly projectId: ProjectId;
  readonly displayName: string;
}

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
  readonly openPreview: (preview: ProjectFilePreview) => void;
}

export const TerminalOpenerInputsContext = createContext<TerminalOpenerInputs | undefined>(
  undefined,
);
