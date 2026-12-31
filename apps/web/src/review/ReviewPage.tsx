import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { CodeCheckChoice } from "../checkout/checkoutThreadCommands";
import { DiffStat } from "../ui/DiffStat";
import { SnoozeChoices } from "../projects/ThreadSnoozeDialog";
import { useSnoozeDialog, type SnoozeTarget } from "../projects/ThreadSnooze";
import "../styles/review.css";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import {
  describeChord,
  formatFinishedReceiptSendBackPrefill,
  matchPageKeybinding,
  type OctantKeybindingActionId,
  type OctantKeybindings,
} from "@octant/domain";
import type { ThreadFinishedReceipt } from "@octant/contracts";
import { FinishedReceiptCard } from "../finishedReceipts/FinishedReceiptCard";
import {
  Check,
  ClipboardCheck,
  Clock,
  CornerUpLeft,
  Minus,
  X,
  type IconComponent,
} from "../ui/icons";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ParsedDiffFile } from "../checkout/unifiedDiff";
import { useDiffDisplay } from "../checkout/diffDisplayMask";
import { UnifiedDiffList } from "../checkout/UnifiedDiffList";
import { useKeybindings } from "../keybindings/useKeybindings";
import { PendingRequestRow } from "../pendingRequests/PendingRequestRow";
import { pendingRequestKey } from "../pendingRequests/pendingRequests";
import {
  usePendingRequestRows,
  type PendingRequestRowsSource,
} from "../pendingRequests/usePendingRequestRows";
import { relativeTimeLabel } from "../lib/relativeTime";
import { isApplePlatform } from "../platform";
import { Surface, SurfaceHeader } from "../surface/SurfaceHeader";
import { AssistantMessageBody } from "../transcript/AssistantMessageBody";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantKbd } from "../ui/base/OctantKbd";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantPopover } from "../ui/base/OctantPopover";
import {
  REVIEW_CHECK_WORDS,
  orderReviewEntries,
  reviewEntryKey,
  type ReviewCheckKind,
  type ReviewEntry,
} from "./reviewModel";
import type {
  ReviewDiff,
  ReviewFacts,
  ReviewOctantCheck,
  ReviewReply,
  ReviewSource,
} from "./reviewSource";

/** What a host command answered: done, or refused in the host's own words. */
export type ReviewActionOutcome =
  | { readonly status: "ok" }
  | { readonly status: "refused"; readonly message: string };

export interface ReviewPageProps {
  readonly entries: ReadonlyArray<ReviewEntry>;
  readonly source: ReviewSource;
  /** Bumps when the host reports that a thread list changed; facts are read again. */
  readonly changeRevision: number;
  readonly now: number;
  readonly onClose: () => void;
  /**
   * Unused by the page: its empty state offers no button, since what waits
   * for review comes from work already under way and every empty page
   * offering Start a thread made the button mean nothing.
   */
  readonly onStartThread?: () => void;
  readonly onOpen: (entry: ReviewEntry) => void;
  readonly onComplete: (entry: ReviewEntry) => Promise<ReviewActionOutcome>;
  readonly loadPendingChecks?:
    | ((threadId: string) => Promise<readonly CodeCheckChoice[]>)
    | undefined;
  readonly onSnooze: (
    entry: ReviewEntry,
    until: string | CodeCheckChoice,
  ) => Promise<ReviewActionOutcome>;
  readonly onSendBack: (entry: ReviewEntry, prompt: string) => Promise<ReviewActionOutcome>;
  readonly onMarkSeen: (entry: ReviewEntry) => void;
  /**
   * The host lets a window read a checkout thread only in the one checkout Project the
   * window is bound to, and the list spans every Project. Without this the page
   * read threads elsewhere and showed the host's refusal ("checkout thread is
   * unauthorized") as their reply and changes.
   */
  readonly codeProjectAccess?: {
    readonly boundProjectId: string | undefined;
    readonly onOpenProject: (entry: ReviewEntry) => void;
  };
  /** Injected in tests; otherwise the window's own keybindings. */
  readonly keybindings?: OctantKeybindings;
  /**
   * The window's pending-request reader, so a thread whose finished turn asked
   * a decision shows the ask and its options above the reply. Absent in a
   * remote window, which has no decision source.
   */
  readonly decisions?: PendingRequestRowsSource;
}

