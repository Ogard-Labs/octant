import type { CodeSearchScope } from "@octant/contracts";

/**
 * The palette opens Find in repository and Go to file through this event,
 * because the dialog is loaded only while a checkout thread is in view and keeps
 * its own open state. It does exactly what the chord does.
 */
export const CODE_SEARCH_OPEN_EVENT = "octant-code-search-open";

export function requestCodeSearch(scope: CodeSearchScope): void {
  window.dispatchEvent(new CustomEvent<CodeSearchScope>(CODE_SEARCH_OPEN_EVENT, { detail: scope }));
}
