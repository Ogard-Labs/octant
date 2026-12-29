import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  composerTextWasTyped,
  noteTypedComposerText,
} from "@octant/client-runtime/typed-composer-text";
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
  newTaskTypedScope,
  newThreadDraftScope,
  type NewTaskDrafts,
} from "./useNewTaskPrompt";

/**
 * New thread's drafts are the stash's saved drafts that came from New thread:
 * Save draft is the stash's move under the name the draft gives it, and the
 * sidebar's Saved drafts read the same store. They stay on the client that typed
 * them; nothing reaches the host until the person sends one. The store itself
 * loads on first use, as the stash's own controls load it, so the window's
 * first paint does not carry it.
 */

type DraftMode = ThreadRoute;

/** What the window's draft composer needs beyond what any new-task composer has. */
export interface NewThreadDraftBinding {
  readonly saveActive?: NewTaskDrafts["saveActive"] | undefined;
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
  const typed = composerTextWasTyped(newTaskTypedScope(scope), text);
  return {
    text,
    caret: text.length,
    files: drafts.readImages(scope),
    context,
    access: drafts.readAccessMode(scope),
    ...(typed ? { typed: true } : {}),
  };
}

function putBack(drafts: NewTaskDrafts, mode: DraftMode, draft: ComposerStashDraft): void {
  const scope = newThreadDraftScope(mode);
  if (drafts.read(scope) !== "" || drafts.readImages(scope).length > 0) return;
  drafts.write(scope, draft.text);
  if (draft.typed === true) noteTypedComposerText(newTaskTypedScope(scope), draft.text);
  drafts.writeImages(scope, draft.files);
  drafts.writeAccessMode(scope, drafts.readAccessMode(scope) ?? draft.access);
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
  | { readonly status: "changed"; readonly retracked: boolean }
  | { readonly status: "superseded" }
  | { readonly status: "unavailable" }
  | { readonly status: "failed" };

function sameCapturedDraft(left: ComposerStashDraft, right: ComposerStashDraft): boolean {
  return (
    left.text === right.text &&
    left.typed === right.typed &&
    left.access === right.access &&
    left.files.length === right.files.length &&
    left.files.every((file, index) => file === right.files[index]) &&
    JSON.stringify(left.context) === JSON.stringify(right.context)
  );
}

/**
 * Runs `proceed` only once an open draft has been safely kept (or there was
 * none to keep). Runs synchronously when there is nothing to write so opening
 * a draft from the Project list starts in the click's own turn.
 */
export function afterDraftKept(
  outcome: KeepNewThreadDraftResult | Promise<KeepNewThreadDraftResult>,
  proceed: () => void,
): boolean | Promise<boolean> {
  const finish = (result: KeepNewThreadDraftResult): boolean => {
    if (result.status !== "kept" && result.status !== "nothing") return false;
    proceed();
    return true;
  };
  return "then" in outcome ? outcome.then(finish) : finish(outcome);
}

let loadedStore: typeof import("./composerStashStore") | undefined;

/**
 * Loads the drafts' store ahead of a keep. The window's draft composer calls
 * it when it mounts, so the keep can run in the turn of the press that asks
 * for it: Chromium let a queued task run before even an import of a module it
 * had already loaded resolved (every time in twenty), and a key typed in that
 * gap went into the draft being kept instead of the next one.
 */
export async function loadNewThreadDraftStore(): Promise<typeof import("./composerStashStore")> {
  loadedStore ??= await import("./composerStashStore");
  return loadedStore;
}

/**
 * Keep the window's open draft as a saved draft before the window starts
 * another. The composer is cleared as soon as the keep is under way; a draft
 * this browser profile cannot keep stays in the composer instead, and one
 * whose write fails is put back there if the composer is still empty.
 */
export async function keepNewThreadDraft(input: {
  readonly drafts: NewTaskDrafts;
  readonly mode: DraftMode;
  readonly host: string;
  readonly projectId: string | null;
  readonly clear: () => void;
  /**
   * Wait until the saved copy is written before clearing the composer.
   * Callers that replace the composer with a seeded prompt or another draft
   * pass this so a failed keep leaves the open draft intact in place.
   */
  readonly deferClear?: boolean;
  /**
   * Optional ownership guard for concurrent transitions. When this returns
   * false, a newer switch/discard/send has superseded this keep and the late
   * completion must leave the newer draft untouched.
   */
  readonly isCurrent?: () => boolean;
}): Promise<KeepNewThreadDraftResult> {
  const scope = newThreadDraftScope(input.mode);
  if (!hasComposerStashContent(capture(input.drafts, input.mode))) {
    if (input.isCurrent !== undefined && !input.isCurrent()) return { status: "superseded" };
    input.clear();
    return { status: "nothing" };
  }
  if (globalThis.indexedDB === undefined) return { status: "unavailable" };
  let store: ReturnType<typeof import("./composerStashStore").createComposerStashStore>;
  try {
    // Awaited only while the store has yet to load; see loadNewThreadDraftStore.
    const { createComposerStashStore } = loadedStore ?? (await loadNewThreadDraftStore());
    store = createComposerStashStore(globalThis.indexedDB);
  } catch {
    return input.isCurrent !== undefined && !input.isCurrent()
      ? { status: "superseded" }
      : { status: "failed" };
  }
  if (input.isCurrent !== undefined && !input.isCurrent()) return { status: "superseded" };
  const initialGeneration = input.drafts.generation(scope);
  const draft = capture(input.drafts, input.mode);
  if (!hasComposerStashContent(draft)) {
    input.clear();
    return { status: "nothing" };
  }
  const location: ComposerStashLocation = {
    host: input.host,
    mode: input.mode,
    projectId: input.projectId,
    composerId: scope,
    threadId: null,
    windowId: input.drafts.windowId,
  };
  const stillCurrent = () =>
    (input.isCurrent === undefined || input.isCurrent()) &&
    input.drafts.generation(scope) === initialGeneration &&
    sameCapturedDraft(capture(input.drafts, input.mode), draft);
  // Clearing remounts the composer, whose first read is the record that
  // followed this draft. IndexedDB runs a database's transactions in the order
  // they are opened, so the keep, which deletes that record, opens first.
  // Opened after, it let the remounted composer read the old words back, and
  // a kept draft opened from its row landed under them.
  const kept = store.keep(location, draft, input.deferClear === true ? stillCurrent : undefined);
  if (input.deferClear !== true) input.clear();
  try {
    const entry = await kept;
    if (input.isCurrent !== undefined && !input.isCurrent()) {
      // `store.keep` deletes the open recovery record in the same transaction
      // that writes `entry`. Once `entry` has committed, discarding it without
      // a replacement recovery record would destroy both durable copies of the
      // unsent draft (text and attachments), so leave the saved copy intact.
      return { status: "superseded" };
    }
    if (entry === undefined) return { status: "changed", retracked: false };
    if (input.deferClear === true) {
      if (!stillCurrent()) {
        // The person edited the open draft while the keep was settling: track
        // the newer words in recovery first so a durable copy always exists,
        // and only discard the stale saved entry once recovery has succeeded.
        const latest = capture(input.drafts, input.mode);
        if (hasComposerStashContent(latest)) {
          let retracked = false;
          try {
            await store.track(location, latest);
            retracked = true;
          } catch {
            retracked = false;
          }
          if (input.isCurrent !== undefined && !input.isCurrent()) {
            return { status: "superseded" };
          }
          if (retracked) {
            await store.discard(entry.id, input.host).catch(() => undefined);
          }
          return { status: "changed", retracked };
        }
        await store.discard(entry.id, input.host).catch(() => undefined);
        return { status: "changed", retracked: true };
      }
      input.clear();
    }
    return { status: "kept", entry };
  } catch {
    if (input.isCurrent !== undefined && !input.isCurrent()) return { status: "superseded" };
    if (input.deferClear !== true) putBack(input.drafts, input.mode, draft);
    return { status: "failed" };
  }
}
