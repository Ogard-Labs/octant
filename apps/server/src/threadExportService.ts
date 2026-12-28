import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { FolderlessThreadView } from "@octant/contracts/folderless-threads";
import { decodeThreadId, type ThreadId } from "@octant/contracts/thread-id";
import {
  MAX_CHECKOUT_CONVERSATION_PAGE_SIZE,
  type CheckoutConversationPage,
  type CodeOperationId,
} from "@octant/contracts/code-operations";
import { UtcTimestamp } from "@octant/contracts/events";
import type { HostId } from "@octant/contracts/host";
import type { ProjectId } from "@octant/contracts/projects";
import type { ProviderInstanceId, ProviderModelId } from "@octant/contracts/providers";
import {
  decodeThreadExportOutcome,
  decodeThreadExportRequest,
  type ThreadExportAttachment,
  type ThreadExportCitation,
  type ThreadExportId,
  type ThreadExportOutcome,
  type ThreadExportRequest,
  type ThreadExportTranscriptEntry,
  type ThreadExportTranscriptStatus,
} from "@octant/contracts/thread-export";
import {
  decodeThreadToolCallRecordsRequest,
  decodeThreadToolCallRecordsResult,
  type ThreadExportToolCall,
  type ThreadToolCallRecord,
  type ThreadToolCallRecordMode,
  type ThreadToolCallRecordsRequest,
  type ThreadToolCallRecordsResult,
  type WindowId,
  type ThreadWithFolderGrant,
  type FolderTurnState,
  type MessageSender,
} from "@octant/contracts";
import { activeFolderlessTurns } from "@octant/domain/folderless-thread-policy";
import {
  authorizeThreadExportActor,
  buildThreadExportBundle,
  collectOmissions,
  decideThreadExportAccess,
  threadExportContainsForbiddenKey,
  transcriptWithCounts,
  type ThreadExportActorKind,
  type ThreadExportArtifactSource,
  type ThreadExportSource,
} from "@octant/domain";
import { Schema } from "effect";
import type { CanvasProjection, CanvasProjectionEntry } from "./canvas/canvasProjection";
import {
  decodeBrowserThreadId,
  decodeImageGenerationScopeId,
  type BrowserCapture,
  type BrowserThreadId,
  type ImageGenerationScopeId,
  type ImageJob,
} from "@octant/contracts";
import { browserCaptureExportAttachments, generatedImageExportAttachments } from "@octant/domain";
import {
  copiedTurnSender,
  HOST_CARRIED_ON,
  readableMessageSender,
  sharedMessageWords,
  steeredMessageSender,
} from "@octant/domain/message-sender-policy";
import { redactHostSecretsInValue } from "./process/secretRedaction";

import { buildThreadSnapshot, MAX_CHANGE_BYTES } from "./threadShareSnapshot";

const IN_PROGRESS = new Set(["queued", "streaming", "waiting", "running", "accepted"]);
const MAX_CODE_EXPORT_CONVERSATION_PAGES = 100;
const decodeCut = Schema.decodeUnknownSync(UtcTimestamp);

/** A message as an export writes it, from what sent it and the prompt the host stored. */
type WriteMessage = (
  sender: MessageSender | undefined,
  prompt: string,
) => Pick<ThreadExportTranscriptEntry, "text" | "sender">;

/**
 * For the person's own file: another sender's own words, without the frame the
 * host put them in, and what sent them, never as the person's. The sentence
 * for a message whose text the host never kept names the thread that left it.
 */
const sentWords: WriteMessage = (sender, prompt) =>
  sender === undefined
    ? { text: prompt }
    : {
        text:
          sender.textNotKept === true
            ? HOST_CARRIED_ON
            : (readableMessageSender(sender, prompt).text ?? prompt),
        sender: sender.kind,
      };

/** For a copy other people read: as above, without a sentence of the host's own. */
const sharedWords: WriteMessage = (sender, prompt) =>
  sender === undefined
    ? { text: prompt }
    : { text: sharedMessageWords(sender, prompt) ?? prompt, sender: sender.kind };

/**
 * For a model, and for a thread that moves to another computer: the prompt as
 * the host stored it. Its frame is all that says an agent wrote the words.
 */
const storedPrompt: WriteMessage = (_sender, prompt) => ({ text: prompt });

