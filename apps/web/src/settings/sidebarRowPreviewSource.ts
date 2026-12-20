import { createContext } from "react";
import type { ChatThreadNavigationItem } from "../shell/navigationModel";

/**
 * The threads the sidebar lists, handed to Settings so its thread row editor
 * can preview them as the sidebar's own dialog does. Settings covers the
 * sidebar while it is open, so it cannot read them from the list itself.
 */
export interface SidebarRowPreviewSource {
  readonly threads: ReadonlyArray<ChatThreadNavigationItem>;
  /** Project names by Project id; a thread in no Project reads "No Project". */
  readonly projectNames: ReadonlyMap<string, string>;
}

export const SidebarRowPreviewSourceContext = createContext<SidebarRowPreviewSource | undefined>(
  undefined,
);
