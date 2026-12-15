/**
 * The window that opens at launch loads its renderer while the host is still
 * starting. Its capability is already in the renderer's arguments, but the
 * host learns of it only when the desktop registers it, so until then the
 * window is held: its preload waits on `answer` and the renderer is given no
 * host address. A held window is released once its authority is registered, or
 * refused when the host never starts or the registration fails.
 */
export interface WindowStartupAnswer {
  /** The host address, for a page that was loaded before the host had one. */
  readonly serverUrl?: string;
}

interface HeldWindow {
  readonly settled: Promise<WindowStartupAnswer>;
  readonly release: (answer: WindowStartupAnswer) => void;
  readonly refuse: () => void;
}

export const WINDOW_START_REFUSED = "Octant could not start.";

export function createWindowStartupGate() {
  const held = new Map<number, HeldWindow>();

  const take = (webContentsId: number): HeldWindow | undefined => {
    const window = held.get(webContentsId);
    held.delete(webContentsId);
    return window;
  };

  return Object.freeze({
    hold: (webContentsId: number): void => {
      if (held.has(webContentsId)) return;
      let release: (answer: WindowStartupAnswer) => void = () => undefined;
      let refuse: () => void = () => undefined;
      const settled = new Promise<WindowStartupAnswer>((resolve, reject) => {
        release = resolve;
        refuse = () => reject(new Error(WINDOW_START_REFUSED));
      });
      // A renderer that has not asked yet must not turn a refusal into an
      // unhandled rejection; it still receives the refusal when it asks.
      void settled.catch(() => undefined);
      held.set(webContentsId, { settled, release, refuse });
    },
    holds: (webContentsId: number): boolean => held.has(webContentsId),
    holdsAny: (): boolean => held.size > 0,
    release: (webContentsId: number, serverUrl: string): void => {
      take(webContentsId)?.release(Object.freeze({ serverUrl }));
    },
    refuse: (webContentsId: number): void => {
      take(webContentsId)?.refuse();
    },
    /**
     * What the window's preload is told. A held window waits for its outcome; a
     * window that was never held was registered before it loaded, so it is
     * answered only when `registered` confirms it still owns an authority.
     *
     * A held window already `gone` when it is refused (closed, or its page
     * killed, while the host started) is answered `null`, which its preload
     * reads as a refusal, instead of with an error: no page is left to read
     * either, and Electron logs a rejected answer as "Octant could not start."
     * although nothing failed.
     */
    answer: async (
      webContentsId: number,
      registered: () => void,
      gone: () => boolean,
    ): Promise<WindowStartupAnswer | null> => {
      const window = held.get(webContentsId);
      if (window !== undefined) {
        return window.settled.catch((error: unknown) => {
          if (gone()) return null;
          throw error;
        });
      }
      try {
        registered();
      } catch {
        throw new Error(WINDOW_START_REFUSED);
      }
      return Object.freeze({});
    },
  });
}

export type WindowStartupGate = ReturnType<typeof createWindowStartupGate>;

/**
 * The network half of the hold. The renderer has no host address while it is
 * held, but its capability is in its arguments, so a request it sends anyway
 * over a scheme that can reach the host (HTTP or a WebSocket, whatever started
 * it) is cancelled before it leaves the process. Only the development
 * renderer's own origin, which serves the page, stays reachable; the packaged
 * page and its assets load from `file:`.
 */
export function refusesHeldRendererRequest(input: {
  readonly gate: Pick<WindowStartupGate, "holds">;
  readonly webContentsId: number | undefined;
  readonly url: string;
  readonly developmentOrigin?: string;
}): boolean {
  if (input.webContentsId === undefined || !input.gate.holds(input.webContentsId)) return false;
  let url: URL;
  try {
    url = new URL(input.url);
  } catch {
    return true;
  }
  const httpProtocol = HOST_REACHING_PROTOCOLS.get(url.protocol);
  if (httpProtocol === undefined) return false;
  if (input.developmentOrigin === undefined) return true;
  return `${httpProtocol}//${url.host}` !== input.developmentOrigin;
}

/** Each scheme that can reach a host, with the HTTP scheme its origin is judged by. */
const HOST_REACHING_PROTOCOLS: ReadonlyMap<string, string> = new Map([
  ["http:", "http:"],
  ["https:", "https:"],
  ["ws:", "http:"],
  ["wss:", "https:"],
]);
