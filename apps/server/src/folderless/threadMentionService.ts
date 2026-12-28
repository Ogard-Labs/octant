import { THREAD_PROTOCOL, THREAD_ROUTE, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import {
  prepareSideChatReturnedText,
  readSideChatReturnAnswer,
  sideChatSourceReceiptDigest,
  sideChatReturnProvenance,
  SIDE_CHAT_RETURN_UNAVAILABLE,
} from "./sideChatReturn";
import {
  decodeThreadId,
  type ThreadId,
  decodeMentionableThreadId,
  decodeThreadMentionCommand,
  decodeThreadMentionCommandResult,
  MAX_CHECKOUT_CONVERSATION_PAGE_SIZE,
  MAX_THREAD_MENTION_CANDIDATES,
  MAX_SIDE_CHAT_SOURCE_TRANSCRIPT_ENTRIES,
  MAX_SIDE_CHAT_SOURCE_VERSION_FACTS,
  MAX_THREAD_MENTION_TRANSCRIPT_ENTRIES,
  type CodeOperationId,
  type MentionableThreadId,
  type ThreadRoute,
  type ProviderInstanceId,
  type ProviderModelId,
  type ResolvedThreadMention,
  type SideChatSidecar,
  type ThreadMentionCandidate,
  type ThreadMentionCommand,
  type ThreadMentionCommandResult,
  type ThreadMentionPlacement,
  type ThreadMentionTranscriptEntry,
  type UnavailableThreadMention,
  UtcTimestamp,
  type ProjectId,
  type WindowId,
  type WindowWorkspace,
  type AggregateVersion,
  type SideChatSourceVersionFact,
  type FolderlessThreadView,
  type SideChatDraftReturnReference,
} from "@octant/contracts";
import {
  activeFolderlessTurns,
  boundSideChatSourceTranscript,
  boundThreadMentionTranscript,
  folderlessTurnAnsweredAttempt,
  formatThreadMentionContext,
  rankThreadMentionCandidates,
  sideChatTitle,
} from "@octant/domain";
import { Schema } from "effect";
import { randomUUID, createHash } from "node:crypto";
import {
  markReaderOfMarkedThread,
  type ThreadOutsideContentMarks,
} from "../context/inheritedExternalContentMark";
import type { SideChatSidecarStore } from "./sideChatSidecarStore";
import type {
  ConnectorHistoryHandoffSource,
  ConnectorHistoryPolicy,
} from "../extensions/connectorHistoryHandoff";

/**
 * One thread the current principal can already Open, as its owning mode's
 * service reports it. Provider/model ride along so a new Side Chat sidecar can
 * inherit the source thread's selection without the renderer
 * choosing one.
 */
export interface ThreadMentionDirectoryThread {
  readonly threadId: MentionableThreadId;
  readonly mode: ThreadRoute;
  readonly title: string;
  readonly placement: ThreadMentionPlacement;
  /** The Project the thread belongs to, which scopes a search made from its composer. */
  readonly projectId?: string;
  readonly updatedAt: UtcTimestamp;
  readonly version?: AggregateVersion;
  readonly busy?: boolean;
  readonly providerInstanceId?: ProviderInstanceId;
  readonly modelId?: ProviderModelId;
}

/**
 * Per-mode read port for the mention surface.
 *
 * A mention is not a new permission: it resolves exactly the threads a mode
 * already lets this principal Open, and reads their transcript through the
 * same service that would have served an Open. Implementations must fail
 * closed — omit the thread, or return `undefined` — whenever Open would have
 * been refused, so an unopenable thread never leaks its title or content.
 */
export interface ThreadMentionDirectory {
  readonly mode: ThreadRoute;
  listOpenable(windowId: WindowId): Promise<ReadonlyArray<ThreadMentionDirectoryThread>>;
  /**
   * `maxEntries` is the caller's window: a directory that pays per entry to
   * read (Code reads evidence per turn) stops reading older turns past it.
   * Absent means the mention window.
   */
  readTranscript(
    windowId: WindowId,
    threadId: MentionableThreadId,
    options?: {
      readonly maxEntries?: number;
      readonly observeVersion?: (fact: SideChatSourceVersionFact) => void;
      readonly observeAnswerProvider?: (providerInstanceId: ProviderInstanceId | undefined) => void;
    },
  ): Promise<ReadonlyArray<ThreadMentionTranscriptEntry> | undefined>;
}

/**
 * A Side Chat's source thread as this principal may read it now: the same
 * identity a mention resolves, with the larger Side Chat transcript window.
 */
export type SideChatSourceResolution =
  | {
      readonly kind: "resolved";
      readonly source: {
        readonly threadId: MentionableThreadId;
        readonly mode: ThreadRoute;
        readonly title: string;
        readonly placement: ThreadMentionPlacement;
        readonly transcript: ReadonlyArray<ThreadMentionTranscriptEntry>;
        readonly truncated: boolean;
        readonly transcriptProviderInstanceId?: ProviderInstanceId;
        readonly versionBefore?: AggregateVersion;
        readonly versions?: ReadonlyArray<SideChatSourceVersionFact>;
        readonly versionsTruncated?: boolean;
      };
    }
  | { readonly kind: "unreadable" };

/**
 * Mints the Chat-mode sidecar thread for a Side Chat. Kept a port so the
 * mention service never reaches into Chat's command surface directly, and so
 * the sidecar is always an ordinary text thread rather than a new domain
 * thread type.
 *
 * The thread id is the caller's, not the port's: the registry claims the link
 * before Chat commits anything, so the port is asked to make *that* id exist
 * carrying the supplied selection. It must therefore be idempotent — neither a
 * thread that already exists nor a selection Chat already holds is touched
 * again — because an unfinished claim is finished by the next open.
 *
 * It resolves only once both halves hold. A thread that exists without the
 * supplied selection is not a usable sidecar, so the port throws rather than
 * reporting an open the caller would call complete.
 */
export interface SideChatThreadFactory {
  /** Resolves `true` when this call is what committed the thread. */
  ensure(input: {
    readonly threadId: ThreadId;
    readonly title: string;
    readonly providerInstanceId?: ProviderInstanceId;
    readonly modelId?: ProviderModelId;
  }): Promise<boolean>;
}

export interface ThreadMentionServiceOptions {
  /** Host-owned Chat read, used only after revalidating the linked source's Open authority. */
  readonly readSidecar?: (threadId: ThreadId) => FolderlessThreadView | undefined;
  readonly directories: ReadonlyArray<ThreadMentionDirectory>;
  readonly sidecars: SideChatSidecarStore;
  readonly sideChatThreads: SideChatThreadFactory;
  readonly clock: () => string;
  readonly captureConnectorHistory?: ConnectorHistoryPolicy["capture"];
  /** Mints the sidecar thread id the registry claims before Chat is touched. */
  readonly uuid: () => string;
  /**
   * Whether a thread the window can Open may be read into the reader's turn.
   * A window showing several Projects must not widen what a composer could
   * attach in a window showing only its own; absent admits every openable one.
   */
  readonly admitsMention?: (input: {
    readonly windowId: WindowId;
    readonly readerThreadId: string | undefined;
    readonly thread: ThreadMentionDirectoryThread;
  }) => boolean;
}

/**
 * Authoritative thread-mention and Side Chat surface.
 *
 * Every command re-derives the openable set from the mode directories on the
 * request's own principal; nothing is trusted from the renderer beyond opaque
 * thread ids. The service is strictly read-plus-sidecar: it can search, it can
 * read a bounded transcript window, and it can get-or-create one Chat sidecar.
 * It has no path that appends to, steers, approves, or otherwise mutates a
 * mentioned or source thread.
 */
export class ThreadMentionService {
  readonly #directories: ReadonlyArray<ThreadMentionDirectory>;
  readonly #readSidecar: ThreadMentionServiceOptions["readSidecar"];
  readonly #sidecars: SideChatSidecarStore;
  readonly #sideChatThreads: SideChatThreadFactory;
  readonly #clock: () => string;
  readonly #captureConnectorHistory: ThreadMentionServiceOptions["captureConnectorHistory"];
  readonly #uuid: () => string;
  /**
   * One in-flight Side Chat admission per source thread. The claim and the
   * Chat create are two awaits apart, so without this a second concurrent open
   * races the first through both — duplicating the create for the same claimed
   * id and answering the caller from whichever lost.
   */
  readonly #openingSideChats = new Map<string, Promise<SideChatAdmission>>();
  readonly #admitsMention: ThreadMentionServiceOptions["admitsMention"];

  constructor(options: ThreadMentionServiceOptions) {
    this.#directories = options.directories;
    this.#readSidecar = options.readSidecar;
    this.#sidecars = options.sidecars;
    this.#sideChatThreads = options.sideChatThreads;
    this.#clock = options.clock;
    this.#captureConnectorHistory = options.captureConnectorHistory;
    this.#uuid = options.uuid;
    this.#admitsMention = options.admitsMention;
  }

  async execute(
    input: unknown,
    context: { readonly windowId: WindowId; readonly readerThreadId?: string },
  ): Promise<ThreadMentionCommandResult> {
    const command = decodeThreadMentionCommand(input);
    switch (command.kind) {
      case "search-mentions":
        return decodeThreadMentionCommandResult({
          kind: "mentions-searched",
          requestId: command.requestId,
          candidates: await this.#search(
            context.windowId,
            command.query,
            command.threadId,
            command.readerThreadId === undefined ? undefined : String(command.readerThreadId),
          ),
        });
      case "resolve-mentions":
        return decodeThreadMentionCommandResult({
          kind: "mentions-resolved",
          requestId: command.requestId,
          // A turn's own reader wins; the renderer's preflight names its
          // composer as its search did. Either way only threads this window
          // can Open are judged, so naming a reader never widens the set.
          ...(await this.#resolve(
            context.windowId,
            command.threadIds,
            context.readerThreadId ??
              (command.readerThreadId === undefined ? undefined : String(command.readerThreadId)),
          )),
        });
      case "open-side-chat":
        return await this.#openSideChat(context.windowId, command);
      case "prepare-side-chat-return":
        return await this.#prepareReturn(context.windowId, command);
    }
  }

  async #returnAnswer(
    windowId: WindowId,
    anchor: {
      readonly sidecarThreadId: MentionableThreadId;
      readonly sourceThreadId: MentionableThreadId;
      readonly turnId: string;
      readonly attemptId: string;
    },
  ) {
    const sidecar = this.#sidecars.findBySidecarThread(
      decodeThreadId(String(anchor.sidecarThreadId)),
    );
    if (sidecar === undefined || String(sidecar.sourceThreadId) !== String(anchor.sourceThreadId))
      return undefined;
    const source = (await this.#openable(windowId)).get(String(sidecar.sourceThreadId));
    if (
      source === undefined ||
      source.mode !== sidecar.sourceMode ||
      source.version === undefined ||
      this.#readSidecar === undefined
    )
      return undefined;
    let view: FolderlessThreadView | undefined;
    try {
      view = this.#readSidecar(sidecar.sidecarThreadId);
    } catch {
      return undefined;
    }
    if (view === undefined) return undefined;
    const answer = readSideChatReturnAnswer(view, anchor);
    if (answer === undefined) return undefined;
    // A delayed read never changes which source this action may address.
    const current = this.#sidecars.findBySidecarThread(sidecar.sidecarThreadId);
    const latest = (await this.#openable(windowId)).get(String(sidecar.sourceThreadId));
    if (
      current === undefined ||
      current.sourceThreadId !== sidecar.sourceThreadId ||
      latest === undefined ||
      latest.mode !== sidecar.sourceMode ||
      latest.version === undefined
    )
      return undefined;
    const currentView = this.#readSidecar(sidecar.sidecarThreadId);
    const currentAnswer =
      currentView === undefined ? undefined : readSideChatReturnAnswer(currentView, anchor);
    if (
      currentAnswer === undefined ||
      currentAnswer.digest !== answer.digest ||
      currentAnswer.sidecarVersion !== answer.sidecarVersion
    )
      return undefined;
    return { sidecar, source: { ...latest, version: latest.version }, answer: currentAnswer };
  }

  async #prepareReturn(
    windowId: WindowId,
    command: Extract<ThreadMentionCommand, { kind: "prepare-side-chat-return" }>,
  ): Promise<ThreadMentionCommandResult> {
    const read = await this.#returnAnswer(windowId, {
      ...command,
      sourceThreadId: command.expectedSourceThreadId,
    });
    if (read === undefined)
      return { kind: "failed", requestId: command.requestId, reason: "unavailable" };
    const receipt = read.answer.attempt.sideChatSourceReceipt;
    const reference: SideChatDraftReturnReference = {
      sidecarThreadId: command.sidecarThreadId,
      sourceThreadId: read.sidecar.sourceThreadId,
      sourceMode: read.sidecar.sourceMode,
      turnId: command.turnId,
      attemptId: command.attemptId,
      answerDigest: read.answer.digest,
      ...(receipt === undefined
        ? {}
        : { sourceReceiptDigest: sideChatSourceReceiptDigest(receipt) }),
    };
    const prepared = prepareSideChatReturnedText(reference, read.answer.text, receipt);
    return decodeThreadMentionCommandResult({
      kind: "side-chat-draft-prepared",
      requestId: command.requestId,
      reference,
      destination: {
        threadId: reference.sourceThreadId,
        mode: reference.sourceMode,
        title: read.source.title,
        version: read.source.version,
        ...(read.source.busy === undefined ? {} : { busy: read.source.busy }),
      },
      ...prepared,
    });
  }

  /** Admission read only: no source turn, queue item, approval or draft is mutated here. */
  async resolveSideChatReturns(input: {
    readonly windowId: WindowId;
    readonly readerThreadId: string;
    readonly mode: ThreadRoute;
    readonly references: ReadonlyArray<SideChatDraftReturnReference>;
  }): Promise<
    ReadonlyArray<{ readonly reference: SideChatDraftReturnReference; readonly text: string }>
  > {
    const results: Array<{ reference: SideChatDraftReturnReference; text: string }> = [];
    for (const reference of input.references) {
      if (
        String(reference.sourceThreadId) !== input.readerThreadId ||
        reference.sourceMode !== input.mode
      )
        throw new Error(SIDE_CHAT_RETURN_UNAVAILABLE);
      const read = await this.#returnAnswer(input.windowId, reference);
      if (
        read === undefined ||
        read.sidecar.sourceMode !== input.mode ||
        read.answer.digest !== reference.answerDigest
      )
        throw new Error(SIDE_CHAT_RETURN_UNAVAILABLE);
      const receipt = read.answer.attempt.sideChatSourceReceipt;
      if (
        (receipt === undefined ? undefined : sideChatSourceReceiptDigest(receipt)) !==
        reference.sourceReceiptDigest
      )
        throw new Error(SIDE_CHAT_RETURN_UNAVAILABLE);
      if (
        receipt !== undefined &&
        (receipt.sourceThreadId !== reference.sourceThreadId ||
          receipt.sourceMode !== reference.sourceMode)
      )
        throw new Error(SIDE_CHAT_RETURN_UNAVAILABLE);
      results.push({
        reference,
        text:
          sideChatReturnProvenance(reference, receipt) +
          "\nThe editable draft carries the selected text; no other Side Chat conversation is added.",
      });
    }
    return results;
  }

  /**
   * Re-resolve explicitly mentioned Chat targets for the coordination tool.
   * The renderer's ids are only hints; the current window's Openable directory
   * remains the authority at the moment the provider asks to send.
   */
  async folderlessDialogueTargets(
    windowId: WindowId,
    threadIds: ReadonlyArray<MentionableThreadId>,
  ): Promise<ReadonlyArray<ThreadMentionDirectoryThread>> {
    const directory = this.#directories.find((candidate) => candidate.mode === THREAD_ROUTE.text);
    if (directory === undefined || threadIds.length === 0) return [];
    const allowed = new Set(threadIds.map((threadId) => String(threadId)));
    // A sidecar is not mentionable, so it is not a dialogue target either:
    // messaging one would append turns to a Side Chat from outside it.
    const hidden = this.#sidecars.hiddenThreadIds();
    return (await directory.listOpenable(windowId)).filter(
      (thread) => allowed.has(String(thread.threadId)) && !hidden.has(String(thread.threadId)),
    );
  }

  /**
   * The thread as this window may Open it right now, or `undefined`. Side Chat
   * file reads ask this before every call, so a source the principal lost
   * access to mid-conversation stops being readable at the next call rather
   * than at the next turn.
   */
  async openableThread(
    windowId: WindowId,
    threadId: MentionableThreadId,
  ): Promise<ThreadMentionDirectoryThread | undefined> {
    return (await this.#openable(windowId)).get(String(threadId));
  }

  /**
   * Resolve a Side Chat's source thread with the Side Chat window.
   *
   * Authority is the mention path's, unchanged: the source must be among the
   * threads this window can Open, and its transcript is read through the
   * owning mode's own reader. Only the window differs, because here the
   * thread is the conversation's subject rather than an aside. Anything short
   * of a readable transcript is `unreadable`, which the Side Chat turn refuses.
   */
  async resolveSideChatSource(
    windowId: WindowId,
    sourceThreadId: MentionableThreadId,
  ): Promise<SideChatSourceResolution> {
    const thread = (await this.#openable(windowId)).get(String(sourceThreadId));
    if (thread === undefined) return { kind: "unreadable" };
    const directory = this.#directories.find((candidate) => candidate.mode === thread.mode);
    if (directory === undefined) return { kind: "unreadable" };
    const versions: SideChatSourceVersionFact[] = [];
    const answerProviders = new Set<ProviderInstanceId | undefined>();
    let versionsTruncated = false;
    let entries: ReadonlyArray<ThreadMentionTranscriptEntry> | undefined;
    try {
      entries = await directory.readTranscript(windowId, sourceThreadId, {
        maxEntries: MAX_SIDE_CHAT_SOURCE_TRANSCRIPT_ENTRIES,
        observeAnswerProvider: (providerInstanceId) => answerProviders.add(providerInstanceId),
        observeVersion: (fact) => {
          if (versions.length < MAX_SIDE_CHAT_SOURCE_VERSION_FACTS) versions.push(fact);
          else versionsTruncated = true;
        },
      });
    } catch {
      entries = undefined;
    }
    if (entries === undefined) return { kind: "unreadable" };
    const bounded = boundSideChatSourceTranscript(entries);
    // A later provider selection says nothing about which account saw these answers.
    const [transcriptProviderInstanceId] = answerProviders.size === 1 ? answerProviders : [];
    return {
      kind: "resolved",
      source: {
        threadId: thread.threadId,
        mode: thread.mode,
        title: thread.title,
        placement: thread.placement,
        transcript: bounded.transcript,
        truncated: bounded.truncated,
        ...(transcriptProviderInstanceId === undefined ? {} : { transcriptProviderInstanceId }),
        ...(thread.version === undefined ? {} : { versionBefore: thread.version }),
        versions,
        versionsTruncated,
      },
    };
  }

  async #openable(windowId: WindowId): Promise<ReadonlyMap<string, ThreadMentionDirectoryThread>> {
    const openable = new Map<string, ThreadMentionDirectoryThread>();
    const hidden = this.#sidecars.hiddenThreadIds();
    for (const directory of this.#directories) {
      let threads: ReadonlyArray<ThreadMentionDirectoryThread>;
      try {
        threads = await directory.listOpenable(windowId);
      } catch {
        // A mode whose service is unavailable contributes nothing rather than
        // failing the whole picker; the other modes stay mentionable.
        continue;
      }
      for (const thread of threads) {
        // A Side Chat sidecar is not itself mentionable: it is a lane about
        // another thread, and listing it would turn Side Chat into a second
        // thread inbox.
        if (hidden.has(String(thread.threadId))) continue;
        openable.set(String(thread.threadId), thread);
      }
    }
    return openable;
  }

  async #search(
    windowId: WindowId,
    query: string,
    threadId: MentionableThreadId | undefined,
    readerThreadId: string | undefined,
  ): Promise<ReadonlyArray<ThreadMentionCandidate>> {
    const all = await this.#openable(windowId);
    // The list offers what this composer may attach, by the rule its send is
    // judged by, so a pick is never refused at send for being out of reach.
    const directory = new Map(
      [...all].filter(
        ([, thread]) => this.#admitsMention?.({ windowId, readerThreadId, thread }) !== false,
      ),
    );
    if (threadId !== undefined) {
      // A drop already names its thread. Ranking by its title would cap it out
      // behind eight similar or newer threads, so answer by id from the same
      // openable set, reading no transcript.
      const thread = directory.get(String(threadId));
      return thread === undefined ? [] : [this.#candidate(thread)];
    }
    const openable = [...directory.values()].sort((left, right) =>
      left.updatedAt === right.updatedAt
        ? left.title.localeCompare(right.title)
        : left.updatedAt < right.updatedAt
          ? 1
          : -1,
    );
    const candidates = openable.map((thread) => this.#candidate(thread));
    return rankThreadMentionCandidates(candidates, query, MAX_THREAD_MENTION_CANDIDATES);
  }

  #candidate(thread: ThreadMentionDirectoryThread): ThreadMentionCandidate {
    const sidecar = this.#sidecars.find(thread.threadId);
    return {
      threadId: thread.threadId,
      mode: thread.mode,
      title: thread.title,
      placement: thread.placement,
      updatedAt: thread.updatedAt,
      ...(sidecar === undefined ? {} : { sideChatThreadId: sidecar.sidecarThreadId }),
    } satisfies ThreadMentionCandidate;
  }

  async resolveForTurn(
    windowId: WindowId,
    threadIds: ReadonlyArray<MentionableThreadId>,
    readerThreadId: string,
    observeConnectorSource?: (source: ConnectorHistoryHandoffSource) => void,
  ): Promise<ReadonlyArray<ResolvedThreadMention>> {
    return (await this.#resolve(windowId, threadIds, readerThreadId, observeConnectorSource))
      .mentions;
  }

  async #resolve(
    windowId: WindowId,
    threadIds: ReadonlyArray<MentionableThreadId>,
    readerThreadId?: string,
    observeConnectorSource?: (source: ConnectorHistoryHandoffSource) => void,
  ): Promise<{
    readonly mentions: ReadonlyArray<ResolvedThreadMention>;
    readonly unavailable: ReadonlyArray<UnavailableThreadMention>;
  }> {
    const openable = await this.#openable(windowId);
    const mentions: ResolvedThreadMention[] = [];
    const unavailable: UnavailableThreadMention[] = [];
    for (const threadId of threadIds) {
      const thread = openable.get(String(threadId));
      if (
        thread === undefined ||
        this.#admitsMention?.({ windowId, readerThreadId, thread }) === false
      ) {
        // Fail closed: an Open the principal would be refused yields only the
        // opaque id back, never a title, mode, or placement.
        unavailable.push({ threadId, reason: "unauthorized" });
        continue;
      }
      const directory = this.#directories.find((candidate) => candidate.mode === thread.mode);
      if (directory === undefined) {
        unavailable.push({ threadId, reason: "unsupported-mode" });
        continue;
      }
      let entries: ReadonlyArray<ThreadMentionTranscriptEntry> | undefined;
      const answerProviders =
        observeConnectorSource === undefined
          ? undefined
          : new Set<ProviderInstanceId | undefined>();
      try {
        entries =
          answerProviders === undefined
            ? await directory.readTranscript(windowId, threadId)
            : await directory.readTranscript(windowId, threadId, {
                observeAnswerProvider: (provider) => answerProviders.add(provider),
              });
      } catch {
        entries = undefined;
      }
      if (entries === undefined) {
        unavailable.push({ threadId, reason: "not-found" });
        continue;
      }
      const bounded = boundThreadMentionTranscript(entries);
      if (answerProviders !== undefined && String(threadId) !== readerThreadId) {
        const captured = this.#captureConnectorHistory?.(String(threadId));
        const [provider] = answerProviders.size === 1 ? answerProviders : [];
        observeConnectorSource?.({
          threadId: String(threadId),
          previousProviderInstanceId: provider,
          ...(captured === undefined ? {} : { captured }),
        });
      }
      mentions.push({
        threadId: thread.threadId,
        mode: thread.mode,
        title: thread.title,
        placement: thread.placement,
        transcript: bounded.transcript,
        truncated: bounded.truncated,
      });
    }
    return { mentions, unavailable };
  }

  async #openSideChat(
    windowId: WindowId,
    command: Extract<ThreadMentionCommand, { kind: "open-side-chat" }>,
  ): Promise<ThreadMentionCommandResult> {
    const openable = await this.#openable(windowId);
    const source = openable.get(String(command.sourceThreadId));
    if (source === undefined) {
      return { kind: "failed", requestId: command.requestId, reason: "unauthorized" };
    }
    // Even an already-linked source goes through the admission below rather
    // than returning here: a claim whose text thread was never created must be
    // finished, and only the admission path can see that.
    //
    // Reading the map and writing it are synchronous, so exactly one request
    // per source thread becomes the admitted opener; the rest join it and
    // receive the sidecar it committed. The caller asked for *the* Side Chat,
    // so a joiner is served the winner rather than an error.
    const key = String(source.threadId);
    const joined = this.#openingSideChats.get(key);
    if (joined !== undefined) {
      try {
        return {
          kind: "side-chat-opened",
          requestId: command.requestId,
          sidecar: (await joined).sidecar,
          created: false,
        };
      } catch {
        return { kind: "failed", requestId: command.requestId, reason: "unavailable" };
      }
    }
    const admission = this.#admitSideChat(source);
    this.#openingSideChats.set(key, admission);
    let outcome: SideChatAdmission;
    try {
      outcome = await admission;
    } catch {
      return { kind: "failed", requestId: command.requestId, reason: "unavailable" };
    } finally {
      this.#openingSideChats.delete(key);
    }
    return {
      kind: "side-chat-opened",
      requestId: command.requestId,
      sidecar: outcome.sidecar,
      created: outcome.created,
    };
  }

  /**
   * Claim the sidecar link first, then make Chat hold the thread it names.
   *
   * Creating first committed a text thread that the registry — and therefore
   * the hidden-thread seam reading it — might never name: a link write that
   * failed left that thread durable, unlinked, and visible in Recents, and
   * every retry minted another one, because no winning link existed to reuse.
   * Claiming first closes that window the way the Navigator conversation does
   * (`navigatorAssistantService.#claimConversation`/`#openConversation`):
   * nothing reaches Chat until the durable claim holds, and a claim whose
   * thread was never created is finished by the next open, because the
   * registry names the exact id to create.
   *
   * Compensating deletion was rejected for the same reason it was there: the
   * failure being compensated is a registry write failure, so the compensating
   * delete goes to a store that is already refusing writes and would most
   * likely fail identically — and it would journal a create/delete lifecycle
   * for a thread the user never saw.
   */
  async #admitSideChat(source: ThreadMentionDirectoryThread): Promise<SideChatAdmission> {
    const title = sideChatTitle(source.title);
    // An existing link always wins, so a claim is only ever minted once per
    // source thread; the discarded id named no thread, because nothing was
    // created for it.
    const claimed = await this.#sidecars.record({
      sourceThreadId: source.threadId,
      sourceMode: source.mode,
      sidecarThreadId: decodeThreadId(this.#uuid()),
      title,
      createdAt: decodeUtcTimestamp(this.#clock()),
    });
    // Inheritance is applied only while the claim is unfinished. A settled
    // sidecar keeps whatever selection it now holds: the user may
    // change it after the first open, and the source thread may move to a
    // different provider later, and neither may be overwritten from here.
    const pending = this.#sidecars.inheritancePending(claimed.sourceThreadId);
    // The sidecar is ordinary Chat. It inherits only the source thread's
    // provider/model selection — never its Work or Code filesystem,
    // shell, Git, or worktree authority.
    //
    // A throw leaves the claim unfinished: every sidecar turn carries the
    // source thread's transcript, so a sidecar that never inherited the source
    // selection would transmit that transcript to the Chat default — a
    // provider the user never chose for this source thread. The open reports
    // unavailable instead, and the claim is finished by a later open.
    const created = await this.#sideChatThreads.ensure({
      threadId: claimed.sidecarThreadId,
      title: claimed.title,
      ...(pending && source.providerInstanceId !== undefined
        ? { providerInstanceId: source.providerInstanceId }
        : {}),
      ...(pending && source.modelId !== undefined ? { modelId: source.modelId } : {}),
    });
    if (pending) await this.#sidecars.confirmInheritance(claimed.sourceThreadId);
    return { sidecar: claimed, created };
  }
}

