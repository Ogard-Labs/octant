/** The row at the top of a thread's transcript, and how far the reader is scrolled past its start. */
export interface ReadingPosition {
  readonly rowKey: string;
  readonly offset: number;
}

export interface ReadingPositions {
  readonly read: (thread: string) => ReadingPosition | undefined;
  /** Where the reader is now; undefined once they are back at the newest turn. */
  readonly keep: (thread: string, position: ReadingPosition | undefined) => void;
}

/**
 * In memory alone, like an unsent draft. A thread screen is mounted again
 * whenever the window changes between one and two columns (a fold or a
 * resize), and each mount opened on the newest turn, so a reader scrolled up
 * lost their place on every change.
 */
export function createReadingPositions(limit = 50): ReadingPositions {
  // A Map keeps its insertion order, so the first entry is the thread read longest ago.
  const kept = new Map<string, ReadingPosition>();
  return {
    read: (thread) => kept.get(thread),
    keep: (thread, position) => {
      kept.delete(thread);
      if (position === undefined) return;
      kept.set(thread, position);
      for (const oldest of kept.keys()) {
        if (kept.size <= limit) break;
        kept.delete(oldest);
      }
    },
  };
}

export const liveReadingPositions = createReadingPositions();
