import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import type {
  NativeHarnessFollowUpCreation,
  NativeHarnessFollowUpSuggestion,
  NativeHarnessFollowUpTarget,
  NextMessageSuggestionsSetting,
  OctantMode,
  ThreadFollowUpSuggestions,
} from "@octant/contracts";
import { nextMessageSuggestionsOn } from "@octant/domain/shell-policy";
import {
  FollowUpSuggestionClientFailure,
  type FollowUpSuggestionClient,
} from "@octant/client-runtime/follow-up-suggestion-client";
import type { SideTaskClient } from "@octant/client-runtime/side-task-client";
import type { FinishedReceiptClient } from "@octant/client-runtime/finished-receipt-client";
import { useComposerNoticeSink } from "../composer/ComposerNotice";
import { OctantButton } from "../ui/base/OctantButton";
import { documentIsVisible, scheduleVisibleInterval } from "../polling/documentVisibility";
import {
  THREAD_ACTIVITY_RECOVERY_MS,
  useThreadActivityRevision,
} from "../polling/ThreadActivityRevisions";
import { SideTaskProvider } from "./SideTaskCards";
import { FinishedReceiptProvider } from "../finishedReceipts/FinishedReceiptProvider";
import "./follow-up-suggestions.css";
import { OctantAlert } from "../ui/base/OctantAlert";

export interface FollowUpSuggestionChipsProps {
  readonly client: Pick<
    FollowUpSuggestionClient,
    "suggestions" | "preview" | "activate" | "dismiss"
  >;
  readonly threadId: string;
  readonly mode: OctantMode;
  /**
   * Called once a follow-up or side task has its thread, with the prompt that
   * should wait in that thread's composer; empty when it was already sent.
   */
  readonly onCreated: (input: {
    readonly mode: OctantMode;
    readonly created: NativeHarnessFollowUpCreation;
    readonly prompt: string;
  }) => void;
  readonly refreshIntervalMs?: number;
  /**
   * Wraps the cards when there are any, for a surface that frames them
   * (Environment's "Suggested tasks" card). Nothing is framed when the latest
   * reply offered nothing.
   */
  readonly frame?: (cards: ReactNode) => ReactNode;
}

export interface ComposerOffers extends FollowUpSuggestionChipsProps {
  readonly sideTaskClient?: Pick<
    SideTaskClient,
    "sideTasks" | "start" | "continueHere" | "dismiss" | "setReporting"
  >;
  readonly finishedReceiptClient?: Pick<FinishedReceiptClient, "receipts">;
}

/**
 * The thread a pane shows, for the composer inside it. Absent where a
 * composer has no thread yet, or where the thread lives on another host.
 */
export const FollowUpSuggestionContext = createContext<ComposerOffers | undefined>(undefined);

/**
 * Settings › Replies' next-message suggestions, for every composer in the
 * window. Absent means on in every mode, as the host reads it.
 */
export const NextMessageSuggestionsContext = createContext<
  NextMessageSuggestionsSetting | undefined
>(undefined);

/** The follow-up chips for the thread around this composer, if any. */
export function ComposerFollowUpSuggestions() {
  const context = useContext(FollowUpSuggestionContext);
  if (context === undefined) return null;
  const {
    sideTaskClient: _sideTasks,
    finishedReceiptClient: _finishedReceipts,
    ...chips
  } = context;
  return <FollowUpSuggestionChips {...chips} />;
}

/**
 * Loads the pane thread's side-task offers and finished receipts once for the
 * transcript's inline cards, and opens the thread an older side-task start
 * created from its receipt. It always
 * renders its children, so a pane with none keeps its tree.
 */
