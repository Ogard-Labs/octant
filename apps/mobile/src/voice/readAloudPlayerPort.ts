/** How one piece of audio ended; `stopped` is the person's or the app's own doing. */
export type ReadAloudPlayback = "ended" | "stopped" | "failed";

/**
 * The phone's speaker for a reply read aloud. `play` holds the audio only
 * while it plays: it calls `onStarted` once sound begins, and resolves when the
 * piece ends, is stopped or fails, having deleted whatever it wrote.
 */
export interface ReadAloudPlayerPort {
  readonly available: boolean;
  readonly play: (
    audio: Uint8Array,
    mediaType: string,
    onStarted: () => void,
    /** 1 is the voice's own pace; the pitch stays as it is at any speed. */
    speed: number,
  ) => Promise<ReadAloudPlayback>;
  readonly stop: () => Promise<void>;
}

/** A build or platform without a player: Read aloud is never shown. */
export function createUnavailableReadAloudPlayerPort(): ReadAloudPlayerPort {
  return {
    available: false,
    async play() {
      return "failed";
    },
    async stop() {},
  };
}
