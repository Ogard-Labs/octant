import type { ContextClient, ExternalContentThread } from "@octant/client-runtime/context-client";
import type {
  ThreadExternalContentSource,
  ThreadExternalContentState,
} from "@octant/contracts/content-provenance";
import { OutsideContent } from "../ui/icons";
import {
  createContext,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { absoluteTimeFormatter } from "../lib/relativeTime";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { describeOutsideContentReads } from "@octant/domain";
import "./outside-content-notice.css";

const ReviewOutsideContentDialog = lazy(() =>
  import("./ReviewOutsideContentDialog").then((module) => ({
    default: module.ReviewOutsideContentDialog,
  })),
);

/**
 * The thread a pane shows, for the composer inside it. Absent where a composer
 * has no thread yet, where the thread lives on another host, and wherever the
 * session does not act as the host's person.
 */
export interface OutsideContentThread extends ExternalContentThread {
  readonly client: ContextClient;
}

interface OutsideContentMark {
  /** Whether the thread has read outside content since its mark was last cleared. */
  readonly marked: boolean;
  /** How many times it has read some. */
  readonly reads: number;
  /** Whether the mark has any effect: it asks nothing at Full access. */
  readonly effective: boolean;
  /** The access control reports whether the thread is at Full access. */
  readonly reportFullAccess: (fullAccess: boolean) => void;
  /** A turn is running or messages are queued: a clear would be refused. */
  readonly reportBusy: (busy: boolean) => void;
  /** Opens the review dialog; focus returns to `opener` when it closes. */
  readonly review: (opener: HTMLElement | null) => void;
}

const OutsideContentMarkContext = createContext<OutsideContentMark | undefined>(undefined);

/**
 * Owns the mark of the thread a pane shows, for the two places that say it
 * (the Environment panel's row and the icon in the composer's row) and for the
 * one review dialog both open. Server-owned: this only reads the mark and
 * sends the person's clear. Any session the host does not take as its own
 * person is refused the read, so it never shows a mark.
 */
export function OutsideContentProvider(props: {
  readonly thread: OutsideContentThread | undefined;
  readonly children: ReactNode;
}) {
  const { thread } = props;
  if (thread === undefined || !thread.client.externalContentAvailable) {
    return <>{props.children}</>;
  }
  return (
    <OutsideContentOwner
      client={thread.client}
      key={`${thread.mode}:${thread.threadId}`}
      mode={thread.mode}
      threadId={thread.threadId}
    >
      {props.children}
    </OutsideContentOwner>
  );
}

function OutsideContentOwner(props: OutsideContentThread & { readonly children: ReactNode }) {
  const { client, mode, threadId } = props;
  const [state, setState] = useState<ThreadExternalContentState>();
  const [fullAccess, setFullAccess] = useState(false);
  const [busy, setBusy] = useState(false);
  // The newest version accepted. A read answers whenever it likes, so one begun
  // before a clear can arrive after it; the aggregate version says it is older,
  // and it is dropped instead of bringing the mark back.
  const acceptedVersion = useRef(-1);
  const accept = useCallback((next: ThreadExternalContentState) => {
    if (next.version < acceptedVersion.current) return;
    acceptedVersion.current = next.version;
    setState(next);
  }, []);
  const [reviewing, setReviewing] = useState<ThreadExternalContentState>();
  const opener = useRef<HTMLElement | null>(null);

  // A turn is what takes outside content in, so the mark is read again when
  // one starts and when it settles, not on a timer.
  useEffect(() => {
    const controller = new AbortController();
    client
      .readExternalContent({ mode, threadId }, controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) accept(next);
      })
      // Without a read the mark keeps what it last knew; the clear itself names
      // the version it needs and the host refuses a stale one.
      .catch(() => undefined);
    return () => controller.abort();
  }, [client, mode, threadId, busy, accept]);

  const marked = state?.externalContentIngested === true;
  const value: OutsideContentMark = {
    marked,
    reads: state?.ingestionCount ?? 0,
    effective: !fullAccess,
    reportFullAccess: setFullAccess,
    reportBusy: setBusy,
    review: (from) => {
      if (state === undefined || !state.externalContentIngested) return;
      opener.current = from;
      setReviewing(state);
    },
  };

  return (
    <OutsideContentMarkContext value={value}>
      {props.children}
      <OctantDialogPresence>
        {reviewing === undefined ? null : (
          <Suspense fallback={null}>
            <ReviewOutsideContentDialog
              busy={busy}
              client={client}
              effective={!fullAccess}
              initial={reviewing}
              mode={mode}
              onClose={() => setReviewing(undefined)}
              onSettled={(next) => {
                accept(next);
                setReviewing(undefined);
              }}
              restoreFocus={opener}
              threadId={threadId}
            />
          </Suspense>
        )}
      </OctantDialogPresence>
    </OutsideContentMarkContext>
  );
}

