import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

interface ComposerNoticeSlot {
  readonly item: ComposerNoticeItem | undefined;
  readonly register: () => () => void;
}
const NoticeContext = createContext<ComposerNoticeSlot | undefined>(undefined);

/**
 * What the window has to say to one pane, handed to that pane's composer. A
 * pane whose composer is still loading draws it with `fallback` meanwhile.
 */
export function ComposerNoticeProvider(props: {
  readonly value: ComposerNoticeItem | undefined;
  readonly fallback: (item: ComposerNoticeItem) => ReactNode;
  readonly children: ReactNode;
}) {
  const [composers, setComposers] = useState(0);
  const register = useCallback(() => {
    setComposers((count) => count + 1);
    return () => setComposers((count) => Math.max(0, count - 1));
  }, []);
  const value = useMemo(() => ({ item: props.value, register }), [props.value, register]);
  return (
    <NoticeContext.Provider value={value}>
      {props.children}
      {composers === 0 && props.value !== undefined ? props.fallback(props.value) : null}
    </NoticeContext.Provider>
  );
}

/** This slot carries notices only; it cannot confirm authority challenges. */
export function useComposerNotice(): ComposerNoticeItem | undefined {
  const slot = useContext(NoticeContext);
  const register = slot?.register;
  useLayoutEffect(() => register?.(), [register]);
  return slot?.item;
}

/**
 * One thing a composer has to say about its thread or about sending. The pill
 * at the box draws the most serious one on one line, and its popover draws
 * every one in full, so a surface hands over words, a tone and an action,
 * never markup of its own.
 */
export interface ComposerNoticeItem {
  readonly key: string;
  /** `neutral` is a fact or a hint, `warning` needs a look, `danger` is a refusal or failure. */
  readonly tone: "neutral" | "warning" | "danger";
  /** A refusal is announced as an alert; the default follows the tone. */
  readonly role?: "alert" | "status";
  /** The element id, for a control that names this notice as its description. */
  readonly id?: string;
  /**
   * What happened, in the few words that stand first in the strong ink
   * ("Couldn't attach forecast.mov"), with no full stop of its own. Says what
   * failed, never a bare "Error".
   */
  readonly title?: string;
  /**
   * The rest, read on the same line and whole in the popover. Words only: a
   * control in it would be cut off with them, so controls go in `more`.
   */
  readonly text?: ReactNode;
  /** Names the message, or the status line, for assistive technology. */
  readonly label?: string;
  /**
   * Set only for a state that is passing by itself and has no action (a first
   * turn being prepared). It is then the quiet line, which takes no layout
   * room, and only while its text is a string. Everything else stays a pill
   * until the person resolves it.
   */
  readonly transient?: true;
  /** The one way on that is safe to press from the line, as a single button. */
  readonly action?: ReactNode;
  /**
   * Everything else the person can do, drawn only in the popover, under the
   * whole text: further buttons, a control with a field, and any answer that
   * grants access.
   */
  readonly more?: ReactNode;
  /** The words on the button that opens the popover, where `more` is the way on. */
  readonly moreLabel?: string;
  /**
   * This is why Send refuses the message. It is the one the pill shows, so the
   * reason is never behind the count.
   */
  readonly holdsSend?: true;
  /** Given where the person may put the message away: the pill then has a cross. */
  readonly onDismiss?: () => void;
  /** The cross's name where it is an answer of its own ("Not now"). */
  readonly dismissLabel?: string;
}

/**
 * The one passing message a composer is saying now (sending, a response
 * streaming, a provider check). It is progress, not a pill: it comes and goes
 * by itself, so it is a quiet line that takes no layout room, and `quiet`
 * keeps it to assistive technology where a control already says it.
 */
export interface ComposerProgress {
  readonly text: string;
  /** Names the status region while this is said. */
  readonly label?: string;
  readonly quiet?: boolean;
}

interface ComposerNoticeSink {
  readonly set: (item: ComposerNoticeItem | undefined, key: string) => void;
}
const SinkContext = createContext<ComposerNoticeSink | undefined>(undefined);

/**
 * Lets a control inside the box (the microphone) say a failure in the pill
 * instead of beside itself. Absent outside a thread composer, so the control
 * keeps saying it where it stands.
 */
export function ComposerNoticeSinkProvider(props: {
  readonly set: ComposerNoticeSink["set"];
  readonly children: ReactNode;
}) {
  const value = useMemo(() => ({ set: props.set }), [props.set]);
  return <SinkContext.Provider value={value}>{props.children}</SinkContext.Provider>;
}

/**
 * Publishes `item` to the composer's pill while it is defined and reports
 * whether a pill took it (false: the caller draws it itself). The item is
 * identified by its words; `revision` changes with whatever else its buttons
 * show or act on (one that is busy, the version it answers).
 */
export function useComposerNoticeSink(
  key: string,
  item: ComposerNoticeItem | undefined,
  revision = "",
): boolean {
  const sink = useContext(SinkContext);
  const set = sink?.set;
  const signature =
    item === undefined
      ? undefined
      : [item.tone, item.role ?? "", item.title ?? "", String(item.text), revision].join(":");
  useLayoutEffect(() => {
    if (set === undefined) return undefined;
    set(item, key);
    return () => set(undefined, key);
  }, [set, key, signature]);
  return sink !== undefined;
}
