import { useSyncExternalStore } from "react";

/**
 * Comments begun and not posted, by issue. They stay while the app runs, so
 * turning a foldable or going back to the list does not lose the words.
 */
const drafts = new Map<string, string>();
const listeners = new Set<() => void>();
function subscribe(changed: () => void) {
  listeners.add(changed);
  return () => {
    listeners.delete(changed);
  };
}
function publish() {
  for (const changed of listeners) changed();
}

/** A source issue can be open on both sides of a new-thread draft. */
export function useIssueDraft(key: string) {
  return useSyncExternalStore(subscribe, () => issueDrafts.read(key));
}

export const issueDrafts = {
  read: (issueKey: string): string => drafts.get(issueKey) ?? "",
  keep: (issueKey: string, text: string) => {
    if (issueDrafts.read(issueKey) === text) return;
    if (text === "") drafts.delete(issueKey);
    else drafts.set(issueKey, text);
    publish();
  },
  clear: () => {
    drafts.clear();
    publish();
  },
};
