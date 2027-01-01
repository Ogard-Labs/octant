import { registerFilesCloseEntry } from "../checkout/filesCloseGuard";
import type { NoteDrafts } from "./noteDrafts";
import { draftTitle } from "./savedNoteModel";

/**
 * Has the window ask, before it closes, about each note that is in it and
 * nowhere else, because this device could not store it. It is the question an
 * unsaved file gets. A browser tab can only ask in the browser's own words.
 */
export function askBeforeClosing(drafts: NoteDrafts, listKey: string): void {
  const onlyHere = (id: string) => drafts.held().get(id)?.unstored === true;
  const asked = new Map<string, () => void>();
  drafts.subscribe(() => {
    for (const id of drafts.held().keys()) {
      if (!onlyHere(id) || asked.has(id)) continue;
      const release = registerFilesCloseEntry({
        scope: `notes:${listKey}`,
        key: id,
        get name() {
          const held = drafts.held().get(id);
          return held === undefined ? "" : draftTitle(held.draft);
        },
        isDirty: () => onlyHere(id),
        save: async () => {
          await drafts.save(id);
          return !onlyHere(id);
        },
        discard: () => drafts.drop(id),
      });
      asked.set(id, release);
    }
    for (const [id, release] of asked) {
      if (onlyHere(id)) continue;
      asked.delete(id);
      release();
    }
  });
  // The desktop app asks through the entries above, and this would only keep it from closing.
  if (window.octantHost === undefined)
    window.addEventListener("beforeunload", (event) => {
      if (asked.size > 0) event.preventDefault();
    });
}
