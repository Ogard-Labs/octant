import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { markHolds } from "../holds";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  StateNeedsYou,
} from "../icons";
import { cn } from "../shadcn/utils";
import { OctantButton, OctantIconButton } from "./OctantButton";
import "../../styles/ask-cards.css";

export { AskAnswer } from "./AskAnswer";

/**
 * What a card asks for. The word is spoken before the question. The eye reads
 * the question itself, after the one mark of everything that waits for the
 * person.
 */
export type AskKind = "permission" | "question" | "input" | "sign-in" | "proposal";

const ASK_KIND: Readonly<Record<AskKind, string>> = {
  permission: "Permission",
  question: "Question",
  input: "Input",
  "sign-in": "Sign-in",
  proposal: "Proposal",
};

/** What leads every request, on its card and on the line that stands in its place. */
export function AskMark() {
  return <StateNeedsYou aria-hidden="true" className="ask-card__glyph" size={16} />;
}

export interface OctantApprovalCardProps {
  /** The card's accessible name; the head shows the question, not this. */
  readonly label: string;
  /** The question, in the strong ink: what the person is asked to decide. */
  readonly summary: ReactNode;
  /**
   * What the card asks, for the line that stands in its place, on a step whose
   * heading says what the person is doing instead of asking the question.
   */
  readonly asked?: string;
  /**
   * Why it is asked, on its own line under the question in the quiet ink.
   */
  readonly detail?: ReactNode;
  /** What the card asks for; a permission when absent. */
  readonly kind?: AskKind;
  /**
   * What a person should read before answering (the call in a well, a plan,
   * fields), placed under the question and ahead of the answers in both
   * layout and reading order.
   */
  readonly context?: ReactNode;
  /**
   * Where the ask applies, on its own line over the answers: a working folder
   * the request itself carries, or a sign-in's privacy line. Never a place the
   * request does not name.
   */
  readonly where?: ReactNode;
  /**
   * Absent on a card this window may read but not answer. Given in the order
   * a dialog reads: the way out first, at the question's edge, and the answer
   * that proceeds last, at the trailing one. Each is an `AskAnswer`.
   */
  readonly actions?: ReactNode;
  readonly error?: string | undefined;
  /** More of what is asked about, read after the context and before the foot. */
  readonly children?: ReactNode;
  readonly className?: string;
}

/**
 * The one card every ask is drawn on: a head that asks the question (and says
 * "1 of N" when several wait), what it is about, and a foot with the answers.
 * Everything under the question stands at its edge. A new request never takes
 * focus away from the composer.
 */
export function OctantApprovalCard(props: OctantApprovalCardProps) {
  const root = useRef<HTMLElement>(null);
  const place = useAskPlace(root);
  const hasFoot = props.where !== undefined || props.actions !== undefined;
  return (
    <section
      aria-label={props.label}
      className={cn("ask-card approval-card", props.className)}
      data-ask-kind={props.kind ?? "permission"}
      data-asked={props.asked}
      hidden={place?.hidden}
      ref={root}
      role="group"
    >
      <AskCardHead
        kind={props.kind ?? "permission"}
        place={place}
        question={props.summary}
        reason={props.detail}
      />
      <div className="ask-card__body">
        {props.context}
        {props.children}
      </div>
      {hasFoot ? (
        <div className="ask-card__foot">
          {props.where === undefined ? null : <div className="ask-card__where">{props.where}</div>}
          {props.actions === undefined ? null : (
            <div className="ask-card__answers">{props.actions}</div>
          )}
        </div>
      ) : null}
      {props.error === undefined ? null : <AskCardError>{props.error}</AskCardError>}
    </section>
  );
}

/**
 * The card's head: the mark, the question in the strong ink with why it is
 * asked under it, and at the trailing edge this card's place in the stack when
 * more than one waits and the way to fold the stack to one line. A
 * card whose root is its own form or section (a question set) draws the same
 * head through this part, with the place `useAskPlace` reads for its root.
 */