interface SideChatAdmission {
  readonly sidecar: SideChatSidecar;
  readonly created: boolean;
}

/** The source label a mention's reader is marked under; it names the channel. */
const THREAD_MENTION_SOURCE_LABEL = "thread-mention";

/**
 * Whether a window reaches a mentioned checkout thread's Project for a composer,
 * as a window showing that composer alone would: a checkout composer reaches its
 * own Project, any other composer the window's Code lead. Another pane's
 * Project never joins that reach by sitting beside the composer.
 */
export function codeMentionWithinReach(input: {
  readonly workspace: WindowWorkspace;
  readonly readerCheckoutProjectId: ProjectId | undefined;
  readonly mentionedProjectId: ProjectId;
}): boolean {
  const reach =
    input.readerCheckoutProjectId ?? input.workspace.contextByMode[THREAD_ROUTE.checkout].projectId;
  return reach !== null && String(reach) === String(input.mentionedProjectId);
}

/**
 * Whether a window reaches a mentioned text thread's Project for a composer,
 * as a window showing that composer alone would: a folderless composer reaches its
 * own Project (`null` for an unscoped Chat), any other composer the window's
 * Chat lead. A text thread opens only in a window whose Chat layout shows its
 * Project, so without this a Chat pane of another Project would make its
 * threads attachable from the composer beside it.
 */
