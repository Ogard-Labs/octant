import { createContext } from "react";
import type { MobileInboxRow } from "@octant/client-runtime";

export interface OpenBeside {
  readonly open: (row: MobileInboxRow) => void;
  /** The thread open in the stage (`hostId:mode:threadId`), which cannot open beside itself. */
  readonly mainKey: string;
}

/**
 * Opens a thread beside the one open on the iPad workbench stage. Absent
 * where the stage has no room for two threads or holds none, so a row's menu
 * leaves the choice out rather than offering what cannot happen.
 */
export const OpenBesideContext = createContext<OpenBeside | undefined>(undefined);

export const OPEN_BESIDE_ACTION = "open-beside";

/** Opens this row beside the open thread, or nothing where the menu should not offer it. */
export function openBesideFor(
  context: OpenBeside | undefined,
  row: MobileInboxRow,
): (() => void) | undefined {
  if (context === undefined) return undefined;
  if (`${row.hostId}:${row.mode}:${row.threadId}` === context.mainKey) return undefined;
  return () => context.open(row);
}
