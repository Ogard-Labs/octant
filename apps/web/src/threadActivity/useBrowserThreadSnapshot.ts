import { decodeBrowserContextId } from "@octant/contracts";
import type { BrowserThreadId } from "@octant/contracts/browser-automation";
import type { BrowserAutomationSnapshot } from "@octant/contracts/browser-automation-rpc";
import {
  BrowserAutomationClientFailure,
  type BrowserAutomationClient,
} from "@octant/client-runtime/browser-automation-client";
import { useEffect, useRef, useState } from "react";
import { scheduleVisibleInterval } from "../polling/documentVisibility";

/** The slowest a preview of an unchanged page is asked for again. */
const MAX_UNCHANGED_POLL_MS = 5_000;

export interface BrowserThreadSnapshotOptions {
  readonly client: BrowserAutomationClient | undefined;
  readonly enabled: boolean;
  /**
   * Whether a picture is wanted. Without one the host answers from what it
   * already holds and takes no new picture, so a read costs next to nothing.
   * A read of one context says so either way: the host gives a headless page a
   * new picture unless the read says not to, and a native one only when asked.
   */
  readonly picture: boolean;
  /** Keeps a read only while the thread's Browser has a session in play. */
  readonly liveOnly: boolean;
  readonly pollIntervalMs?: number;
  readonly threadId: BrowserThreadId;
  /**
   * A page that lives in a Browser context of its own (one opened for itself,
   * not the thread's current context) is read by that context, as the Browser
   * tool reads it. The thread's current-context read leaves such contexts out,
   * so reading it for one would show another page or none.
   */
  readonly contextId?: string;
}

export interface BrowserThreadRead {
  readonly snapshot: BrowserAutomationSnapshot | undefined;
  /** A context read that found the context gone, refused, or stopped: say so, do not wait. */
  readonly unavailable: boolean;
  /**
   * The host itself said the context has ended, or that it holds no such
   * context any more, as against a read that could not be made. An ended
   * context does not come back, so there is nothing to ask it again for.
   */
  readonly ended: boolean;
}

/**
 * Reads what a thread's Browser shows, on the window's own schedule: once a
 * second while a picture is wanted and the session is live, every five seconds
 * otherwise, less and less often while nothing changes, and not at all while
 * the window is hidden. It reads; it never creates or rebinds a Browser
 * context, so a caller can show what the tool itself could show this window.
 */
export function useBrowserThreadSnapshot(
  options: BrowserThreadSnapshotOptions,
): BrowserAutomationSnapshot | undefined {
  return useBrowserThreadRead(options).snapshot;
}

