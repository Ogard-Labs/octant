import { createContext } from "react";

/**
 * Closes the tab a terminal is shown in, the way its tab strip's close does,
 * which asks about a busy program and stops the tab's shells itself. Absent
 * where the terminal has no tab of its own to close. Kept apart from the
 * split layouts, so the tab strips that provide it load without them.
 */
export const TerminalTabCloseContext = createContext<(() => void) | undefined>(undefined);
