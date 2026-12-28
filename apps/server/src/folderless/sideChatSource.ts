import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { sideChatTextDigest } from "./sideChatReturn";
import {
  MAX_SIDE_CHAT_SOURCE_CHANGED_PATHS,
  decodeSideChatSourceReceipt,
  decodeThreadId,
  type ThreadId,
  type CheckoutEnvironmentObservation,
  type CheckoutTurnChangedFiles,
  type MentionableThreadId,
  type ThreadRoute,
  type ProjectId,
  type SideChatSidecar,
  type WindowId,
} from "@octant/contracts";
import {
  formatSideChatSourceContext,
  type SideChatChangedFile,
  type SideChatChangedFilesState,
  type SideChatCheckoutState,
  type SideChatDeliveryTargetState,
  type SideChatSourceState,
  type SideChatSubagentRun,
  type SideChatUncommittedFile,
  type SideChatUncommittedFilesState,
  type SideChatFolderState,
} from "@octant/domain";
import {
  markReaderOfMarkedThread,
  recordReaderMark,
  type ThreadOutsideContentMarks,
} from "../context/inheritedExternalContentMark";
import type { SideChatSourceContext } from "./folderlessThreadService";
import { walkCheckoutConversation, type SideChatSourceResolution } from "./threadMentionService";

/**
 * Resolve the framed source context for one Side Chat turn, or `undefined` when
 * the thread is not a sidecar.
 *
 * The link comes from the sidecar registry and the source is re-resolved on
 * this send's own window, so the renderer can neither name a different thread
 * nor widen what the sidecar reads. The transcript is the part the turn cannot
 * do without: when it is unreadable the turn is refused. The state section is
 * supplementary, and each of its parts says "could not be read" on its own
 * rather than costing the whole turn.
 *
 * A source marked with outside content marks the sidecar
 * (`markReaderOfMarkedThread`, label `side-chat`) before the framed text is
 * returned, so the sidecar's provider never reads a marked transcript on an
 * unmarked thread. A mark that cannot be recorded makes the source unreadable,
 * which refuses the turn.
 */