type Loaded<T> =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly value: T }
  | { readonly status: "failed" };

/** Reads one thing for the selected thread; a result for a thread no longer selected is dropped. */
function useLoaded<T>(
  key: string | undefined,
  load: (signal: AbortSignal) => Promise<T>,
): Loaded<T> {
  const [state, setState] = useState<{
    readonly key: string | undefined;
    readonly loaded: Loaded<T>;
  }>({ key, loaded: { status: "loading" } });
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    if (key === undefined) return;
    const controller = new AbortController();
    setState({ key, loaded: { status: "loading" } });
    loadRef.current(controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setState({ key, loaded: { status: "ready", value } });
      },
      () => {
        if (!controller.signal.aborted) setState({ key, loaded: { status: "failed" } });
      },
    );
    return () => controller.abort();
  }, [key]);
  return state.key === key ? state.loaded : { status: "loading" };
}

const CHECK_ICONS: Readonly<Record<ReviewCheckKind, IconComponent<12>>> = {
  passed: Check,
  failing: X,
  pending: Clock,
  none: Minus,
};

/** The glyph carries the state beside its words, so no colour has to. */
function CheckMark(props: { readonly kind: ReviewCheckKind }) {
  const Icon = CHECK_ICONS[props.kind];
  return <Icon aria-hidden="true" className="review-check__glyph" size={12} />;
}

const OCTANT_CHECK_WORDS: Readonly<Record<ReviewOctantCheck["verdict"], string>> = {
  passed: "passed",
  failed: "failed",
  running: "running",
  inconclusive: "inconclusive",
};

const OCTANT_CHECK_KIND: Readonly<Record<ReviewOctantCheck["verdict"], ReviewCheckKind>> = {
  passed: "passed",
  failed: "failing",
  running: "pending",
  inconclusive: "none",
};

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    target.closest("input, textarea, select, [contenteditable='true']") !== null
  );
}

/**
 * One page for unread threads ready for review: what the
 * agent did, whether it worked, and single keys to act. The list is the
 * sidebar tile's own predicate, so the count and the rows agree, and every
 * action goes through the thread's ordinary host command; a refusal is shown
 * in the host's words and nothing here widens what a thread may do.
 */
