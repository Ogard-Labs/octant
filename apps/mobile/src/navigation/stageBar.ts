import { createContext } from "react";

/**
 * A bar keeps its height at every text size, so what stands in one stops
 * growing where it would no longer fit. The system's own bar titles do too.
 */
export const BAR_TEXT_SCALE = 1.15;

/**
 * Whether a screen's bar belongs to the workbench's stage, which has no tab
 * bar above it: the places stand in the workbench's own controls.
 */
export const OnWorkbenchStage = createContext(false);

/** Let a list clear the floating New button out of the way of its action bar. */
export const SetSelectingThreads = createContext<((active: boolean) => void) | undefined>(
  undefined,
);