export function PaneSideTasks(props: {
  readonly children: ReactNode;
  /** The workspace mode's navigation revision, for started side-task receipts. */
  readonly sideTaskNavigationRevision?: number | undefined;
}) {
  const context = useContext(FollowUpSuggestionContext);
  return (
    <SideTaskProvider
      client={context?.sideTaskClient}
      threadId={context?.threadId}
      navigationRevision={props.sideTaskNavigationRevision}
      onOpenThread={(started) =>
        context?.onCreated({
          mode: started.mode,
          created: {
            kind: "new-thread",
            mode: started.mode,
            ...(started.projectId === undefined ? {} : { projectId: started.projectId }),
            title: started.title,
            threadId: started.threadId,
          },
          prompt: "",
        })
      }
    >
      <FinishedReceiptProvider client={context?.finishedReceiptClient} threadId={context?.threadId}>
        {props.children}
      </FinishedReceiptProvider>
    </SideTaskProvider>
  );
}

/** The next message the thread's latest reply suggested for this composer. */
export interface ComposerSuggestion {
  readonly dismiss: () => void;
  readonly prompt: string;
  readonly choices?: {
    readonly index: number;
    readonly count: number;
    readonly cycle: (delta: number) => void;
  };
  /**
   * Marks the suggestion used, so its card leaves the foot of the thread. A
   * predicted next message has no card; the host spends it when the person
   * sends anything.
   */
  readonly markUsed: () => void;
}

const noFollowUps = () => () => undefined;

/**
 * What an empty composer shows as its placeholder and takes on Tab, the way a
 * terminal agent offers its next prompt: the latest reply's predicted next
 * message, or else the first open "next step here" suggestion. The prediction
 * comes first because it is written as the person would type it, where a
 * suggestion's prompt is written to stand alone in a fresh thread. It reads
 * the same feed the cards do, so it adds no request. Using a suggestion
 * records the activation the card's Use prompt would; the composer puts the
 * words in itself, so nothing waits on the host.
 */
export function useComposerSuggestion(): ComposerSuggestion | undefined {
  const context = useContext(FollowUpSuggestionContext);
  const setting = useContext(NextMessageSuggestionsContext);
  const [hiddenTurn, hideTurn] = useState<string>();
  const [selection, select] = useState<{ turnId: string; index: number }>();
  const client = context?.client;
  const threadId = context?.threadId;
  const revision = useThreadActivityRevision("threadFollowUps");
  const effectiveMs = revision === undefined ? 4_000 : THREAD_ACTIVITY_RECOVERY_MS;
  const subscribe = useCallback(
    (listener: () => void) =>
      client === undefined || threadId === undefined
        ? noFollowUps()
        : subscribeFollowUps(client, threadId, effectiveMs, listener),
    [client, threadId, effectiveMs],
  );
  const suggestions = useSyncExternalStore(subscribe, () =>
    threadId === undefined ? null : (followUpFeeds.get(threadId)?.value ?? null),
  );
  useFollowUpRevision(client, threadId, revision);
  const localDismissal = useLocalDismissal(threadId ?? "");
  if (
    context === undefined ||
    client === undefined ||
    threadId === undefined ||
    suggestions === null
  ) {
    return undefined;
  }
  // Off for this mode, the composer offers nothing on Tab: neither a stored
  // prediction nor a next-step card's prompt. The cards themselves stay.
  if (!nextMessageSuggestionsOn({ nextMessageSuggestions: setting }, context.mode))
    return undefined;
  const turnId = suggestions.followUps.turnId;
  const skippedLocally =
    localDismissal?.turnId === String(turnId) ? localDismissal.suggestionIds : undefined;
  if (suggestions.dismissed === true || hiddenTurn === turnId) return undefined;
  // Escape hides the placeholder in this pane. The separate action cards
  // stay available, and a poll of the same reply cannot bring it back.
  const dismiss = () => hideTurn(turnId);
  if (suggestions.nextMessage !== undefined) {
    const alternatives = suggestions.nextMessageAlternatives;
    const first = { prompt: suggestions.nextMessage, dismiss, markUsed: () => undefined };
    if (!alternatives?.length) return first;
    const prompts = [first.prompt, ...alternatives];
    const count = prompts.length;
    const index = selection?.turnId === turnId ? selection.index % count : 0;
    return {
      ...first,
      prompt: prompts[index] ?? first.prompt,
      choices: {
        index,
        count,
        cycle: (delta) => select({ turnId, index: (index + delta + count) % count }),
      },
    };
  }
  const next = suggestions.followUps.suggestions.find(
    (suggestion) =>
      suggestion.target === "same-thread" &&
      !suggestions.activatedFollowUpIds.some((id) => String(id) === String(suggestion.id)) &&
      !(suggestions.dismissedFollowUpIds ?? []).some(
        (id) => String(id) === String(suggestion.id),
      ) &&
      !skippedLocally?.has(String(suggestion.id)),
  );
  if (next === undefined) return undefined;
  return {
    prompt: next.prompt,
    dismiss,
    markUsed: () => {
      void client
        .activate(threadId, {
          turnId,
          suggestionId: next.id,
          confirmed: true,
          target: "same-thread",
          send: false,
        })
        .then(() => refreshThreadFollowUps(threadId))
        .catch(() => undefined);
    },
  };
}