/** Tells the mark whether a turn is running, from the composer that knows. */
export function useReportOutsideContentBusy(busy: boolean): void {
  const report = useContext(OutsideContentMarkContext)?.reportBusy;
  useEffect(() => report?.(busy), [report, busy]);
}

/** Tells the mark whether the thread runs at Full access (where the mark asks nothing). */
export function useReportOutsideContentFullAccess(fullAccess: boolean): void {
  const report = useContext(OutsideContentMarkContext)?.reportFullAccess;
  useEffect(() => {
    report?.(fullAccess);
    return () => report?.(false);
  }, [report, fullAccess]);
}

// It says what the mark is and nothing about what asks: what asks depends on
// the level, Strict and whether the tool is Octant's or the provider's, and the
// Review dialog says that precisely.
const MARK_TOOLTIP =
  "This thread read content from outside Octant, such as a web page, a tool's result or an issue. Text like that can carry instructions aimed at the agent. Click to review.";

/**
 * The mark in the composer's trailing control cluster while the mark has
 * effect: the neutral status chip with the outside-content glyph and the words
 * "Outside content". It was amber once, which read as a wait on the person,
 * and its whole tooltip was its name; its name is now short and the tooltip
 * says why. At Full access nothing shows. Callers that own the full-access
 * state may pass `fullAccess` directly; otherwise the mark reads the reported
 * state from `useReportOutsideContentFullAccess`.
 */
export function ComposerOutsideContentMark(props: { readonly fullAccess?: boolean }) {
  const mark = useContext(OutsideContentMarkContext);
  const report = mark?.reportFullAccess;
  const { fullAccess } = props;
  useEffect(() => {
    if (fullAccess === undefined) return;
    report?.(fullAccess);
    return () => report?.(false);
  }, [report, fullAccess]);
  const suppressed = fullAccess !== undefined ? fullAccess : mark?.effective === false;
  if (mark === undefined || !mark.marked || suppressed) return null;
  return (
    <OctantTooltip label={MARK_TOOLTIP}>
      <OctantButton
        aria-label="Outside content, review"
        className="octant-status-chip outside-content-mark"
        data-tone="neutral"
        onClick={(event) => mark.review(event.currentTarget)}
        type="button"
        variant="bare"
      >
        <OutsideContent aria-hidden="true" className="outside-content-mark__icon" size={16} />
        <span className="outside-content-mark__label">Outside content</span>
      </OctantButton>
    </OctantTooltip>
  );
}

/**
 * The thread's Environment row while it carries the mark: how many times it
 * read outside content, and Review. Its mark takes the strong ink only while
 * the mark has effect.
 */
export function OutsideContentRow() {
  const mark = useContext(OutsideContentMarkContext);
  if (mark === undefined || !mark.marked) return null;
  return (
    <section
      aria-label="Outside content"
      className="outside-content-row"
      data-effective={mark.effective ? "true" : "false"}
    >
      <OutsideContent aria-hidden="true" className="outside-content-row__icon" size={16} />
      <span className="outside-content-row__text">
        Outside content · read {mark.reads === 1 ? "once" : `${String(mark.reads)} times`}
      </span>
      <OctantButton
        className="outside-content-row__action"
        onClick={(event) => mark.review(event.currentTarget)}
        size="sm"
        type="button"
        variant="ghost"
      >
        Review
      </OctantButton>
    </section>
  );
}

/** How often and when a source was read; a row recorded before times were kept shows none. */
export function describeReads(source: ThreadExternalContentSource): string {
  return describeOutsideContentReads(source, time);
}

function time(at: string | undefined): string | undefined {
  if (at === undefined) return undefined;
  const parsed = new Date(at);
  return Number.isNaN(parsed.getTime()) ? undefined : absoluteTimeFormatter.format(parsed);
}
