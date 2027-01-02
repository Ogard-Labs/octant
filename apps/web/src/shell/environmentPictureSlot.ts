import { elementSlot } from "./elementSlot";

/**
 * Where a thread's Browser picture-in-picture cards dock: a place at the foot
 * of Environment's column, offered while Environment stands beside the focused
 * thread in its pane, pinned or not. The card hands the place over when it
 * mounts. The thread pane draws its cards into it when the place stands in
 * that pane, and floats them over the thread otherwise: the Environment is
 * drawn by the dock and the cards by the thread.
 */
const pictures = elementSlot();

export const holdEnvironmentPictureSlot = pictures.hold;
export const useEnvironmentPictureSlot = pictures.useSlot;