/** The placeholder that shows a suggestion: its first line, kept to one row's worth. */
export function suggestionPlaceholder(prompt: string): string {
  const firstLine = prompt.split("\n", 1)[0]?.trim() ?? "";
  return firstLine.length > 120 ? `${firstLine.slice(0, 119).trimEnd()}…` : firstLine;
}

interface FollowUpFeed {
  readonly client: Pick<FollowUpSuggestionClient, "suggestions">;
  value: ThreadFollowUpSuggestions | null;
  readonly listeners: Set<() => void>;
  revision: number | undefined;
  stop: () => void;
  load: () => Promise<void>;
}

/**
 * One reader per thread, shared by every surface that shows its suggestions
 * (the cards at the foot of the thread and Environment's copy). Two pollers
 * each storing their own answer doubled the requests, and the second one's
 * first answer re-rendered the thread pane mid-stream.
 */
const followUpFeeds = new Map<string, FollowUpFeed>();

function subscribeFollowUps(
  client: Pick<FollowUpSuggestionClient, "suggestions">,
  threadId: string,
  intervalMs: number,
  listener: () => void,
): () => void {
  let feed = followUpFeeds.get(threadId);
  if (feed === undefined || feed.client !== client) {
    feed?.stop();
    let inFlight = false;
    let readAgain = false;
    const created: FollowUpFeed = {
      client,
      value: feed?.value ?? null,
      listeners: feed?.listeners ?? new Set(),
      revision: undefined,
      stop: () => undefined,
      // A notice that lands during a read earns one trailing read, never more.
      // The guard comes first: a hidden window and a replaced feed read
      // nothing, so the trailing read also ends with the last unsubscribe.
      load: async () => {
        if (followUpFeeds.get(threadId) !== created || !documentIsVisible()) return;
        if (inFlight) {
          readAgain = true;
          return;
        }
        inFlight = true;
        try {
          const next = await client.suggestions(threadId);
          if (followUpFeeds.get(threadId) !== created) return;
          // An unchanged answer keeps the same value, so nothing re-renders.
          if (JSON.stringify(created.value) === JSON.stringify(next)) return;
          created.value = next;
          for (const notify of created.listeners) notify();
        } catch {
          // Suggestions are an offer, not state the person is waiting on; a
          // failed read keeps what was shown and the next read tries again.
        } finally {
          inFlight = false;
          if (readAgain) {
            readAgain = false;
            void created.load();
          }
        }
      },
    };
    const tick = () => void created.load();
    followUpFeeds.set(threadId, created);
    tick();
    const onOnline = () => tick();
    window.addEventListener("online", onOnline);
    const stopInterval = scheduleVisibleInterval(tick, intervalMs);
    created.stop = () => {
      window.removeEventListener("online", onOnline);
      stopInterval();
    };
    feed = created;
  }
  const active = feed;
  active.listeners.add(listener);
  return () => {
    active.listeners.delete(listener);
    if (active.listeners.size === 0) {
      active.stop();
      if (followUpFeeds.get(threadId) === active) followUpFeeds.delete(threadId);
    }
  };
}