export function ReviewPage(props: ReviewPageProps) {
  const fallbackKeybindings = useKeybindings();
  const keybindings = props.keybindings ?? fallbackKeybindings.keybindings;
  const apple = isApplePlatform();
  const [facts, setFacts] = useState<{
    readonly status: "loading" | "ready";
    readonly byKey: ReadonlyMap<string, ReviewFacts>;
  }>({ status: "loading", byKey: new Map() });
  const entriesKey = props.entries.map(reviewEntryKey).join(",");
  const entriesRef = useRef(props.entries);
  entriesRef.current = props.entries;

  useEffect(() => {
    const controller = new AbortController();
    const entries = entriesRef.current;
    if (entries.length === 0) {
      setFacts({ status: "ready", byKey: new Map() });
      return;
    }
    props.source.loadFacts(entries, controller.signal).then(
      (byKey) => {
        if (!controller.signal.aborted) setFacts({ status: "ready", byKey });
      },
      () => {
        // A board that cannot be read leaves the rows as they are: each still
        // lists with its title and Project, and says nothing it was not told.
        if (!controller.signal.aborted) setFacts({ status: "ready", byKey: new Map() });
      },
    );
    return () => controller.abort();
  }, [props.source, props.changeRevision, entriesKey]);

  const ordered = useMemo(() => {
    const finishedAt = new Map<string, string>();
    for (const [key, fact] of facts.byKey) {
      if (fact.finishedAt !== undefined) finishedAt.set(key, fact.finishedAt);
    }
    return orderReviewEntries(props.entries, finishedAt);
  }, [facts.byKey, props.entries]);

  // Selection follows the thread, not the position, so a re-sort when facts
  // arrive does not move it. When the selected thread leaves the list the next
  // one takes its place, which is what lets a person triage by pressing C.
  const [selectedKey, setSelectedKey] = useState<string>();
  const lastIndex = useRef(0);
  const selectedIndex = ordered.findIndex((entry) => reviewEntryKey(entry) === selectedKey);
  const effectiveIndex =
    selectedIndex >= 0 ? selectedIndex : Math.min(lastIndex.current, ordered.length - 1);
  const selected = ordered[effectiveIndex];
  if (selected !== undefined) lastIndex.current = effectiveIndex;
  const selectedEntryKey = selected === undefined ? undefined : reviewEntryKey(selected);
  // Pin whatever is selected by position. Without this the first row is
  // "whichever sorts first", and the board facts that arrive after the first
  // paint re-sort the list: the selection then jumped to the other thread, whose
  // load re-read the board, which re-sorted the list again.
  useEffect(() => {
    if (selectedEntryKey !== undefined && selectedKey !== selectedEntryKey) {
      setSelectedKey(selectedEntryKey);
    }
  }, [selectedEntryKey, selectedKey]);
  const selectedFacts =
    selectedEntryKey === undefined ? undefined : facts.byKey.get(selectedEntryKey);

  const [notice, setNotice] = useState<{ readonly key: string; readonly message: string }>();
  const [pending, setPending] = useState(false);
  const [composing, setComposing] = useState(false);
  const [followUp, setFollowUp] = useState("");
  const openSnooze = useSnoozeDialog();
  const [snoozeEntry, setSnoozeEntry] = useState<ReviewEntry>();
  const snoozeOpen = snoozeEntry !== undefined && reviewEntryKey(snoozeEntry) === selectedEntryKey;
  const setSnoozeOpen = (open: boolean) => setSnoozeEntry(open ? selected : undefined);
  const rootRef = useRef<HTMLElement>(null);
  const followUpRef = useRef<HTMLInputElement>(null);

  // A different thread starts clean: its own refusal line, and no half-typed
  // follow-up carried over from the one before.
  useEffect(() => {
    setComposing(false);
    setFollowUp("");
    setSnoozeOpen(false);
  }, [selectedEntryKey]);

  useEffect(() => {
    if (composing) followUpRef.current?.focus();
  }, [composing]);

  // Land on the page so its keys work at once, unless focus already moved inside it.
  useEffect(() => {
    rootRef.current?.focus({ preventScroll: true });
  }, []);

  // A control holding focus can leave with the thread it belonged to (a
  // completed thread's row), which drops focus to the body. The page takes it
  // back so its keys keep working. Focus that left the page first (a click
  // elsewhere in the window) clears the record on blur, so it stays there.
  const lastFocusedRef = useRef<Element | null>(null);
  useEffect(() => {
    const last = lastFocusedRef.current;
    if (last === null || last.isConnected) return;
    lastFocusedRef.current = null;
    if (document.activeElement === null || document.activeElement === document.body) {
      rootRef.current?.focus({ preventScroll: true });
    }
  });

  const access = props.codeProjectAccess;
  const projectClosed =
    access !== undefined &&
    selected?.mode === THREAD_ROUTE.checkout &&
    (selected.projectId === undefined ||
      access.boundProjectId === undefined ||
      String(selected.projectId) !== String(access.boundProjectId));
  const readKey = projectClosed ? undefined : selectedEntryKey;
  const reply = useLoaded<ReviewReply | undefined>(readKey, (signal) =>
    selected === undefined ? Promise.resolve(undefined) : props.source.loadReply(selected, signal),
  );
  const finishedReceipt = useLoaded<ThreadFinishedReceipt | undefined>(readKey, async (signal) =>
    selected === undefined || props.source.loadFinishedReceipt === undefined
      ? undefined
      : await props.source.loadFinishedReceipt(selected, signal),
  );
  const activeFinishedReceipt =
    finishedReceipt.status === "ready" ? finishedReceipt.value : undefined;
  // The checks and the diff need the checkout the board named, so they wait for
  // the facts read to settle, and read again when a thread whose facts had not
  // arrived yet (one that just finished) gets them.
  const detailKey =
    readKey === undefined || facts.status !== "ready"
      ? undefined
      : `${readKey}:${String(selectedFacts?.checkoutId ?? "")}`;
  const octantCheck = useLoaded<ReviewOctantCheck | undefined>(detailKey, async (signal) =>
    selected === undefined || props.source.loadOctantCheck === undefined
      ? undefined
      : await props.source.loadOctantCheck(selected, selectedFacts, signal),
  );
  const diff = useLoaded<ReviewDiff | undefined>(detailKey, async (signal) =>
    selected === undefined || props.source.loadDiff === undefined
      ? undefined
      : await props.source.loadDiff(selected, selectedFacts, signal),
  );

  const [fileId, setFileId] = useState<{ readonly key: string; readonly id: string }>();

  // The decision the selected thread's finished turn asked, answered here as
  // its next turn. The row's number keys pick an option while it has focus.
  const {
    rows: requestRows,
    answer: answerDecision,
    defer,
  } = usePendingRequestRows(props.decisions);
  const decision =
    selected === undefined
      ? undefined
      : requestRows?.find(
          (entry) =>
            (entry.request.kind === "decision" || entry.request.kind === "question") &&
            entry.request.mode === selected.mode &&
            String(entry.request.threadId) === selected.threadId,
        );

  async function run(
    entry: ReviewEntry,
    act: () => Promise<ReviewActionOutcome>,
  ): Promise<boolean> {
    if (pending) return false;
    const key = reviewEntryKey(entry);
    setPending(true);
    setNotice(undefined);
    try {
      const outcome = await act();
      if (outcome.status === "refused") {
        setNotice({ key, message: outcome.message });
        return false;
      }
      return true;
    } finally {
      setPending(false);
    }
  }

  function move(delta: number) {
    if (ordered.length === 0) return;
    const next = ordered[Math.max(0, Math.min(ordered.length - 1, effectiveIndex + delta))];
    if (next !== undefined) setSelectedKey(reviewEntryKey(next));
  }

  const actionsRef = useRef<(action: OctantKeybindingActionId) => void>(() => undefined);
  actionsRef.current = (action) => {
    if (selected === undefined) {
      return;
    }
    switch (action) {
      case "review-next":
        move(1);
        return;
      case "review-previous":
        move(-1);
        return;
      case "review-open":
        props.onOpen(selected);
        return;
      case "review-complete":
        void run(selected, () => props.onComplete(selected));
        return;
      case "review-send-back":
        setSnoozeOpen(false);
        setComposing((open) => {
          if (!open) {
            const prefill = formatFinishedReceiptSendBackPrefill(activeFinishedReceipt);
            if (prefill.length > 0) setFollowUp((current) => (current === "" ? prefill : current));
          }
          return true;
        });
        return;
      case "review-snooze":
        setComposing(false);
        setSnoozeOpen(!snoozeOpen);
        return;
      case "review-mark-seen":
        props.onMarkSeen(selected);
        return;
      default:
        return;
    }
  };

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing) return;
      // Control is Cocoa text editing on Apple hardware, never a page command.
      if (apple && event.ctrlKey) return;
      const target = event.target;
      if (isTypingTarget(target)) return;
      // Bare keys are safe only because the page owns them while it has focus:
      // a C pressed on a sidebar row must not complete the thread selected
      // here, nor one pressed after a click left focus on the body.
      const page = rootRef.current?.closest(".review-page");
      if (!(target instanceof Node && page?.contains(target) === true)) return;
      // A menu, popover, or dialog owns its own keys while it is open.
      if (
        target instanceof HTMLElement &&
        target.closest("[role='dialog'], [role='menu']") !== null
      ) {
        return;
      }
      const action = matchPageKeybinding(keybindings, "review", event, apple);
      if (action === undefined) return;
      // Enter on a focused control activates that control; only on the page
      // itself, or on a list row, does it open the thread.
      if (
        action === "review-open" &&
        target instanceof HTMLElement &&
        target.closest("button, a") !== null &&
        target.closest("[data-review-row]") === null
      ) {
        return;
      }
      event.preventDefault();
      actionsRef.current(action);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [apple, keybindings]);

  useEffect(() => {
    if (selectedEntryKey === undefined) return;
    const row = [...(rootRef.current?.querySelectorAll("[data-review-row]") ?? [])].find(
      (candidate) => candidate.getAttribute("data-review-row") === selectedEntryKey,
    );
    if (!(row instanceof HTMLElement)) return;
    // A focused row is the one the keys act on, so focus moves with J and K
    // rather than staying on a row that is no longer selected.
    const focused = document.activeElement;
    if (
      focused instanceof HTMLElement &&
      focused !== row &&
      focused.hasAttribute("data-review-row") &&
      rootRef.current?.contains(focused) === true
    ) {
      row.focus({ preventScroll: true });
    }
    if (typeof row.scrollIntoView === "function") row.scrollIntoView({ block: "nearest" });
  }, [selectedEntryKey]);

  const checkChoices: SnoozeTarget["checkChoices"] =
    snoozeOpen && selected?.mode === THREAD_ROUTE.checkout && props.loadPendingChecks
      ? {
          threadId: selected.threadId,
          load: props.loadPendingChecks,
          choose: (_id, target) => {
            setSnoozeOpen(false);
            void run(selected, () => props.onSnooze(snoozeEntry, target));
          },
        }
      : undefined;
  const count = props.entries.length;
  const chord = (id: OctantKeybindingActionId): string => {
    const bound = keybindings.bindings.get(id);
    return bound === undefined ? "" : describeChord(bound, apple);
  };
  const legend: ReadonlyArray<{ readonly keys: ReadonlyArray<string>; readonly label: string }> = [
    { keys: [chord("review-next"), chord("review-previous")], label: "move" },
    { keys: [chord("review-open")], label: "open" },
    { keys: [chord("review-complete")], label: "settle" },
    { keys: [chord("review-send-back")], label: "send back" },
    { keys: [chord("review-snooze")], label: "snooze" },
    { keys: [chord("review-mark-seen")], label: "seen" },
  ];

  return (
    <Surface
      ariaLabel="To review"
      className="review-page"
      measure="wide"
      header={
        <SurfaceHeader
          {...(count === 0
            ? {}
            : {
                // The keys act on a selected thread, so with nothing to review
                // the legend would name keys that do nothing.
                actions: (
                  <p aria-label="Keyboard shortcuts" className="review-legend">
                    {legend.map((item) => (
                      <span className="review-legend__item" key={item.label}>
                        {item.keys.map((key) => (
                          <OctantKbd key={key}>{key}</OctantKbd>
                        ))}{" "}
                        {item.label}
                      </span>
                    ))}
                  </p>
                ),
              })}
          onBack={props.onClose}
          {...(count === 0
            ? {}
            : { detail: `${String(count)} unread ${count === 1 ? "thread" : "threads"}` })}
          title="To review"
        />
      }
    >
      <section
        aria-label="To review"
        className="review-page__body"
        onBlur={(event) => {
          const next = event.relatedTarget;
          if (next instanceof Node && rootRef.current?.contains(next) === true) return;
          // Focus leaving the page forgets the control, so a later removal of
          // it does not pull focus back. A removal itself may also blur with
          // no next target; the control is gone by then, so it is kept.
          const left = event.target;
          queueMicrotask(() => {
            if (left.isConnected && lastFocusedRef.current === left) lastFocusedRef.current = null;
          });
        }}
        onFocus={(event) => {
          lastFocusedRef.current = event.target;
        }}
        ref={rootRef}
        tabIndex={-1}
      >
        {selected === undefined ? (
          <div className="surface-page-empty">
            <OctantEmpty
              detail="Unread threads appear here when a turn pauses or ends, including turns that failed or reached a limit."
              icon={<ClipboardCheck size={16} />}
              layout="line"
              title="No unread threads to review"
            />
          </div>
        ) : (
          <>
            <nav aria-label="Threads to review" className="review-list">
              <ul>
                {ordered.map((entry) => {
                  const key = reviewEntryKey(entry);
                  const entryFacts = facts.byKey.get(key);
                  return (
                    <li key={key}>
                      <OctantButton
                        aria-current={key === selectedEntryKey ? "true" : undefined}
                        className="review-row"
                        data-review-row={key}
                        onClick={() => setSelectedKey(key)}
                        onFocus={() => setSelectedKey(key)}
                        type="button"
                        variant="bare"
                      >
                        <span className="review-row__face">
                          <span className="oct-row-label review-row__title">{entry.title}</span>
                          <span className="oct-meta review-row__meta">
                            {rowMeta(entry, entryFacts)}
                          </span>
                          <span className="oct-meta review-row__state">
                            {entryFacts !== undefined && entry.mode !== THREAD_ROUTE.text ? (
                              <>
                                <span className="review-check">
                                  <CheckMark kind={entryFacts.check} />
                                  {REVIEW_CHECK_WORDS[entryFacts.check]}
                                </span>
                                {" · "}
                              </>
                            ) : null}
                            {age(entry, entryFacts, props.now)}
                          </span>
                        </span>
                      </OctantButton>
                    </li>
                  );
                })}
              </ul>
            </nav>
            <section
              aria-label={`Review ${selected.title}`}
              className="review-detail"
              key={selectedEntryKey}
            >
              <header className="review-detail__head">
                <h2 className="oct-title review-detail__title">{selected.title}</h2>
                <p className="oct-meta review-detail__where">
                  {detailWhere(selected, selectedFacts)}
                </p>
                <div className="review-detail__actions">
                  <OctantButton
                    disabled={pending}
                    onClick={() => void run(selected, () => props.onComplete(selected))}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    <Check aria-hidden="true" size={16} />
                    Settle <OctantKbd>{chord("review-complete")}</OctantKbd>
                  </OctantButton>
                  <OctantButton
                    aria-expanded={composing}
                    disabled={pending}
                    onClick={() => {
                      setSnoozeOpen(false);
                      setComposing((open) => {
                        const next = !open;
                        if (next) {
                          const prefill =
                            formatFinishedReceiptSendBackPrefill(activeFinishedReceipt);
                          if (prefill.length > 0) {
                            setFollowUp((current) => (current === "" ? prefill : current));
                          }
                        }
                        return next;
                      });
                    }}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    <CornerUpLeft aria-hidden="true" size={16} />
                    Send back <OctantKbd>{chord("review-send-back")}</OctantKbd>
                  </OctantButton>
                  <OctantPopover
                    onOpenChange={setSnoozeOpen}
                    open={snoozeOpen}
                    title={`Snooze ${selected.title}`}
                    trigger={
                      <>
                        <Clock aria-hidden="true" size={16} />
                        Snooze <OctantKbd>{chord("review-snooze")}</OctantKbd>
                      </>
                    }
                    triggerDisabled={pending}
                    triggerLabel="Snooze"
                    triggerVariant="secondary"
                    className="review-snooze"
                  >
                    <SnoozeChoices
                      checkChoices={checkChoices}
                      onSnooze={(until) => {
                        setSnoozeOpen(false);
                        void run(selected, () => props.onSnooze(snoozeEntry ?? selected, until));
                      }}
                      onCustom={() => {
                        setSnoozeOpen(false);
                        openSnooze?.({
                          checkChoices,
                          title: selected.title,
                          onSnooze: (until) =>
                            void run(selected, () =>
                              props.onSnooze(snoozeEntry ?? selected, until),
                            ),
                        });
                      }}
                    />
                  </OctantPopover>
                  <OctantButton
                    onClick={() => props.onOpen(selected)}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    Open <OctantKbd>{chord("review-open")}</OctantKbd>
                  </OctantButton>
                  <OctantButton
                    onClick={() => props.onMarkSeen(selected)}
                    size="sm"
                    type="button"
                    variant="ghost"
                  >
                    Mark seen <OctantKbd>{chord("review-mark-seen")}</OctantKbd>
                  </OctantButton>
                </div>
                {composing ? (
                  <OctantInput
                    aria-label={`Follow-up for ${selected.title}`}
                    className="review-detail__follow-up"
                    disabled={pending}
                    onChange={(event) => setFollowUp(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        event.preventDefault();
                        event.stopPropagation();
                        setComposing(false);
                        setFollowUp("");
                        rootRef.current?.focus({ preventScroll: true });
                        return;
                      }
                      if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                      event.preventDefault();
                      const text = followUp.trim();
                      if (text === "") return;
                      void run(selected, () => props.onSendBack(selected, text)).then((sent) => {
                        if (!sent) return;
                        setComposing(false);
                        setFollowUp("");
                        rootRef.current?.focus({ preventScroll: true });
                      });
                    }}
                    placeholder="What should it change? Enter sends, Esc cancels"
                    ref={followUpRef}
                    value={followUp}
                  />
                ) : null}
                {notice === undefined || notice.key !== selectedEntryKey ? null : (
                  <OctantAlert className="review-detail__notice" role="alert" tone="danger">
                    {notice.message}
                  </OctantAlert>
                )}
              </header>
              {projectClosed && access !== undefined ? (
                <section
                  aria-label="Project not open"
                  className="review-section review-section--closed"
                >
                  <p className="oct-meta">
                    This thread is in {selected.projectName}. Open that Project to see its reply,
                    checks and changes.
                  </p>
                  <OctantButton
                    onClick={() => access.onOpenProject(selected)}
                    size="sm"
                    type="button"
                    variant="secondary"
                  >
                    Open {selected.projectName}
                  </OctantButton>
                </section>
              ) : (
                <>
                  {decision === undefined ? null : (
                    <section
                      aria-label={decision.request.kind === "question" ? "Question" : "Decision"}
                      className="review-section"
                    >
                      <h3 className="oct-section-label">
                        {decision.request.kind === "question"
                          ? "Waiting for your answer"
                          : "Asks you to decide"}
                      </h3>
                      <PendingRequestRow
                        onDefer={defer}
                        embedded
                        key={pendingRequestKey(decision.request)}
                        now={props.now}
                        onAnswer={answerDecision}
                        onOpenThread={() => props.onOpen(selected)}
                        request={decision.request}
                        settled={decision.unlisted}
                      />
                    </section>
                  )}
                  {activeFinishedReceipt === undefined ? null : (
                    <div className="review-section">
                      <FinishedReceiptCard receipt={activeFinishedReceipt} />
                    </div>
                  )}
                  <LastReply reply={reply} />
                  {selected.mode === THREAD_ROUTE.text ? null : (
                    <Checks facts={selectedFacts} octant={octantCheck} />
                  )}
                  <ChangedFiles
                    diff={diff}
                    fileId={
                      fileId !== undefined && fileId.key === selectedEntryKey
                        ? fileId.id
                        : undefined
                    }
                    onSelectFile={(id) =>
                      selectedEntryKey === undefined
                        ? undefined
                        : setFileId({ key: selectedEntryKey, id })
                    }
                    reply={reply}
                    workPaths={selected.mode === THREAD_ROUTE.folder}
                  />
                </>
              )}
            </section>
          </>
        )}
      </section>
    </Surface>
  );
}

