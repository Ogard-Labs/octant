import { createThreadMentionClient, type ThreadMentionClient } from "@octant/client-runtime";
import type { SearchTrackerMentions } from "@octant/client-runtime/tracker-mention-search-client";
import type { TrackerMentionCandidate } from "@octant/contracts/tracker-mention-search";
import {
  decodeMentionableThreadId,
  type MentionableThreadId,
  type SideChatSidecar,
  type ThreadMentionCandidate,
  type ThreadMentionRequestId,
} from "@octant/contracts";
import { reconcileThreadMentionChips } from "@octant/domain";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { attachComposerThreadMention } from "./attachComposerThreadMention";
import type {
  FolderlessComposerThreadMentionChip,
  FolderlessComposerThreadMentions,
} from "./FolderlessComposer";

export interface ThreadMentionsOptions {
  /** Injected client; otherwise built from the loopback server URL. */
  readonly client?: ThreadMentionClient;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
  /** Caller-owned composer draft, used to drop chips the user deleted. */
  readonly draft: string;
  /** Called with the host's sidecar linkage after Side Chat opens. */
  readonly onSideChatOpened?: (sidecar: SideChatSidecar) => void;
  readonly requestId?: () => ThreadMentionRequestId;
  /** Enables the explicit Chat-to-Chat dialogue capability for this composer. */
  readonly dialogueEnabled?: boolean;
  /**
   * The composer's own thread, when it has one. The host lists only what this
   * composer may attach: a checkout thread its own Project's checkout threads.
   */
  readonly readerThreadId?: MentionableThreadId;
  /**
   * Where the `#` list looks for pull requests and issues: the composer's own
   * thread, or the Project a new thread would start in. Absent searches no
   * Project, which leaves only a connected Linear.
   */
  readonly trackerThreadId?: string;
  /** Injected search; otherwise built from the loopback server URL. */
  readonly trackerSearch?: SearchTrackerMentions;
  readonly trackerProjectId?: string;
  /** Chips restored with a persisted new-task draft after Settings unmounts. */
  readonly initialChips?: ReadonlyArray<FolderlessComposerThreadMentionChip>;
}

export interface ThreadMentionsController {
  /** Composer wiring, or `undefined` when no mention surface is reachable. */
  readonly composer: FolderlessComposerThreadMentions | undefined;
  readonly chips: ReadonlyArray<FolderlessComposerThreadMentionChip>;
  /**
   * Check every chip against the host and report the refused ones on the
   * chips themselves, so a mention the host will not read is shown as
   * unavailable rather than silently dropped.
   *
   * Returns the chips this send carries, as ids. The host re-derives the
   * sender's Open authority over each one when the turn runs, so the composer
   * forwards every chip the user still has rather than deciding on the host's
   * behalf — and never the transcript, which is the host's to read and to
   * frame, and which no composer puts in a message.
   */
  readonly resolveForSend: () => Promise<ReadonlyArray<MentionableThreadId>>;
  readonly clear: () => void;
  /** Restore chips that belonged to a send the host refused. */
  readonly restore: (chips: ReadonlyArray<FolderlessComposerThreadMentionChip>) => void;
  /**
   * Attach one sidebar thread through the same host search and chip selection
   * an explicit `#` choice uses. Does not send the draft.
   */
  readonly attachDroppedThread: (input: {
    readonly threadId: string;
    readonly currentThreadId?: string;
    readonly onDraftChange: (draft: string, caretIndex: number) => void;
  }) => Promise<void>;
}

/**
 * `#thread` mention state for a composer.
 *
 * Every fact here is the host's: which threads are mentionable, whether a
 * chip still resolves at send time, and whether a Side Chat sidecar exists.
 * The hook only tracks which chips the user picked and keeps them in step
 * with the draft — a chip whose text the user deleted stops contributing
 * context, and a chip the host later refuses is shown as unavailable rather
 * than silently dropped.
 */
