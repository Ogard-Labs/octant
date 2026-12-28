/**
 * How long a computer may say nothing on a thread read before the phone gives
 * the read up. The computer ends a Chat stream itself after eight quiet seconds,
 * and a stream of a folder or a checkout turn brings at least a blank line every five
 * (an older computer answers a held Code read within five), so a longer silence
 * is a connection that died without a word (Wi-Fi left behind, the app put
 * away), which would leave its read open for good.
 */
export const SILENT_THREAD_READ_MS = 15_000;
/** A read of a whole window may be long on its way over a slow network. */
export const SILENT_WINDOW_READ_MS = 60_000;

/** Calls `onSilent` once nothing was heard for the limit; `heard` starts the wait again. */
export function watchForSilence(
  onSilent: () => void,
  limitMs = SILENT_THREAD_READ_MS,
): {
  readonly heard: () => void;
  readonly stop: () => void;
} {
  let timer = setTimeout(onSilent, limitMs);
  return {
    heard: () => {
      clearTimeout(timer);
      timer = setTimeout(onSilent, limitMs);
    },
    stop: () => clearTimeout(timer),
  };
}

/**
 * What `read` answers, or `silent` once it took the limit, so the caller can
 * read again. The read itself is left alone and may land later, so the reader
 * must drop what a newer read already replaced.
 */
export function orSilent<Answer, Silent>(
  read: Promise<Answer>,
  silent: Silent,
  limitMs = SILENT_THREAD_READ_MS,
): Promise<Answer | Silent> {
  return new Promise((resolve, reject) => {
    const watch = watchForSilence(() => resolve(silent), limitMs);
    read.then(resolve, reject).finally(watch.stop);
  });
}