function useFollowUpRevision(
  client: Pick<FollowUpSuggestionClient, "suggestions"> | undefined,
  threadId: string | undefined,
  revision: number | undefined,
): void {
  useEffect(() => {
    if (client === undefined || threadId === undefined || revision === undefined) return;
    const feed = followUpFeeds.get(threadId);
    if (feed === undefined || feed.client !== client || feed.revision === revision) return;
    const previouslyObserved = feed.revision;
    feed.revision = revision;
    if (previouslyObserved !== undefined) void feed.load();
  }, [client, revision, threadId]);
}

function useThreadFollowUps(
  client: Pick<FollowUpSuggestionClient, "suggestions">,
  threadId: string,
  intervalMs: number,
): ThreadFollowUpSuggestions | null {
  const revision = useThreadActivityRevision("threadFollowUps");
  const effectiveMs = revision === undefined ? intervalMs : THREAD_ACTIVITY_RECOVERY_MS;
  const subscribe = useCallback(
    (listener: () => void) => subscribeFollowUps(client, threadId, effectiveMs, listener),
    [client, effectiveMs, threadId],
  );
  const value = useSyncExternalStore(subscribe, () => followUpFeeds.get(threadId)?.value ?? null);
  useFollowUpRevision(client, threadId, revision);
  return value;
}

/** Reads a thread's suggestions again now, for every surface showing them. */
function refreshThreadFollowUps(threadId: string): Promise<void> {
  return followUpFeeds.get(threadId)?.load() ?? Promise.resolve();
}

interface LocalDismissal {
  readonly turnId: string;
  readonly suggestionIds: ReadonlySet<string>;
}

/**
 * Which suggestions the person skipped on each thread, shared by every surface
 * that shows them, so a skipped card leaves both the thread foot and
 * Environment at once while the host journals the skip; the host's answer is
 * what other windows and a restart read. A later reply's new set shows again.
 */
const localDismissalsByThread = new Map<string, LocalDismissal>();
const dismissalListeners = new Set<() => void>();

function notifyDismissals(): void {
  for (const listener of dismissalListeners) listener();
}

function skipSuggestionLocally(threadId: string, turnId: string, suggestionId: string): void {
  const existing = localDismissalsByThread.get(threadId);
  const nextIds = new Set(existing?.turnId === turnId ? existing.suggestionIds : []);
  nextIds.add(suggestionId);
  localDismissalsByThread.set(threadId, { turnId, suggestionIds: nextIds });
  notifyDismissals();
}

function restoreSuggestionLocally(threadId: string, turnId: string, suggestionId: string): void {
  const existing = localDismissalsByThread.get(threadId);
  if (existing === undefined || existing.turnId !== turnId) return;
  const nextIds = new Set(existing.suggestionIds);
  nextIds.delete(suggestionId);
  if (nextIds.size === 0) localDismissalsByThread.delete(threadId);
  else localDismissalsByThread.set(threadId, { turnId, suggestionIds: nextIds });
  notifyDismissals();
}

function useLocalDismissal(threadId: string): LocalDismissal | undefined {
  return useSyncExternalStore(
    (listener) => {
      dismissalListeners.add(listener);
      return () => dismissalListeners.delete(listener);
    },
    () => localDismissalsByThread.get(threadId),
  );
}

type FollowUpBusyAction = "new" | "here";

interface FollowUpBusyState {
  readonly id: string;
  readonly action: FollowUpBusyAction;
}

/**
 * Shared per-thread in-flight activation state across the thread footer and
 * Environment panel so clicking an action in one surface immediately blocks
 * competing Skip/Start clicks in the other.
 */
