import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  decodeSiblingThreadId,
  type ThreadWithoutFolder,
  type ThreadId,
  type WindowId,
} from "@octant/contracts";
import { decideSiblingThreadTarget, parseSiblingThreadReference } from "@octant/domain";
import type { AppManagedToolSet } from "../folderless/folderlessTurnRunner";
import type { ConnectorHistoryPolicy } from "../extensions/connectorHistoryHandoff";
import {
  createThreadsTools,
  type SiblingThreadSnapshot,
  type SiblingThreadSource,
  type SiblingThreadsService,
} from "./siblingThreadTools";

/**
 * What Navigator's conversation sees through `octant_threads`: the open Work
 * and checkout threads the turn's window reaches, with Navigator itself resolved
 * as the caller.
 *
 * Navigator is a text thread in no Project, so the Work and Code sources never
 * resolve it and its every call would refuse as an unknown caller. `reach` is
 * the host's wider view for the same window; it still decides, call by call,
 * which threads that window may see and which provider rules admit the model.
 */
export function navigatorThreadSource(input: {
  readonly reach: SiblingThreadSource;
  /** Navigator's conversation as the host holds it now, re-read on every call. */
  readonly conversation: () => Pick<ThreadWithoutFolder, "id" | "title" | "lifecycle"> | undefined;
  readonly clock: () => string;
}): SiblingThreadSource {
  const caller = (): SiblingThreadSnapshot | undefined => {
    const conversation = input.conversation();
    if (conversation === undefined) return undefined;
    return {
      threadId: decodeSiblingThreadId(String(conversation.id)),
      projectId: undefined,
      mode: THREAD_ROUTE.text,
      closed: conversation.lifecycle !== "active",
      title: conversation.title,
      // The caller is the turn that is asking, and no other thread is shown it.
      state: "working",
      stateChangedAt: input.clock(),
    };
  };
  return {
    ...input.reach,
    widerView: true,
    hostConversation: true,
    thread: (threadId) => {
      const own = caller();
      return own !== undefined && String(own.threadId) === String(threadId)
        ? own
        : input.reach.thread(threadId);
    },
    // Navigator stands in no Project, so it has no Project's threads to fall back on.
    projectThreads: () => [],
  };
}

/**
 * The threads tool for one folderless turn, or nothing unless that turn is
 * Navigator's own and a person sent it: the tool reads in every Project, so
 * no other text thread, and no turn the host started by itself, is offered it.
 */
export function navigatorThreadTools(deps: {
  /** The host's one Navigator conversation, once it exists. */
  readonly navigatorThreadId: () => ThreadId | undefined;
  /** Whether a person sent this turn from a local window or a device they paired in full. */
  readonly personTurn: (windowId: WindowId) => boolean;
  /** The host's wider view of open folder and checkout threads for this window and model. */
  readonly reach: (windowId: WindowId, thread: ThreadWithoutFolder) => SiblingThreadSource;
  readonly conversation: (threadId: ThreadId) => ThreadWithoutFolder | undefined;
  readonly service: Pick<SiblingThreadsService, "answer">;
  readonly connectorHistory: ConnectorHistoryPolicy;
  readonly strict: (threadId: string) => boolean;
  readonly readsPerTurn: () => number;
  readonly waitsPerTurn: () => number;
  readonly waitLimitMs: () => number;
  /** How many messages the person wrote to a thread since its running turn began. */
  readonly personMessages: (threadId: string) => number;
  readonly clock: () => string;
}): (windowId: WindowId, thread: ThreadWithoutFolder) => AppManagedToolSet | undefined {
  return (windowId, thread) => {
    const navigatorThreadId = deps.navigatorThreadId();
    if (navigatorThreadId === undefined || String(navigatorThreadId) !== String(thread.id)) {
      return undefined;
    }
    if (!deps.personTurn(windowId)) return undefined;
    return createThreadsTools({
      mode: THREAD_ROUTE.text,
      hostConversation: true,
      windowId,
      service: deps.service,
      source: navigatorThreadSource({
        reach: deps.reach(windowId, thread),
        conversation: () => deps.conversation(thread.id),
        clock: deps.clock,
      }),
      callerThreadId: String(thread.id),
      connectorHistory: {
        providerInstanceId: thread.providerInstanceId,
        policy: deps.connectorHistory,
      },
      toolConstraints: [],
      profileDisplayName: "Navigator",
      strict: () => deps.strict(String(thread.id)),
      readsPerTurn: deps.readsPerTurn,
      waitsPerTurn: deps.waitsPerTurn,
      waitLimitMs: deps.waitLimitMs,
      personMessages: () => deps.personMessages(String(thread.id)),
    });
  };
}

/**
 * The open folder or checkout thread a reference names, if Navigator may see it
 * now: the rule `octant_threads` lists by, asked again wherever a reference
 * comes back, so a reference alone reaches nothing.
 */
export function resolveNavigatorThread(input: {
  readonly source: SiblingThreadSource;
  readonly conversationId: ThreadId;
  readonly reference: string;
}):
  | (SiblingThreadSnapshot & {
      readonly mode: FolderBoundRoute;
    })
  | undefined {
  const named = parseSiblingThreadReference(input.reference);
  const target = named === undefined ? undefined : input.source.thread(named.threadId);
  const decision = decideSiblingThreadTarget({
    caller: {
      threadId: decodeSiblingThreadId(String(input.conversationId)),
      projectId: undefined,
      mode: THREAD_ROUTE.text,
      widerView: true,
      hostConversation: true,
    },
    reference: input.reference,
    target,
    depth: "status",
  });
  if (decision.status === "refused" || target === undefined) return undefined;
  return target.mode === THREAD_ROUTE.folder || target.mode === THREAD_ROUTE.checkout
    ? { ...target, mode: target.mode }
    : undefined;
}
