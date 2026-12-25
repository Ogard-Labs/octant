import type { SceneMeta } from "./sceneList";

/** A phone-wide window, where a card or row has the least room for its Settle. */
const PHONE = { width: 390, height: 844 };

/**
 * The scenes for the pages that list finished threads. Kept apart from the
 * components that draw them so the check can read the list without importing
 * a stylesheet.
 */
export const FINISHED_THREAD_SCENES: ReadonlyArray<SceneMeta> = [
  // The Board's lanes, the focus on a finished card's Settle.
  { id: "board-finished", narrow: true, measureAt: [PHONE] },
  // The Inbox with nothing to answer and its Finished list, each row with Settle.
  { id: "inbox-finished", narrow: true, measureAt: [PHONE] },
  // Active work on two computers, the focus on this one's Settle.
  { id: "active-work-finished", narrow: true, measureAt: [PHONE] },
];