function rowMeta(entry: ReviewEntry, facts: ReviewFacts | undefined) {
  const changes = facts?.changes;
  if (changes === undefined) return entry.projectName;
  return (
    <>
      {entry.projectName} · {changes.files} {changes.files === 1 ? "file" : "files"} ·{" "}
      <DiffStat additions={changes.insertions} deletions={changes.deletions} />
    </>
  );
}

function age(entry: ReviewEntry, facts: ReviewFacts | undefined, now: number): string {
  const at = facts?.finishedAt ?? entry.updatedAt;
  return at === undefined ? "" : relativeTimeLabel(at, now);
}

function detailWhere(entry: ReviewEntry, facts: ReviewFacts | undefined): string {
  const parts = [entry.projectName];
  if (facts?.branch !== undefined) {
    parts.push(facts.base === undefined ? facts.branch : `${facts.branch} → ${facts.base}`);
  }
  if (facts?.commits !== undefined && facts.commits > 0) {
    parts.push(`${String(facts.commits)} ${facts.commits === 1 ? "commit" : "commits"}`);
  }
  return parts.join(" · ");
}

function LastReply(props: { readonly reply: Loaded<ReviewReply | undefined> }) {
  const [expanded, setExpanded] = useState(false);
  const { reply } = props;
  const text = reply.status === "ready" ? (reply.value?.text ?? "") : "";
  const long = text.length > 360 || text.split("\n").length > 7;
  return (
    <section aria-label="Last reply" className="review-section">
      <h3 className="oct-section-label">Last reply</h3>
      {reply.status === "loading" ? (
        <p className="oct-meta" role="status">
          Loading the reply…
        </p>
      ) : reply.status === "failed" ? (
        <p className="oct-meta">The reply could not be read from this computer.</p>
      ) : reply.value === undefined || text === "" ? (
        <p className="oct-meta">The thread has no reply to show.</p>
      ) : (
        <>
          {reply.value.outcome === "completed" ? null : (
            <p className="oct-meta">
              {reply.value.outcome === "failed"
                ? "The last turn failed."
                : "The last turn stopped before it finished."}
            </p>
          )}
          <div className="review-reply" data-expanded={expanded || !long ? "true" : "false"}>
            <AssistantMessageBody body={text} />
          </div>
          {long ? (
            <OctantButton
              aria-expanded={expanded}
              onClick={() => setExpanded((open) => !open)}
              size="sm"
              type="button"
              variant="link"
            >
              {expanded ? "Show less" : "Show more"}
            </OctantButton>
          ) : null}
        </>
      )}
    </section>
  );
}