/**
 * The messages a running turn took in, as that turn's user lines at the times
 * they were sent. They are journaled beside the turn, not in it, so
 * an export that read only the turn would leave them out.
 */
function steeredEntries(
  steered: FolderTurnState["steeredMessages"],
  write: WriteMessage,
): ReadonlyArray<ThreadExportTranscriptEntry> {
  return (steered ?? []).map((message) => ({
    role: "user",
    ...write(steeredMessageSender(message), message.body),
    occurredAt: message.steeredAt,
    status: "completed",
  }));
}

export interface ThreadExportTextPort {
  readonly read: (threadId: string) => FolderlessThreadView | undefined;
}

export interface ThreadExportFolderPort {
  readonly read: (
    windowId: WindowId,
    threadId: string,
  ) => Promise<
    | { readonly thread: ThreadWithFolderGrant; readonly turns: ReadonlyArray<FolderTurnState> }
    | undefined
  >;
}

/**
 * Host-wide folder thread reader for local-owner host export only. Carries no
 * `windowId` so it can never be mistaken for a window-scoped route reader.
 */
export interface ThreadExportHostFolderPort {
  readonly read: (
    threadId: string,
  ) => Promise<
    | { readonly thread: ThreadWithFolderGrant; readonly turns: ReadonlyArray<FolderTurnState> }
    | undefined
  >;
}

export interface ThreadExportCheckoutPort {
  readonly readThread: (
    windowId: WindowId,
    threadId: string,
  ) => Promise<
    | {
        readonly threadId: string;
        readonly title: string;
        readonly projectId: ProjectId;
        readonly version: number;
        readonly lastSequence: number;
        readonly providerInstanceId: ProviderInstanceId;
        readonly modelId: ProviderModelId;
        readonly createdAt: UtcTimestamp;
        readonly updatedAt: UtcTimestamp;
        readonly forkedFrom?: { readonly threadId: string };
      }
    | undefined
  >;
  readonly conversation: (
    windowId: WindowId,
    threadId: ThreadId,
    afterCursor: number,
    limit: number,
  ) => Promise<CheckoutConversationPage>;
  readonly readEvidence: (
    windowId: WindowId,
    threadId: ThreadId,
    operationId: CodeOperationId,
    contentId: string,
  ) => Promise<{ readonly bytes: Uint8Array }>;
}

/**
 * Host-wide checkout thread reader for local-owner host export only. Carries no
 * `windowId` so it can never be mistaken for a window-scoped route reader.
 */
export interface ThreadExportHostCheckoutPort {
  readonly readThread: (threadId: string) => Promise<
    | {
        readonly threadId: string;
        readonly title: string;
        readonly projectId: ProjectId;
        readonly version: number;
        readonly lastSequence: number;
        readonly providerInstanceId: ProviderInstanceId;
        readonly modelId: ProviderModelId;
        readonly createdAt: UtcTimestamp;
        readonly updatedAt: UtcTimestamp;
        readonly forkedFrom?: { readonly threadId: string };
      }
    | undefined
  >;
  readonly conversation: (
    threadId: ThreadId,
    afterCursor: number,
    limit: number,
  ) => Promise<CheckoutConversationPage>;
  readonly readEvidence: (
    threadId: ThreadId,
    operationId: CodeOperationId,
    contentId: string,
  ) => Promise<{ readonly bytes: Uint8Array }>;
}

export interface ThreadExportServiceOptions {
  readonly hostId: HostId;
  readonly clock: () => string;
  readonly [THREAD_ROUTE.text]: ThreadExportTextPort;
  readonly [THREAD_ROUTE.folder]: ThreadExportFolderPort;
  readonly [THREAD_ROUTE.checkout]: ThreadExportCheckoutPort;
  /**
   * Dedicated host-wide readers used only by `exportThreadForHostExport` for
   * local-owner host export (`GET /api/host-control/export`), never by ordinary
   * window-scoped `exportThread` or `readToolCallRecords`.
   */
  readonly hostExport?: {
    readonly [THREAD_ROUTE.text]?: ThreadExportTextPort;
    readonly [THREAD_ROUTE.folder]?: ThreadExportHostFolderPort;
    readonly [THREAD_ROUTE.checkout]?: ThreadExportHostCheckoutPort;
  };
  readonly canvases: Pick<CanvasProjection, "byThread">;
  readonly generatedImages?: {
    readonly listByScope: (scopeId: ImageGenerationScopeId) => ReadonlyArray<ImageJob>;
  };
  /** The thread's retained Browser captures, newest first. */
  readonly browserCaptures?: {
    readonly list: (threadId: BrowserThreadId) => ReadonlyArray<BrowserCapture>;
  };
  /** A text or folder thread's kept tool-call records, oldest first. */
  readonly toolCalls?: {
    readonly list: (
      mode: ThreadToolCallRecordMode,
      threadId: string,
    ) => ReadonlyArray<ThreadExportToolCall>;
    /** One turn's records, in the order its calls were first recorded. */
    readonly read?: (
      mode: ThreadToolCallRecordMode,
      threadId: string,
      turnId: string,
    ) => ReadonlyArray<ThreadToolCallRecord>;
  };
}