export function folderlessMentionWithinReach(input: {
  readonly workspace: WindowWorkspace;
  /** The composer's memory Project; `undefined` when the composer is not a text thread. */
  readonly readerMemoryProjectId: ProjectId | null | undefined;
  readonly mentionedProjectId: ProjectId | null;
}): boolean {
  const reach =
    input.readerMemoryProjectId === undefined
      ? input.workspace.contextByMode[THREAD_ROUTE.text].projectId
      : input.readerMemoryProjectId;
  return String(reach) === String(input.mentionedProjectId);
}

/**
 * Read the `#thread` mentions a turn names, on the window the turn was sent
 * from.
 *
 * A chip names a thread; it never carries one. The renderer sends ids, and
 * this resolves them through the same mention resolution an Open would take —
 * so the sender's Open authority over every named thread is re-derived at send
 * time, and the transcript window stays the host's decision. The framing is
 * applied here, on the authoritative side, for the same reason. Chat, Work, and
 * Code share one resolver because a chip means the same thing in each, and no
 * mode may read a thread on authority another proved.
 *
 * A mentioned thread marked with outside content marks the thread reading it
 * (`markReaderOfMarkedThread`) before its text is returned, so the reader's
 * provider never sees a marked transcript on an unmarked thread. A mention
 * whose mark cannot be recorded is answered as unreadable, which costs the
 * mention and not the send, like any other mention the host withholds.
 *
 * The service is reached lazily so a mode wired before it exists can still
 * hold this: nothing is read until a turn actually runs.
 */
