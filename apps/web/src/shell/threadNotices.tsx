import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { ComposerNoticeItem } from "../composer/ComposerNotice";
import { OctantButton } from "../ui/base/OctantButton";

/** What one thread says about something that happened in it, above its composer. */
export interface ThreadNotice {
  readonly tone: "neutral" | "warning" | "danger";
  /** What happened, in a few words that stand first: "Couldn't send the first message". */
  readonly title?: string;
  readonly text: string;
  readonly action?: { readonly label: string; readonly onSelect: () => void };
  /**
   * A fact that passes by itself (a setting changed) is the composer's quiet
   * line and leaves after a moment. Anything else is the pill until dismissed.
   */
  readonly passing?: true;
}

export function browserFallbackNotice(open: () => void): ThreadNotice {
  return {
    tone: "warning",
    text: "Octant sent the link to your browser because it couldn’t open it here.",
    action: { label: "Open in browser", onSelect: open },
  };
}

interface HeldThreadNotice extends ThreadNotice {
  readonly id: number;
}

/** How long a passing line stays. */
const PASSING_NOTICE_MS = 4_000;

type HeldThreadNotices = ReadonlyMap<string, ReadonlyArray<HeldThreadNotice>>;

interface ThreadNoticeSlot {
  /** What each thread has said and nobody has put away, newest first. */
  readonly held: HeldThreadNotices;
  readonly say: (threadId: string, notice: ThreadNotice) => void;
  readonly dismiss: (threadId: string, id: number) => void;
}

const ThreadNoticeContext = createContext<ThreadNoticeSlot | undefined>(undefined);

/** Said again word for word, a message is the same message, not a second one. */
function saysTheSame(a: ThreadNotice, b: ThreadNotice): boolean {
  return a.tone === b.tone && a.title === b.title && a.text === b.text;
}

/**
 * The window's thread notices, drawn by each thread's composer. An alert about
 * a thread goes with the thread, where the person who caused it is looking,
 * instead of standing in the window's notice stack. A thread holds every
 * message until it is dismissed, so a later one never takes away a failure
 * nobody has read; only a passing line gives way to the next passing line.
 */
export function useThreadNoticeStore(): {
  readonly slot: ThreadNoticeSlot;
  readonly say: (threadId: string, notice: ThreadNotice) => void;
} {
  const [held, setHeld] = useState<HeldThreadNotices>(new Map());
  const lastId = useRef(0);
  const dismiss = useCallback((threadId: string, id: number) => {
    setHeld((current) => {
      const standing = current.get(threadId) ?? [];
      const left = standing.filter((notice) => notice.id !== id);
      if (left.length === standing.length) return current;
      const next = new Map(current);
      if (left.length === 0) next.delete(threadId);
      else next.set(threadId, left);
      return next;
    });
  }, []);
  const say = useCallback((threadId: string, notice: ThreadNotice) => {
    lastId.current += 1;
    const said: HeldThreadNotice = { ...notice, id: lastId.current };
    setHeld((current) => {
      const others = (current.get(threadId) ?? []).filter((standing) =>
        said.passing === true
          ? standing.passing !== true
          : standing.passing === true || !saysTheSame(standing, said),
      );
      return new Map(current).set(threadId, [said, ...others]);
    });
  }, []);
  // One timer per passing notice, started when the notice arrives. Saying or
  // dismissing something in another thread must not restart this one's clock.
  const timers = useRef(new Map<number, number>());
  useEffect(() => {
    const passing = new Map(
      [...held].flatMap(([threadId, notices]) =>
        notices
          .filter((notice) => notice.passing === true)
          .map((notice) => [notice.id, threadId] as const),
      ),
    );
    for (const [id, handle] of timers.current) {
      if (passing.has(id)) continue;
      window.clearTimeout(handle);
      timers.current.delete(id);
    }
    for (const [id, threadId] of passing) {
      if (timers.current.has(id)) continue;
      timers.current.set(
        id,
        window.setTimeout(() => dismiss(threadId, id), PASSING_NOTICE_MS),
      );
    }
  }, [dismiss, held]);
  useEffect(
    () => () => {
      for (const handle of timers.current.values()) window.clearTimeout(handle);
      timers.current.clear();
    },
    [],
  );
  const slot = useMemo(() => ({ held, say, dismiss }), [held, say, dismiss]);
  return { slot, say };
}

export const ThreadNoticeProvider = ThreadNoticeContext.Provider;

/**
 * Holds the thread notices of a workspace that may stand in no window of its
 * own (a paired browser's), so what a request there comes to is still said.
 * Inside a window, the window's own notices are used.
 */
export function ThreadNoticesWithoutWindow(props: { readonly children: ReactNode }) {
  const around = useContext(ThreadNoticeContext);
  const own = useThreadNoticeStore();
  return (
    <ThreadNoticeContext.Provider value={around ?? own.slot}>
      {props.children}
    </ThreadNoticeContext.Provider>
  );
}

/**
 * Lets a part of a thread's pane that is about to leave the page (a request
 * the host already ended) say so in that thread's pill.
 */
export function useSayInThread(): ((threadId: string, notice: ThreadNotice) => void) | undefined {
  return useContext(ThreadNoticeContext)?.say;
}

const NO_NOTICES: ReadonlyArray<ComposerNoticeItem> = [];

/** What this thread's composer draws for what happened in the thread, newest first. */
export function useThreadNotices(threadId: string): ReadonlyArray<ComposerNoticeItem> {
  const slot = useContext(ThreadNoticeContext);
  const held = slot?.held.get(threadId);
  const dismiss = slot?.dismiss;
  return useMemo(() => {
    if (held === undefined || dismiss === undefined) return NO_NOTICES;
    return held.map((notice) => ({
      key: `thread-notice-${String(notice.id)}`,
      tone: notice.tone,
      ...(notice.title === undefined ? {} : { title: notice.title }),
      text: notice.text,
      ...(notice.passing === true
        ? { transient: true as const }
        : { onDismiss: () => dismiss(threadId, notice.id) }),
      ...(notice.passing === true || notice.action === undefined
        ? {}
        : {
            action: (
              <OctantButton
                onClick={notice.action.onSelect}
                size="sm"
                type="button"
                variant="secondary"
              >
                {notice.action.label}
              </OctantButton>
            ),
          }),
    }));
  }, [dismiss, held, threadId]);
}
