import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  THREAD_STREAM_BY_ROUTE,
  isThreadStream,
  isThreadRoute,
} from "@octant/contracts/thread-route";
import { composerStashRecoveryKey, type ComposerStashLocation } from "./composerStashDraft";
import type { ComposerDraftRecovery, SavedComposerDraft } from "./composerStashStore";
import {
  defaultDraftScope,
  paneDraftScope,
  newThreadDraftScope,
  overviewDraftScope,
  welcomeDraftScope,
} from "./threadDraftScopes";

/** Local storage can also change after startup, when another window saves. */
export function currentDraftRecordKey(key: string): string | undefined {
  const separator = key.indexOf(":");
  if (separator < 1) return undefined;
  const scope = key.slice(0, separator);
  if (isThreadStream(scope)) return key;
  if (isThreadRoute(scope)) return THREAD_STREAM_BY_ROUTE[scope] + key.slice(separator);
  return undefined;
}

/** Only the old new-thread composers used these ids. A thread id, first-send
 * receipt, or saved selection is opaque, even if it resembles a draft key. */
export function currentDraftLocation(location: ComposerStashLocation): ComposerStashLocation {
  const { mode, composerId, threadId } = location;
  if (threadId !== null || typeof composerId !== "string" || !isThreadRoute(mode)) return location;
  const welcome = "chat-welcome:";
  const overview = `${mode}-overview:`;
  if (composerId === mode) return { ...location, composerId: defaultDraftScope(mode) };
  if (composerId === `${mode}:new-thread`)
    return { ...location, composerId: newThreadDraftScope(mode) };
  if (composerId.startsWith(`${mode}:`))
    return { ...location, composerId: paneDraftScope(mode, composerId.slice(mode.length + 1)) };
  if (mode === THREAD_ROUTE.text && composerId.startsWith(welcome))
    return { ...location, composerId: welcomeDraftScope(composerId.slice(welcome.length)) };
  if (composerId.startsWith(overview))
    return { ...location, composerId: overviewDraftScope(mode, composerId.slice(overview.length)) };
  return location;
}

/** IndexedDB runs both cursors in one upgrade transaction. The saved store
 * uses independent draft ids. Recovery records are keyed by location. */
export function upgradeStashedDrafts(saved: IDBObjectStore, recovered: IDBObjectStore): void {
  const entries = saved.openCursor();
  entries.onsuccess = () => {
    const cursor = entries.result;
    if (!cursor) return;
    const entry = cursor.value as SavedComposerDraft;
    if (entry?.source) {
      const source = currentDraftLocation(entry.source);
      if (source !== entry.source) cursor.update({ ...entry, source });
    }
    cursor.continue();
  };

  const recoveries = recovered.openCursor();
  recoveries.onsuccess = () => {
    const cursor = recoveries.result;
    if (!cursor) return;
    const entry = cursor.value as ComposerDraftRecovery;
    if (entry?.location && !entry.firstSend) {
      const location = currentDraftLocation(entry.location);
      if (
        location !== entry.location &&
        cursor.primaryKey === composerStashRecoveryKey(entry.location)
      ) {
        const key = composerStashRecoveryKey(location);
        const existing = recovered.getKey(key);
        existing.onsuccess = () => {
          if (existing.result === undefined) recovered.add({ ...entry, location }, key);
          // Preserve both drafts if a newer window has already used this location.
          else
            saved.add({
              id: globalThis.crypto.randomUUID(),
              source: location,
              savedAt: entry.updatedAt ?? 0,
              draft: entry.draft,
            } satisfies SavedComposerDraft);
          cursor.delete();
          cursor.continue();
        };
        return;
      }
    }
    cursor.continue();
  };
}