export function threadMentionContextResolver(
  threadMentions: () => ThreadMentionService,
  marks: ThreadOutsideContentMarks,
) {
  return async ({
    threadMentionIds,
    readerThreadId,
    windowId,
    dialogueEnabled,
    observeConnectorSource,
  }: {
    readonly threadMentionIds: ReadonlyArray<MentionableThreadId>;
    /** The thread whose turn names the mentions, which the host marks. */
    readonly readerThreadId: string;
    readonly windowId?: WindowId;
    readonly dialogueEnabled?: boolean;
    readonly observeConnectorSource?: (source: ConnectorHistoryHandoffSource) => void;
  }): Promise<
    ReadonlyArray<
      | { readonly kind: "resolved"; readonly threadId: MentionableThreadId; readonly text: string }
      | { readonly kind: "unreadable"; readonly threadId: MentionableThreadId }
    >
  > => {
    const unreadable = () =>
      threadMentionIds.map((threadId) => ({ kind: "unreadable" as const, threadId }));
    // Without an authenticated window there is no principal to re-derive Open
    // authority from, so nothing resolves rather than resolving on authority
    // nobody proved.
    if (windowId === undefined) return unreadable();
    const sources = new Map<string, ConnectorHistoryHandoffSource>();
    let resolved: ReadonlyArray<ResolvedThreadMention>;
    try {
      resolved = await threadMentions().resolveForTurn(
        windowId,
        threadMentionIds,
        readerThreadId,
        observeConnectorSource === undefined
          ? undefined
          : (source) => sources.set(source.threadId, source),
      );
    } catch {
      return unreadable();
    }
    const byThreadId = new Map(resolved.map((mention) => [String(mention.threadId), mention]));
    return threadMentionIds.map((threadId) => {
      const mention = byThreadId.get(String(threadId));
      if (mention === undefined) return { kind: "unreadable" as const, threadId };
      const marked = markReaderOfMarkedThread({
        marks,
        readerThreadId,
        sourceThreadId: String(mention.threadId),
        sourceLabel: THREAD_MENTION_SOURCE_LABEL,
        correlationId: randomUUID,
      });
      if (marked.status === "refused") return { kind: "unreadable" as const, threadId };
      const source = sources.get(String(threadId));
      if (source !== undefined) observeConnectorSource?.(source);
      return {
        kind: "resolved" as const,
        threadId,
        text: formatThreadMentionContext([mention], {
          dialogueEnabled: dialogueEnabled === true,
        }),
      };
    });
  };
}