export async function resolveSideChatSourceContext(
  ports: {
    readonly findSidecar: (sidecarThreadId: string) => SideChatSidecar | undefined;
    readonly resolveSource: (
      windowId: WindowId,
      sourceThreadId: MentionableThreadId,
    ) => Promise<SideChatSourceResolution>;
    readonly readState: SideChatSourceStateReader;
    readonly readSourceVersion?: (
      windowId: WindowId,
      threadId: MentionableThreadId,
    ) => Promise<import("@octant/contracts").AggregateVersion | undefined>;
    readonly clock?: () => string;
    readonly marks: ThreadOutsideContentMarks;
    readonly uuid: () => string;
  },
  input: {
    readonly sidecarThreadId: string;
    readonly windowId?: WindowId;
    readonly readToolNames: ReadonlyArray<string>;
  },
): Promise<SideChatSourceContext | undefined> {
  const sidecar = ports.findSidecar(input.sidecarThreadId);
  if (sidecar === undefined) return undefined;
  // Without an authenticated window there is no principal to re-derive the
  // source thread's Open authority from, so the sidecar refuses rather than
  // answering about a thread nobody proved it may read.
  if (input.windowId === undefined) return { kind: "unreadable" };
  let resolved: SideChatSourceResolution;
  try {
    resolved = await ports.resolveSource(input.windowId, sidecar.sourceThreadId);
  } catch {
    return { kind: "unreadable" };
  }
  if (resolved.kind === "unreadable") return { kind: "unreadable" };
  let state: SideChatSourceStateRead | undefined;
  try {
    state = await ports.readState(input.windowId, {
      threadId: resolved.source.threadId,
      mode: resolved.source.mode,
    });
  } catch {
    state = undefined;
  }
  // Read after everything taken from the source, so anything that marked it
  // before those reads marks the sidecar too.
  const marked = markReaderOfMarkedThread({
    marks: ports.marks,
    readerThreadId: input.sidecarThreadId,
    sourceThreadId: String(resolved.source.threadId),
    sourceLabel: "side-chat",
    correlationId: ports.uuid,
  });
  if (marked.status === "refused") return { kind: "unreadable" };
  // A finished subagent's reply marks its parent only when it is delivered,
  // which waits while the parent's turn runs, so the source's own mark cannot
  // vouch for it. Each reply the state carries marks the sidecar itself.
  if (state?.subagents?.kind === "observed") {
    for (const run of state.subagents.runs) {
      if (run.resultText === undefined) continue;
      const markedByReply = recordReaderMark({
        marks: ports.marks,
        readerThreadId: input.sidecarThreadId,
        sourceLabel: "subagent-result",
        contentReference: `subagent-result-${run.runId}`,
        correlationId: ports.uuid,
      });
      if (markedByReply.status === "refused") return { kind: "unreadable" };
    }
  }
  const text = formatSideChatSourceContext({
    source: resolved.source,
    ...(state === undefined ? {} : { state }),
    readToolNames: input.readToolNames,
  });
  let after: import("@octant/contracts").AggregateVersion | undefined;
  if (ports.readSourceVersion !== undefined) {
    try {
      after = await ports.readSourceVersion(input.windowId, sidecar.sourceThreadId);
    } catch {
      return { kind: "unreadable" };
    }
    if (after === undefined) return { kind: "unreadable" };
  }
  const omissions = [
    ...(state === undefined ? ["The source state section could not be read."] : []),
    ...(input.readToolNames.length > 0
      ? ["Later read-only file/tool observations are not included in this source-context receipt."]
      : []),
  ];
  return {
    kind: "resolved",
    text,
    ...(resolved.source.transcriptProviderInstanceId === undefined
      ? {}
      : { transcriptProviderInstanceId: resolved.source.transcriptProviderInstanceId }),
    receipt: decodeSideChatSourceReceipt({
      sourceThreadId: sidecar.sourceThreadId,
      sourceMode: sidecar.sourceMode,
      capturedAt: ports.clock?.() ?? new Date().toISOString(),
      contextDigest: sideChatTextDigest(text),
      ...(resolved.source.versionBefore === undefined
        ? {}
        : { threadVersionBefore: resolved.source.versionBefore }),
      ...(after === undefined ? {} : { threadVersionAfter: after }),
      versions: resolved.source.versions ?? [],
      versionsTruncated: resolved.source.versionsTruncated ?? false,
      transcriptTruncated: resolved.source.truncated,
      omissions,
    }),
  };
}

export type SideChatSourceStateReader = (
  windowId: WindowId,
  source: { readonly threadId: MentionableThreadId; readonly mode: ThreadRoute },
) => Promise<SideChatSourceStateRead>;

/**
 * The source's state as the host read it: the state the Side Chat is shown,
 * with each subagent run's id kept beside it so a reply the state carries can
 * mark the sidecar under that run's name.
 */
export type SideChatSourceStateRead = Omit<SideChatSourceState, "subagents"> & {
  readonly subagents?:
    | {
        readonly kind: "observed";
        readonly runs: ReadonlyArray<SideChatSubagentRun & { readonly runId: string }>;
      }
    | { readonly kind: "unavailable" };
};

/** One AgentRun as its parent thread's summary reports it. */
export interface SideChatSubagentSummary {
  readonly runId: string;
  readonly role: string;
  readonly task: string;
  readonly lifecycleStatus: string;
  readonly result?: unknown;
  readonly resultText?: string;
  readonly updatedAt: string;
}

/**
 * Read-only host reads behind a Side Chat's state section. Each is an existing
 * authorized read: Code's thread read and checkout observation re-check this
 * window's Project access, the conversation reader re-authorizes per page, and
 * subagent results are read by the parent thread id the caller already proved
 * this window may Open.
 */
