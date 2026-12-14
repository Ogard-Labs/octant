import { createContext } from "react";

/**
 * Opens Settings › Limits › Tool steps. Only a window that may change this
 * host's settings provides it, so a remote browser or a paired phone, which
 * cannot, is not offered a link it could not follow.
 */
export const ToolStepSettingsContext = createContext<(() => void) | undefined>(undefined);
