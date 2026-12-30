import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { MentionableThreadId, ThreadMentionCandidate } from "@octant/contracts";
import type { TrackerMentionCandidate } from "@octant/contracts/tracker-mention-search";
import {
  applyThreadMentionChip,
  applyTrackerMention,
  findThreadMentionTags,
  findTrackerMentionSpans,
  parseThreadMentionToken,
  type ThreadMentionToken,
} from "@octant/domain";
import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { OctantListbox, OctantListboxOption, useOctantListbox } from "../ui/base/OctantListbox";
import { scrollFadeRef } from "../ui/scrollFade";
import type { ComposerInlineChips, ComposerInputElement } from "../composer/ComposerInput";
import { lazyOr } from "../lib/lazyOr";
import type { ThreadMentionChipProps } from "./ThreadMentionInlineChip";
import { LazyThreadMentionOption } from "./LazyThreadMentionOption";
import type { TrackerMentionChipProps } from "../trackerMentions/TrackerMentionChip";
import type { TrackerMentionRowsProps } from "../trackerMentions/TrackerMentionRows";

const LazyThreadMentionChip = lazyOr<ThreadMentionChipProps>(
  async () => (await import("./ThreadMentionInlineChip")).ThreadMentionInlineChip,
  ({ chip }) => <span>{chip.title}</span>,
);

const LazyTrackerMentionChip = lazyOr<TrackerMentionChipProps>(
  async () => (await import("../trackerMentions/TrackerMentionChip")).TrackerMentionChip,
  ({ title }) => <span>{title}</span>,
);

const LazyTrackerMentionRows = lazyOr<TrackerMentionRowsProps>(
  async () => (await import("../trackerMentions/TrackerMentionRows")).TrackerMentionRows,
  () => null,
);

/** Chip ids that name a pull request or issue by its URL rather than a thread. */
const TRACKER_CHIP = "tracker:";

/**
 * A `#thread` chip a composer is currently carrying. The chip is a structured
 * selection, not text: the server re-resolves `threadId` at send time, so the
 * label shown here is a receipt of what the host said, never a claim the
 * renderer made.
 */
export interface ThreadMentionChip {
  readonly threadId: MentionableThreadId;
  readonly title: string;
  readonly mode: ThreadRoute;
  readonly placementLabel: string;
  /** Set when the host refused this thread on the last resolve. */
  readonly unavailableReason?: string;
  /** Set when the host already has a Side Chat sidecar for this thread. */
  readonly hasSideChat?: boolean;
}

/**
 * `#` thread-mention wiring. A composer owns only the token under the
 * caret and the keyboard interaction; candidates, chips, and availability all
 * come from the caller, which gets them from the host.
 */
export interface ThreadMentions {
  readonly candidates: ReadonlyArray<ThreadMentionCandidate>;
  /** Pull requests and issues the host found for the same token, listed after threads. */
  readonly trackers?: ReadonlyArray<TrackerMentionCandidate>;
  readonly chips: ReadonlyArray<ThreadMentionChip>;
  /** The current folderless turn may explicitly ask a mentioned text thread to reply. */
  readonly dialogueEnabled?: boolean;
  /** Receives the text after `#`, or `undefined` when the typeahead closes. */
  readonly onQueryChange: (query: string | undefined) => void;
  /** Receives each edit with the caret it left, which says where it was made. */
  readonly onDraftEdited?: (draft: string, caretIndex: number) => void;
  readonly onSelectCandidate: (candidate: ThreadMentionCandidate) => void;
  readonly onRemoveChip: (threadId: MentionableThreadId) => void;
  readonly onOpenSideChat?: (threadId: MentionableThreadId) => void;
  readonly busy?: boolean;
  readonly statusMessage?: string;
}

export interface ThreadMentionTypeaheadController {
  readonly open: boolean;
  /** Open with rows, the only time there is a listbox to point assistive technology at. */
  readonly listed: boolean;
  readonly activeIndex: number;
  /** The highlighted row's id within the list, whichever kind of row it is. */
  readonly activeOptionId: string | undefined;
  /** The list's pull requests and issues, after its threads. */
  readonly trackers: ReadonlyArray<TrackerMentionCandidate>;
  readonly chooseTracker: (candidate: TrackerMentionCandidate) => void;
  readonly setActiveIndex: (index: number) => void;
  /** Recompute the token after every edit or caret move. */
  readonly sync: (draft: string, caretIndex: number | null) => void;
  /** Returns `true` when the typeahead consumed the key. */
  readonly handleKeyDown: (event: KeyboardEvent<ComposerInputElement>) => boolean;
  readonly choose: (candidate: ThreadMentionCandidate) => void;
  /** The mentioned threads as chips in the prompt's own text. */
  readonly inlineChips: ComposerInlineChips | undefined;
}