export function AskCardHead(props: {
  readonly kind: AskKind;
  readonly place: AskPlace;
  readonly question: ReactNode;
  readonly questionId?: string;
  /** Why it is asked, or where a set of questions stands, in the quiet ink. */
  readonly reason?: ReactNode;
  /** Who asks, on its own line: a child's task, connection, model and folder. */
  readonly meta?: ReactNode;
  /** A control of the question's own, before the card's place in the stack. */
  readonly aside?: ReactNode;
}) {
  const place = props.place;
  const head = useRef<HTMLDivElement>(null);
  // Only an explicit step moves focus. Landing on an answer could let a
  // repeated Enter grant the next request.
  useLayoutEffect(() => {
    if (place?.focus) head.current?.focus();
  }, [place?.focus]);
  return (
    <div className="ask-card__head" ref={head} tabIndex={-1}>
      <AskMark />
      <div className="ask-card__question">
        <span className="ask-card__kind visually-hidden">{ASK_KIND[props.kind]}</span>
        <span className="ask-card__title" id={props.questionId}>
          {props.question}
        </span>
        {props.reason === undefined ? null : (
          <span className="ask-card__reason">{props.reason}</span>
        )}
        {props.meta === undefined ? null : <span className="ask-card__meta">{props.meta}</span>}
      </div>
      {props.aside}
      {place === undefined ? null : (
        <span className="ask-card__place">
          {place.total < 2 ? null : (
            // Spoken as a count of what waits, in the words the phone's stack
            // uses: a question set says "Question 1 of 2" for its own progress.
            <>
              <OctantIconButton
                disabled={place.index === 1}
                label="Previous request"
                onClick={() => place.show(place.index - 1)}
                size="icon-sm"
                type="button"
              >
                <ChevronLeft aria-hidden="true" size={16} />
              </OctantIconButton>
              <span aria-hidden="true">{`${place.index} of ${place.total}`}</span>
              <span className="visually-hidden">{`${place.index} of ${place.total} waiting on you`}</span>
              <OctantIconButton
                disabled={place.index === place.total}
                label="Next request"
                onClick={() => place.show(place.index + 1)}
                size="icon-sm"
                type="button"
              >
                <ChevronRight aria-hidden="true" size={16} />
              </OctantIconButton>
            </>
          )}
          <OctantIconButton
            className="ask-card__fold"
            label="Fold this request"
            onClick={place.fold}
            size="icon-sm"
            type="button"
          >
            <ChevronDown aria-hidden="true" size={16} />
          </OctantIconButton>
        </span>
      )}
    </div>
  );
}

/**
 * Why an answer did not go, under the foot in the danger ink and read out as
 * it appears. A card whose root is its own form or section draws it through
 * this part, as it draws the head.
 */
export function AskCardError(props: {
  readonly children: ReactNode;
  /** For a card whose fields name the error line as their description. */
  readonly id?: string;
}) {
  return (
    <p className="ask-card__error" id={props.id} role="alert">
      {props.children}
    </p>
  );
}

/** The quiet Copy control of a well: it gives the whole text, whatever the well shows of it. */
export function AskCopy(props: { readonly label: string; readonly text: string }) {
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(
    () => () => {
      if (resetTimer.current !== undefined) clearTimeout(resetTimer.current);
    },
    [],
  );
  async function copyFullText(): Promise<void> {
    try {
      await navigator.clipboard.writeText(props.text);
      setCopied(true);
      if (resetTimer.current !== undefined) clearTimeout(resetTimer.current);
      resetTimer.current = setTimeout(() => setCopied(false), 1_500);
    } catch {
      setCopied(false);
    }
  }
  return (
    <OctantIconButton
      label={copied ? "Copied" : `Copy ${props.label.toLowerCase()}`}
      className="approval-row__well-copy"
      onClick={() => void copyFullText()}
      size="icon-sm"
      type="button"
    >
      {copied ? <Check aria-hidden="true" size={16} /> : <Copy aria-hidden="true" size={16} />}
    </OctantIconButton>
  );
}

/**
 * What an ask is about, word for word, in the card's quiet well: the call an
 * approval gates, the script a page would run, the entry a proposal would
 * write. A long one shows its first three lines and offers the rest, so the
 * answers stay in reach; what the person says yes to is always one press from
 * being read whole. Command and script wells set `copyable` to offer a quiet
 * Copy control that copies the full text even while clamped.
 */
