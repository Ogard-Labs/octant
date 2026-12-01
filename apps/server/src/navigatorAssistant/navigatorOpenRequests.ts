import {
  MAX_PENDING_NAVIGATOR_OPENS,
  decodeNavigatorOpenRequest,
  type NavigatorOpenRequest,
  type WindowId,
} from "@octant/contracts";

/** A request no window took in this long is dropped: the person has moved on. */
const OPEN_REQUEST_LIFETIME_MS = 60_000;

/** What to show, before the host numbers the request. */
export type NavigatorOpenTarget = NavigatorOpenRequest extends infer Request
  ? Request extends { readonly requestId: string }
    ? Omit<Request, "requestId">
    : never
  : never;

export interface NavigatorOpenRequestsOptions {
  readonly uuid: () => string;
  readonly now: () => number;
  /** A request began to wait. Wired at composition to the change feed. */
  readonly onChanged?: () => void;
}

/**
 * What Navigator asked a window to show, held until that window takes it.
 *
 * The host cannot move a window; the window asks what to show and opens it
 * through its own navigation, under the rules a person's click meets. A
 * request reaches only the window whose turn made it, is handed over once,
 * and lapses unshown after a minute, so a thread never opens long after the
 * person asked for it.
 */
export class NavigatorOpenRequests {
  readonly #waiting = new Map<string, Array<{ request: NavigatorOpenRequest; at: number }>>();
  readonly #options: NavigatorOpenRequestsOptions;

  constructor(options: NavigatorOpenRequestsOptions) {
    this.#options = options;
  }

  /** False when the window already has as many unshown requests as it may hold. */
  request(windowId: WindowId, target: NavigatorOpenTarget): boolean {
    const key = String(windowId);
    const waiting = this.#fresh(key);
    if (waiting.length >= MAX_PENDING_NAVIGATOR_OPENS) return false;
    waiting.push({
      request: decodeNavigatorOpenRequest({ ...target, requestId: this.#options.uuid() }),
      at: this.#options.now(),
    });
    this.#waiting.set(key, waiting);
    this.#options.onChanged?.();
    return true;
  }

  /** Hands the window its requests, oldest first, and forgets them. */
  take(windowId: WindowId): ReadonlyArray<NavigatorOpenRequest> {
    const key = String(windowId);
    const waiting = this.#fresh(key);
    this.#waiting.delete(key);
    return waiting.map((entry) => entry.request);
  }

  revokeWindow(windowId: WindowId): void {
    this.#waiting.delete(String(windowId));
  }

  #fresh(key: string) {
    const cutoff = this.#options.now() - OPEN_REQUEST_LIFETIME_MS;
    return (this.#waiting.get(key) ?? []).filter((entry) => entry.at >= cutoff);
  }
}
