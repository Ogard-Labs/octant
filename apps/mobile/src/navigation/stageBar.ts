import { createContext } from "react";

/**
 * Whether a screen's bar belongs to the workbench's stage, which has no tab
 * bar above it: the places stand in the workbench's own controls.
 */
export const OnWorkbenchStage = createContext(false);