export function sideChatReturnContextResolver(
  service: () => ThreadMentionService,
  marks: ThreadOutsideContentMarks,
) {
  return async (input: {
    readonly references: ReadonlyArray<SideChatDraftReturnReference>;
    readonly readerThreadId: string;
    readonly mode: ThreadRoute;
    readonly windowId?: WindowId;
  }): Promise<string> => {
    if (input.references.length === 0) return "";
    if (input.windowId === undefined) throw new Error(SIDE_CHAT_RETURN_UNAVAILABLE);
    const resolved = await service().resolveSideChatReturns({ ...input, windowId: input.windowId });
    for (const item of resolved) {
      const marked = markReaderOfMarkedThread({
        marks,
        readerThreadId: input.readerThreadId,
        sourceThreadId: String(item.reference.sidecarThreadId),
        sourceLabel: "side-chat-return",
        correlationId: randomUUID,
      });
      if (marked.status === "refused") throw new Error(SIDE_CHAT_RETURN_UNAVAILABLE);
    }
    return resolved.map((item) => item.text).join("\n\n");
  };
}

/**
 * Chat-mode directory over the existing Chat service. Openability is exactly
 * what Chat's own bootstrap and thread read allow: a thread the read refuses
 * is simply absent, so the mention surface adds no authority of its own.
 */
