import { useEffectEvent, useLayoutEffect, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { askOf, type AskSummary } from "../ui/base/OctantApprovalCard";
import { OctantButton, type OctantButtonProps } from "../ui/base/OctantButton";
import { scrollFadeRef } from "../ui/scrollFade";
import type { ZenRequestRoom } from "./zenGeometry";

/** Lower than this, what is left of the conversation is one cut line, and is left out. */
const LEAST_CONVERSATION = 56;
/** What a request's long part (its options, a plan) shows before the rest of it scrolls. */
const LEAST_LONG_PART = 110;
/** The room round a request that has its card to itself, beyond the 4px it always has. */
const AIR = 16;

/** The request a thread on the desk waits with, read from the card the thread draws for it. */
interface WaitingRequest extends AskSummary {
  readonly card: HTMLElement;
  /** The person has pressed or typed in the card. */
  readonly used: boolean;
  /** The caret's place on the desk is in the thread's composer. */
  readonly atComposer: boolean;
  /** A message is being written there, and the request must not take it away. */
  readonly writing: boolean;
}

/**
 * Draws a thread in a card on the desk for the request it waits with, and says
 * what room the request takes, so the desk can give the card more.
 *
 * A pane gives a request most of its height; a card on the desk may be lower
 * than the request itself. So what is asked has the card's room first: the
 * conversation gives its own up, then the composer, and where the request would
 * still be cut, one line in its place says what is asked and opens the thread.
 * Nobody answers what they cannot read.
 *
 * The thread's own view is not told. It draws its stack as it does in a pane,
 * `data-shows` on the surface round it names what the card has room for
 * (zen-surface.css), and the line this returns is given a place in that stack.
 */
export function useZenRequest(
  surface: HTMLElement | null,
  props: {
    readonly onOpenThread?: (() => void) | undefined;
    readonly onRoom?: ((room: ZenRequestRoom | undefined) => void) | undefined;
  },
): ReactNode {
  const [waiting, setWaiting] = useState<WaitingRequest>();
  const { onOpenThread } = props;
  const canOpen = onOpenThread !== undefined;
  const tell = useEffectEvent((room: ZenRequestRoom | undefined) => props.onRoom?.(room));

  useLayoutEffect(() => {
    if (surface === null) return;
    const stop = watchRequest(surface, setWaiting);
    return () => {
      stop();
      // A card that is folded or paused draws no thread, and so no request.
      setWaiting(undefined);
    };
  }, [surface]);

  useLayoutEffect(() => {
    const asks = surface !== null && waiting !== undefined;
    if (surface !== null && !asks) delete surface.dataset["shows"];
    tell(asks ? arrange(surface, waiting, canOpen) : undefined);
    if (surface !== null) keepCaret(surface, waiting?.atComposer === true);
  }, [canOpen, surface, waiting]);
  useLayoutEffect(() => () => tell(undefined), []);

  if (waiting === undefined || onOpenThread === undefined) return null;
  const { icon: Icon, kind, question, spoken } = waiting;
  return (
    <ZenRequestLine
      mark={<Icon aria-hidden="true" className="ask-card__glyph" data-kind={kind} size={16} />}
      onOpenThread={onOpenThread}
      spoken={spoken}
      title={question}
      words={question}
    />
  );
}

/** The one line that stands where a card does not draw its request. A press opens the thread. */
export function ZenRequestLine({
  mark,
  onOpenThread,
  spoken,
  words,
  ...button
}: Pick<OctantButtonProps, "onMouseDown" | "tabIndex" | "title"> & {
  readonly mark: ReactNode;
  readonly onOpenThread: () => void;
  readonly spoken: string;
  readonly words: string;
}) {
  return (
    <OctantButton
      aria-label={`${spoken} Open thread`}
      className="thread-pill ask-fold zen-request"
      onClick={onOpenThread}
      type="button"
      variant="bare"
      {...button}
    >
      {mark}
      <span className="thread-pill__words">{words}</span>
      <span className="zen-request__open">Open thread</span>
    </OctantButton>
  );
}

/** A dictation under way, and a control of the composer whose menu is open. */
const IN_USE = ".dictation-pill, [aria-haspopup][aria-expanded='true']";

/**
 * A message is being written while the caret's place is the composer and the
 * composer holds what a person put there: words or a pill in its field, or a
 * file or a selection above it. An empty field holds no request back. Wherever
 * the caret is, a microphone that records is never out of sight, and a menu
 * stands on the control that opened it.
 */
function isBeingWritten(composer: Element | null, atComposer: boolean): boolean {
  if (composer === null) return false;
  if (composer.querySelector(IN_USE) !== null) return true;
  if (!atComposer) return false;
  const words = composer.querySelector(".composer-input")?.textContent?.trim() ?? "";
  return words !== "" || composer.querySelector(".chip") !== null;
}

/**
 * Keeps the caret of an empty field that gives way to a request. It waits on the
 * thread's own surface, where a key answers nothing, sends nothing and moves
 * nothing, and is in the field again once the composer is back: in a pane, too,
 * what a person types next is written there. The surface has its `tabindex` only
 * while the caret is owed to the field. The command palette or a dialog over the
 * desk keeps the caret it has.
 */
function keepCaret(surface: HTMLElement, atComposer: boolean): void {
  const composer = surface.querySelector(".thread-composer");
  const caret = document.activeElement;
  if (surface.dataset["shows"]?.includes("composer") === false) {
    if (!atComposer) return;
    surface.tabIndex = -1;
    if (composer?.contains(caret) === true) surface.focus({ preventScroll: true });
  } else if (surface.hasAttribute("tabindex")) {
    surface.removeAttribute("tabindex");
    // On nothing once the answer that was pressed is gone, and on the request's
    // own line once it is folded.
    const free = caret === null || caret === document.body || caret === surface;
    if (free || caret.matches("[data-folded] .ask-fold"))
      composer?.querySelector<HTMLElement>(".composer-input")?.focus({ preventScroll: true });
  }
}

/** The card that asks; none while the person has folded the stack to its own line. */
function waitingCard(surface: HTMLElement): HTMLElement | undefined {
  const shown = ".ask-stack:not([data-folded]) .ask-card:not([hidden])";
  return surface.querySelector<HTMLElement>(shown) ?? undefined;
}

/**
 * Reports the request each time it comes, changes or settles, and each time the
 * room for it does. It is drawn anew before the page is painted, so a cut card
 * is never seen.
 */
function watchRequest(
  surface: HTMLElement,
  report: (request: WaitingRequest | undefined) => void,
): () => void {
  const desk = surface.closest(".zen-surface") ?? document.body;
  const inComposer = (at: Element | null) =>
    surface.querySelector(".thread-composer")?.contains(at) === true;
  const used = new WeakSet<HTMLElement>();
  let card: HTMLElement | undefined;
  let stack: Element | null = null;
  let composer: Element | null = null;
  let written = false;
  /**
   * The composer is the last place on the desk that had the caret. A dialog over
   * the desk has it on loan, and a control drops it, as the plus does while a
   * chosen file is read and a file does as it is taken out. The message is left
   * by neither.
   */
  let atComposer = inComposer(document.activeElement);
  let stopFade: (() => void) | undefined;

  const read = () => {
    const next = waitingCard(surface);
    if (card === undefined && next === undefined) return;
    if (next !== card) {
      stopFade?.();
      stopFade = next === undefined ? undefined : fadeWhereCut(next);
    }
    card = next;
    const foot = card === undefined ? null : surface.querySelector(".thread-composer");
    written = isBeingWritten(foot, atComposer);
    report(
      card === undefined
        ? undefined
        : { ...askOf(card), atComposer, card, used: used.has(card), writing: written },
    );
    // A composer that grows with what is written in it takes room from the request.
    if (foot === composer) return;
    if (composer !== null) sizes?.unobserve(composer);
    composer = foot;
    if (composer !== null) sizes?.observe(composer);
  };
  const sizes =
    typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(() => flushSync(read));
  const inside = new MutationObserver(() => {
    // Opening the whole command or writing a reason makes a card higher, and
    // must not turn it into the line under the person's hands.
    if (card !== undefined && used.has(card) && waitingCard(surface) === card) return;
    flushSync(read);
  });
  const findStack = () => {
    const next = surface.querySelector(".ask-stack");
    if (next === stack) return;
    inside.disconnect();
    stack = next;
    if (stack !== null) {
      inside.observe(stack, {
        attributeFilter: ["data-folded", "hidden"],
        characterData: true,
        childList: true,
        subtree: true,
      });
    }
    read();
  };
  /**
   * The composer the request made room for is left: the message was sent or
   * taken out, the dictation ended, or the caret is elsewhere on the desk. Not
   * by a press on the request's line, which opens the thread, so the line stands
   * still for it, nor for a menu or a dialog over the desk, which gives the
   * caret back.
   */
  const isLeft = (caret: EventTarget | null) => {
    if (!written || isBeingWritten(composer, atComposer)) return false;
    if (!(caret instanceof Node) || caret === document.body) return true;
    return composer?.contains(caret) === true || (desk.contains(caret) && !surface.contains(caret));
  };
  // The thread's view is read after the card is drawn, and its stack comes with it.
  const around = new MutationObserver(() => {
    if (stack?.isConnected !== true) flushSync(findStack);
    else if (isLeft(document.activeElement)) flushSync(read);
  });
  const use = (event: Event) => {
    const target = event.target instanceof Element ? event.target.closest(".ask-card") : null;
    if (target instanceof HTMLElement) used.add(target);
  };
  const toCaret = (caret: EventTarget | null) => {
    if (caret instanceof Element && desk.contains(caret)) {
      atComposer = inComposer(caret);
      // Whoever has gone elsewhere on the desk is not called back to the field.
      if (!surface.contains(caret)) surface.removeAttribute("tabindex");
    }
    if (isLeft(caret)) read();
  };
  const toPlace = ({ target }: FocusEvent) => toCaret(target);
  // A frame takes the caret without a word to the page it stands in.
  const toFrame = () => toCaret(document.activeElement);

  findStack();
  around.observe(surface, { attributeFilter: ["aria-expanded"], childList: true, subtree: true });
  sizes?.observe(surface);
  for (const type of ["pointerdown", "keydown"]) surface.addEventListener(type, use, true);
  document.addEventListener("focusin", toPlace);
  window.addEventListener("blur", toFrame);
  return () => {
    stopFade?.();
    around.disconnect();
    inside.disconnect();
    sizes?.disconnect();
    for (const type of ["pointerdown", "keydown"]) surface.removeEventListener(type, use, true);
    document.removeEventListener("focusin", toPlace);
    window.removeEventListener("blur", toFrame);
  };
}

/**
 * Lets the options or the plan a low tile cuts fade there, as every list that
 * scrolls does: an answer below the edge must not read as one that is not
 * offered. A set of questions has that fade in every pane.
 */
function fadeWhereCut(card: HTMLElement): (() => void) | undefined {
  const body = card.querySelector<HTMLElement>(".ask-card__body");
  if (body === null || card.querySelector(".questionnaire__body") !== null) return undefined;
  body.classList.add("scroll-fade");
  const stop = scrollFadeRef(body);
  return () => {
    stop?.();
    body.classList.remove("scroll-fade");
  };
}

/**
 * Names what the card has room for, trying the most first, and returns what the
 * request takes with nothing but itself in the card.
 *
 * Each try is measured at its own height, as if the card were as high as it
 * likes (`data-measured`). The page is not painted in between.
 */
function arrange(
  surface: HTMLElement,
  { card, used, writing }: WaitingRequest,
  canOpen: boolean,
): ZenRequestRoom | undefined {
  const room = surface.clientHeight;
  if (room === 0) {
    delete surface.dataset["shows"];
    return undefined;
  }
  const parts = [...card.querySelectorAll<HTMLElement>(LONG_PART)];
  const scrolled = [card.closest(".ask-stack"), card, ...parts].map(
    (part) => [part, part?.scrollTop ?? 0] as const,
  );
  for (const part of parts) part.style.maxHeight = "";
  const heightOf = (shows: string) => {
    surface.dataset["shows"] = shows;
    return surface.offsetHeight;
  };

  surface.dataset["measured"] = "";
  const whole = heightOf("card");
  const scrolls = mayScroll(card, parts, used);
  const least = whole - scrolls;
  let shows = "card composer";
  if (heightOf(shows) - (writing ? scrolls : 0) > room) {
    if (!writing && (least <= room || !canOpen)) shows = "card";
    else if (canOpen)
      shows = writing || heightOf("line composer") <= room ? "line composer" : "line";
  }
  const beside = `${shows} conversation`;
  surface.dataset["shows"] = room - heightOf(beside) < LEAST_CONVERSATION ? shows : beside;
  delete surface.dataset["measured"];
  for (const [part, top] of scrolled) if (part !== null) part.scrollTop = top;
  if (!used) parts.forEach(cutThroughWords);
  return { least, whole: whole + AIR };
}

/**
 * Ends a part that scrolls in the middle of a line. Cut in the room between two
 * answers, it read as all there are, and in increased contrast nothing fades.
 * Whoever has scrolled it knows.
 */
function cutThroughWords(part: HTMLElement): void {
  if (part.scrollTop > 0 || part.scrollHeight - part.clientHeight <= 1) return;
  const edge = part.getBoundingClientRect().bottom;
  const words = document.createTreeWalker(part, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let end = Number.NEGATIVE_INFINITY;
  while (words.nextNode() !== null) {
    range.selectNodeContents(words.currentNode);
    for (const { height, top } of range.getClientRects()) {
      const middle = top + height / 2;
      if (middle <= edge) end = Math.max(end, middle);
    }
  }
  if (Number.isFinite(end)) part.style.maxHeight = `${String(part.offsetHeight - (edge - end))}px`;
}

/** What a request is about, or the answers offered: the part of a card that scrolls. */
const LONG_PART = ".ask-card__body, .questionnaire__body";
/** What a person types an answer in. Options are pressed, and may scroll. */
const FIELD =
  ".ask-card__body :is(textarea, select, [role='combobox'], input:not([type='radio'], [type='checkbox'], [type='hidden']))";

/**
 * How much of a request may be out of view and scroll. A card answered in a
 * field shows all it has until the person has used it: a field below the edge
 * would be a request with no way to answer it.
 */
function mayScroll(card: HTMLElement, parts: ReadonlyArray<HTMLElement>, used: boolean): number {
  const long = parts.reduce((most, part) => Math.max(most, part.offsetHeight), 0);
  const options = card.querySelector(".questionnaire__body") !== null;
  const answeredInside = !options && !used && card.querySelector(FIELD) !== null;
  return answeredInside ? 0 : Math.max(0, long - LEAST_LONG_PART);
}
