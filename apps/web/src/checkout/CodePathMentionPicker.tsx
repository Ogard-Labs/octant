import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  createFileMentionClient,
  type CodeFileListingClient,
  type FileMentionClient,
} from "@octant/client-runtime";
import { decodeFileMentionRequestId, type CodeCheckoutId, type ThreadId } from "@octant/contracts";
import { reconcileFileMentionPaths } from "@octant/domain";
import { Folder } from "../ui/icons";
import { FileGlyph } from "./FileGlyph";
import { useEffect, useMemo, useState, type KeyboardEvent } from "react";
import { useDebouncedValue } from "../lib/useDebouncedValue";
import { OctantListbox, OctantListboxOption, useOctantListbox } from "../ui/base/OctantListbox";
import { scrollFadeRef } from "../ui/scrollFade";
import {
  applyPathMention,
  rankPathMentionCandidates,
  readPathMentionQuery,
  type PathMentionCandidate,
  type PathMentionQuery,
} from "./pathMentions";
import { useCodeFileListingController } from "./useCodeFileListingController";
import type { ComposerInputElement } from "../composer/ComposerInput";

export interface CodePathMentionsOptions {
  readonly client?: CodeFileListingClient;
  /** Lists files in the Project's extra folders, which the checkout listing does not. */
  readonly mentionClient?: FileMentionClient;
  readonly threadId?: ThreadId | undefined;
  readonly checkoutId?: CodeCheckoutId | undefined;
  readonly draft: string;
  readonly onDraftChange: (draft: string, caretIndex: number) => void;
  /** The live textarea, so the caret lands after the inserted path. */
  readonly textarea: () => ComposerInputElement | null;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
}

export interface CodePathMentionsController {
  readonly open: boolean;
  readonly busy: boolean;
  readonly activeIndex: number;
  readonly candidates: ReadonlyArray<PathMentionCandidate>;
  readonly activeCandidate: PathMentionCandidate | undefined;
  /** Paths chosen for this turn; the host re-checks each one at send. */
  readonly selectedPaths: ReadonlyArray<string>;
  readonly setActiveIndex: (index: number) => void;
  /** Recompute the token after every edit or caret move. */
  readonly sync: (draft: string, caretIndex: number | null) => void;
  /** Returns `true` when the typeahead consumed the key. */
  readonly handleKeyDown: (event: KeyboardEvent<ComposerInputElement>) => boolean;
  readonly choose: (candidate: PathMentionCandidate) => void;
  /** Restore paths carried by a refused message. */
  readonly restore: (paths: ReadonlyArray<string>) => void;
  readonly clear: () => void;
}

/**
 * `@path` typeahead for the checkout composer.
 *
 * The checkout is only listed once the user actually opens a mention: a file
 * tree is not a live observation, and walking one on every thread open would
 * scan the repository for a picker nobody asked for. Every offered path comes
 * from the host's own confined listing for this checkout, so the picker names
 * files the thread is already bound to and grants nothing by naming them.
 */