export function createFolderlessThreadMentionDirectory(input: {
  readonly bootstrap: () => Promise<{
    readonly threads: ReadonlyArray<{
      readonly id: ThreadId;
      readonly toolsOff?: true | undefined;
      readonly title: string;
      readonly lifecycle: string;
      readonly updatedAt: UtcTimestamp;
      readonly version?: AggregateVersion;
      readonly projectId?: unknown;
      readonly providerInstanceId: ProviderInstanceId;
      readonly modelId: ProviderModelId;
    }>;
  }>;
  readonly read: (threadId: ThreadId) => {
    readonly thread?: { readonly version: AggregateVersion; readonly toolsOff?: true | undefined };
    readonly turns: ReadonlyArray<{
      readonly id: string;
      readonly supersedes?: string | undefined;
      readonly userMessageRef: { readonly contentId: unknown };
      readonly createdAt: UtcTimestamp;
      readonly steeredMessages?: SteeredMentionMessages | undefined;
      readonly attempts: ReadonlyArray<{
        readonly outcome: string;
        readonly providerInstanceId?: ProviderInstanceId;
        readonly responseRefs: ReadonlyArray<{ readonly contentId: unknown }>;
        readonly updatedAt: UtcTimestamp;
      }>;
    }>;
    readonly contents: ReadonlyArray<{ readonly contentId: unknown; readonly body: string }>;
  };
  readonly projectLabel?: (projectId: string) => string | undefined;
}): ThreadMentionDirectory {
  return {
    mode: THREAD_ROUTE.text,
    async listOpenable() {
      const bootstrap = await input.bootstrap();
      return bootstrap.threads
        .filter((thread) => thread.lifecycle === "active" && thread.toolsOff !== true)
        .map((thread) => ({
          threadId: decodeMentionableThreadId(String(thread.id)),
          mode: THREAD_ROUTE.text,
          title: thread.title,
          placement: threadPlacement(thread.projectId, input.projectLabel),
          ...(thread.projectId === undefined ? {} : { projectId: String(thread.projectId) }),
          updatedAt: thread.updatedAt,
          ...(thread.version === undefined ? {} : { version: thread.version }),
          providerInstanceId: thread.providerInstanceId,
          modelId: thread.modelId,
        }));
    },
    async readTranscript(_windowId, threadId, options) {
      let view: ReturnType<typeof input.read>;
      try {
        view = input.read(decodeThreadId(String(threadId)));
      } catch {
        return undefined;
      }
      if (view.thread?.toolsOff === true) return undefined;
      if (view.thread?.version !== undefined)
        options?.observeVersion?.({
          kind: "aggregate",
          aggregateType: "thread.text",
          id: String(threadId),
          version: view.thread.version,
        });
      const bodies = new Map(
        view.contents.map((content) => [String(content.contentId), content.body]),
      );
      const entries: ThreadMentionTranscriptEntry[] = [];
      // A mention hands a second model the conversation as it now stands. An
      // edited turn stays journaled but is no longer part of that conversation,
      // so the abandoned branch must not ride along beside its replacement.
      for (const turn of activeFolderlessTurns(view.turns)) {
        const prompt = bodies.get(String(turn.userMessageRef.contentId));
        if (prompt !== undefined && prompt.trim().length > 0) {
          entries.push({ role: "user", text: truncateEntry(prompt), occurredAt: turn.createdAt });
        }
        entries.push(...steeredMentionEntries(turn.steeredMessages));
        // Same honesty rule the Work and Code directories below apply: a
        // mention hands the conversation to another model, and after a retry
        // an abandoned fragment would reach it side by side with the answer,
        // indistinguishable. The transcript entry carries no way to mark text
        // as partial, so an unanswered attempt contributes nothing rather
        // than an unlabelled fragment, and a regeneration's replaced answer
        // contributes nothing the same way — the prompt still rides along,
        // as it does for an unfinished folder or checkout turn.
        const attempt = folderlessTurnAnsweredAttempt(turn);
        if (attempt === undefined) continue;
        for (const reference of attempt.responseRefs) {
          const response = bodies.get(String(reference.contentId));
          if (response === undefined || response.trim().length === 0) continue;
          options?.observeAnswerProvider?.(attempt.providerInstanceId);
          entries.push({
            role: "assistant",
            text: truncateEntry(response),
            occurredAt: attempt.updatedAt,
          });
        }
      }
      return entries;
    },
  };
}

/**
 * Side Chat sidecar factory over the existing Chat command surface. The
 * sidecar is created as an ordinary unfiled text thread at the id the registry
 * already claimed, and then, when a selection was supplied, handed that
 * provider/model through the same `thread.text.changeProvider` command a user would
 * issue.
 *
 * `ensure` guarantees both halves or throws. A thread created on the Chat
 * default because the source provider is disabled or removed is not a working
 * sidecar: the sidecar's turns carry the source thread's transcript, so its
 * selection decides where that transcript is transmitted, and the source pair
 * changes only by explicit user choice. The caller keeps the claim
 * unfinished on a throw, so the half-made thread stays hidden and unusable
 * until a later open completes it.
 *
 * Both halves are idempotent by id: an existing thread is not recreated, and a
 * selection Chat already holds is not re-applied, so finishing an unfinished
 * claim costs only the commands still missing. The caller supplies the
 * selection only while the claim is unfinished, so this never overwrites a
 * choice the user made on a sidecar that already opened.
 */
export function createFolderlessSideChatFactory(input: {
  readonly execute: (command: unknown) => Promise<unknown>;
  /** The thread as Chat would open it, or `undefined` when it does not exist. */
  readonly read: (threadId: ThreadId) => unknown;
}): SideChatThreadFactory {
  return {
    async ensure({ threadId, title, providerInstanceId, modelId }) {
      let thread = folderlessThreadFacts(input.read(threadId));
      let created = false;
      if (thread === undefined) {
        try {
          thread = folderlessThreadFacts(
            await input.execute({ kind: THREAD_COMMAND.text.create, threadId, title }),
          );
          created = true;
        } catch (error) {
          // A create that lost to another writer of the same claim is not a
          // second sidecar: the claim names one thread, so adopt it.
          thread = folderlessThreadFacts(input.read(threadId));
          if (thread === undefined) throw error;
        }
      }
      if (providerInstanceId === undefined || modelId === undefined) return created;
      if (
        String(thread?.providerInstanceId) === String(providerInstanceId) &&
        String(thread?.modelId) === String(modelId)
      ) {
        return created;
      }
      await input.execute({
        kind: THREAD_COMMAND.text.changeProvider,
        threadId,
        expectedVersion: thread?.version,
        providerInstanceId,
        modelId,
      });
      return created;
    },
  };
}