const busyByThread = new Map<string, FollowUpBusyState>();
const busyListeners = new Set<() => void>();

function notifyBusy(): void {
  for (const listener of busyListeners) listener();
}

function setThreadBusy(threadId: string, state: FollowUpBusyState | undefined): void {
  if (state === undefined) busyByThread.delete(threadId);
  else busyByThread.set(threadId, state);
  notifyBusy();
}

function useThreadBusy(threadId: string): FollowUpBusyState | undefined {
  return useSyncExternalStore(
    (listener) => {
      busyListeners.add(listener);
      return () => busyListeners.delete(listener);
    },
    () => busyByThread.get(threadId),
  );
}

interface UnconfirmedNewThreadDelivery {
  readonly prompt: string;
}

/**
 * Remembered on a newly created child thread when the host could not confirm
 * whether its first turn went out: the person lands in the thread with a
 * warning and a one-click way to put the prompt in the composer without
 * automatically resending it.
 */
const unconfirmedNewThreadByThread = new Map<string, UnconfirmedNewThreadDelivery>();
const unconfirmedNewThreadListeners = new Set<() => void>();

function notifyUnconfirmedNewThread(): void {
  for (const listener of unconfirmedNewThreadListeners) listener();
}

function noteUnconfirmedNewThread(threadId: string, prompt: string): void {
  unconfirmedNewThreadByThread.set(threadId, { prompt });
  notifyUnconfirmedNewThread();
}

function clearUnconfirmedNewThread(threadId: string): void {
  if (!unconfirmedNewThreadByThread.delete(threadId)) return;
  notifyUnconfirmedNewThread();
}

function useUnconfirmedNewThread(threadId: string): UnconfirmedNewThreadDelivery | undefined {
  return useSyncExternalStore(
    (listener) => {
      unconfirmedNewThreadListeners.add(listener);
      return () => unconfirmedNewThreadListeners.delete(listener);
    },
    () => unconfirmedNewThreadByThread.get(threadId),
  );
}

function newThreadTargetFor(
  mode: OctantMode,
  projectId: ThreadFollowUpSuggestions["projectId"],
  suggestion: NativeHarnessFollowUpSuggestion,
): Exclude<NativeHarnessFollowUpTarget, "same-thread"> | undefined {
  if (suggestion.target === "new-worktree" && mode === "code" && projectId !== undefined) {
    return "new-worktree";
  }
  if (mode === "work" && projectId === undefined) return undefined;
  return "new-thread";
}

function newThreadLabel(
  mode: OctantMode,
  target: Exclude<NativeHarnessFollowUpTarget, "same-thread">,
): string {
  if (target === "new-worktree") return "New worktree";
  return mode === "chat" ? "New chat" : "New thread";
}

/**
 * The next tasks the latest reply suggested, as cards at the foot of the
 * thread, just above the composer. Clicking a destination starts it directly
 * without making the person hit Send again in a new thread: New thread / New
 * worktree creates the thread and sends the prompt on the suggesting model,
 * Do it here sends or queues it in this thread, and Skip hides that card.
 */
