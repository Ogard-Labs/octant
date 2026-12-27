import type { ReadAloudPlayback, ReadAloudPlayerPort } from "../voice/readAloudPlayerPort";
import type { ReadAloudDemo } from "../voice/useMobileReadAloud";

/** About how much of a reply a voice reads in a second. */
const LETTERS_A_SECOND = 15;

/**
 * A speaker without a sound: it takes as long over a piece as a voice would,
 * so Pause, Resume and Stop can be tried where there is no computer to read.
 */
export function createSilentReadAloudPlayer(): ReadAloudPlayerPort {
  let left = 0;
  let resumedAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let current:
    | {
        readonly end: (how: ReadAloudPlayback) => void;
        readonly onPaused: (paused: boolean) => void;
      }
    | undefined;
  const run = () => {
    resumedAt = Date.now();
    timer = setTimeout(() => current?.end("ended"), left);
  };
  return {
    available: true,
    play: (audio, _mediaType, onStarted, speed, onPaused) =>
      new Promise((resolve) => {
        left = (audio.byteLength / LETTERS_A_SECOND / speed) * 1_000;
        current = {
          onPaused,
          end: (how) => {
            clearTimeout(timer);
            current = undefined;
            resolve(how);
          },
        };
        onStarted();
        run();
      }),
    pause() {
      if (current === undefined) return;
      clearTimeout(timer);
      left = Math.max(0, left - (Date.now() - resumedAt));
      current.onPaused(true);
    },
    resume() {
      if (current === undefined) return;
      run();
      current.onPaused(false);
    },
    name() {},
    async stop() {
      current?.end("stopped");
    },
  };
}

export const mockReadAloud: ReadAloudDemo = {
  player: createSilentReadAloudPlayer(),
  synthesize: async (text) => ({
    status: "audio",
    audio: new TextEncoder().encode(text),
    mediaType: "audio/mpeg",
  }),
};