export function useCodePathMentions(options: CodePathMentionsOptions): CodePathMentionsController {
  const [mention, setMention] = useState<PathMentionQuery | undefined>(undefined);
  const [activeIndex, setActiveIndex] = useState(0);
  const [selectedPaths, setSelectedPaths] = useState<ReadonlyArray<string>>([]);
  // Latched rather than tracking `mention`, so closing and reopening the
  // typeahead reads the listing already loaded instead of walking again.
  const [requested, setRequested] = useState(false);

  const listing = useCodeFileListingController({
    ...(options.client === undefined ? {} : { client: options.client }),
    threadId: options.threadId,
    checkoutId: options.checkoutId,
    enabled: requested && options.threadId !== undefined && options.checkoutId !== undefined,
    ...(options.serverUrl === undefined ? {} : { serverUrl: options.serverUrl }),
    ...(options.windowCapability === undefined
      ? {}
      : { windowCapability: options.windowCapability }),
  });

  const mentionClient = useMemo(() => {
    if (options.mentionClient !== undefined) return options.mentionClient;
    if (options.serverUrl === undefined || options.windowCapability === undefined) return undefined;
    try {
      return createFileMentionClient({
        baseUrl: options.serverUrl,
        fetch: globalThis.fetch,
        windowCapability: options.windowCapability,
      });
    } catch {
      return undefined;
    }
  }, [options.mentionClient, options.serverUrl, options.windowCapability]);
  // The host ranks files over everything Git tracks or leaves unignored, so a
  // file the explorer's first 1,000 entries never reached is still offered.
  // The loaded listing stays as the instant first paint. Files in an extra
  // folder come back named by absolute path.
  const [extraFolderPaths, setExtraFolderPaths] = useState<ReadonlyArray<PathMentionCandidate>>([]);
  const debouncedMention = useDebouncedValue(mention, 120);
  const mentionThreadId = options.threadId;
  const mentionCheckoutId = options.checkoutId;
  useEffect(() => {
    if (
      mentionClient === undefined ||
      mentionThreadId === undefined ||
      mentionCheckoutId === undefined ||
      debouncedMention === undefined
    ) {
      setExtraFolderPaths([]);
      return;
    }
    const controller = new AbortController();
    void (async () => {
      try {
        const hits = await mentionClient.complete(
          decodeFileMentionRequestId(globalThis.crypto.randomUUID()),
          { mode: THREAD_ROUTE.checkout, threadId: mentionThreadId, checkoutId: mentionCheckoutId },
          debouncedMention.query,
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setExtraFolderPaths(hits.map((hit) => ({ kind: hit.kind, path: String(hit.path) })));
        }
      } catch {
        if (!controller.signal.aborted) setExtraFolderPaths([]);
      }
    })();
    return () => controller.abort();
  }, [mentionClient, mentionThreadId, mentionCheckoutId, debouncedMention]);

  const paths = useMemo((): ReadonlyArray<PathMentionCandidate> => {
    const seen = new Set<string>();
    return [
      ...listing.entries.map((entry): PathMentionCandidate => ({
        kind: entry.kind === "directory" ? "directory" : "file",
        path: String(entry.path),
      })),
      ...extraFolderPaths,
    ].filter((candidate) => {
      if (seen.has(candidate.path)) return false;
      seen.add(candidate.path);
      return true;
    });
  }, [listing.entries, extraFolderPaths]);
  const candidates = useMemo(
    () => (mention === undefined ? [] : rankPathMentionCandidates(paths, mention.query)),
    [mention, paths],
  );

  const open = mention !== undefined;
  const activeCandidate = open ? candidates[activeIndex] : undefined;

  useEffect(() => {
    setSelectedPaths((current) => {
      const kept = reconcileFileMentionPaths(options.draft, current);
      return kept.length === current.length ? current : kept;
    });
  }, [options.draft]);

  function sync(draft: string, caretIndex: number | null) {
    const next = caretIndex === null ? undefined : readPathMentionQuery(draft, caretIndex);
    if (next !== undefined) setRequested(true);
    if (next?.start === mention?.start && next?.query === mention?.query) return;
    setMention(next);
    setActiveIndex(0);
  }

  function choose(candidate: PathMentionCandidate) {
    if (mention === undefined) return;
    const applied = applyPathMention(options.draft, mention, candidate);
    options.onDraftChange(applied.draft, applied.caret);
    if (candidate.kind === "file") {
      setSelectedPaths((current) =>
        current.includes(candidate.path) ? current : [...current, candidate.path],
      );
    }
    // A directory keeps the typeahead open on its own contents; a file is done.
    setMention(
      candidate.kind === "directory"
        ? { start: mention.start, query: `${candidate.path}/` }
        : undefined,
    );
    setActiveIndex(0);
    queueMicrotask(() => {
      const element = options.textarea();
      if (element === null) return;
      element.focus();
      element.setSelectionRange(applied.caret, applied.caret);
    });
  }

  const listbox = useOctantListbox({
    activeIndex,
    allowHomeEnd: false,
    allowTabActivate: true,
    count: open ? candidates.length : 0,
    disabled: !open,
    onActivate: (index) => {
      const candidate = candidates[index];
      if (candidate !== undefined) choose(candidate);
    },
    onActiveIndexChange: setActiveIndex,
    onDismiss: open ? () => setMention(undefined) : undefined,
  });

  function handleKeyDown(event: KeyboardEvent<ComposerInputElement>): boolean {
    return listbox.handleKeyDown(event);
  }

  return {
    open,
    busy: listing.status === "loading",
    activeIndex,
    candidates,
    activeCandidate,
    selectedPaths,
    setActiveIndex,
    sync,
    handleKeyDown,
    choose,
    restore: (paths) =>
      setSelectedPaths((current) => [
        ...paths.filter((path) => !current.includes(path)),
        ...current,
      ]),
    clear: () => setSelectedPaths([]),
  };
}

/**
 * The `@` hit list. Rows are paths the host's confined listing already
 * returned for this checkout, so the list adds no reach of its own.
 */
export function PathMentionTypeahead(props: {
  readonly listId: string;
  readonly candidates: ReadonlyArray<PathMentionCandidate>;
  readonly activeIndex: number;
  readonly busy?: boolean;
  readonly onHover: (index: number) => void;
  readonly onChoose: (candidate: PathMentionCandidate) => void;
}) {
  return (
    <div className="thread-mention__typeahead">
      {props.candidates.length === 0 ? (
        <p className="thread-mention__empty" role="status">
          {props.busy === true
            ? "Reading the files in this checkout…"
            : "No matching file in this checkout. Leaving this as ordinary text."}
        </p>
      ) : (
        <OctantListbox
          aria-label="Files you can mention"
          as="ul"
          className="thread-mention__list scroll-fade"
          id={props.listId}
          ref={scrollFadeRef}
        >
          {props.candidates.map((candidate, index) => (
            <li className="thread-mention__option" key={candidate.path} role="presentation">
              <OctantListboxOption
                id={`${props.listId}-${candidate.path}`}
                onClick={() => props.onChoose(candidate)}
                onMouseEnter={() => props.onHover(index)}
                selected={index === props.activeIndex}
                size="sm"
                variant={index === props.activeIndex ? "secondary" : "ghost"}
              >
                {candidate.kind === "directory" ? (
                  <Folder aria-hidden="true" size={16} />
                ) : (
                  <FileGlyph path={candidate.path} />
                )}
                <span>{candidate.path}</span>
                <span className="thread-mention__meta">
                  {candidate.kind === "directory" ? "Folder" : "File"}
                </span>
              </OctantListboxOption>
            </li>
          ))}
        </OctantListbox>
      )}
    </div>
  );
}