export function FollowUpSuggestionChips(props: FollowUpSuggestionChipsProps) {
  const { client, threadId } = props;
  // Errors and notices belong to the thread they were made for, so moving the
  // pane to another thread clears them without a mount-time reset.
  const [errorFor, setErrorFor] = useState<{
    readonly threadId: string;
    readonly message: string;
  }>();
  const [noticeFor, setNoticeFor] = useState<{
    readonly threadId: string;
    readonly turnId: string;
    readonly tone: "neutral" | "warning";
    readonly message: string;
  }>();
  const busy = useThreadBusy(threadId);
  const unconfirmedNewThread = useUnconfirmedNewThread(threadId);
  const suggestions = useThreadFollowUps(client, threadId, props.refreshIntervalMs ?? 4_000);
  const currentTurnId = suggestions === null ? undefined : String(suggestions.followUps.turnId);
  const error = errorFor?.threadId === threadId ? errorFor.message : undefined;
  const notice =
    noticeFor?.threadId === threadId &&
    (currentTurnId === undefined || noticeFor.turnId === currentTurnId)
      ? noticeFor
      : undefined;
  const setError = (message: string | undefined) =>
    setErrorFor(message === undefined ? undefined : { threadId, message });
  const setNotice = (
    next:
      | { readonly turnId: string; readonly tone: "neutral" | "warning"; readonly message: string }
      | undefined,
  ) => setNoticeFor(next === undefined ? undefined : { threadId, ...next });
  const localDismissal = useLocalDismissal(threadId);
  // The pane can move to another thread while an action is on its way.
  const currentThread = useRef(threadId);
  currentThread.current = threadId;
  const load = useCallback(() => refreshThreadFollowUps(threadId), [threadId]);

  // In a composer what went wrong is the pill's to say; in the Environment
  // panel, which has no composer around it, it stands under the cards.
  const said =
    props.frame === undefined ? (
      <FollowUpNotices
        error={error}
        notice={notice}
        onDismissError={() => setError(undefined)}
        onDismissNotice={() => setNotice(undefined)}
        unconfirmed={unconfirmedNewThread}
        onDismissUnconfirmed={() => clearUnconfirmedNewThread(threadId)}
        onPutPrompt={(prompt) => {
          clearUnconfirmedNewThread(threadId);
          props.onCreated({
            mode: props.mode,
            created: { kind: "same-thread", threadId },
            prompt,
          });
        }}
        threadId={threadId}
      />
    ) : notice === undefined && error === undefined ? null : (
      <>
        {notice === undefined ? null : (
          <OctantAlert className="follow-up-cards__error" tone={notice.tone}>
            {notice.message}
          </OctantAlert>
        )}
        {error === undefined ? null : (
          <OctantAlert className="follow-up-cards__error" tone="danger">
            {error}
          </OctantAlert>
        )}
      </>
    );

  const skippedLocally =
    suggestions !== null && localDismissal?.turnId === String(suggestions.followUps.turnId)
      ? localDismissal.suggestionIds
      : undefined;
  const open =
    suggestions === null || suggestions.dismissed === true
      ? []
      : suggestions.followUps.suggestions.filter(
          (suggestion) =>
            !suggestions.activatedFollowUpIds.some((id) => String(id) === String(suggestion.id)) &&
            !(suggestions.dismissedFollowUpIds ?? []).some(
              (id) => String(id) === String(suggestion.id),
            ) &&
            !skippedLocally?.has(String(suggestion.id)),
        );

  if (open.length === 0) {
    if (props.frame === undefined || said === null) return said;
    return props.frame(
      <section aria-label="Suggested follow-ups" className="follow-up-cards">
        {said}
      </section>,
    );
  }
  if (suggestions === null) return said;
  const turnId = suggestions.followUps.turnId;

  const activate = async (
    suggestion: NativeHarnessFollowUpSuggestion,
    target: NativeHarnessFollowUpTarget,
    action: "new" | "here",
  ) => {
    if (busyByThread.has(threadId)) return;
    const actedFor = threadId;
    const actedMode = props.mode;
    const actedTurnId = String(turnId);
    const id = String(suggestion.id);
    setThreadBusy(actedFor, { id, action });
    setError(undefined);
    setNotice(undefined);
    try {
      const result = await client.activate(actedFor, {
        turnId,
        suggestionId: suggestion.id,
        confirmed: true,
        target,
      });
      if (result.kind === "follow-up-activated") {
        if (result.created.kind === "same-thread") {
          if (result.sent === true) {
            if (currentThread.current === actedFor) {
              if (result.delivery === "unconfirmed") {
                setNotice({
                  turnId: actedTurnId,
                  tone: "warning",
                  message:
                    "Not sure it was delivered. Check this thread and its queue before sending it yourself.",
                });
              } else if (result.delivery === "queued") {
                setNotice({
                  turnId: actedTurnId,
                  tone: "neutral",
                  message: "Queued here, runs after the current reply.",
                });
              }
            }
          } else {
            props.onCreated({
              mode: actedMode,
              created: result.created,
              prompt: suggestion.prompt,
            });
          }
        } else {
          // Open the created thread; pass the prompt only when the host
          // definitely did not send it (for example when the suggesting model
          // could not carry over). When dispatch ended unconfirmed, leave the
          // composer empty so nothing resends by accident, and show a recovery
          // warning on the new thread (and here if the pane stayed put).
          if (result.sent === true && result.delivery === "unconfirmed") {
            if (result.created.threadId !== undefined) {
              noteUnconfirmedNewThread(result.created.threadId, suggestion.prompt);
            }
            if (currentThread.current === actedFor) {
              setNotice({
                turnId: actedTurnId,
                tone: "warning",
                message:
                  "Opened the new thread, but could not confirm whether its prompt was sent. Check it before sending again.",
              });
            }
          }
          props.onCreated({
            mode: result.created.mode,
            created: result.created,
            prompt: result.sent === true ? "" : suggestion.prompt,
          });
        }
        await load();
      } else if (currentThread.current === actedFor) {
        setError(result.message);
      }
    } catch (failure) {
      if (currentThread.current === actedFor) {
        setError(
          failure instanceof FollowUpSuggestionClientFailure
            ? failure.message
            : action === "here"
              ? "This follow-up could not be sent here."
              : "This follow-up could not be started.",
        );
      }
    } finally {
      setThreadBusy(actedFor, undefined);
    }
  };

  const skip = async (suggestion: NativeHarnessFollowUpSuggestion) => {
    if (busyByThread.has(threadId)) return;
    const actedFor = threadId;
    const id = String(suggestion.id);
    setError(undefined);
    setNotice(undefined);
    skipSuggestionLocally(actedFor, String(turnId), id);
    try {
      const outcome = await client.dismiss(actedFor, { turnId, suggestionId: suggestion.id });
      if (outcome === "already-activated") {
        // An activation was already in flight (for example from another
        // window); drop the optimistic hide and read host state so a
        // subsequent activation refusal never leaves an open card hidden.
        restoreSuggestionLocally(actedFor, String(turnId), id);
      }
      await load();
    } catch (failure) {
      // The host still offers it, and still holds the thread's settle.
      restoreSuggestionLocally(actedFor, String(turnId), id);
      if (currentThread.current === actedFor) {
        setError(
          failure instanceof FollowUpSuggestionClientFailure
            ? failure.message
            : "This suggestion could not be skipped.",
        );
      }
    }
  };

  const cards = (
    <section aria-label="Suggested follow-ups" className="follow-up-cards">
      {open.map((suggestion) => {
        const id = String(suggestion.id);
        const busyHere = busy?.id === id ? busy.action : undefined;
        const disabled = busy !== undefined;
        const newTarget = newThreadTargetFor(props.mode, suggestions.projectId, suggestion);
        const prefersHere = suggestion.target === "same-thread";
        const newButton =
          newTarget === undefined ? null : (
            <OctantButton
              disabled={disabled}
              onClick={() => void activate(suggestion, newTarget, "new")}
              size="xs"
              type="button"
              variant={prefersHere ? "secondary" : "default"}
            >
              {busyHere === "new" ? "Starting…" : newThreadLabel(props.mode, newTarget)}
            </OctantButton>
          );
        const hereButton = (
          <OctantButton
            disabled={disabled}
            onClick={() => void activate(suggestion, "same-thread", "here")}
            size="xs"
            type="button"
            variant={prefersHere ? "default" : "secondary"}
          >
            {busyHere === "here" ? "Sending…" : "Do it here"}
          </OctantButton>
        );
        return (
          <article aria-label={suggestion.title} className="follow-up-card" key={id}>
            <div className="follow-up-card__head">
              <span className="follow-up-card__kind">
                {targetLabel(suggestion, props.mode, suggestions.projectId)}
              </span>
            </div>
            <p className="follow-up-card__title">{suggestion.title}</p>
            <p className="follow-up-card__prompt">{suggestion.prompt}</p>
            <div className="follow-up-card__actions">
              {prefersHere ? (
                <>
                  {hereButton}
                  {newButton}
                </>
              ) : (
                <>
                  {newButton}
                  {hereButton}
                </>
              )}
              <OctantButton
                disabled={disabled}
                onClick={() => void skip(suggestion)}
                size="xs"
                type="button"
                variant="ghost"
              >
                Skip
              </OctantButton>
            </div>
          </article>
        );
      })}
      {said}
    </section>
  );
  return props.frame === undefined ? cards : props.frame(cards);
}