/**
 * Host-authoritative export of one thread.
 *
 * Assembles the portable cut from the same projections an Open would read,
 * then shapes it through the domain policy so a secret or a path cannot
 * appear. A missing or unreadable thread is refused without disclosing which.
 */
export class ThreadExportService {
  readonly #hostId: HostId;
  readonly #clock: () => string;
  readonly #textPort: ThreadExportTextPort;
  readonly #folderPort: ThreadExportFolderPort;
  readonly #checkoutPort: ThreadExportCheckoutPort;
  readonly #hostExportText: ThreadExportTextPort | undefined;
  readonly #hostExportFolder: ThreadExportHostFolderPort | undefined;
  readonly #hostExportCheckout: ThreadExportHostCheckoutPort | undefined;
  readonly #canvases: Pick<CanvasProjection, "byThread">;
  readonly #generatedImages: ThreadExportServiceOptions["generatedImages"];
  readonly #browserCaptures: ThreadExportServiceOptions["browserCaptures"];
  readonly #toolCalls: ThreadExportServiceOptions["toolCalls"];

  constructor(options: ThreadExportServiceOptions) {
    this.#hostId = options.hostId;
    this.#clock = options.clock;
    this.#textPort = options[THREAD_ROUTE.text];
    this.#folderPort = options[THREAD_ROUTE.folder];
    this.#checkoutPort = options[THREAD_ROUTE.checkout];
    this.#hostExportText = options.hostExport?.[THREAD_ROUTE.text];
    this.#hostExportFolder = options.hostExport?.[THREAD_ROUTE.folder];
    this.#hostExportCheckout = options.hostExport?.[THREAD_ROUTE.checkout];
    this.#canvases = options.canvases;
    this.#generatedImages = options.generatedImages;
    this.#browserCaptures = options.browserCaptures;
    this.#toolCalls = options.toolCalls;
  }

  /**
   * `storedPrompts` writes each message as the host stored it, for a hand-off
   * a model writes and a thread that moves, instead of as a person reads it.
   */
  async exportThread(
    windowId: WindowId,
    actorKind: ThreadExportActorKind,
    input: unknown,
    options: { readonly storedPrompts?: true } = {},
  ): Promise<ThreadExportOutcome> {
    const authorization = authorizeThreadExportActor(actorKind);
    if (authorization.kind === "denied") {
      return decodeThreadExportOutcome({ kind: "refused", reason: "unauthorized" });
    }
    // A paired device never reads a thread's Browser captures or its
    // tool-call records, so an export it asks for must not carry their page
    // addresses and titles, or what a tool was given and returned, either.
    const withCaptures = actorKind === "local-window";
    const write = options.storedPrompts === true ? storedPrompt : sentWords;
    return this.#export(windowId, input, withCaptures, false, write);
  }

  /**
   * Host-wide thread cut for local-owner host export (`GET /api/host-control/export`).
   *
   * Refuses every actor other than `"local-window"` and reads through the
   * dedicated host-export ports when configured so threads in archived or
   * non-open Projects export cleanly without widening window-scoped routes.
   */
  async exportThreadForHostExport(
    windowId: WindowId,
    actorKind: ThreadExportActorKind,
    input: unknown,
  ): Promise<ThreadExportOutcome> {
    if (actorKind !== "local-window") {
      return decodeThreadExportOutcome({ kind: "refused", reason: "unauthorized" });
    }
    return this.#export(windowId, input, true, true, sentWords);
  }

