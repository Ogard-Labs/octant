import type {
  CodeBoardQuery,
  CodeBoardView,
  WorkBoardQuery,
  WorkBoardView,
} from "@octant/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";
import { readThreadBoard, type BoardEntry } from "../threadBoard/readThreadBoard";

/** The window's own board reads, for the one read Home makes of its checkout and folder threads. */
export interface HomeBoardSource {
  readonly loadCheckout: (query: CodeBoardQuery) => Promise<CodeBoardView>;
  /** Absent while the window's folder threads are off. */
  readonly loadFolder?: ((query: WorkBoardQuery) => Promise<WorkBoardView>) | undefined;
  /** Moves when a thread's facts may have changed; nothing here runs on a timer. */
  readonly revision: string;
}

/** What the host's board says of the checkout and folder threads, latest first. */
export interface HomeBoard {
  /** `failed` keeps whatever entries were read before. */
  readonly status: "loading" | "ready" | "failed";
  readonly entries: ReadonlyArray<BoardEntry>;
  /** When those entries came; absent until the board has answered. */
  readonly readAt?: number;
  readonly reread: () => void;
}

type BoardRead = Omit<HomeBoard, "reread">;

const UNREAD: BoardRead = { status: "loading", entries: [] };

function latestFirst(entries: ReadonlyArray<BoardEntry>): ReadonlyArray<BoardEntry> {
  return entries.toSorted((a, b) =>
    (b.lastMeaningfulActivityAt ?? "").localeCompare(a.lastMeaningfulActivityAt ?? ""),
  );
}

/**
 * The one board read behind Home's Finished, Recent work and pinned threads,
 * and the facts of its working rows. The page holds it, so the board is read
 * only while Home is open. A later read keeps the entries on screen until its
 * answer lands, and a read that fails keeps them for good: neither a slow
 * board nor a refused one blanks a section.
 */
export function useHomeBoard(source: HomeBoardSource): HomeBoard {
  const { loadCheckout, loadFolder, revision } = source;
  const [read, setRead] = useState<BoardRead>(UNREAD);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    let active = true;
    readThreadBoard({ version: 1 }, loadCheckout, loadFolder, "any").then(
      (answer) => {
        if (!active) return;
        const now = { entries: latestFirst(answer.cards), readAt: Date.now() };
        setRead((previous) =>
          answer.partial
            ? { ...(previous.entries.length > 0 ? previous : now), status: "failed" }
            : { ...now, status: "ready" },
        );
      },
      () => {
        if (active) setRead((previous) => ({ ...previous, status: "failed" }));
      },
    );
    return () => {
      active = false;
    };
  }, [asked, loadCheckout, loadFolder, revision]);
  const reread = useCallback(() => setAsked((count) => count + 1), []);
  return useMemo(() => ({ ...read, reread }), [read, reread]);
}