/**
 * The thread facts both a Chat read and a Chat create result carry, or
 * `undefined` when neither holds a thread.
 */
function folderlessThreadFacts(value: unknown):
  | {
      readonly version?: unknown;
      readonly providerInstanceId?: unknown;
      readonly modelId?: unknown;
    }
  | undefined {
  return (
    value as {
      readonly thread?: {
        readonly version?: unknown;
        readonly providerInstanceId?: unknown;
        readonly modelId?: unknown;
      };
    }
  )?.thread;
}

/**
 * Work-mode directory over the existing folder thread and turn services.
 *
 * Openability is exactly what Work's own bootstrap allows: it re-derives the
 * accessible folder Projects for this window and returns only threads filed
 * under them, so the mention surface can never widen a window past the
 * Projects it may already open. Reading the raw thread projection here would
 * skip that Project check and leak another Project's thread titles.
 */
export function createFolderThreadMentionDirectory(input: {
  readonly bootstrap: (windowId: WindowId) => Promise<{
    readonly threads: ReadonlyArray<{
      readonly id: ThreadId;
      readonly title: string;
      readonly lifecycle: string;
      readonly projectId: unknown;
      readonly updatedAt: UtcTimestamp;
      readonly version?: AggregateVersion;
      readonly providerInstanceId: ProviderInstanceId;
      readonly modelId: ProviderModelId;
    }>;
  }>;
  /**
   * The same thread transcript an Open would serve. It re-runs the Work
   * bootstrap on this window and throws when the thread is not among its
   * threads, which is why a refusal here is answered with `undefined`.
   */
  readonly transcript: (
    windowId: WindowId,
    threadId: ThreadId,
  ) => Promise<{
    readonly turns: ReadonlyArray<{
      readonly turnId?: string;
      readonly version?: AggregateVersion;
      readonly authority?: { readonly providerInstanceId: ProviderInstanceId };
      readonly status: string;
      readonly transcript: ReadonlyArray<{
        readonly role: "user" | "assistant";
        readonly text: string;
      }>;
      readonly steeredMessages?: SteeredMentionMessages | undefined;
      readonly acceptedAt: UtcTimestamp;
      readonly updatedAt: UtcTimestamp;
    }>;
  }>;
  readonly projectLabel?: (projectId: string) => string | undefined;
}): ThreadMentionDirectory {
  return {
    mode: THREAD_ROUTE.folder,
    async listOpenable(windowId) {
      const bootstrap = await input.bootstrap(windowId);
      return bootstrap.threads
        .filter((thread) => thread.lifecycle === "active")
        .map((thread) => ({
          threadId: decodeMentionableThreadId(String(thread.id)),
          mode: THREAD_ROUTE.folder,
          title: thread.title,
          placement: threadPlacement(thread.projectId, input.projectLabel),
          ...(thread.projectId === undefined ? {} : { projectId: String(thread.projectId) }),
          updatedAt: thread.updatedAt,
          ...(thread.version === undefined ? {} : { version: thread.version }),
          providerInstanceId: thread.providerInstanceId,
          modelId: thread.modelId,
        }));
    },
    async readTranscript(windowId, threadId, options) {
      let view: Awaited<ReturnType<typeof input.transcript>>;
      try {
        view = await input.transcript(windowId, decodeThreadId(String(threadId)));
      } catch {
        return undefined;
      }
      const entries: ThreadMentionTranscriptEntry[] = [];
      for (const turn of view.turns.slice(
        -(options?.maxEntries ?? MAX_THREAD_MENTION_TRANSCRIPT_ENTRIES),
      ))
        if (turn.turnId !== undefined && turn.version !== undefined)
          options?.observeVersion?.({
            kind: "aggregate",
            aggregateType: THREAD_PROTOCOL.folderTurn,
            id: turn.turnId,
            version: turn.version,
          });
      for (const turn of view.turns) {
        const steered = steeredMentionEntries(turn.steeredMessages);
        let steeredPlaced = false;
        for (const line of turn.transcript) {
          // A turn that has not completed has no answer yet: its text is a
          // partial stream, an interrupted attempt, or an empty placeholder.
          // Quoting that beside the prompt would tell another model the work
          // was answered, so only the prompt of an unfinished turn rides along.
          if (line.role === "assistant" && turn.status !== "completed") continue;
          const text = line.text.trim();
          if (text.length === 0) continue;
          if (line.role === "assistant")
            options?.observeAnswerProvider?.(turn.authority?.providerInstanceId);
          entries.push({
            role: line.role,
            text: truncateEntry(text),
            occurredAt: line.role === "user" ? turn.acceptedAt : turn.updatedAt,
          });
          if (line.role === "user" && !steeredPlaced) {
            entries.push(...steered);
            steeredPlaced = true;
          }
        }
        if (!steeredPlaced) entries.push(...steered);
      }
      return entries;
    },
  };
}

/**
 * Code-mode directory over the existing Code service and its durable
 * conversation evidence.
 *
 * Openability is exactly what Code's own bootstrap allows: it filters threads
 * by the window's per-Project access, so a repository the principal cannot
 * open never appears. Transcript text is read back through the same
 * operation-scoped evidence read the Code workspace itself uses, which
 * re-authorizes the thread on every call.
 */
