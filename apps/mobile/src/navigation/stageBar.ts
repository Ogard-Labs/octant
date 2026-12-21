import { createContext } from "react";

/**
 * Whether a screen's bar belongs to the workbench's stage, which has no tab
 * bar above it: the places stand in the workbench's own controls.
 */
export const OnWorkbenchStage = createContext(false);

/** Let a list clear the floating New button out of the way of its action bar. */
export const SetSelectingThreads = createContext<((active: boolean) => void) | undefined>(
  undefined,
);
