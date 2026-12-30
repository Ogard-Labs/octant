import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  noteTypedComposerText,
  threadDraftScope,
} from "@octant/client-runtime/typed-composer-text";
import type { CheckoutThreadClient } from "@octant/client-runtime/checkout-thread-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import type { CheckoutThreadBootstrap } from "@octant/contracts/checkout-threads";
import type { CodeOperationId } from "@octant/contracts/code-operations";
import { memo, useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { useThreadActivityRevision } from "../polling/ThreadActivityRevisions";
import { isDocumentPath } from "../shell/writtenDocuments";
import {
  useCheckoutThreadController,
  type CheckoutThreadController,
  type KeptCheckoutThread,
  type CheckoutThreadReadCursorStore,
} from "./useCheckoutThreadController";

type CheckoutProviderRequestsByThreadId = Readonly<
  Record<string, ReadonlyArray<CheckoutThreadController["providerRequests"][number]>>
>;

const EMPTY_CODE_PROVIDER_REQUESTS_BY_THREAD_ID: CheckoutProviderRequestsByThreadId = {};

function sameCheckoutProviderRequestsByThreadId(
  left: CheckoutProviderRequestsByThreadId,
  right: CheckoutProviderRequestsByThreadId,
): boolean {
  const leftKeys = Object.keys(left);
  if (leftKeys.length !== Object.keys(right).length) return false;
  for (const key of leftKeys) {
    if (left[key] !== right[key]) return false;
  }
  return true;
}

/**
 * The checkout threads a window currently has open, each with its own controller.
 *
 * A checkout thread's surfaces are spread across the split tree — overview,
 * terminal, tests, Git — so the controller cannot live with any one of them.
 * It cannot live with the window either: one controller for the window means
 * one thread's transcript, runtime, and stream, and every other open Code
 * thread renders the active thread's state or nothing at all.
 *
 * So the window keeps one controller per open thread and every surface reads
 * the one for the thread it is bound to. Threads share the read cursors and
 * the client; they share no view, no draft, no turn, and no stream.
 */
export interface CheckoutThreadControllers {
  readonly get: (threadId: ThreadId) => CheckoutThreadController | undefined;
  /**
   * What a surface bound to this thread may draw now: its running controller,
   * or what a thread the window left recently showed last. A left thread runs
   * nothing and receives nothing, so `get` does not answer one; its surface
   * draws it only until the thread's own slot has mounted again.
   */
  readonly shown: (threadId: ThreadId) => CheckoutThreadController | undefined;
  readonly holdAccessNotice: (threadId: ThreadId, text: string) => void;
  /** Wakes the listener when any open thread's controller moves. */
  readonly subscribe: (listener: () => void) => () => void;
  /**
   * Wakes the listener only when this thread's controller moves. A surface
   * bound to one thread must not re-read on every other thread's stream delta.
   */
  readonly subscribeThread: (threadId: ThreadId, listener: () => void) => () => void;
}

export interface CheckoutThreadControllerRegistry extends CheckoutThreadControllers {
  /**
   * Tells a newly created thread which prompt is on its way, or withdraws it.
   *
   * The window opens a new thread before it starts that thread's first turn,
   * so the thread's own controller reads an honestly empty journal. Without
   * the prompt it painted the empty-thread copy and the project setup offers
   * for a moment, then a loading notice, then the message. Queued like a
   * refresh, because React may not have published the controller slot yet.
   */
  readonly announceFirstPrompt: (threadId: ThreadId, prompt: string | undefined) => void;
  /** Defer restoration until initial controller loading can no longer replace the draft. */
  readonly restoreDraft: (
    threadId: ThreadId,
    prompt: string,
    refusal?: string,
    /** The person typed it: the claim moves to the draft of the thread that holds it. */
    typedByPerson?: boolean,
    /** The turn the refused start named, which may tell the refusal in the transcript. */
    refusedTurn?: CodeOperationId,
  ) => void;
  readonly publish: (threadId: ThreadId, controller: CheckoutThreadController) => void;
  /** What a recently left thread showed, for its next controller to start from. */
  readonly kept: (threadId: ThreadId) => KeptCheckoutThread | undefined;
  /** Lets go of what left threads showed unless the window still lists them on this host. */
  readonly keepOnly: (
    client: CheckoutThreadClient,
    threadIds: ReadonlyArray<ThreadId> | undefined,
  ) => void;
  readonly refreshConversation: (threadId: ThreadId) => void;
  readonly release: (threadId: ThreadId) => void;
}

/** How many recently left threads keep what they showed, so a long session stays bounded. */
const MAX_KEPT_CHECKOUT_THREADS = 8;

export function createCheckoutThreadControllers(): CheckoutThreadControllerRegistry {
  const byThread = new Map<string, CheckoutThreadController>();
  // Oldest left first.
  const keptByThread = new Map<
    string,
    { readonly thread: KeptCheckoutThread; readonly drawn: CheckoutThreadController }
  >();
  const keep = (key: string, controller: CheckoutThreadController) => {
    const thread = controller.keepThread?.();
    keptByThread.delete(key);
    if (thread === undefined) return;
    keptByThread.set(key, {
      thread,
      // Drawn, never acted on: what is shown is not the thread's current state
      // until its slot has read it, and no request it held can be answered.
      drawn: {
        ...controller,
        activeView: thread.view,
        conversation: thread.conversation,
        conversationHistory: "loading",
        accessNotice: undefined,
        firstPromptInFlight: undefined,
        providerAnswerRefusal: undefined,
        providerRequests: [],
        status: "loading",
        turnError: undefined,
        turnErrorCategory: undefined,
        turnUsageLimit: undefined,
        turnActivity: thread.turnActivity,
        turnStatus: "idle",
      },
    });
    for (const oldest of [...keptByThread.keys()].slice(0, -MAX_KEPT_CHECKOUT_THREADS)) {
      keptByThread.delete(oldest);
    }
  };
  const refreshWhenPublished = new Set<string>();
  const firstPromptWhenPublished = new Map<string, string>();
  const accessNoticeWhenPublished = new Map<string, string>();
  const draftWhenPublished = new Map<
    string,
    {
      readonly prompt: string;
      readonly refusal: string | undefined;
      readonly refusedTurn: CodeOperationId | undefined;
    }
  >();
  const listeners = new Set<() => void>();
  const threadListeners = new Map<string, Set<() => void>>();
  const announce = (key: string) => {
    for (const listener of threadListeners.get(key) ?? []) listener();
    for (const listener of listeners) listener();
  };
  return {
    announceFirstPrompt: (threadId, prompt) => {
      const key = String(threadId);
      const controller = byThread.get(key);
      if (controller !== undefined) {
        controller.announceFirstPrompt(prompt);
        return;
      }
      if (prompt === undefined) firstPromptWhenPublished.delete(key);
      else firstPromptWhenPublished.set(key, prompt);
    },
    restoreDraft: (threadId, prompt, refusal, typedByPerson, refusedTurn) => {
      const key = String(threadId);
      if (typedByPerson === true)
        noteTypedComposerText(threadDraftScope(THREAD_ROUTE.checkout, key), prompt);
      const controller = byThread.get(key);
      if (controller === undefined || controller.status !== "ready")
        draftWhenPublished.set(key, { prompt, refusal, refusedTurn });
      else {
        controller.setPendingDraft(prompt);
        if (refusal !== undefined) controller.showTurnRefusal(refusal, refusedTurn);
      }
    },
    get: (threadId) => byThread.get(String(threadId)),
    shown: (threadId) =>
      byThread.get(String(threadId)) ?? keptByThread.get(String(threadId))?.drawn,
    kept: (threadId) => keptByThread.get(String(threadId))?.thread,
    keepOnly: (client, threadIds) => {
      const listed = threadIds === undefined ? undefined : new Set(threadIds.map(String));
      for (const [key, { thread }] of keptByThread) {
        if (thread.client !== client || listed?.has(key) === false) keptByThread.delete(key);
      }
    },
    holdAccessNotice: (threadId, text) => {
      const key = String(threadId);
      const controller = byThread.get(key);
      if (controller !== undefined) {
        controller.setAccessNotice(text);
        return;
      }
      accessNoticeWhenPublished.set(key, text);
    },
    publish: (threadId, controller) => {
      const key = String(threadId);
      keptByThread.delete(key);
      if (byThread.get(key) !== controller) {
        byThread.set(key, controller);
        announce(key);
      }
      const firstPrompt = firstPromptWhenPublished.get(key);
      if (firstPrompt !== undefined) {
        firstPromptWhenPublished.delete(key);
        controller.announceFirstPrompt(firstPrompt);
      }
      const draft = draftWhenPublished.get(key);
      if (draft !== undefined && controller.status === "ready") {
        draftWhenPublished.delete(key);
        controller.setPendingDraft(draft.prompt);
        if (draft.refusal !== undefined)
          controller.showTurnRefusal(draft.refusal, draft.refusedTurn);
      }
      const accessNotice = accessNoticeWhenPublished.get(key);
      if (accessNotice !== undefined) {
        accessNoticeWhenPublished.delete(key);
        controller.setAccessNotice(accessNotice);
      }
      if (!refreshWhenPublished.delete(key)) return;
      controller.refreshConversation();
    },
    refreshConversation: (threadId) => {
      const key = String(threadId);
      const controller = byThread.get(key);
      if (controller !== undefined) {
        controller.refreshConversation();
        return;
      }
      refreshWhenPublished.add(key);
    },
    release: (threadId) => {
      const key = String(threadId);
      refreshWhenPublished.delete(key);
      firstPromptWhenPublished.delete(key);
      draftWhenPublished.delete(key);
      // The origin tab is released on switch; keep its notice for when it returns.
      const running = byThread.get(key);
      if (running === undefined) return;
      byThread.delete(key);
      keep(key, running);
      announce(key);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    subscribeThread: (threadId, listener) => {
      const key = String(threadId);
      let set = threadListeners.get(key);
      if (set === undefined) {
        set = new Set();
        threadListeners.set(key, set);
      }
      set.add(listener);
      return () => {
        const current = threadListeners.get(key);
        if (current === undefined) return;
        current.delete(listener);
        if (current.size === 0) threadListeners.delete(key);
      };
    },
  };
}

export interface ActiveCodeToolActivitySummary {
  readonly watch: boolean;
  readonly activityKey: string;
}

export interface ActiveCheckoutThreadShellFacts {
  readonly activeView: CheckoutThreadController["activeView"];
  readonly displayReady: boolean;
  readonly threadUsage: CheckoutThreadController["threadUsage"];
  readonly writtenDocumentPaths: ReadonlyArray<string>;
  readonly appleToolActivity: ActiveCodeToolActivitySummary;
  readonly androidToolActivity: ActiveCodeToolActivitySummary;
}

const NO_WRITTEN_DOCUMENT_PATHS: ReadonlyArray<string> = [];
const NO_TOOL_ACTIVITY: ActiveCodeToolActivitySummary = { watch: false, activityKey: "" };

function extractWrittenDocumentPaths(
  turnActivity: CheckoutThreadController["turnActivity"],
): ReadonlyArray<string> {
  if (turnActivity.size === 0) return NO_WRITTEN_DOCUMENT_PATHS;
  const seen = new Set<string>();
  const paths: string[] = [];
  for (const activity of turnActivity.values()) {
    for (const path of activity.writtenPaths ?? []) {
      if (!isDocumentPath(path) || seen.has(path)) continue;
      seen.add(path);
      paths.push(path);
    }
  }
  return paths.length === 0 ? NO_WRITTEN_DOCUMENT_PATHS : paths;
}

function extractToolActivitySummary(
  turnActivity: CheckoutThreadController["turnActivity"],
  toolName: "octant_apple" | "octant_android",
): ActiveCodeToolActivitySummary {
  if (turnActivity.size === 0) return NO_TOOL_ACTIVITY;
  const keys: string[] = [];
  let watch = false;
  for (const activity of turnActivity.values()) {
    for (const row of activity.rows) {
      if (row.kind !== "tool" || row.toolName !== toolName) continue;
      keys.push(`${row.id}:${row.state}`);
      if (row.state === "started" || row.state === "running") watch = true;
    }
  }
  return keys.length === 0 ? NO_TOOL_ACTIVITY : { watch, activityKey: keys.join("|") };
}

function sameToolActivitySummary(
  left: ActiveCodeToolActivitySummary,
  right: ActiveCodeToolActivitySummary,
): boolean {
  return left.watch === right.watch && left.activityKey === right.activityKey;
}

function sameStringArray(left: ReadonlyArray<string>, right: ReadonlyArray<string>): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

/**
 * Selects only the slow-changing shell facts of the active checkout thread so
 * `LaunchedShell` does not re-render on every composer keystroke or 50ms
 * streaming text delta.
 */
export function useCheckoutThreadShellFacts(
  controllers: CheckoutThreadControllers | undefined,
  threadId: ThreadId | undefined,
): ActiveCheckoutThreadShellFacts | undefined {
  const cachedRef = useRef<ActiveCheckoutThreadShellFacts | undefined>(undefined);
  const subscribe = useCallback(
    (listener: () => void) =>
      controllers === undefined || threadId === undefined
        ? () => undefined
        : controllers.subscribeThread(threadId, listener),
    [controllers, threadId],
  );
  const read = useCallback((): ActiveCheckoutThreadShellFacts | undefined => {
    const controller =
      controllers === undefined || threadId === undefined ? undefined : controllers.shown(threadId);
    if (controller === undefined) {
      cachedRef.current = undefined;
      return undefined;
    }
    const activeView = controller.activeView;
    const displayReady = controller.conversationHistory === "loaded";
    const threadUsage = controller.threadUsage;
    const writtenDocumentPaths = extractWrittenDocumentPaths(controller.turnActivity);
    const appleToolActivity = extractToolActivitySummary(controller.turnActivity, "octant_apple");
    const androidToolActivity = extractToolActivitySummary(
      controller.turnActivity,
      "octant_android",
    );
    const cached = cachedRef.current;
    if (
      cached !== undefined &&
      cached.activeView === activeView &&
      cached.displayReady === displayReady &&
      cached.threadUsage === threadUsage &&
      sameStringArray(cached.writtenDocumentPaths, writtenDocumentPaths) &&
      sameToolActivitySummary(cached.appleToolActivity, appleToolActivity) &&
      sameToolActivitySummary(cached.androidToolActivity, androidToolActivity)
    ) {
      return cached;
    }
    const next: ActiveCheckoutThreadShellFacts = {
      activeView,
      displayReady,
      threadUsage,
      writtenDocumentPaths:
        cached !== undefined && sameStringArray(cached.writtenDocumentPaths, writtenDocumentPaths)
          ? cached.writtenDocumentPaths
          : writtenDocumentPaths,
      appleToolActivity:
        cached !== undefined && sameToolActivitySummary(cached.appleToolActivity, appleToolActivity)
          ? cached.appleToolActivity
          : appleToolActivity,
      androidToolActivity:
        cached !== undefined &&
        sameToolActivitySummary(cached.androidToolActivity, androidToolActivity)
          ? cached.androidToolActivity
          : androidToolActivity,
    };
    cachedRef.current = next;
    return next;
  }, [controllers, threadId]);
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * Reads one thread's controller, and re-renders the caller when that thread's
 * state moves. A thread the window left recently reads as what it last showed. A caller never sees another thread's controller: an unopened
 * thread reads as absent, which surfaces render as their own loading state
 * rather than borrowing whatever thread happens to be in front.
 */
export function useShownCheckoutThreadController(
  controllers: CheckoutThreadControllers | undefined,
  threadId: ThreadId | undefined,
): CheckoutThreadController | undefined {
  const subscribe = useCallback(
    (listener: () => void) =>
      controllers === undefined || threadId === undefined
        ? () => undefined
        : controllers.subscribeThread(threadId, listener),
    [controllers, threadId],
  );
  const read = useCallback(
    () =>
      controllers === undefined || threadId === undefined ? undefined : controllers.shown(threadId),
    [controllers, threadId],
  );
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * Reads live provider requests for every open checkout thread so attention signals
 * can surface background approvals, not just the thread in front. An archived
 * thread's question is left out: the host takes no answer to it until Restore,
 * which brings it back here.
 */
export function useOpenCheckoutThreadProviderRequests(
  controllers: CheckoutThreadControllers,
  threadIds: ReadonlyArray<ThreadId>,
): CheckoutProviderRequestsByThreadId {
  const cachedSnapshotRef = useRef<CheckoutProviderRequestsByThreadId>(
    EMPTY_CODE_PROVIDER_REQUESTS_BY_THREAD_ID,
  );
  const subscribe = useCallback(
    (listener: () => void) => {
      const unsubscribes = threadIds.map((threadId) =>
        controllers.subscribeThread(threadId, listener),
      );
      return () => {
        for (const unsubscribe of unsubscribes) unsubscribe();
      };
    },
    [controllers, threadIds],
  );
  const read = useCallback(() => {
    const next: Record<
      string,
      ReadonlyArray<CheckoutThreadController["providerRequests"][number]>
    > = {};
    for (const threadId of threadIds) {
      const controller = controllers.get(threadId);
      if (controller?.activeView?.thread.lifecycle === "archived") continue;
      const requests = controller?.providerRequests ?? [];
      if (requests.length > 0) {
        next[String(threadId)] = requests;
      }
    }
    const cached = cachedSnapshotRef.current;
    if (Object.keys(next).length === 0) {
      if (cached === EMPTY_CODE_PROVIDER_REQUESTS_BY_THREAD_ID) return cached;
      cachedSnapshotRef.current = EMPTY_CODE_PROVIDER_REQUESTS_BY_THREAD_ID;
      return EMPTY_CODE_PROVIDER_REQUESTS_BY_THREAD_ID;
    }
    if (sameCheckoutProviderRequestsByThreadId(cached, next)) return cached;
    cachedSnapshotRef.current = next;
    return next;
  }, [controllers, threadIds]);
  return useSyncExternalStore(subscribe, read, read);
}

export interface CheckoutThreadControllerSlotsProps {
  readonly navigationBootstrap: CheckoutThreadBootstrap | undefined;
  readonly registry: CheckoutThreadControllerRegistry;
  readonly threadIds: ReadonlyArray<ThreadId>;
  readonly client: CheckoutThreadClient;
  readonly readCursorStore: CheckoutThreadReadCursorStore;
}

/**
 * Holds a controller open for every checkout thread the window has open.
 *
 * Rendered once, near the top of the shell, and draws nothing. Its position in
 * the tree is deliberate: a controller has to outlive the panes that read it,
 * because closing a diff tab must not tear down the turn that thread is
 * running. A pane shows one thread, so choosing another lets the outgoing
 * thread's controller go; the registry keeps what it showed, and the thread's
 * next controller starts from that and reads the journal again.
 */
export function CheckoutThreadControllerSlots(props: CheckoutThreadControllerSlotsProps) {
  const navigation = useMemo(
    () => ({ bootstrap: props.navigationBootstrap }),
    [props.navigationBootstrap],
  );
  const { client, registry } = props;
  const listed = props.navigationBootstrap?.threads;
  useEffect(() => {
    registry.keepOnly(
      client,
      listed?.map((thread) => thread.id),
    );
  }, [client, listed, registry]);
  // Read once here, not in each slot: a slot re-renders, and publishes, on
  // every other activity the context carries.
  const followUpRevision = useThreadActivityRevision("threadFollowUps");
  const messageQueueRevision = useThreadActivityRevision("threadMessageQueue");
  return (
    <>
      {props.threadIds.map((threadId) => (
        <CheckoutThreadControllerSlot
          client={props.client}
          navigation={navigation}
          key={String(threadId)}
          followUpRevision={followUpRevision}
          messageQueueRevision={messageQueueRevision}
          readCursorStore={props.readCursorStore}
          registry={props.registry}
          threadId={threadId}
        />
      ))}
    </>
  );
}

/**
 * One thread's controller.
 *
 * Memoized on purpose. Publishing wakes every surface reading this thread, and
 * the shell is one of them; without this, the shell's own re-render would come
 * straight back through here as another publish.
 */
const CheckoutThreadControllerSlot = memo(function CheckoutThreadControllerSlot(props: {
  readonly navigation: { readonly bootstrap: CheckoutThreadBootstrap | undefined };
  readonly client: CheckoutThreadClient;
  readonly followUpRevision: number | undefined;
  readonly messageQueueRevision: number | undefined;
  readonly readCursorStore: CheckoutThreadReadCursorStore;
  readonly registry: CheckoutThreadControllerRegistry;
  readonly threadId: ThreadId;
}) {
  const controller = useCheckoutThreadController({
    activeThreadId: props.threadId,
    kept: props.registry.kept(props.threadId),
    navigation: props.navigation,
    client: props.client,
    // The thread list is the shell's to re-read. A poll per open thread would
    // ask the host for the same list several times a second and answer nothing
    // this thread's own stream does not already report.
    navigationRefreshMs: 0,
    followUpRevision: props.followUpRevision,
    messageQueueRevision: props.messageQueueRevision,
    readCursorStore: props.readCursorStore,
  });
  const { registry, threadId } = props;
  useEffect(() => {
    registry.publish(threadId, controller);
  });
  useEffect(() => () => registry.release(threadId), [registry, threadId]);
  return null;
});