export interface SideChatSourceStatePorts {
  readonly [THREAD_ROUTE.checkout]?: {
    readonly readThread: (
      windowId: WindowId,
      threadId: ThreadId,
    ) => Promise<{
      readonly projectId: ProjectId;
      readonly workingDirectory?: string | undefined;
      readonly deliveryTarget: {
        readonly outcomeKind: string;
        readonly branchIntent: string;
        readonly remoteName: string;
        readonly proposedBaseRepository: string;
        readonly proposedBaseBranch: string;
      };
    }>;
    /**
     * The checkout observation the Environment panel reads, with the
     * uncommitted paths behind it from the same Git status and numstat.
     */
    readonly observeCheckout: (
      windowId: WindowId,
      projectId: ProjectId,
      threadId: ThreadId,
    ) => Promise<{
      readonly observation: CheckoutEnvironmentObservation;
      readonly changedFiles?: {
        readonly files: ReadonlyArray<SideChatUncommittedFile>;
        readonly total: number;
      };
    }>;
    readonly conversation: (
      windowId: WindowId,
      threadId: ThreadId,
      afterCursor: number,
      limit: number,
    ) => Promise<{
      readonly turns: ReadonlyArray<{
        readonly changedFiles?: CheckoutTurnChangedFiles | undefined;
      }>;
      readonly nextCursor: number;
      readonly hasMore: boolean;
    }>;
  };
  readonly [THREAD_ROUTE.folder]?: {
    readonly readFolder: (
      windowId: WindowId,
      threadId: ThreadId,
    ) => Promise<{ readonly projectName: string; readonly workingDirectory?: string } | undefined>;
  };
  readonly subagents?: (parentThreadId: string) => ReadonlyArray<SideChatSubagentSummary>;
}

export function createSideChatSourceStateReader(
  ports: SideChatSourceStatePorts,
): SideChatSourceStateReader {
  return async (windowId, source) => {
    const subagents = readSubagents(ports, String(source.threadId));
    const checkoutSource = ports[THREAD_ROUTE.checkout];
    if (source.mode === THREAD_ROUTE.checkout && checkoutSource !== undefined) {
      const threadId = decodeThreadId(String(source.threadId));
      const [thread, changedFiles] = await Promise.all([
        checkoutSource.readThread(windowId, threadId).catch(() => undefined),
        readChangedFiles(checkoutSource.conversation, windowId, threadId),
      ]);
      const { checkout, uncommittedFiles } =
        thread === undefined
          ? {
              checkout: { kind: "unavailable" } as const,
              uncommittedFiles: { kind: "unavailable" } as const,
            }
          : await readCheckout(checkoutSource.observeCheckout, windowId, thread, threadId);
      return {
        checkout,
        uncommittedFiles,
        changedFiles,
        ...(thread === undefined ? {} : { deliveryTarget: deliveryTarget(thread.deliveryTarget) }),
        subagents,
      };
    }
    const folderSource = ports[THREAD_ROUTE.folder];
    if (source.mode === THREAD_ROUTE.folder && folderSource !== undefined) {
      let folder: SideChatFolderState;
      try {
        const read = await folderSource.readFolder(
          windowId,
          decodeThreadId(String(source.threadId)),
        );
        folder =
          read === undefined
            ? { kind: "unavailable" }
            : {
                kind: "observed",
                projectName: read.projectName,
                ...(read.workingDirectory === undefined
                  ? {}
                  : { workingDirectory: read.workingDirectory }),
              };
      } catch {
        folder = { kind: "unavailable" };
      }
      return { folder, subagents };
    }
    return { subagents };
  };
}