export function AskWell(props: {
  readonly label: string;
  readonly text: string;
  readonly copyable?: boolean | undefined;
}) {
  const code = useRef<HTMLElement>(null);
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const element = code.current;
    if (element === null || open) return;
    // Folded away with its card a well has no size, which says nothing about its
    // text. Show all stays, or the card would take less room than once it is drawn.
    const measure = () => {
      if (element.scrollHeight > 0) setCut(element.scrollHeight > element.clientHeight + 1);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [props.text, open]);
  return (
    // A group carries the name: a name on the code element itself is not one
    // assistive technology has to read.
    <div
      aria-label={props.label}
      className="approval-row__well"
      data-open={open ? "true" : "false"}
      role="group"
    >
      <code ref={code}>{props.text}</code>
      {props.copyable === true ? (
        <AskCopy label={props.label.toLowerCase()} text={props.text} />
      ) : null}
      {cut || open ? (
        <OctantButton
          aria-expanded={open}
          className="approval-row__well-toggle"
          onClick={() => setOpen(!open)}
          size="xs"
          type="button"
          variant="ghost"
        >
          {open ? "Show less" : "Show all"}
        </OctantButton>
      ) : null}
    </div>
  );
}

/**
 * The stack's knowledge of the cards in it, in the order they stand on the
 * page, so each card can say "2 of 3" whichever component drew it. Cards
 * register their root as they mount; the order is read from the page, not
 * from the order they mounted in.
 */
interface AskStackStore {
  readonly register: (element: HTMLElement) => () => void;
  readonly subscribe: (listener: () => void) => () => void;
  readonly place: (element: HTMLElement) => AskPlace;
  readonly reorder: () => void;
  /** Whether anything asks, shown or folded. */
  readonly asks: () => boolean;
  /** The request standing on the folded line; undefined while the cards show. */
  readonly folded: () => FoldedAsk | undefined;
  /** Shows the cards again. The person's own press moves focus to the card. */
  readonly open: (focus: boolean) => void;
  /** Where the person last pressed or put the focus on the page. */
  readonly attend: (target: Node | null) => void;
  /** The last request settled with the person in its card, so its place holds the focus. */
  readonly holdsFocus: () => boolean;
  readonly releaseFocus: () => void;
}

interface FoldedAsk {
  readonly card: HTMLElement;
  readonly index: number;
  readonly total: number;
}

const AskStackContext = createContext<AskStackStore | undefined>(undefined);