/** What became of a follow-up, handed to the pill of the composer around it. */
function FollowUpNotices(props: {
  readonly threadId: string;
  readonly unconfirmed: UnconfirmedNewThreadDelivery | undefined;
  readonly onPutPrompt: (prompt: string) => void;
  readonly onDismissUnconfirmed: () => void;
  readonly notice: { readonly tone: "neutral" | "warning"; readonly message: string } | undefined;
  readonly onDismissNotice: () => void;
  readonly error: string | undefined;
  readonly onDismissError: () => void;
}) {
  const { error, notice, unconfirmed } = props;
  useComposerNoticeSink(
    "follow-up-unconfirmed",
    unconfirmed === undefined
      ? undefined
      : {
          key: "follow-up-unconfirmed",
          tone: "warning",
          title: "Not sure this follow-up prompt was sent",
          text: "Check this thread before sending it yourself.",
          action: (
            <OctantButton
              onClick={() => props.onPutPrompt(unconfirmed.prompt)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Put prompt in composer
            </OctantButton>
          ),
          onDismiss: props.onDismissUnconfirmed,
        },
    `${props.threadId}:${unconfirmed?.prompt ?? ""}`,
  );
  useComposerNoticeSink(
    "follow-up-notice",
    notice === undefined
      ? undefined
      : {
          key: "follow-up-notice",
          tone: notice.tone,
          text: notice.message,
          onDismiss: props.onDismissNotice,
        },
    props.threadId,
  );
  useComposerNoticeSink(
    "follow-up-error",
    error === undefined
      ? undefined
      : {
          key: "follow-up-error",
          tone: "danger",
          text: error,
          onDismiss: props.onDismissError,
        },
    props.threadId,
  );
  return null;
}

/**
 * The same open suggestions in the Environment panel, so an offer the
 * conversation has scrolled past stays in reach. It reads the thread the
 * pane shows, through the composer's context.
 */
export function EnvironmentSuggestedTasks() {
  const context = useContext(FollowUpSuggestionContext);
  if (context === undefined) return null;
  const {
    sideTaskClient: _sideTasks,
    finishedReceiptClient: _finishedReceipts,
    ...chips
  } = context;
  return (
    <FollowUpSuggestionChips
      {...chips}
      frame={(cards) => (
        <div aria-label="Suggested threads" className="environment-suggested-tasks" role="group">
          <p className="environment-subagents__subheading">Suggested threads</p>
          {cards}
        </div>
      )}
    />
  );
}

/** Where a suggestion would run, as the card's small heading. */
function targetLabel(
  suggestion: NativeHarnessFollowUpSuggestion,
  mode: OctantMode,
  projectId: ThreadFollowUpSuggestions["projectId"],
): string {
  if (suggestion.target === "same-thread") return "Next step here";
  if (suggestion.target === "new-worktree" && mode === "code" && projectId !== undefined) {
    return "New thread · own worktree";
  }
  return "New thread";
}