async function readCheckout(
  observe: NonNullable<SideChatSourceStatePorts[typeof THREAD_ROUTE.checkout]>["observeCheckout"],
  windowId: WindowId,
  thread: { readonly projectId: ProjectId; readonly workingDirectory?: string | undefined },
  threadId: ThreadId,
): Promise<{
  readonly checkout: SideChatCheckoutState;
  readonly uncommittedFiles: SideChatUncommittedFilesState;
}> {
  const unavailable = {
    checkout: { kind: "unavailable" },
    uncommittedFiles: { kind: "unavailable" },
  } as const;
  let observed: Awaited<ReturnType<typeof observe>>;
  try {
    observed = await observe(windowId, thread.projectId, threadId);
  } catch {
    return unavailable;
  }
  const observation = observed.observation;
  if (observation.status !== "ready") return unavailable;
  return {
    checkout: {
      kind: "observed",
      branch: observation.branch,
      changes: observation.changes,
      ...(observation.insertions === undefined ? {} : { insertions: observation.insertions }),
      ...(observation.deletions === undefined ? {} : { deletions: observation.deletions }),
      ...(thread.workingDirectory === undefined
        ? {}
        : { workingDirectory: thread.workingDirectory }),
    },
    uncommittedFiles:
      observed.changedFiles === undefined
        ? { kind: "unavailable" }
        : {
            kind: "observed",
            files: observed.changedFiles.files,
            total: observed.changedFiles.total,
          },
  };
}

/**
 * Paths the host recorded changing while the thread's turns ran, newest turn
 * first and each path once, using the counts from the turn that last changed
 * it. These records are journaled observations of the checkout, so reading
 * them runs no Git and cannot disturb the working tree.
 */
async function readChangedFiles(
  conversation: NonNullable<SideChatSourceStatePorts[typeof THREAD_ROUTE.checkout]>["conversation"],
  windowId: WindowId,
  threadId: ThreadId,
): Promise<SideChatChangedFilesState> {
  const turns = await walkCheckoutConversation(conversation, windowId, threadId);
  if (turns === undefined) return { kind: "unavailable" };
  const seen = new Set<string>();
  const files: SideChatChangedFile[] = [];
  let truncated = false;
  for (const turn of [...turns].reverse()) {
    const changed = turn.changedFiles;
    if (changed === undefined) continue;
    if (changed.truncated) truncated = true;
    for (const file of changed.files) {
      if (seen.has(String(file.path))) continue;
      seen.add(String(file.path));
      // One past the cap is enough for the formatter to say the list was cut.
      if (files.length > MAX_SIDE_CHAT_SOURCE_CHANGED_PATHS) {
        truncated = true;
        continue;
      }
      files.push({
        path: String(file.path),
        insertions: file.insertions,
        deletions: file.deletions,
        ...(file.binary === true ? { binary: true } : {}),
      });
    }
  }
  return { kind: "observed", files, truncated };
}

function deliveryTarget(target: {
  readonly outcomeKind: string;
  readonly branchIntent: string;
  readonly remoteName: string;
  readonly proposedBaseRepository: string;
  readonly proposedBaseBranch: string;
}): SideChatDeliveryTargetState {
  return {
    outcomeKind: target.outcomeKind,
    branchIntent: target.branchIntent,
    remoteName: target.remoteName,
    baseRepository: target.proposedBaseRepository,
    baseBranch: target.proposedBaseBranch,
  };
}

function readSubagents(
  ports: SideChatSourceStatePorts,
  threadId: string,
): NonNullable<SideChatSourceStateRead["subagents"]> {
  if (ports.subagents === undefined) return { kind: "observed", runs: [] };
  let summaries: ReadonlyArray<SideChatSubagentSummary>;
  try {
    summaries = ports.subagents(threadId);
  } catch {
    return { kind: "unavailable" };
  }
  const newestFirst = [...summaries].sort((left, right) =>
    left.updatedAt === right.updatedAt ? 0 : left.updatedAt < right.updatedAt ? 1 : -1,
  );
  return {
    kind: "observed",
    runs: newestFirst.map((run) => ({
      runId: String(run.runId),
      role: run.role,
      task: run.task,
      status: run.lifecycleStatus,
      ...(run.resultText === undefined ? {} : { resultText: run.resultText }),
      ...(run.result !== undefined && run.resultText === undefined ? { resultPurged: true } : {}),
    })),
  };
}