function Checks(props: {
  readonly facts: ReviewFacts | undefined;
  readonly octant: Loaded<ReviewOctantCheck | undefined>;
}) {
  const octant = props.octant.status === "ready" ? props.octant.value : undefined;
  const ci = props.facts?.check ?? "none";
  if (octant === undefined && props.facts === undefined) return null;
  return (
    <section aria-label="Checks" className="review-section">
      <h3 className="oct-section-label">Checks</h3>
      <p className="review-checks">
        {octant === undefined ? null : (
          <span className="review-check">
            <CheckMark kind={OCTANT_CHECK_KIND[octant.verdict]} />
            Octant check {OCTANT_CHECK_WORDS[octant.verdict]}
          </span>
        )}
        <span className="review-check">
          <CheckMark kind={ci} />
          {ci === "none" ? "No CI checks reported" : `CI ${REVIEW_CHECK_WORDS[ci]}`}
        </span>
      </p>
    </section>
  );
}

function ChangedFiles(props: {
  readonly diff: Loaded<ReviewDiff | undefined>;
  readonly reply: Loaded<ReviewReply | undefined>;
  readonly workPaths: boolean;
  readonly fileId: string | undefined;
  readonly onSelectFile: (id: string) => void;
}) {
  const display = useDiffDisplay();
  if (props.workPaths) {
    const paths = props.reply.status === "ready" ? (props.reply.value?.wrotePaths ?? []) : [];
    if (paths.length === 0) return null;
    return (
      <section aria-label="Changed files" className="review-section">
        <h3 className="oct-section-label">Changed files</h3>
        <ul className="review-files">
          {paths.map((path) => (
            <li key={path}>
              <span className="review-file__face">
                <span className="review-file__path">{display.text(path)}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>
    );
  }
  const { diff } = props;
  if (diff.status === "ready" && diff.value === undefined) return null;
  return (
    <section aria-label="Changed files" className="review-section">
      <h3 className="oct-section-label">Changed files</h3>
      {diff.status === "loading" ? (
        <p className="oct-meta" role="status">
          Reading the changes…
        </p>
      ) : diff.status === "failed" || diff.value?.status === "unavailable" ? (
        <p className="oct-meta">
          {diff.status === "ready" && diff.value?.status === "unavailable"
            ? diff.value.message
            : "The changes could not be read from this computer."}
        </p>
      ) : diff.value?.status === "clean" ? (
        <p className="oct-meta">This checkout has no local changes to review.</p>
      ) : diff.value?.status === "ready" ? (
        <DiffFiles
          fileId={props.fileId}
          files={diff.value.files}
          onSelectFile={props.onSelectFile}
          truncated={diff.value.truncated}
        />
      ) : null}
    </section>
  );
}

function DiffFiles(props: {
  readonly files: ReadonlyArray<ParsedDiffFile>;
  readonly truncated: boolean;
  readonly fileId: string | undefined;
  readonly onSelectFile: (id: string) => void;
}) {
  const display = useDiffDisplay();
  const selected = props.files.find((file) => file.id === props.fileId) ?? props.files[0];
  const selectedFiles = useMemo(() => (selected === undefined ? [] : [selected]), [selected]);
  if (selected === undefined)
    return <p className="oct-meta">This checkout has no textual changes.</p>;
  return (
    <>
      {props.truncated ? (
        <p className="oct-meta" role="status">
          This diff is truncated and is not complete.
        </p>
      ) : null}
      <ul aria-label="Files" className="review-files">
        {props.files.map((file) => (
          <li key={file.id}>
            <OctantButton
              aria-current={file.id === selected.id ? "true" : undefined}
              className="review-file"
              onClick={() => props.onSelectFile(file.id)}
              type="button"
              variant="bare"
            >
              <span className="review-file__face">
                <span className="review-file__path">{display.text(file.path)}</span>
                <span className="review-file__counts">
                  {file.binary ? (
                    "binary"
                  ) : (
                    <DiffStat additions={file.additions} deletions={file.deletions} />
                  )}
                </span>
              </span>
            </OctantButton>
          </li>
        ))}
      </ul>
      <UnifiedDiffList files={selectedFiles} />
    </>
  );
}
