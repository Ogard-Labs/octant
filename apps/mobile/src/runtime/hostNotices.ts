import { createContext, useContext, useMemo } from "react";
import type { MobileInboxMode } from "@octant/client-runtime";
import type { PollFollow } from "./pollWhileActive";

/** What one notice of a computer's change stream says may have moved there. */
export interface HostNotice {
  /** An ask that computer holds started or stopped waiting. */
  readonly asks: boolean;
  /** The modes whose threads moved. */
  readonly modes: "all" | ReadonlySet<MobileInboxMode>;
}

/** Which computers' change streams the phone holds open, and what they say. */
export interface HostNotices {
  readonly isOpen: (hostId: string) => boolean;
  /** Calls `listener` with every notice of one computer; the returned function stops it. */
  readonly subscribe: (hostId: string, listener: (notice: HostNotice) => void) => () => void;
}

const EVERYTHING: HostNotice = { asks: true, modes: "all" };

/** The one place the change streams report to, for whatever is on screen to read. */
export class HostNoticeBoard implements HostNotices {
  readonly #open = new Set<string>();
  readonly #listeners = new Map<string, Set<(notice: HostNotice) => void>>();

  readonly isOpen = (hostId: string): boolean => this.#open.has(hostId);

  readonly subscribe = (hostId: string, listener: (notice: HostNotice) => void): (() => void) => {
    const listeners = this.#listeners.get(hostId) ?? new Set();
    this.#listeners.set(hostId, listeners);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0 && this.#listeners.get(hostId) === listeners) {
        this.#listeners.delete(hostId);
      }
    };
  };

  /** A stream that did not resume may have missed anything, so everything is read once. */
  opened(hostId: string, resumed: boolean): void {
    this.#open.add(hostId);
    if (!resumed) this.told(hostId, EVERYTHING);
  }

  told(hostId: string, notice: HostNotice): void {
    for (const listener of this.#listeners.get(hostId) ?? []) listener(notice);
  }

  dropped(hostId: string): void {
    this.#open.delete(hostId);
  }
}

/** Without a provider no computer is followed, and every poll keeps its own timer. */
export const HostNoticesContext = createContext<HostNotices>({
  isOpen: () => false,
  subscribe: () => () => undefined,
});

/** How long an open thread's asks go unread while their computer's stream is open and quiet. */
export const FOLLOWED_ASKS_QUIET_MS = 30_000;
/** The same for asks that a computer on an older version does not announce. */
export const UNANNOUNCED_ASKS_QUIET_MS = 10_000;

/**
 * One computer's stream as a poll of its asks follows it. `mode` adds the
 * notices that a thread of that mode moved, for asks its turns hold.
 */
export function askFollow(
  notices: HostNotices,
  hostId: string,
  options: {
    readonly mode?: MobileInboxMode | undefined;
    readonly quietMs?: number | undefined;
  } = {},
): PollFollow {
  const { mode, quietMs = FOLLOWED_ASKS_QUIET_MS } = options;
  return {
    quietMs,
    isOpen: () => notices.isOpen(hostId),
    subscribe: (listener) =>
      notices.subscribe(hostId, ({ asks, modes }) => {
        if (asks || (mode !== undefined && (modes === "all" || modes.has(mode)))) listener();
      }),
  };
}

export function useAskFollow(
  hostId: string,
  options: {
    readonly mode?: MobileInboxMode | undefined;
    readonly quietMs?: number | undefined;
  } = {},
): PollFollow {
  const notices = useContext(HostNoticesContext);
  const { mode, quietMs } = options;
  return useMemo(
    () => askFollow(notices, hostId, { mode, quietMs }),
    [notices, hostId, mode, quietMs],
  );
}
