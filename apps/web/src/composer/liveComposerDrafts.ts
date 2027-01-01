import { useLayoutEffect } from "react";

// A composer can hold only a selection or a file, or a local input with no
// stash at all. Window stores can also report work from inactive scopes.
const sources = new Set<() => boolean>();

export function useLiveComposerDraft(hasContent: boolean | (() => boolean)): void {
  useLayoutEffect(() => {
    if (!hasContent) return;
    const read = typeof hasContent === "function" ? hasContent : () => true;
    sources.add(read);
    return () => {
      sources.delete(read);
    };
  }, [hasContent]);
}

export function hasLiveComposerDrafts(): boolean {
  for (const read of sources) if (read()) return true;
  return false;
}
