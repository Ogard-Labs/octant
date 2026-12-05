import { createContext } from "react";
import {
  hasComposerStashContent,
  type ComposerStashContext,
  type ComposerStashDraft,
  type ComposerStashLocation,
} from "./composerStashDraft";
import type { SavedComposerDraft } from "./composerStashStore";
import {
  mentionChipsFromDraft,
  mentionChipsToDraft,
  newThreadDraftScope,
  type NewTaskDrafts,
} from "./useNewTaskPrompt";

/**
 * New thread's drafts are the stash's saved drafts that came from New thread:
 * Save draft is the stash's move under the name the draft gives it, and the
 * sidebar's Drafts read the same store. They stay on the client that typed
 * them; nothing reaches the host until the person sends one. The store itself
 * loads on first use, as the stash's own controls load it, so the window's
 * first paint does not carry it.
 */

type DraftMode = "chat" | "work" | "code";

/** What the window's draft composer needs beyond what any new-task composer has. */
export interface NewThreadDraftBinding {
  /** Closes the draft. The composer asks first when the draft holds anything. */
  readonly onDiscard: () => void;
  /** A saved draft to take into this composer once it is ready; `onSettled` follows either way. */
  readonly restore?:
    | { readonly entry: SavedComposerDraft; readonly onSettled: () => void }
    | undefined;
}

export const NewThreadDraftContext = createContext<NewThreadDraftBinding | undefined>(undefined);

/** Whether a saved draft was kept from New thread, rather than stashed from a thread or a page. */
export function isNewThreadDraftSource(location: ComposerStashLocation): boolean {
  return location.threadId === null && location.composerId === newThreadDraftScope(location.mode);
}

/**
 * The window's open draft as a saved draft: its words, images, Create from and
 * the threads it names. An extension choice belongs to the provider it was
 * made for, and a to-do link to the composer that started it; either would
 * refuse the whole restore elsewhere, so the words go without them.
 */
function capture(drafts: NewTaskDrafts, mode: DraftMode): ComposerStashDraft {
  const scope = newThreadDraftScope(mode);
  const createFrom = drafts.readCreateFrom(scope);
  const context: ComposerStashContext[] = [
    ...(createFrom === undefined ? [] : [{ kind: "create-from" as const, value: createFrom }]),
    ...mentionChipsFromDraft(drafts.readMentionChips(scope)).map((value) => ({
      kind: "thread" as const,
      value,
    })),
  ];
  const text = drafts.read(scope);
  return { text, caret: text.length, files: drafts.readImages(scope), context };
}

function putBack(drafts: NewTaskDrafts, mode: DraftMode, draft: ComposerStashDraft): void {
  const scope = newThreadDraftScope(mode);
  if (drafts.read(scope) !== "" || drafts.readImages(scope).length > 0) return;
  drafts.write(scope, draft.text);
  drafts.writeImages(scope, draft.files);
  for (const part of draft.context) {
    if (part.kind === "create-from") drafts.writeCreateFrom(scope, part.value);
  }
  drafts.writeMentionChips(
    scope,
    mentionChipsToDraft(
      draft.context.flatMap((part) => (part.kind === "thread" ? [part.value] : [])),
    ),
  );
}

export type KeepNewThreadDraftResult =
  | { readonly status: "kept"; readonly entry: SavedComposerDraft }
  | { readonly status: "nothing" }
  | { readonly status: "unavailable" }
  | { readonly status: "failed" };

/**
 * Keep the window's open draft as a saved draft before the window starts
 * another. The caller clears the composer at once; a draft this browser
 * profile cannot keep stays in the composer instead, and one whose write fails
 * is put back there if the composer is still empty.
 */
export async function keepNewThreadDraft(input: {
  readonly drafts: NewTaskDrafts;
  readonly mode: DraftMode;
  readonly host: string;
  readonly projectId: string | null;
  readonly clear: () => void;
}): Promise<KeepNewThreadDraftResult> {
  const draft = capture(input.drafts, input.mode);
  if (!hasComposerStashContent(draft)) {
    input.clear();
    return { status: "nothing" };
  }
  if (globalThis.indexedDB === undefined) return { status: "unavailable" };
  input.clear();
  try {
    const { createComposerStashStore } = await import("./composerStashStore");
    const entry = await createComposerStashStore(globalThis.indexedDB).keep(
      {
        host: input.host,
        mode: input.mode,
        projectId: input.projectId,
        composerId: newThreadDraftScope(input.mode),
        threadId: null,
        windowId: input.drafts.windowId,
      },
      draft,
    );
    return { status: "kept", entry };
  } catch {
    putBack(input.drafts, input.mode, draft);
    return { status: "failed" };
  }
}
