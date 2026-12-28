import type { NewThreadDraft } from "@octant/contracts/thread-draft";
import { NEW_THREAD_TITLE } from "./threadScopeLabels";

/** The draft workspace title and composer hint. */
export interface DraftThreadModePresentation {
  readonly eyebrow: string;
  readonly composerPlaceholder: string;
}

/** Restored drafts keep their original route and share the same presentation. */
export function draftThreadModePresentation(
  _mode: NewThreadDraft["mode"],
): DraftThreadModePresentation {
  return { eyebrow: NEW_THREAD_TITLE, composerPlaceholder: "Ask anything…" };
}