/**
 * Caret-driven `#` typeahead state for one composer.
 *
 * The draft is caller-owned, so the token is derived on every edit rather than
 * stored: a composer can never believe a typeahead is open over text that
 * changed underneath it. Typing `#` resolves nothing by itself — an unmatched
 * `#text` stays ordinary text — and choosing a hit only writes the chip into
 * the draft and tells the caller, which is the half that talks to the host.
 */
export function useThreadMentionTypeahead(input: {
  readonly mentions: ThreadMentions | undefined;
  readonly draft: string;
  readonly onDraftChange: (draft: string, caretIndex: number) => void;
  /** The live textarea, so the caret lands after an inserted chip. */
  readonly textarea: () => ComposerInputElement | null;
  /** Keeps the typeahead shut while the composer cannot accept a selection. */
  readonly disabled?: boolean;
}): ThreadMentionTypeaheadController {
  const [token, setToken] = useState<ThreadMentionToken | undefined>(undefined);
  const [activeIndex, setActiveIndex] = useState(0);
  const mentions = input.mentions;
  const candidates = mentions?.candidates ?? [];
  const trackers = mentions?.trackers ?? [];
  const rows = candidates.length + trackers.length;
  const open = mentions !== undefined && token !== undefined && input.disabled !== true;
  const activeCandidate = open ? candidates[activeIndex] : undefined;
  const activeTracker = open ? trackers[activeIndex - candidates.length] : undefined;
  const activeOptionId =
    activeCandidate !== undefined
      ? String(activeCandidate.threadId)
      : activeTracker === undefined
        ? undefined
        : `${activeTracker.source}-${activeTracker.id}`;

  function sync(draft: string, caretIndex: number | null) {
    if (mentions === undefined) return;
    if (caretIndex !== null) mentions.onDraftEdited?.(draft, caretIndex);
    const next = caretIndex === null ? undefined : parseThreadMentionToken(draft, caretIndex);
    setToken(next);
    // An arrow's release reads the same token again and keeps its highlight.
    if (next?.start !== token?.start || next?.query !== token?.query) setActiveIndex(0);
    mentions.onQueryChange(next?.query);
  }

  function choose(candidate: ThreadMentionCandidate) {
    if (mentions === undefined || token === undefined) return;
    place(applyThreadMentionChip(input.draft, token, candidate.title));
    mentions.onSelectCandidate(candidate);
  }

  // The reference in the text is the whole mention, so nothing else is held.
  function chooseTracker(candidate: TrackerMentionCandidate) {
    if (mentions === undefined || token === undefined) return;
    place(applyTrackerMention(input.draft, token, candidate));
  }

  function place(applied: { readonly draft: string; readonly caretIndex: number }) {
    if (mentions === undefined) return;
    input.onDraftChange(applied.draft, applied.caretIndex);
    setToken(undefined);
    setActiveIndex(0);
    mentions.onQueryChange(undefined);
    // Restore the caret after the inserted chip so typing continues inline.
    queueMicrotask(() => {
      const element = input.textarea();
      if (element === null) return;
      element.focus();
      element.setSelectionRange(applied.caretIndex, applied.caretIndex);
    });
  }

  const listbox = useOctantListbox({
    activeIndex,
    allowHomeEnd: false,
    allowTabActivate: true,
    count: open ? rows : 0,
    disabled: !open,
    onActivate: (index) => {
      const candidate = candidates[index];
      if (candidate !== undefined) {
        choose(candidate);
        return;
      }
      const tracker = trackers[index - candidates.length];
      if (tracker !== undefined) chooseTracker(tracker);
    },
    onActiveIndexChange: setActiveIndex,
    onDismiss: open
      ? () => {
          setToken(undefined);
          mentions?.onQueryChange(undefined);
        }
      : undefined,
  });

  function handleKeyDown(event: KeyboardEvent<ComposerInputElement>): boolean {
    return listbox.handleKeyDown(event);
  }

  const latestChipContextRef = useRef({
    draft: input.draft,
    onDraftChange: input.onDraftChange,
    textarea: input.textarea,
    mentions,
  });
  latestChipContextRef.current = {
    draft: input.draft,
    onDraftChange: input.onDraftChange,
    textarea: input.textarea,
    mentions,
  };
  const mentionChips = mentions?.chips;
  const inlineChips: ComposerInlineChips | undefined = useMemo(
    () =>
      mentionChips === undefined
        ? undefined
        : {
            find: (value) =>
              [
                ...findThreadMentionTags(value, mentionChips).map((tag) => ({
                  start: tag.start,
                  end: tag.end,
                  text: tag.text,
                  id: String(tag.chip.threadId),
                })),
                ...findTrackerMentionSpans(value).map((span) => ({
                  start: span.start,
                  end: span.end,
                  text: span.text,
                  id: `${TRACKER_CHIP}${span.mention.url}`,
                })),
              ].sort((left, right) => left.start - right.start),
            render: (id) => {
              const ctx = latestChipContextRef.current;
              if (id.startsWith(TRACKER_CHIP)) {
                const url = id.slice(TRACKER_CHIP.length);
                const span = findTrackerMentionSpans(ctx.draft).find(
                  (each) => each.mention.url === url,
                );
                return span === undefined ? null : (
                  <LazyTrackerMentionChip
                    mention={span.mention}
                    composer={{
                      draft: ctx.draft,
                      onDraftChange: ctx.onDraftChange,
                      textarea: ctx.textarea,
                    }}
                    title={span.title}
                  />
                );
              }
              const activeMentions = ctx.mentions;
              if (activeMentions === undefined) return null;
              const chip = activeMentions.chips.find((each) => String(each.threadId) === id);
              return chip === undefined ? null : (
                <LazyThreadMentionChip
                  chip={chip}
                  draft={ctx.draft}
                  mentions={activeMentions}
                  onDraftChange={ctx.onDraftChange}
                  textarea={ctx.textarea}
                />
              );
            },
          },
    [mentionChips],
  );

  return {
    open,
    listed: open && rows > 0,
    activeIndex,
    activeOptionId,
    trackers,
    chooseTracker,
    setActiveIndex,
    sync,
    handleKeyDown,
    choose,
    inlineChips,
  };
}

