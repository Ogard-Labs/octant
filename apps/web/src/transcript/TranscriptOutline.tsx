import { messageSenderFrom } from "@octant/client-runtime/message-sender-words";
import type { MessageSender } from "@octant/contracts/message-sender";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { useMessageSenderTitle } from "./messageSenders";

/** What a turn's mark previews: the message that opened it and the start of the reply. */
export interface TranscriptOutlinePreview {
  readonly prompt: string;
  /** Who sent the message, when it was not the person. */
  readonly sender?: MessageSender | undefined;
  /** Absent while the turn has not answered yet. */
  readonly reply?: string | undefined;
}

export interface TranscriptOutlineProps {
  /** How many turns the loaded rows hold; one mark each, oldest at the top. */
  readonly count: number;
  /** The turn the reader is on. */
  readonly current: number;
  /** Read only for the mark being previewed, so a long thread joins no text it never shows. */
  readonly preview: (mark: number) => TranscriptOutlinePreview;
  readonly onJump: (mark: number) => void;
}

/**
 * The first preview waits this long, so a pointer crossing the gutter on its
 * way to the sidebar does not flash a card. Once a card is open, moving along
 * the rail shows the next turn at once.
 */
const PREVIEW_DELAY_MS = 150;

/** Bounds what a preview keeps; the card itself clamps the text to its lines. */
const PROMPT_CHARS = 160;
const REPLY_CHARS = 320;

/**
 * A rail of marks beside the transcript, one per turn. Pointing at a mark
 * previews the turn; choosing it scrolls the transcript to the turn's start.
 */
