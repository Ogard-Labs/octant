import { elementSlot } from "./elementSlot";

/**
 * Where the panel toggles stand while the side panel is hidden and a pinned
 * Environment has the pane's top corner: at the end of its head. They keep the
 * corner they have in the thread's header and in the side panel's bar, so the
 * one that opens the panel also closes it where it was pressed.
 */
const corner = elementSlot();

export const holdPanelToggleSlot = corner.hold;
export const followPanelToggleSlot = corner.follow;
