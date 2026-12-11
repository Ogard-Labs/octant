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
import {
  CircleHelp,
  KeyRound,
  MessageSquare,
  Shield,
  Sparkles,
  type IconComponent,
} from "../icons";
import { cn } from "../shadcn/utils";
import { OctantButton } from "./OctantButton";
import "../../styles/ask-cards.css";

export { AskAnswer } from "./AskAnswer";

/**
 * What a card asks for, named in its head in the waiting colour. The head
 * says the kind before the card says the question, so a person who sees only
 * the stack's tops knows what each one waits on: the same words the sidebar's
 * row ends in ("Permission", "Input") and the ones only a card has room for.
 */
export type AskKind = "permission" | "question" | "input" | "sign-in" | "proposal";

const ASK_KIND: Readonly<
  Record<AskKind, { readonly label: string; readonly icon: IconComponent<12> }>
> = {
  permission: { label: "Permission", icon: Shield },
  question: { label: "Question", icon: CircleHelp },
  input: { label: "Input", icon: MessageSquare },
  "sign-in": { label: "Sign-in", icon: KeyRound },
  proposal: { label: "Proposal", icon: Sparkles },
};

export interface OctantApprovalCardProps {
  /** The card's accessible name; the head shows the kind, not this. */
  readonly label: string;
  /** The question, in the strong ink: what the person is asked to decide. */
  readonly summary: ReactNode;
  /**
   * Why it is asked, in the quiet ink: at the question's end when it is short,
   * on its own line under the question when it is not.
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
   * Where the ask applies, at the start of the foot: a working folder the
   * request itself carries, or a sign-in's privacy line. Never a place the
   * request does not name.
   */
  readonly where?: ReactNode;
  /**
   * Absent on a card this window may read but not answer. Given in the order
   * a dialog reads: the way out first, the answer that proceeds last, at the
   * foot's trailing edge. Each is an `AskAnswer`.
   */
  readonly actions?: ReactNode;
  readonly error?: string | undefined;
  /** More of what is asked about, read after the context and before the foot. */
  readonly children?: ReactNode;
  readonly className?: string;
}

/**
 * The one card every ask is drawn on: a head that names the kind of ask (and
 * "1 of N" when several wait), the question, what it is about, and a foot with
 * where it applies at its start and the answers at its end. Above the composer
 * it is drawn as the composer's box is; it never takes focus when it appears.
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
      ref={root}
      role="group"
    >
      <AskCardHead kind={props.kind ?? "permission"} place={place} />
      <div className="ask-card__body">
        <AskCardQuestion
          question={props.summary}
          {...(props.detail === undefined ? {} : { reason: props.detail })}
        />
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
 * The card's head: the kind of ask with its glyph in the waiting colour, and
 * this card's place in the stack at the trailing edge when more than one
 * waits. A card whose root is its own form or section (a question set) draws
 * the same head through this part, with the place `useAskPlace` reads for its
 * root.
 */
export function AskCardHead(props: { readonly kind: AskKind; readonly place: AskPlace }) {
  const kind = ASK_KIND[props.kind];
  const Icon = kind.icon;
  const place = props.place;
  return (
    <div className="ask-card__head">
      <span className="ask-card__badge">
        <Icon aria-hidden="true" className="ask-card__glyph" size={12} />
        <span className="ask-card__kind">{kind.label}</span>
      </span>
      {place === undefined || place.total < 2 ? null : (
        // Read straight after the kind, the bare count said "Question 1 of 2",
        // the words a question set uses for its own progress; it is spoken as
        // a count of what waits, in the words the phone's stack uses.
        <span className="ask-card__place">
          <span aria-hidden="true">{`${String(place.index)} of ${String(place.total)}`}</span>
          <span className="visually-hidden">{`, ${String(place.index)} of ${String(place.total)} waiting on you`}</span>
        </span>
      )}
    </div>
  );
}

/** The question in the strong ink, and why it is asked in the quiet one. */
export function AskCardQuestion(props: {
  readonly question: ReactNode;
  readonly reason?: ReactNode;
  /** The question's element, for a card whose question is its form's own heading. */
  readonly questionClassName?: string;
  readonly questionId?: string;
}) {
  return (
    <div className="ask-card__question">
      <span className={cn("ask-card__title", props.questionClassName)} id={props.questionId}>
        {props.question}
      </span>
      {props.reason === undefined ? null : <span className="ask-card__reason">{props.reason}</span>}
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
  const [copied, setCopied] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useLayoutEffect(() => {
    const element = code.current;
    if (element === null || open) return;
    const measure = () => setCut(element.scrollHeight > element.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [props.text, open]);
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
        <OctantButton
          aria-label={`Copy ${props.label.toLowerCase()}`}
          className="approval-row__well-copy"
          onClick={() => void copyFullText()}
          size="xs"
          type="button"
          variant="ghost"
        >
          {copied ? "Copied" : "Copy"}
        </OctantButton>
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
  readonly place: (element: HTMLElement) => string;
  readonly reorder: () => void;
}

const AskStackContext = createContext<AskStackStore | undefined>(undefined);

function createAskStackStore(): AskStackStore {
  const elements = new Set<HTMLElement>();
  const listeners = new Set<() => void>();
  let places = new Map<HTMLElement, string>();
  const reorder = () => {
    const ordered = Array.from(elements).sort((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    );
    const next = new Map<HTMLElement, string>();
    ordered.forEach((element, index) => {
      next.set(element, `${String(index + 1)}/${String(ordered.length)}`);
    });
    const changed =
      next.size !== places.size ||
      Array.from(next).some(([element, place]) => places.get(element) !== place);
    places = next;
    if (changed) for (const listener of listeners) listener();
  };
  return {
    register(element) {
      elements.add(element);
      reorder();
      return () => {
        elements.delete(element);
        reorder();
      };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    place: (element) => places.get(element) ?? "",
    reorder,
  };
}

const NO_STACK = () => () => undefined;

/** A card's place in its stack, "2 of 3"; undefined outside a stack. */
export type AskPlace = { readonly index: number; readonly total: number } | undefined;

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
  const place = useSyncExternalStore(
    stack?.subscribe ?? NO_STACK,
    () => (stack === undefined || root.current === null ? "" : stack.place(root.current)),
    () => "",
  );
  const [index, total] = place.split("/").map(Number);
  return index === undefined || total === undefined || Number.isNaN(total)
    ? undefined
    : { index, total };
}

/**
 * The stack every card that asks stands in, above the composer: one place,
 * whichever component drew the card, so the cards keep one order and each can
 * say where it stands. It draws nothing while nothing asks.
 */
export function AskStack(props: {
  readonly children: ReactNode;
  readonly className?: string;
  readonly label?: string;
}) {
  const store = useRef<AskStackStore | null>(null);
  store.current ??= createAskStackStore();
  const root = useRef<HTMLDivElement>(null);
  const current = store.current;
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
      {/* A group, not a region: a split view shows a stack per pane, and
          landmarks that share one name cannot be told apart. A name on a div
          with no role is one assistive technology does not have to read. */}
      <div
        aria-label={props.label ?? "Waiting on you"}
        className={cn("ask-stack", props.className)}
        ref={root}
        role="group"
      >
        {props.children}
      </div>
    </AskStackContext.Provider>
  );
}