export function TranscriptOutline(props: TranscriptOutlineProps) {
  const cardId = useId();
  const senderTitle = useMessageSenderTitle();
  const railRef = useRef<HTMLOListElement>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [shown, setShown] = useState<{ readonly mark: number; readonly top: number } | undefined>(
    undefined,
  );
  // The one mark Tab lands on: the current turn, or the mark that holds focus
  // while focus stays on the rail. Leaving the rail, or turns loading above
  // (which renumber the marks), hands it back to the current turn. A clicked
  // mark that kept following the current turn left focus on a mark Tab no
  // longer reached, and Tab then stopped a second time inside the rail.
  const [focusMark, setFocusMark] = useState<number | undefined>(undefined);
  const tabStop = Math.min(focusMark ?? props.current, props.count - 1);

  useEffect(() => () => clearTimeout(timerRef.current), []);
  useEffect(() => setFocusMark(undefined), [props.count]);
  // Escape closes an open card before anything else hears it, as a tooltip's
  // does. Handled on the rail, it came after Zen's capture-phase Escape, which
  // closed the Zen panel around the thread instead of the card. The listener
  // goes on with the card itself: as a passive effect it could still be
  // pending once the card showed, and an Escape in that gap reached the panel.
  const cardOpen = shown !== undefined;
  useLayoutEffect(() => {
    if (!cardOpen) return;
    const close = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      clearTimeout(timerRef.current);
      setShown(undefined);
    };
    window.addEventListener("keydown", close, true);
    return () => window.removeEventListener("keydown", close, true);
  }, [cardOpen]);
  // A long thread's rail scrolls; the current turn's mark stays in sight.
  useEffect(() => revealMark(props.current), [props.current, props.count]);

  function markButton(mark: number): HTMLButtonElement | null {
    return (
      railRef.current?.querySelector<HTMLButtonElement>(`[data-outline-mark="${String(mark)}"]`) ??
      null
    );
  }

  /** Scrolls the rail itself, never the transcript around it, to show a mark. */
  function revealMark(mark: number): void {
    const rail = railRef.current;
    const button = markButton(mark);
    if (rail === null || button === null) return;
    const top = button.offsetTop - rail.offsetTop;
    const bottom = top + button.offsetHeight;
    if (top < rail.scrollTop) rail.scrollTop = top;
    else if (bottom > rail.scrollTop + rail.clientHeight)
      rail.scrollTop = bottom - rail.clientHeight;
  }

  function show(mark: number, immediately: boolean): void {
    clearTimeout(timerRef.current);
    const place = () => {
      const rail = railRef.current;
      const button = markButton(mark);
      // Measured where the mark is drawn: a rail that scrolled has moved it up.
      setShown({
        mark,
        top:
          button === null ? 0 : button.offsetTop - (rail?.scrollTop ?? 0) + button.offsetHeight / 2,
      });
    };
    if (immediately || shown !== undefined) place();
    else timerRef.current = setTimeout(place, PREVIEW_DELAY_MS);
  }

  function hide(): void {
    clearTimeout(timerRef.current);
    setShown(undefined);
  }

  function onKeyDown(event: ReactKeyboardEvent<HTMLOListElement>): void {
    // Steps from the mark that has focus, not the tab stop it may have left.
    const focused =
      event.target instanceof HTMLElement
        ? Number(event.target.dataset["outlineMark"])
        : Number.NaN;
    const from = Number.isInteger(focused) ? focused : tabStop;
    const target =
      event.key === "ArrowUp"
        ? from - 1
        : event.key === "ArrowDown"
          ? from + 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? props.count - 1
              : undefined;
    if (target === undefined) return;
    event.preventDefault();
    const next = Math.max(0, Math.min(props.count - 1, target));
    setFocusMark(next);
    // The rail scrolls to the mark itself; a focus that scrolled could move
    // the transcript the rail stands in.
    markButton(next)?.focus({ preventScroll: true });
    revealMark(next);
    show(next, true);
  }

  function onBlur(event: ReactFocusEvent<HTMLOListElement>): void {
    hide();
    const next = event.relatedTarget;
    if (!(next instanceof Node) || railRef.current?.contains(next) !== true)
      setFocusMark(undefined);
  }

  // A rail with more turns than it shows scrolls under the wheel; that is not
  // the reader scrolling the transcript up, which stops it following.
  function onWheel(event: ReactWheelEvent<HTMLOListElement>): void {
    const rail = event.currentTarget;
    if (rail.scrollHeight > rail.clientHeight) event.stopPropagation();
  }

  const preview = shown === undefined ? undefined : props.preview(shown.mark);
  const prompt = preview === undefined ? "" : outlineExcerpt(preview.prompt, PROMPT_CHARS);
  const from =
    preview?.sender === undefined
      ? undefined
      : messageSenderFrom(preview.sender, senderTitle(preview.sender));
  const reply = preview?.reply === undefined ? "" : outlineExcerpt(preview.reply, REPLY_CHARS);

  return (
    <nav aria-label="Turns in this thread" className="transcript-outline">
      <ol
        className="transcript-outline__marks"
        onBlur={onBlur}
        onKeyDown={onKeyDown}
        // Left as a whole: crossing from one mark to the next keeps the card.
        onPointerLeave={hide}
        onWheel={onWheel}
        ref={railRef}
      >
        {Array.from({ length: props.count }, (_, mark) => (
          <li className="transcript-outline__item" key={mark}>
            <OctantButton
              aria-current={mark === props.current ? "location" : undefined}
              {...(shown?.mark === mark ? { "aria-describedby": cardId } : {})}
              aria-label={`Turn ${String(mark + 1)} of ${String(props.count)}`}
              className="transcript-outline__mark"
              data-outline-mark={mark}
              onClick={() => props.onJump(mark)}
              onFocus={(event) => {
                setFocusMark(mark);
                // A click focuses the mark too; only a key that moved focus
                // here opens the preview, as a tooltip does.
                if (event.currentTarget.matches(":focus-visible")) show(mark, true);
              }}
              onPointerEnter={() => show(mark, false)}
              tabIndex={mark === tabStop ? 0 : -1}
              type="button"
              variant="bare"
            />
          </li>
        ))}
      </ol>
      {shown === undefined ? null : (
        // Describes the mark that has it; the mark carries the accessible name,
        // so the card itself is not read again as page content. The turn's
        // number heads the card for the eye and is the mark's name already.
        <div
          aria-hidden="true"
          className="octant-preview-card transcript-outline__card"
          style={{ top: shown.top }}
        >
          <p className="oct-activity-line">
            Turn {String(shown.mark + 1)} of {String(props.count)}
          </p>
          <div id={cardId}>
            {from === undefined ? null : <p className="oct-activity-line">{from}</p>}
            {from !== undefined && prompt === "" ? null : (
              <p className="transcript-outline__prompt">
                {prompt === "" ? "Your message" : prompt}
              </p>
            )}
            {reply === "" ? null : <p className="transcript-outline__reply">{reply}</p>}
          </div>
        </div>
      )}
    </nav>
  );
}

/**
 * Plain text for a preview: a reply's Markdown reads as words, not syntax.
 * Code blocks and images are dropped, a link keeps its text, and marks of
 * emphasis go. Underscores stay, since in a reply they are mostly names
 * (`user_id`), not emphasis.
 */
export function outlineExcerpt(text: string, limit: number): string {
  // A streamed reply can run long; only its start can reach the card.
  const plain = text
    .slice(0, limit * 8)
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^[ \t]{0,3}(#{1,6}|>|[-*+]|\d+[.)])[ \t]+/gm, "")
    .replace(/(\*+|`+|~~)/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return plain.length <= limit ? plain : `${plain.slice(0, limit - 1).trimEnd()}…`;
}
