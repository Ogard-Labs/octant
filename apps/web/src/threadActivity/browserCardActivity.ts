import { useSyncExternalStore } from "react";

/**
 * What a thread pane knows about the thread's live Browser session, shared with
 * the shell and the thread's picture-in-picture preview. Dismissal is kept here
 * for the life of the page so pane remounts do not reopen a preview the person
 * hid, while explicitly minimizing an open Browser tab clears that dismissal
 * and expands the preview immediately.
 */
interface BrowserActivityReport {
  /** The session's context, while the thread has a live Browser session in play. */
  readonly contextId: string | undefined;
  /** Whether the thread's shared Browser is on screen: a pane, the side panel, or the bottom panel. */
  readonly inSight: boolean;
}

/**
 * Reports by thread, then by the pane that made them: two panes can show one
 * thread, and one of them going away must not retract the other's report.
 */
const reports = new Map<string, Map<symbol, BrowserActivityReport>>();
/**
 * Browser sessions whose preview card the person dismissed, by thread and
 * context. Held for the life of the page because the thread pane remounts when
 * switching views, and a dismissed preview must stay dismissed until a new
 * session starts or the person explicitly minimizes the Browser to PiP.
 */
const dismissed = new Set<string>();
/**
 * Incremented when the person explicitly minimizes a thread's Browser to PiP,
 * signalling the preview to un-collapse even if it had previously been collapsed.
 */
const restoreRevisions = new Map<string, number>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function notify() {
  for (const listener of listeners) listener();
}

function liveContextIdFor(threadId: string): string | undefined {
  const live = [...(reports.get(threadId)?.values() ?? [])].find(
    (report) => report.contextId !== undefined,
  );
  return live?.contextId;
}

/** Reports the thread's Browser session; the returned function withdraws the report. */
export function reportBrowserActivity(threadId: string, report: BrowserActivityReport): () => void {
  const owner = Symbol(threadId);
  const forThread = reports.get(threadId) ?? new Map<symbol, BrowserActivityReport>();
  forThread.set(owner, report);
  reports.set(threadId, forThread);
  notify();
  return () => {
    forThread.delete(owner);
    if (forThread.size === 0 && reports.get(threadId) === forThread) reports.delete(threadId);
    notify();
  };
}

/** Dismisses the preview card of this session, for as long as the page lives. */
export function dismissBrowserCard(threadId: string, contextId: string): void {
  dismissed.add(`${threadId}:${contextId}`);
  notify();
}

/**
 * Dismisses the preview card of the thread's live session, whether or not the
 * Browser is in sight.
 */
export function dismissLiveBrowserCard(threadId: string): void {
  const contextId = liveContextIdFor(threadId);
  if (contextId !== undefined) dismissBrowserCard(threadId, contextId);
}

/**
 * Clears prior preview dismissal for a thread (or one specific session) and
 * marks an explicit minimize-to-PiP so the card opens expanded immediately.
 */
export function restoreBrowserCard(threadId: string, contextId?: string): void {
  if (contextId !== undefined) {
    dismissed.delete(`${threadId}:${contextId}`);
  } else {
    const prefix = `${threadId}:`;
    for (const key of dismissed) {
      if (key.startsWith(prefix)) dismissed.delete(key);
    }
  }
  restoreRevisions.set(threadId, (restoreRevisions.get(threadId) ?? 0) + 1);
  notify();
}

/** Whether the preview card for this exact thread session has been dismissed. */
export function isBrowserCardDismissed(threadId: string, contextId: string | undefined): boolean {
  return contextId !== undefined && dismissed.has(`${threadId}:${contextId}`);
}

/** Whether the thread's currently reported live Browser session has been dismissed. */
export function isLiveBrowserCardDismissed(threadId: string): boolean {
  const contextId = liveContextIdFor(threadId);
  return contextId !== undefined && dismissed.has(`${threadId}:${contextId}`);
}

export function browserCardRestoreRevision(threadId: string): number {
  return restoreRevisions.get(threadId) ?? 0;
}

/**
 * The context of the live session whose preview card is eligible to show: the
 * thread has a live Browser session, the Browser is out of sight, and the person
 * has not dismissed this session's preview card.
 */
export function agentBrowserCardContext(threadId: string | undefined): string | undefined {
  if (threadId === undefined) return undefined;
  const forThread = reports.get(threadId);
  if (forThread === undefined) return undefined;
  const all = [...forThread.values()];
  if (all.some((report) => report.inSight)) return undefined;
  const live = all.find((report) => report.contextId !== undefined);
  if (live?.contextId === undefined) return undefined;
  return dismissed.has(`${threadId}:${live.contextId}`) ? undefined : live.contextId;
}

export function useAgentBrowserCard(threadId: string | undefined): string | undefined {
  return useSyncExternalStore(
    subscribe,
    () => agentBrowserCardContext(threadId),
    () => undefined,
  );
}

export function useBrowserCardDismissed(threadId: string, contextId: string | undefined): boolean {
  return useSyncExternalStore(
    subscribe,
    () => isBrowserCardDismissed(threadId, contextId),
    () => false,
  );
}

export function useLiveBrowserCardDismissed(threadId: string): boolean {
  return useSyncExternalStore(
    subscribe,
    () => isLiveBrowserCardDismissed(threadId),
    () => false,
  );
}

export function useBrowserCardRestoreRevision(threadId: string): number {
  return useSyncExternalStore(
    subscribe,
    () => browserCardRestoreRevision(threadId),
    () => 0,
  );
}

/** Forgets every report, dismissal, and restore counter; tests start each case from a clean page. */
export function resetBrowserCardActivityForTests(): void {
  reports.clear();
  dismissed.clear();
  restoreRevisions.clear();
  notify();
}
