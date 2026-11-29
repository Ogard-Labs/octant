import { createContext } from "react";
import type { MobileInboxRow } from "@octant/client-runtime";

/**
 * Opens a thread beside the one open on the iPad workbench stage. Absent
 * where the stage has no room for two threads, so a row's menu leaves the
 * choice out rather than offering what cannot happen.
 */
export const OpenBesideContext = createContext<((row: MobileInboxRow) => void) | undefined>(
  undefined,
);

export const OPEN_BESIDE_ACTION = "open-beside";