export function useThreadMentions(options: ThreadMentionsOptions): ThreadMentionsController {
  const client = useMemo(() => {
    if (options.client !== undefined) return options.client;
    if (options.serverUrl === undefined || options.windowCapability === undefined) return undefined;
    try {
      return createThreadMentionClient({
        baseUrl: options.serverUrl,
        fetch: globalThis.fetch,
        windowCapability: options.windowCapability,
      });
    } catch {
      return undefined;
    }
  }, [options.client, options.serverUrl, options.windowCapability]);

  // The caller re-creates its options object every render, so the id minter and
  // the sidecar callback are held in refs: depending on them directly would
  // restart the search effect on every render and never settle.
  const requestIdRef = useRef(options.requestId ?? defaultRequestId);
  requestIdRef.current = options.requestId ?? defaultRequestId;
  const onSideChatOpenedRef = useRef(options.onSideChatOpened);
  onSideChatOpenedRef.current = options.onSideChatOpened;
  const newRequestId = useCallback(() => requestIdRef.current(), []);
  const readerThreadId = options.readerThreadId;
  const [query, setQuery] = useState<string | undefined>(undefined);
  const [candidates, setCandidates] = useState<ReadonlyArray<ThreadMentionCandidate>>([]);
  const [chips, setChips] = useState<ReadonlyArray<FolderlessComposerThreadMentionChip>>(
    () => options.initialChips ?? [],
  );
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | undefined>(undefined);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (client === undefined || query === undefined) {
      setCandidates([]);
      setBusy(false);
      return;
    }
    const controller = new AbortController();
    setBusy(true);
    const run = async () => {
      try {
        const hits =
          readerThreadId === undefined
            ? await client.search(newRequestId(), query, controller.signal)
            : await client.search(newRequestId(), query, controller.signal, readerThreadId);
        if (!controller.signal.aborted && mounted.current) setCandidates(hits);
      } catch {
        // A failed search shows no hits rather than stale ones; the `#text`
        // simply stays ordinary text.
        if (!controller.signal.aborted && mounted.current) setCandidates([]);
      } finally {
        if (!controller.signal.aborted && mounted.current) setBusy(false);
      }
    };
    // Open `#` immediately; debounce subsequent query typing so rapid strokes
    // do not fire a server search on every letter.
    if (query.length === 0) {
      void run();
      return () => controller.abort();
    }
    const timer = setTimeout(() => void run(), 120);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [client, newRequestId, query, readerThreadId]);

  // Pull requests and issues come from other services; their search loads
  // with the first token typed.
  const { trackerSearch, trackerThreadId, trackerProjectId, serverUrl, windowCapability } = options;
  const [trackers, setTrackers] = useState<ReadonlyArray<TrackerMentionCandidate>>([]);
  useEffect(() => {
    if (query === undefined || query.length === 0) {
      setTrackers([]);
      return;
    }
    let abandoned = false;
    let stop: (() => void) | undefined;
    void (async () => {
      try {
        const { startTrackerMentionSearch } =
          await import("../trackerMentions/startTrackerMentionSearch");
        if (abandoned) return;
        stop = startTrackerMentionSearch({
          query,
          search: trackerSearch,
          serverUrl,
          windowCapability,
          threadId: trackerThreadId,
          projectId: trackerProjectId,
          onFound: setTrackers,
        });
      } catch {
        // A tab left open across an update may no longer have the file.
      }
    })();
    return () => {
      abandoned = true;
      stop?.();
    };
  }, [query, serverUrl, trackerProjectId, trackerSearch, trackerThreadId, windowCapability]);

  // Chips are structured selections over the draft; when the user edits a chip
  // out of the text, it must stop contributing context.
  const draft = options.draft;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const chipsRef = useRef(chips);
  chipsRef.current = chips;
  // What an edit took out of this draft, so an undo or a cut and paste that
  // brings a chip's text back brings its thread back with it.
  const droppedRef = useRef<ReadonlyArray<FolderlessComposerThreadMentionChip>>([]);
  const reconciledDraftRef = useRef(draft);
  // Also told when only the caret moved, so an edit is a draft not yet followed.
  const editRef = useRef<{ readonly draft: string; readonly caret: number } | undefined>(undefined);
  const onDraftEdited = useCallback((next: string, caret: number) => {
    if (next !== reconciledDraftRef.current) editRef.current = { draft: next, caret };
  }, []);
  useEffect(() => {
    droppedRef.current = [];
  }, [readerThreadId]);
  useEffect(() => {
    const before = reconciledDraftRef.current;
    reconciledDraftRef.current = draft;
    const edit = editRef.current;
    editRef.current = undefined;
    const current = chipsRef.current;
    const kept = reconcileThreadMentionChips(draft, current, {
      draft: before,
      ...(edit?.draft === draft ? { caret: edit.caret } : {}),
      dropped: droppedRef.current,
    });
    if (kept.length === current.length && kept.every((chip, index) => chip === current[index])) {
      return;
    }
    droppedRef.current = [...droppedRef.current, ...current].filter((chip) => !kept.includes(chip));
    setChips(kept);
  }, [draft]);

  const clear = useCallback(() => {
    droppedRef.current = [];
    setChips([]);
    setCandidates([]);
    setQuery(undefined);
    setStatusMessage(undefined);
  }, []);

  const restore = useCallback((next: ReadonlyArray<FolderlessComposerThreadMentionChip>) => {
    droppedRef.current = [];
    setChips([...next]);
    setCandidates([]);
    setQuery(undefined);
    setStatusMessage(undefined);
  }, []);

  const onSelectCandidate = useCallback((candidate: ThreadMentionCandidate) => {
    setStatusMessage(undefined);
    setChips((current) =>
      current.some((chip) => String(chip.threadId) === String(candidate.threadId))
        ? current
        : [
            ...current,
            {
              threadId: candidate.threadId,
              title: candidate.title,
              mode: candidate.mode,
              placementLabel: placementLabel(candidate.placement),
              ...(candidate.sideChatThreadId === undefined ? {} : { hasSideChat: true }),
            },
          ],
    );
    setQuery(undefined);
  }, []);

  const attachDroppedThread = useCallback(
    async (input: {
      readonly threadId: string;
      readonly currentThreadId?: string;
      readonly onDraftChange: (draft: string, caretIndex: number) => void;
    }) => {
      if (client === undefined) {
        await attachComposerThreadMention({
          threadId: input.threadId,
          existingThreadIds: chipsRef.current.map((chip) => String(chip.threadId)),
          mentionCount: chipsRef.current.length,
          draft: draftRef.current,
          searchThread: async () => [],
          onDraftChange: input.onDraftChange,
          onSelectCandidate,
          onStatus: setStatusMessage,
          ...(input.currentThreadId === undefined
            ? {}
            : { currentThreadId: input.currentThreadId }),
        });
        return;
      }
      const mentionClient = client;
      await attachComposerThreadMention({
        threadId: input.threadId,
        existingThreadIds: chipsRef.current.map((chip) => String(chip.threadId)),
        mentionCount: chipsRef.current.length,
        draft: draftRef.current,
        searchThread: (threadId: string) =>
          readerThreadId === undefined
            ? mentionClient.searchThread(newRequestId(), decodeMentionableThreadId(threadId))
            : mentionClient.searchThread(
                newRequestId(),
                decodeMentionableThreadId(threadId),
                undefined,
                readerThreadId,
              ),
        onDraftChange: input.onDraftChange,
        onSelectCandidate,
        onStatus: setStatusMessage,
        ...(input.currentThreadId === undefined ? {} : { currentThreadId: input.currentThreadId }),
      });
    },
    [client, newRequestId, onSelectCandidate, readerThreadId],
  );

  const onRemoveChip = useCallback((threadId: MentionableThreadId) => {
    setChips((current) => current.filter((chip) => String(chip.threadId) !== String(threadId)));
  }, []);

  const onOpenSideChat = useCallback(
    (threadId: MentionableThreadId) => {
      if (client === undefined) return;
      void (async () => {
        try {
          const opened = await client.openSideChat(newRequestId(), threadId);
          if (!mounted.current) return;
          setChips((current) =>
            current.map((chip) =>
              String(chip.threadId) === String(threadId) ? { ...chip, hasSideChat: true } : chip,
            ),
          );
          onSideChatOpenedRef.current?.(opened.sidecar);
        } catch {
          if (mounted.current) setStatusMessage("Side Chat is unavailable for that thread.");
        }
      })();
    },
    [client, newRequestId],
  );

  const resolveForSend = useCallback(async (): Promise<ReadonlyArray<MentionableThreadId>> => {
    const threadIds = chips.map((chip) => chip.threadId);
    if (client === undefined || chips.length === 0) return threadIds;
    let resolved;
    try {
      resolved =
        readerThreadId === undefined
          ? await client.resolve(newRequestId(), threadIds)
          : await client.resolve(newRequestId(), threadIds, undefined, readerThreadId);
    } catch {
      if (mounted.current) {
        setStatusMessage("Mentioned threads could not be read. Nothing was included.");
      }
      return threadIds;
    }
    if (mounted.current) {
      const refused = new Map(
        resolved.unavailable.map((entry) => [String(entry.threadId), entry.reason]),
      );
      setChips((current) =>
        current.map((chip) => {
          const reason = refused.get(String(chip.threadId));
          const { unavailableReason: _dropped, ...rest } = chip;
          return reason === undefined
            ? rest
            : { ...rest, unavailableReason: unavailableLabel(reason) };
        }),
      );
      setStatusMessage(
        resolved.unavailable.length === 0
          ? undefined
          : "Some mentioned threads are unavailable and were not included.",
      );
    }
    return threadIds;
  }, [chips, client, newRequestId, readerThreadId]);

  const canOpenSideChat = options.onSideChatOpened !== undefined;
  const composer = useMemo((): FolderlessComposerThreadMentions | undefined => {
    if (client === undefined) return undefined;
    return {
      candidates,
      trackers,
      chips,
      ...(options.dialogueEnabled === true ? { dialogueEnabled: true } : {}),
      onQueryChange: setQuery,
      onDraftEdited,
      onSelectCandidate,
      onRemoveChip,
      // The chip's Side Chat control mints or reopens a sidecar. Offer it
      // only when a shell callback can actually open that tab; otherwise a
      // Side Chat or checkout composer would create a hidden conversation the
      // user never sees.
      ...(canOpenSideChat ? { onOpenSideChat } : {}),
      busy,
      ...(statusMessage === undefined ? {} : { statusMessage }),
    };
  }, [
    busy,
    canOpenSideChat,
    candidates,
    trackers,
    options.dialogueEnabled,
    chips,
    client,
    onDraftEdited,
    onOpenSideChat,
    onRemoveChip,
    onSelectCandidate,
    statusMessage,
  ]);

  return { composer, chips, resolveForSend, clear, restore, attachDroppedThread };
}

function placementLabel(placement: ThreadMentionCandidate["placement"]): string {
  if (placement.kind === "project") return placement.label;
  return placement.kind === "recents" ? "Recents" : "No Project";
}

/** Words for the host's refusal reason; never a bare code. */
function unavailableLabel(reason: "unauthorized" | "not-found" | "unsupported-mode"): string {
  if (reason === "not-found") return "the thread could not be read";
  if (reason === "unsupported-mode") return "this thread cannot be mentioned";
  return "you cannot open this thread";
}

function defaultRequestId(): ThreadMentionRequestId {
  return crypto.randomUUID() as ThreadMentionRequestId;
}
