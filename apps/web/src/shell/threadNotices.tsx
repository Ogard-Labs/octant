import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ComposerNoticeItem } from "../composer/ComposerNotice";
import { OctantButton } from "../ui/base/OctantButton";

/** What one thread says about something that happened in it, above its composer. */
export interface ThreadNotice {
  readonly tone: "neutral" | "warning" | "danger";
  readonly text: string;
  readonly action?: { readonly label: string; readonly onSelect: () => void };
  /**
   * A fact that passes by itself (a setting changed) is the composer's quiet
   * line and leaves after a moment. Anything else is a card until dismissed.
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

interface ThreadNoticeSlot {
  readonly held: ReadonlyMap<string, HeldThreadNotice>;
  readonly dismiss: (threadId: string, id: number) => void;
}

const ThreadNoticeContext = createContext<ThreadNoticeSlot | undefined>(undefined);

/**
 * The window's thread notices: one at a time per thread, drawn by that thread's
 * composer. An alert about a thread goes with the thread, where the person who
 * caused it is looking, instead of standing in the window's notice stack.
 */
export function useThreadNoticeStore(): {
  readonly slot: ThreadNoticeSlot;
  readonly say: (threadId: string, notice: ThreadNotice) => void;
} {
  const [held, setHeld] = useState<ReadonlyMap<string, HeldThreadNotice>>(new Map());
  const dismiss = useCallback((threadId: string, id: number) => {
    setHeld((current) => {
      if (current.get(threadId)?.id !== id) return current;
      const next = new Map(current);
      next.delete(threadId);
      return next;
    });
  }, []);
  const say = useCallback((threadId: string, notice: ThreadNotice) => {
    setHeld((current) => {
      const next = new Map(current);
      next.set(threadId, { ...notice, id: (current.get(threadId)?.id ?? 0) + 1 });
      return next;
    });
  }, []);
  // One timer per passing notice, started when the notice arrives. Saying or
  // dismissing something in another thread must not restart this one's clock.
  const timers = useRef(new Map<string, { readonly id: number; readonly handle: number }>());
  useEffect(() => {
    for (const [threadId, timer] of timers.current) {
      const notice = held.get(threadId);
      if (notice?.passing === true && notice.id === timer.id) continue;
      window.clearTimeout(timer.handle);
      timers.current.delete(threadId);
    }
    for (const [threadId, notice] of held) {
      if (notice.passing !== true || timers.current.has(threadId)) continue;
      timers.current.set(threadId, {
        id: notice.id,
        handle: window.setTimeout(() => dismiss(threadId, notice.id), PASSING_NOTICE_MS),
      });
    }
  }, [dismiss, held]);
  useEffect(
    () => () => {
      for (const timer of timers.current.values()) window.clearTimeout(timer.handle);
      timers.current.clear();
    },
    [],
  );
  const slot = useMemo(() => ({ held, dismiss }), [held, dismiss]);
  return { slot, say };
}

export const ThreadNoticeProvider = ThreadNoticeContext.Provider;

const NO_NOTICES: ReadonlyArray<ComposerNoticeItem> = [];

/** The notice this thread's composer draws for what happened in the thread, if any. */
export function useThreadNotices(threadId: string): ReadonlyArray<ComposerNoticeItem> {
  const slot = useContext(ThreadNoticeContext);
  const notice = slot?.held.get(threadId);
  const dismiss = slot?.dismiss;
  return useMemo(() => {
    if (notice === undefined || dismiss === undefined) return NO_NOTICES;
    return [
      {
        key: "thread-notice",
        tone: notice.tone,
        text: notice.text,
        ...(notice.passing === true
          ? { transient: true as const }
          : {
              action: (
                <>
                  {notice.action === undefined ? null : (
                    <OctantButton
                      onClick={notice.action.onSelect}
                      type="button"
                      variant="secondary"
                    >
                      {notice.action.label}
                    </OctantButton>
                  )}
                  <OctantButton
                    onClick={() => dismiss(threadId, notice.id)}
                    type="button"
                    variant="secondary"
                  >
                    Dismiss
                  </OctantButton>
                </>
              ),
            }),
      },
    ];
  }, [dismiss, notice, threadId]);
}