export function createCheckoutThreadMentionDirectory(input: {
  readonly bootstrap: (windowId: WindowId) => Promise<{
    readonly threads: ReadonlyArray<{
      readonly id: ThreadId;
      readonly title: string;
      readonly lifecycle: string;
      readonly projectId: unknown;
      readonly updatedAt: UtcTimestamp;
      readonly version?: AggregateVersion;
      readonly providerInstanceId: ProviderInstanceId;
      readonly modelId: ProviderModelId;
    }>;
  }>;
  readonly conversation: (
    windowId: WindowId,
    threadId: ThreadId,
    afterCursor: number,
    limit: number,
  ) => Promise<{
    readonly turns: ReadonlyArray<{
      readonly operationId: CodeOperationId;
      readonly providerInstanceId?: ProviderInstanceId;
      readonly prompt: { readonly contentId: string };
      readonly assistant: ReadonlyArray<{ readonly contentId: string }>;
      readonly steeredMessages?: SteeredMentionMessages | undefined;
      readonly status: string;
      readonly startedAt: UtcTimestamp;
      readonly updatedAt: UtcTimestamp;
    }>;
    readonly nextCursor: number;
    readonly hasMore: boolean;
  }>;
  readonly readEvidence: (
    windowId: WindowId,
    threadId: ThreadId,
    operationId: CodeOperationId,
    contentId: string,
  ) => Promise<{ readonly bytes: Uint8Array }>;
  readonly projectLabel?: (projectId: string) => string | undefined;
}): ThreadMentionDirectory {
  return {
    mode: THREAD_ROUTE.checkout,
    async listOpenable(windowId) {
      const bootstrap = await input.bootstrap(windowId);
      return bootstrap.threads
        .filter((thread) => thread.lifecycle !== "archived")
        .map((thread) => ({
          threadId: decodeMentionableThreadId(String(thread.id)),
          mode: THREAD_ROUTE.checkout,
          title: thread.title,
          placement: threadPlacement(thread.projectId, input.projectLabel),
          ...(thread.projectId === undefined ? {} : { projectId: String(thread.projectId) }),
          updatedAt: thread.updatedAt,
          ...(thread.version === undefined ? {} : { version: thread.version }),
          providerInstanceId: thread.providerInstanceId,
          modelId: thread.modelId,
        }));
    },
    async readTranscript(windowId, mentionableThreadId, options) {
      const threadId = decodeThreadId(String(mentionableThreadId));
      const turns = await walkCheckoutConversation(input.conversation, windowId, threadId);
      if (turns === undefined) return undefined;
      const entries: ThreadMentionTranscriptEntry[] = [];
      // Only the tail can survive the window, and every entry costs an
      // evidence read, so older turns are dropped before any content is read.
      const window = options?.maxEntries ?? MAX_THREAD_MENTION_TRANSCRIPT_ENTRIES;
      for (const turn of turns.slice(-window)) {
        const prompt = await readCodeEvidenceText(
          input,
          windowId,
          threadId,
          turn.operationId,
          [turn.prompt.contentId],
          options?.observeVersion,
        );
        if (prompt !== undefined) {
          entries.push({ role: "user", text: prompt, occurredAt: turn.startedAt });
        }
        entries.push(...steeredMentionEntries(turn.steeredMessages));
        // Same honesty rule as Work: an incomplete, waiting, interrupted, or
        // failed turn has no answer, so its partial stream is neither read nor
        // quoted as one.
        if (turn.status !== "completed") continue;
        const response = await readCodeEvidenceText(
          input,
          windowId,
          threadId,
          turn.operationId,
          turn.assistant.map((reference) => reference.contentId),
          options?.observeVersion,
        );
        if (response !== undefined) {
          options?.observeAnswerProvider?.(turn.providerInstanceId);
          entries.push({ role: "assistant", text: response, occurredAt: turn.updatedAt });
        }
      }
      return entries;
    },
  };
}

/**
 * Every turn of a checkout thread, in order, read through the operation-scoped
 * conversation reader that re-authorizes the thread on each page, or
 * `undefined` when the walk could not reach the newest turn.
 *
 * The reader is forward-only, so the newest turns are reachable only by walking
 * to the end. Stopping early would hand a stale window to another model while
 * claiming it is recent, so an unfinished walk fails closed instead.
 */
export async function walkCheckoutConversation<Turn>(
  conversation: (
    windowId: WindowId,
    threadId: ThreadId,
    afterCursor: number,
    limit: number,
  ) => Promise<{
    readonly turns: ReadonlyArray<Turn>;
    readonly nextCursor: number;
    readonly hasMore: boolean;
  }>,
  windowId: WindowId,
  threadId: ThreadId,
): Promise<ReadonlyArray<Turn> | undefined> {
  try {
    let cursor = 0;
    let pages = 0;
    const collected: Turn[] = [];
    for (;;) {
      const page = await conversation(
        windowId,
        threadId,
        cursor,
        MAX_CHECKOUT_CONVERSATION_PAGE_SIZE,
      );
      collected.push(...page.turns);
      if (!page.hasMore) return collected;
      pages += 1;
      if (page.nextCursor <= cursor || pages >= MAX_CODE_MENTION_CONVERSATION_PAGES) {
        return undefined;
      }
      cursor = page.nextCursor;
    }
  } catch {
    return undefined;
  }
}

/**
 * Page budget for one mentioned checkout thread. Each page is a bounded journal
 * scan, so the walk to the newest turn is capped rather than unbounded; a
 * thread that cannot be walked within it resolves as unreadable.
 */
const MAX_CODE_MENTION_CONVERSATION_PAGES = 100;

/**
 * Join one turn's evidence parts into a single entry, stopping as soon as the
 * per-entry cap is reached so a long streamed answer costs a bounded number of
 * reads. Returns `undefined` when nothing readable remains.
 */
async function readCodeEvidenceText(
  input: {
    readonly readEvidence: (
      windowId: WindowId,
      threadId: ThreadId,
      operationId: CodeOperationId,
      contentId: string,
    ) => Promise<{ readonly bytes: Uint8Array }>;
  },
  windowId: WindowId,
  threadId: ThreadId,
  operationId: CodeOperationId,
  contentIds: ReadonlyArray<string>,
  observeVersion?: (fact: SideChatSourceVersionFact) => void,
): Promise<string | undefined> {
  const decoder = new TextDecoder();
  let text = "";
  for (const contentId of contentIds) {
    if (text.length > MAX_THREAD_MENTION_ENTRY_CHARACTERS) break;
    try {
      const evidence = await input.readEvidence(windowId, threadId, operationId, contentId);
      observeVersion?.({
        kind: "content",
        id: contentId,
        digest: createHash("sha256").update(evidence.bytes).digest("hex"),
      });
      text += decoder.decode(evidence.bytes);
    } catch {
      // Evidence the host cannot serve is simply absent from the window; a
      // mention never fabricates a placeholder for content it could not read.
    }
  }
  const normalized = text.trim();
  return normalized.length === 0 ? undefined : truncateEntry(normalized);
}

function threadPlacement(
  projectId: unknown,
  projectLabel: ((projectId: string) => string | undefined) | undefined,
): ThreadMentionPlacement {
  if (projectId === undefined || projectId === null) return { kind: "recents" };
  const label = projectLabel?.(String(projectId));
  return label === undefined || label.trim().length === 0
    ? { kind: "recents" }
    : { kind: "project", label };
}

/**
 * Per-entry cap applied before the window budget. One runaway turn must not be
 * able to consume the whole mention window on its own.
 */
const MAX_THREAD_MENTION_ENTRY_CHARACTERS = 4_000;

type SteeredMentionMessages = ReadonlyArray<{
  readonly body: string;
  readonly steeredAt: UtcTimestamp;
}>;

/**
 * The person's messages a running turn took in, as that turn's user lines.
 * They are journaled beside the turn, and the runtime heard them whether or
 * not the turn went on to finish.
 */
function steeredMentionEntries(
  steered: SteeredMentionMessages | undefined,
): ReadonlyArray<ThreadMentionTranscriptEntry> {
  return (steered ?? []).flatMap((message) => {
    const text = truncateEntry(message.body);
    return text.length === 0 ? [] : [{ role: "user", text, occurredAt: message.steeredAt }];
  });
}

function truncateEntry(text: string): string {
  const normalized = text.trim();
  return normalized.length <= MAX_THREAD_MENTION_ENTRY_CHARACTERS
    ? normalized
    : `${normalized.slice(0, MAX_THREAD_MENTION_ENTRY_CHARACTERS - 1)}…`;
}

const decodeUtcTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