  async shareSnapshot(windowId: WindowId, input: unknown) {
    const request = decodeThreadExportRequest(input);
    const changes: string[] = [];
    const source =
      request.mode === THREAD_ROUTE.checkout
        ? await this.#assembleCode(windowId, request.threadId, false, false, sharedWords, changes)
        : await this.#assemble(windowId, request, false, false, sharedWords);
    if (!source) return undefined;
    const bundle = buildThreadExportBundle(redactHostSecretsInValue(source));
    if (threadExportContainsForbiddenKey(bundle)) return undefined;
    return {
      mode: source.mode,
      threadId: source.threadId,
      projectId: source.projectId ?? null,
      ...buildThreadSnapshot({
        title: bundle.octant.title,
        entries: bundle.transcript.entries.filter((entry) => entry.status !== "unreadable"),
        omissions: bundle.omissions,
        ...(request.mode === THREAD_ROUTE.checkout ? { changes: changes.join("\n\n") } : {}),
      }),
    };
  }

  async #export(
    windowId: WindowId,
    input: unknown,
    withCaptures: boolean,
    hostExportScope: boolean,
    write: WriteMessage,
  ): Promise<ThreadExportOutcome> {
    let request: ThreadExportRequest;
    try {
      request = decodeThreadExportRequest(input);
    } catch {
      return decodeThreadExportOutcome({ kind: "refused", reason: "not-found" });
    }
    const source = await this.#assemble(windowId, request, withCaptures, hostExportScope, write);
    return this.#bundle(source);
  }

  // Keep the references local and take them from the same pages as the
  // reviewed text. They must never become part of an ordinary export.
  async codeForMove(windowId: WindowId, threadId: ThreadId) {
    const turns: Array<CheckoutConversationPage["turns"][number]> = [];
    const source = await this.#assembleCode(
      windowId,
      threadId,
      true,
      false,
      storedPrompt,
      undefined,
      turns,
    );
    return { exported: this.#bundle(source), turns };
  }

  #bundle(source: ThreadExportSource | undefined): ThreadExportOutcome {
    if (source === undefined) {
      return decodeThreadExportOutcome({ kind: "refused", reason: "not-found" });
    }
    // A key pasted into a message or printed by a tool leaves the host as
    // the redaction mark, never as the key.
    const bundle = buildThreadExportBundle(redactHostSecretsInValue(source));
    if (threadExportContainsForbiddenKey(bundle)) {
      return decodeThreadExportOutcome({ kind: "refused", reason: "unauthorized" });
    }
    return decodeThreadExportOutcome({ kind: "exported", bundle });
  }

  /**
   * One turn's kept tool-call records, for a local window or a Full
   * host-person paired device (which the route maps to `"local-window"` after
   * verifying the device's standing). Any other remote device is refused: what
   * a tool was given and returned is wider than the step a transcript shows it.
   */
  async readToolCallRecords(
    windowId: WindowId,
    actorKind: ThreadExportActorKind,
    input: unknown,
  ): Promise<ThreadToolCallRecordsResult> {
    if (actorKind !== "local-window") {
      return decodeThreadToolCallRecordsResult({ kind: "refused", reason: "unauthorized" });
    }
    const notFound = () =>
      decodeThreadToolCallRecordsResult({ kind: "refused", reason: "not-found" });
    let request: ThreadToolCallRecordsRequest;
    try {
      request = decodeThreadToolCallRecordsRequest(input);
    } catch {
      return notFound();
    }
    const readable =
      request.mode === THREAD_ROUTE.text
        ? this.#assembleFolderless(request.threadId as ThreadExportId, false) !== undefined
        : (await this.#folderPort.read(windowId, request.threadId)) !== undefined;
    if (!readable) return notFound();
    return decodeThreadToolCallRecordsResult({
      kind: "records",
      records: this.#toolCalls?.read?.(request.mode, request.threadId, request.turnId) ?? [],
    });
  }

  async #assemble(
    windowId: WindowId,
    request: ThreadExportRequest,
    withCaptures: boolean,
    hostExportScope: boolean,
    write: WriteMessage,
  ): Promise<ThreadExportSource | undefined> {
    if (request.mode === THREAD_ROUTE.text)
      return this.#assembleFolderless(request.threadId, withCaptures, hostExportScope, write);
    if (request.mode === THREAD_ROUTE.folder) {
      return this.#assembleWork(windowId, request.threadId, withCaptures, hostExportScope, write);
    }
    return this.#assembleCode(windowId, request.threadId, withCaptures, hostExportScope, write);
  }

  #assembleFolderless(
    threadId: ThreadExportId,
    withCaptures: boolean,
    hostExportScope = false,
    write: WriteMessage = sentWords,
  ): ThreadExportSource | undefined {
    const textPort = hostExportScope ? (this.#hostExportText ?? this.#textPort) : this.#textPort;
    const view = textPort.read(threadId);
    const access = decideThreadExportAccess({
      exists: view !== undefined && view.thread.lifecycle !== "deleted",
      readable:
        view !== undefined &&
        view.thread.lifecycle !== "deleted" &&
        view.thread.lifecycle !== "deleting",
    });
    if (access.kind === "refuse" || view === undefined) return undefined;
    const contentById = new Map(
      view.contents.map((content) => [String(content.contentId), content] as const),
    );
    const active = activeFolderlessTurns(view.turns);
    const entries: ThreadExportTranscriptEntry[] = [];
    let unreadable = 0;
    let inProgress = 0;
    for (const turn of active) {
      const user = contentById.get(String(turn.userMessageRef.contentId));
      if (user === undefined) {
        unreadable += 1;
        entries.push({
          role: "user",
          text: "",
          occurredAt: turn.createdAt,
          status: "unreadable",
        });
      } else {
        entries.push({
          role: "user",
          ...write(copiedTurnSender(turn), user.body),
          occurredAt: turn.createdAt,
          status: "completed",
        });
      }
      for (const attempt of turn.attempts) {
        const parts = attempt.responseRefs.map((reference) =>
          contentById.get(String(reference.contentId)),
        );
        const missing = parts.some((part) => part === undefined);
        const text = parts
          .map((part) => part?.body ?? "")
          .join("")
          .trim();
        if (missing && attempt.responseRefs.length > 0) unreadable += 1;
        if (IN_PROGRESS.has(attempt.outcome)) inProgress += 1;
        entries.push({
          role: "assistant",
          text,
          occurredAt: attempt.updatedAt,
          status: transcriptStatus(attempt.outcome, missing),
        });
      }
      entries.push(...steeredEntries(turn.steeredMessages, write));
    }
    const attachments: ThreadExportAttachment[] = [
      ...view.attachments.map((attachment) => ({
        displayName: attachment.displayName,
        mediaType: attachment.mediaType,
        byteLength: attachment.byteLength,
        status: attachment.status,
      })),
      ...this.#threadAttachments(threadId, withCaptures),
    ];
    const citations: ThreadExportCitation[] = view.citations.map((citation) => ({
      sourceTitle: citation.sourceTitle,
      sourceUrl: citation.sourceUrl,
      retrievedAt: citation.retrievedAt,
    }));
    const projectId = view.thread.projectId;
    const branched =
      view.thread.branchedFrom === undefined
        ? {}
        : {
            branchedFrom: {
              threadId: String(view.thread.branchedFrom.threadId),
              sourceVersion: view.thread.branchedFrom.sourceVersion,
              carriedTurnCount: view.thread.branchedFrom.carriedTurnCount,
              occurredAt: view.thread.branchedFrom.branchedAt,
            },
          };
    return {
      threadId,
      mode: THREAD_ROUTE.text,
      title: view.thread.title,
      hostId: this.#hostId,
      ...(projectId === undefined ? {} : { projectId }),
      version: view.thread.version,
      sequence: view.lastSequence,
      generatedAt: decodeCut(this.#clock()),
      providerInstanceId: view.thread.providerInstanceId,
      modelId: view.thread.modelId,
      createdAt: view.thread.createdAt,
      updatedAt: view.thread.updatedAt,
      ...branched,
      transcript: transcriptWithCounts(entries, view.turns.length - active.length),
      artifacts: this.#artifacts(THREAD_ROUTE.text, projectId, threadId),
      attachments,
      citations,
      ...this.#toolCallRecords(THREAD_ROUTE.text, threadId, withCaptures),
      omissions: collectOmissions({
        "attachment-bytes": attachments.length,
        "superseded-turns": view.turns.length - active.length,
        "in-progress": inProgress,
        "unreadable-content": unreadable,
      }),
    };
  }

  async #assembleWork(
    windowId: WindowId,
    threadId: ThreadExportId,
    withCaptures: boolean,
    hostExportScope: boolean,
    write: WriteMessage,
  ): Promise<ThreadExportSource | undefined> {
    const read =
      hostExportScope && this.#hostExportFolder !== undefined
        ? await this.#hostExportFolder.read(threadId)
        : await this.#folderPort.read(windowId, threadId);
    const access = decideThreadExportAccess({
      exists: read !== undefined,
      readable: read !== undefined,
    });
    if (access.kind === "refuse" || read === undefined) return undefined;
    const entries: ThreadExportTranscriptEntry[] = [];
    let inProgress = 0;
    for (const turn of read.turns) {
      if (IN_PROGRESS.has(turn.status)) inProgress += 1;
      if (turn.transcript.length === 0) {
        entries.push({
          role: "user",
          ...write(copiedTurnSender(turn), turn.prompt),
          occurredAt: turn.acceptedAt,
          status: "completed",
        });
        entries.push(...steeredEntries(turn.steeredMessages, write));
        if (turn.response !== undefined && turn.response.length > 0) {
          entries.push({
            role: "assistant",
            text: turn.response,
            occurredAt: turn.updatedAt,
            status: transcriptStatus(turn.status, false),
          });
        }
        continue;
      }
      // The person's steered messages follow the turn's own prompt line.
      let steered = false;
      for (const line of turn.transcript) {
        entries.push({
          role: line.role,
          ...(line.role === "user"
            ? write(copiedTurnSender(turn), line.text)
            : { text: line.text }),
          occurredAt: line.role === "user" ? turn.acceptedAt : turn.updatedAt,
          status: transcriptStatus(line.status ?? turn.status, false),
        });
        if (!steered && line.role === "user") {
          entries.push(...steeredEntries(turn.steeredMessages, write));
          steered = true;
        }
      }
      if (!steered) entries.push(...steeredEntries(turn.steeredMessages, write));
    }
    const attachments = this.#threadAttachments(threadId, withCaptures);
    const completion =
      read.thread.completionEvidence === undefined
        ? {}
        : { completion: read.thread.completionEvidence };
    return {
      threadId,
      mode: THREAD_ROUTE.folder,
      title: read.thread.title,
      hostId: this.#hostId,
      projectId: read.thread.projectId,
      version: read.thread.version,
      sequence: read.thread.version,
      generatedAt: decodeCut(this.#clock()),
      providerInstanceId: read.thread.providerInstanceId,
      modelId: read.thread.modelId,
      createdAt: read.thread.createdAt,
      updatedAt: read.thread.updatedAt,
      transcript: transcriptWithCounts(entries, 0),
      artifacts: this.#artifacts(THREAD_ROUTE.folder, read.thread.projectId, threadId),
      attachments,
      citations: [],
      ...completion,
      ...this.#toolCallRecords(THREAD_ROUTE.folder, threadId, withCaptures),
      omissions: collectOmissions({
        "in-progress": inProgress,
        "attachment-bytes": attachments.length,
      }),
    };
  }

  async #assembleCode(
    windowId: WindowId,
    threadId: ThreadExportId,
    withCaptures: boolean,
    hostExportScope: boolean,
    write: WriteMessage,
    changes?: string[],
    moveTurns?: Array<CheckoutConversationPage["turns"][number]>,
  ): Promise<ThreadExportSource | undefined> {
    const hostCheckout = hostExportScope ? this.#hostExportCheckout : undefined;
    const thread =
      hostCheckout !== undefined
        ? await hostCheckout.readThread(threadId)
        : await this.#checkoutPort.readThread(windowId, threadId);
    const access = decideThreadExportAccess({
      exists: thread !== undefined,
      readable: thread !== undefined,
    });
    if (access.kind === "refuse" || thread === undefined) return undefined;
    const conversation = await this.#readCheckoutConversation(
      windowId,
      decodeThreadId(threadId),
      hostCheckout,
      write,
      changes,
      moveTurns,
    );
    const attachments = this.#threadAttachments(threadId, withCaptures);
    const branched =
      thread.forkedFrom === undefined
        ? {}
        : {
            branchedFrom: {
              threadId: String(thread.forkedFrom.threadId),
              sourceVersion: 0,
              carriedTurnCount: 0,
              occurredAt: thread.createdAt,
            },
          };
    return {
      threadId,
      mode: THREAD_ROUTE.checkout,
      title: thread.title,
      hostId: this.#hostId,
      projectId: thread.projectId,
      version: thread.version,
      sequence: thread.lastSequence,
      generatedAt: decodeCut(this.#clock()),
      providerInstanceId: thread.providerInstanceId,
      modelId: thread.modelId,
      createdAt: thread.createdAt,
      updatedAt: thread.updatedAt,
      ...branched,
      transcript: transcriptWithCounts(conversation.entries, 0),
      artifacts: this.#artifacts(THREAD_ROUTE.checkout, thread.projectId, threadId),
      attachments,
      citations: [],
      omissions: collectOmissions({
        "in-progress": conversation.inProgress,
        "unreadable-content": conversation.unreadable,
        "truncated-conversation": conversation.truncated ? 1 : 0,
        "attachment-bytes": attachments.length,
        "bulk-outside-journal": 1,
      }),
    };
  }

  async #readCheckoutConversation(
    windowId: WindowId,
    threadId: ThreadId,
    hostCheckout: ThreadExportHostCheckoutPort | undefined,
    write: WriteMessage,
    changes?: string[],
    collected: Array<CheckoutConversationPage["turns"][number]> = [],
  ): Promise<{
    readonly entries: ReadonlyArray<ThreadExportTranscriptEntry>;
    readonly inProgress: number;
    readonly unreadable: number;
    readonly truncated: boolean;
  }> {
    let cursor = 0;
    let truncated = false;
    try {
      for (let pages = 0; pages < MAX_CODE_EXPORT_CONVERSATION_PAGES; pages += 1) {
        const page =
          hostCheckout !== undefined
            ? await hostCheckout.conversation(threadId, cursor, MAX_CHECKOUT_CONVERSATION_PAGE_SIZE)
            : await this.#checkoutPort.conversation(
                windowId,
                threadId,
                cursor,
                MAX_CHECKOUT_CONVERSATION_PAGE_SIZE,
              );
        collected.push(...page.turns);
        if (!page.hasMore) break;
        if (page.nextCursor <= cursor) {
          truncated = true;
          break;
        }
        cursor = page.nextCursor;
        if (pages === MAX_CODE_EXPORT_CONVERSATION_PAGES - 1 && page.hasMore) truncated = true;
      }
    } catch {
      return { entries: [], inProgress: 0, unreadable: 0, truncated: true };
    }
    const decoder = new TextDecoder();
    const entries: ThreadExportTranscriptEntry[] = [];
    let inProgress = 0;
    let unreadable = 0;
    for (const turn of collected) {
      if (IN_PROGRESS.has(turn.status)) inProgress += 1;
      const prompt = await this.#readEvidenceText(
        windowId,
        threadId,
        turn.operationId,
        [turn.prompt.contentId],
        decoder,
        hostCheckout,
      );
      if (prompt === undefined) unreadable += 1;
      else {
        entries.push({
          role: "user",
          ...write(copiedTurnSender(turn), prompt),
          occurredAt: turn.startedAt,
          status: "completed",
        });
      }
      entries.push(...steeredEntries(turn.steeredMessages, write));
      if (turn.status !== "completed") continue;
      const response = await this.#readEvidenceText(
        windowId,
        threadId,
        turn.operationId,
        turn.assistant.map((reference) => reference.contentId),
        decoder,
        hostCheckout,
      );
      if (response === undefined) unreadable += 1;
      else {
        entries.push({
          role: "assistant",
          text: response,
          occurredAt: turn.updatedAt,
          status: transcriptStatus(turn.status, false),
        });
      }
    }
    if (changes !== undefined) {
      // A capture is evidence of what changed while the turn ran, never
      // attribution. Never fall back to the checkout's current contents.
      let bytes = 0;
      let missing = 0;
      for (const turn of collected.toReversed()) {
        const capture = turn.reviewPreview?.capture;
        if (!capture?.final) {
          missing++;
          continue;
        }
        if (bytes >= MAX_CHANGE_BYTES) break;
        const files = capture.changedFiles;
        if (files.total === 0) continue;
        const diff = await this.#readEvidenceText(
          windowId,
          threadId,
          turn.operationId,
          [capture.diff.contentId],
          decoder,
          hostCheckout,
        );
        const excerpt = redactHostSecretsInValue(
          [
            "Changed during turn " + turn.startedAt,
            ...files.files.map((file) => file.path),
            ...(files.truncated ? ["Some filenames omitted."] : []),
            diff ?? "[Captured diff unavailable]",
          ].join("\n"),
        );
        changes.push(excerpt);
        bytes += new TextEncoder().encode(excerpt).length;
      }
      if (missing)
        changes.unshift(
          "Final captures unavailable for " + missing + (missing === 1 ? " turn." : " turns."),
        );
      if (!changes.length && collected.length)
        changes.push("No changes recorded in the available captures.");
    }
    return { entries, inProgress, unreadable, truncated };
  }

  async #readEvidenceText(
    windowId: WindowId,
    threadId: ThreadId,
    operationId: CodeOperationId,
    contentIds: ReadonlyArray<string>,
    decoder: TextDecoder,
    hostCheckout: ThreadExportHostCheckoutPort | undefined,
  ): Promise<string | undefined> {
    let text = "";
    for (const contentId of contentIds) {
      try {
        const evidence =
          hostCheckout !== undefined
            ? await hostCheckout.readEvidence(threadId, operationId, contentId)
            : await this.#checkoutPort.readEvidence(windowId, threadId, operationId, contentId);
        text += decoder.decode(evidence.bytes);
      } catch {
        return undefined;
      }
    }
    const normalized = text.trim();
    return normalized.length === 0 ? undefined : normalized;
  }

  /** What the thread produced rather than what the person attached: images, then Browser captures. */
  #threadAttachments(
    threadId: string,
    withCaptures: boolean,
  ): ReadonlyArray<ThreadExportAttachment> {
    return [
      ...this.#generatedAttachments(threadId),
      ...(withCaptures ? this.#captureAttachments(threadId) : []),
    ];
  }

  #generatedAttachments(threadId: string): ReadonlyArray<ThreadExportAttachment> {
    if (this.#generatedImages === undefined) return [];
    try {
      return generatedImageExportAttachments(
        this.#generatedImages.listByScope(decodeImageGenerationScopeId(threadId)),
      );
    } catch {
      return [];
    }
  }

  /**
   * The thread's records for a local window, absent when it kept none. A
   * store that cannot be read leaves them out; the export still succeeds.
   */
  #toolCallRecords(
    mode: ThreadToolCallRecordMode,
    threadId: string,
    localWindow: boolean,
  ): { readonly toolCalls?: ReadonlyArray<ThreadExportToolCall> } {
    if (!localWindow || this.#toolCalls === undefined) return {};
    try {
      const toolCalls = this.#toolCalls.list(mode, threadId);
      return toolCalls.length === 0 ? {} : { toolCalls };
    } catch {
      return {};
    }
  }

  /** A capture list that cannot be read leaves the captures out; the export still succeeds. */
  #captureAttachments(threadId: string): ReadonlyArray<ThreadExportAttachment> {
    if (this.#browserCaptures === undefined) return [];
    try {
      return browserCaptureExportAttachments(
        this.#browserCaptures.list(decodeBrowserThreadId(threadId)),
      );
    } catch {
      return [];
    }
  }

  #artifacts(
    mode: ThreadRoute,
    projectId: ProjectId | undefined,
    threadId: string,
  ): ReadonlyArray<ThreadExportArtifactSource> {
    // A text thread's export carries the Canvases it owns itself as well as
    // its Project's, the same set the thread shows.
    const entries = [
      ...(mode === THREAD_ROUTE.text
        ? this.#canvases.byThread({ projectId: null, threadId, mode })
        : []),
      ...(projectId === undefined ? [] : this.#canvases.byThread({ projectId, threadId, mode })),
    ];
    return entries.map((entry: CanvasProjectionEntry) => ({
      canvasId: String(entry.canvasId),
      versionId: String(entry.currentVersion.versionId),
      sequence: entry.currentVersion.sequence,
      title: entry.currentVersion.definition.title,
      updatedAt: entry.updatedAt,
      definition: {
        title: entry.currentVersion.definition.title,
        blocks: entry.currentVersion.definition.blocks,
      },
    }));
  }
}

function transcriptStatus(outcome: string, missing: boolean): ThreadExportTranscriptStatus {
  if (missing) return "unreadable";
  if (outcome === "completed") return "completed";
  if (outcome === "waiting") return "waiting";
  if (outcome === "interrupted") return "interrupted";
  if (outcome === "failed") return "failed";
  if (outcome === "cancelled") return "cancelled";
  if (IN_PROGRESS.has(outcome)) return "running";
  return "completed";
}