/**
 * The `#` hit list. Every row is a thread the host already said this principal
 * can Open, so the list adds no authority of its own and shows no disabled
 * rows for threads it refused.
 */
export function ThreadMentionTypeahead(props: {
  readonly listId: string;
  readonly candidates: ReadonlyArray<ThreadMentionCandidate>;
  readonly trackers?: ReadonlyArray<TrackerMentionCandidate>;
  readonly activeIndex: number;
  readonly busy?: boolean;
  readonly onHover: (index: number) => void;
  readonly onChoose: (candidate: ThreadMentionCandidate) => void;
  readonly onChooseTracker?: (candidate: TrackerMentionCandidate) => void;
}) {
  const trackers = props.trackers ?? [];
  const activeCandidate = props.candidates[props.activeIndex];
  const activeTracker = trackers[props.activeIndex - props.candidates.length];
  const activeDescendantId =
    activeCandidate !== undefined
      ? `${props.listId}-${String(activeCandidate.threadId)}`
      : activeTracker === undefined
        ? undefined
        : `${props.listId}-${activeTracker.source}-${activeTracker.id}`;
  return (
    <div className="thread-mention__typeahead">
      {props.candidates.length === 0 && trackers.length === 0 ? (
        <p className="thread-mention__empty" role="status">
          {props.busy === true
            ? "Searching threads you can open…"
            : "No thread you can open matches. Kept as plain text."}
        </p>
      ) : (
        <OctantListbox
          activeDescendantId={activeDescendantId}
          aria-label={
            trackers.length === 0
              ? "Threads you can mention"
              : "Threads, pull requests and issues you can mention"
          }
          as="ul"
          className="thread-mention__list scroll-fade"
          id={props.listId}
          ref={scrollFadeRef}
        >
          {props.candidates.map((candidate, index) => (
            <li
              className="thread-mention__option"
              key={String(candidate.threadId)}
              role="presentation"
            >
              <OctantListboxOption
                id={`${props.listId}-${String(candidate.threadId)}`}
                onClick={() => props.onChoose(candidate)}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => props.onHover(index)}
                selected={index === props.activeIndex}
                size="sm"
                variant={index === props.activeIndex ? "secondary" : "ghost"}
              >
                <LazyThreadMentionOption candidate={candidate} />
              </OctantListboxOption>
            </li>
          ))}
          {trackers.length === 0 ? null : (
            <LazyTrackerMentionRows
              activeIndex={props.activeIndex - props.candidates.length}
              candidates={trackers}
              listId={props.listId}
              onChoose={(candidate) => props.onChooseTracker?.(candidate)}
              onHover={(index) => props.onHover(props.candidates.length + index)}
            />
          )}
        </OctantListbox>
      )}
    </div>
  );
}