/** The same read, also saying when a page's own context cannot be read any more. */
export function useBrowserThreadRead(options: BrowserThreadSnapshotOptions): BrowserThreadRead {
  const { client, contextId, enabled, liveOnly, picture, threadId } = options;
  const [snapshot, setSnapshot] = useState<BrowserAutomationSnapshot>();
  const [unavailable, setUnavailable] = useState<"ended" | "unread" | false>(false);
  const signature = useRef("");
  const polledActivity = picture && snapshot !== undefined && isBrowserActivity(snapshot);
  const pollIntervalMs = options.pollIntervalMs ?? (polledActivity ? 1_000 : 5_000);

  useEffect(() => {
    if (!enabled || client === undefined) {
      signature.current = "";
      setSnapshot(undefined);
      setUnavailable(false);
      return;
    }
    const controller = new AbortController();
    let inFlight = false;
    let unchangedReads = 0;
    let dueAt = 0;
    // Set by the read that finds the context ended. It does not come back, so
    // the reads stop here, not when the caller next draws and turns them off.
    let ended = false;
    /** Resolves to whether the read changed what the preview would show. */
    const load = async (): Promise<boolean> => {
      try {
        const next =
          contextId === undefined
            ? await client.inspectThread(
                picture ? { threadId } : { threadId, freshPicture: false },
                controller.signal,
              )
            : await client.inspect(
                { contextId: decodeBrowserContextId(contextId), threadId, freshPicture: picture },
                controller.signal,
              );
        if (controller.signal.aborted) return true;
        // A context that is no longer there, or no longer running, is read as
        // gone: the preview says so instead of holding a picture of nothing.
        // A failed action is not that. Its context is still running and its
        // next action clears the failure, so that read is kept like any other.
        if (contextId !== undefined && browserContextEnded(next)) {
          ended = true;
          signature.current = "gone";
          setSnapshot(undefined);
          setUnavailable("ended");
          return true;
        }
        setUnavailable(false);
        const kept =
          String(next.threadId) === String(threadId) && (!liveOnly || isBrowserActivity(next))
            ? next
            : undefined;
        const readSignature = browserPictureSignature(kept);
        if (readSignature === signature.current) return false;
        signature.current = readSignature;
        setSnapshot(kept);
        return true;
      } catch (error) {
        if (controller.signal.aborted || isAbortError(error)) return true;
        signature.current = browserPictureSignature(undefined);
        setSnapshot(undefined);
        // A page's own context that cannot be read is gone for the preview; the
        // thread's current-context read has nothing to say here. The host
        // forgets a context as it ends, so its refusal to know one is that
        // context's end and no failed read.
        ended = contextId !== undefined && browserContextForgotten(error);
        setUnavailable(contextId === undefined ? false : ended ? "ended" : "unread");
        return true;
      }
    };
    const refresh = async () => {
      // A page that has not changed is asked about less and less often, down
      // to one look every few seconds, so a still page costs next to nothing.
      if (ended || inFlight || Date.now() < dueAt) return;
      inFlight = true;
      try {
        unchangedReads = (await load()) ? 0 : unchangedReads + 1;
      } finally {
        inFlight = false;
      }
      dueAt =
        Date.now() +
        Math.min(
          Math.max(pollIntervalMs, MAX_UNCHANGED_POLL_MS),
          pollIntervalMs * 2 ** Math.min(unchangedReads, 3),
        );
    };
    // Paused while the window is hidden: a preview nobody can see takes no
    // pictures.
    const stop = scheduleVisibleInterval(() => void refresh(), pollIntervalMs, {
      runImmediately: true,
    });
    return () => {
      controller.abort();
      stop();
    };
  }, [client, contextId, enabled, liveOnly, picture, pollIntervalMs, threadId]);

  return {
    snapshot:
      enabled && snapshot !== undefined && String(snapshot.threadId) === String(threadId)
        ? snapshot
        : undefined,
    unavailable: enabled && unavailable !== false,
    ended: enabled && unavailable === "ended",
  };
}

/**
 * Whether a read of one context found it ended. The host answers without a
 * context where it is not this thread's and window's, or its authority is
 * gone, and a record that has stopped, expired or failed never leaves that
 * state. A failure beside a running context says only that an action failed.
 */
function browserContextEnded(snapshot: BrowserAutomationSnapshot): boolean {
  const state = snapshot.context?.state;
  return state === undefined || state === "stopped" || state === "expired" || state === "failed";
}

/**
 * Whether the host refused a read because it holds no such context. It forgets
 * a context as it ends (closed, expired, its authority gone) and all of them
 * when Octant starts again, so this is how a page's end is mostly heard of.
 * Any other failure may be the read itself and is asked again.
 */
function browserContextForgotten(error: unknown): boolean {
  return error instanceof BrowserAutomationClientFailure && error.category === "stale";
}

export function isBrowserActivity(snapshot: BrowserAutomationSnapshot): boolean {
  const active = (state: string | undefined) =>
    state === "creating" || state === "active" || state === "stopping" || state === "failed";
  if (snapshot.contexts !== undefined && snapshot.contexts.length > 0) {
    return snapshot.contexts.some((entry) => active(entry.context.state));
  }
  return active(snapshot.context?.state);
}

/**
 * What a preview would draw from a read. Two reads with the same signature
 * are one picture, so the second is not a change and costs no render; the
 * observation's own revision moves on every look and says nothing about the page.
 */
function browserPictureSignature(snapshot: BrowserAutomationSnapshot | undefined): string {
  if (snapshot === undefined) return "none";
  return JSON.stringify([
    snapshot.status,
    snapshot.context?.contextId,
    snapshot.context?.state,
    snapshot.contexts?.length,
    snapshot.observation?.url,
    snapshot.observation?.title,
    snapshot.observation?.stale,
    snapshot.observation?.viewport?.width,
    snapshot.observation?.viewport?.height,
    snapshot.observation?.screenshotDataUrl,
    snapshot.waitingForPerson,
  ]);
}

function isAbortError(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && "name" in error && error.name === "AbortError"
  );
}