function createAskStackStore(): AskStackStore {
  const elements = new Set<HTMLElement>();
  const listeners = new Set<() => void>();
  let places = new Map<HTMLElement, AskPlace>();
  let ordered: ReadonlyArray<HTMLElement> = [];
  let selected: HTMLElement | undefined;
  // Folded, every card is hidden and stays mounted, so an answer half written
  // in one is there when it opens. Only the person folds the stack.
  let folded: FoldedAsk | undefined;
  let isFolded = false;
  let attended: HTMLElement | undefined;
  let held = false;
  const show = (index: number) => {
    const element = ordered[index - 1];
    if (element !== undefined && element !== selected) publish(element, true);
  };
  const fold = () => {
    isFolded = true;
    publish(selected);
  };
  function publish(active: HTMLElement | undefined, focus = false) {
    selected = active;
    // The last request settled: the next one to come is a card.
    if (active === undefined) isFolded = false;
    folded =
      isFolded && active !== undefined
        ? { card: active, index: ordered.indexOf(active) + 1, total: ordered.length }
        : undefined;
    places = new Map(
      ordered.map((element, index) => [
        element,
        {
          index: index + 1,
          total: ordered.length,
          hidden: isFolded || element !== active,
          focus: focus && element === active,
          show,
          fold,
        },
      ]),
    );
    for (const listener of listeners) listener();
  }
  const reorder = () => {
    const next = Array.from(elements).sort((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );
    if (next.length === ordered.length && next.every((item, i) => item === ordered[i])) return;
    // A late arrival must not replace the request being read. When that
    // request settles, show its successor or the previous one at the end.
    const index = selected === undefined ? 0 : ordered.indexOf(selected);
    ordered = next;
    publish(
      selected !== undefined && elements.has(selected)
        ? selected
        : next[Math.min(index, next.length - 1)],
    );
  };
  return {
    register(element) {
      elements.add(element);
      held = false;
      reorder();
      return () => {
        // Read before the card is gone. A card that sends holds its buttons,
        // and a held button has already given the focus to the page.
        const active = document.activeElement;
        const leftHere =
          attended === element &&
          (active === null || active === document.body || element.contains(active));
        elements.delete(element);
        if (!leftHere) return reorder();
        attended = undefined;
        held = elements.size === 0;
        reorder();
        if (selected !== undefined) publish(selected, true);
      };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    place: (element) => places.get(element),
    asks: () => ordered.length > 0,
    reorder,
    folded: () => folded,
    open(focus) {
      if (!isFolded) return;
      isFolded = false;
      publish(selected, focus);
    },
    attend(target) {
      attended = [...elements].find((element) => element.contains(target));
    },
    holdsFocus: () => held,
    releaseFocus() {
      if (!held) return;
      held = false;
      for (const listener of listeners) listener();
    },
  };
}

const NO_STACK = () => () => undefined;

/** A card's place in its stack, "2 of 3"; undefined outside a stack. */
export type AskPlace =
  | {
      readonly index: number;
      readonly total: number;
      readonly hidden: boolean;
      readonly focus: boolean;
      readonly show: (index: number) => void;
      /** Folds the stack to one line, with this request on it. */
      readonly fold: () => void;
    }
  | undefined;

/**
 * Registers a card's root with the stack it stands in and reads its place.
 * Called by the component that renders the root, never by a part inside it:
 * a part's layout effect runs before its parent element's ref is attached.
 */
export function useAskPlace(root: RefObject<HTMLElement | null>): AskPlace {
  const stack = useContext(AskStackContext);
  useLayoutEffect(() => {
    const element = root.current;
    if (stack === undefined || element === null) return;
    return stack.register(element);
  }, [stack, root]);
  return useSyncExternalStore(
    stack?.subscribe ?? NO_STACK,
    () => (root.current === null ? undefined : stack?.place(root.current)),
    () => undefined,
  );
}

/**
 * The stack every card that asks stands in, above the composer: one place,
 * whichever component drew the card, so the cards keep one order and each can
 * say where it stands. It draws nothing while nothing asks.
 */
export function AskStack(props: {
  readonly children: ReactNode;
  /** What stands behind the cards while something asks. */
  readonly behind?: ReactNode;
  readonly className?: string;
  readonly label?: string;
  /**
   * Which thread the stack stands in, and each time it is opened. A folded
   * stack opens again when this changes: folding is for reading what is behind
   * the card now, not for putting a request out of sight.
   */
  readonly opening?: string | undefined;
}) {
  const store = useRef<AskStackStore | null>(null);
  store.current ??= createAskStackStore();
  const root = useRef<HTMLDivElement>(null);
  const current = store.current;
  const asks = useSyncExternalStore(current.subscribe, current.asks, NOTHING_ASKS);
  const folded = useSyncExternalStore(current.subscribe, current.folded, NOT_FOLDED);
  const holdsFocus = useSyncExternalStore(current.subscribe, current.holdsFocus, NOTHING_ASKS);
  useLayoutEffect(() => current.open(false), [current, props.opening]);
  useEffect(() => {
    const attend = (event: Event) =>
      current.attend(event.target instanceof Node ? event.target : null);
    document.addEventListener("focusin", attend);
    document.addEventListener("pointerdown", attend);
    return () => {
      document.removeEventListener("focusin", attend);
      document.removeEventListener("pointerdown", attend);
    };
  }, [current]);
  useLayoutEffect(() => markHolds(root.current), []);
  useLayoutEffect(() => {
    const element = root.current;
    if (element === null || typeof MutationObserver === "undefined") return;
    // A card drawn by one component can move past one drawn by another
    // without either remounting; the page's order is re-read when it does.
    const observer = new MutationObserver(() => current.reorder());
    observer.observe(element, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, [current]);
  return (
    <AskStackContext.Provider value={current}>
      {holdsFocus ? <SettledPlace onLeave={current.releaseFocus} /> : null}
      {/* A group, not a region: a split view shows a stack per pane, and
          landmarks that share one name cannot be told apart. A name on a div
          with no role is one assistive technology does not have to read. */}
      <div
        aria-label={props.label ?? "Waiting on you"}
        className={cn("ask-stack", props.className)}
        ref={root}
        role="group"
        {...(asks ? { "data-asks": "true" } : {})}
        {...(folded === undefined ? {} : { "data-folded": "true" })}
      >
        {asks ? props.behind : null}
        {props.children}
        {folded === undefined ? null : (
          <FoldedRequest ask={folded} onOpen={() => current.open(true)} />
        )}
      </div>
    </AskStackContext.Provider>
  );
}

const NOTHING_ASKS = () => false;
const NOT_FOLDED = () => undefined;

/**
 * Stands where the last card stood while the focus that was in it has nowhere
 * else to be. Tab goes on from here to the message box. It is no control, so
 * the key that answered, held down or pressed twice, does nothing more.
 */
function SettledPlace(props: { readonly onLeave: () => void }) {
  const place = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => place.current?.focus({ preventScroll: true }), []);
  // Going to another window blurs it too, and the focus is still here after.
  const leave = () => {
    if (document.activeElement !== place.current) props.onLeave();
  };
  return (
    <span className="visually-hidden" data-ask-settled="" onBlur={leave} ref={place} tabIndex={-1}>
      Nothing more is waiting on you here
    </span>
  );
}

/**
 * The request the person folded away, as one line in the card's place: the
 * mark, the question cut at its end, and that it still waits. It has no
 * answers and cannot be dismissed; the whole line opens the card. A request
 * that comes or settles meanwhile changes the count, which is said aloud.
 */
function FoldedRequest(props: { readonly ask: FoldedAsk; readonly onOpen: () => void }) {
  const { card, index, total } = props.ask;
  const line = useRef<HTMLButtonElement>(null);
  // The press that folded the card was on a control the fold hides.
  useLayoutEffect(() => line.current?.focus(), []);
  const { question, spoken } = askOf(card);
  const count = total < 2 ? undefined : `${String(index)} of ${String(total)}`;
  return (
    <>
      <OctantButton
        aria-expanded={false}
        aria-label={`${spoken} Waiting for you${count === undefined ? "" : `, ${count}`}`}
        className="thread-pill ask-fold"
        onClick={props.onOpen}
        ref={line}
        title={question}
        type="button"
        variant="bare"
      >
        <AskMark />
        <span className="thread-pill__words">{question}</span>
        {/* The question has the room first: these words leave the line whole
            where both do not fit, and the button's name goes on saying them. */}
        <span className="ask-fold__waiting">
          <span>Waiting for you</span>
        </span>
        {count === undefined ? null : <span className="ask-fold__count">{count}</span>}
        <ChevronUp aria-hidden="true" size={16} />
      </OctantButton>
      <span className="visually-hidden" role="status">
        {total === 1 ? "1 request waiting for you" : `${String(total)} requests waiting for you`}
      </span>
    </>
  );
}

/** What a card asks, for a line that stands in its place. */
export interface AskSummary {
  readonly question: string;
  /** The kind's word and the question, as the card's head is read aloud. */
  readonly spoken: string;
}

export function askOf(card: HTMLElement): AskSummary {
  const question =
    card.dataset["asked"] ?? card.querySelector(".ask-card__title")?.textContent?.trim() ?? "";
  const asked = /[.?!]$/.test(question) ? question : `${question}.`;
  return { question, spoken: `${ASK_KIND[askKindOf(card)]}. ${asked}` };
}

/** The kind a card's root names; a permission, as on the card, when it names none. */
function askKindOf(card: HTMLElement): AskKind {
  const kind = card.dataset["askKind"];
  return kind !== undefined && isAskKind(kind) ? kind : "permission";
}

function isAskKind(kind: string): kind is AskKind {
  return Object.hasOwn(ASK_KIND, kind);
}
