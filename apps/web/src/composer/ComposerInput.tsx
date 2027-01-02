import {
  composerTextReplaced,
  noteTypedComposerText,
} from "@octant/client-runtime/typed-composer-text";
import { findAgentMentions, type AgentMentionMatch } from "@octant/domain/agent-mentions";
import {
  createElement,
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type FocusEvent,
  type FormEvent,
  type HTMLAttributes,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { MAX_THREAD_MESSAGE_QUEUE_PROMPT_CHARACTERS } from "@octant/contracts/thread-message-queue";
import {
  rememberResultQuotePlaces,
  sentResultQuotes,
  shiftResultQuotePlaces,
  replaceResultQuoteRange,
  resultQuotePlaces,
  type ResultQuotePlace,
} from "./resultQuoteDraft";
import { lazyOr } from "../lib/lazyOr";
import { useLiveComposerDraft } from "./liveComposerDrafts";
import { drawTypedText } from "./typedText";
import type { SentPrompt } from "./sentPrompts";
import type { ComposerQuotePlace } from "./composerQuote";
import {
  COMPOSER_QUOTE_CLIPBOARD_TYPE,
  loadComposerQuoteTools,
  loadedComposerQuoteTools,
  LEGACY_RESULT_REFERENCE_MARK,
  QUOTE_HEADER_TAIL,
} from "./composerQuoteMark";
import type { ComposerQuoteChipProps } from "./ComposerQuoteChip";
import { followComposerEdges } from "./composerEdgeFade";
import { loadComposerMarkdown, loadedComposerMarkdown } from "./composerMarkdownLoader";
import { useMarkdownAsYouType } from "./composerMarkdownPreference";
import { useComposerControl } from "./composerControl";
import { isApplePlatform } from "../platform";
import { useEditorColorProjection } from "../theme/ThemeSettingsProvider";
import { OctantKbd } from "../ui/base/OctantKbd";
import type { ComposerSuggestionOffer } from "./useComposerSuggestionInput";

const LazyQuoteChip = lazyOr<ComposerQuoteChipProps>(
  async () => (await import("./ComposerQuoteChip")).ComposerQuoteChip,
  ({ quote }) => (
    <span className="composer-chip__label">
      {`Quote · ${quote.text.slice(0, 40)}${quote.comment === "" ? "" : ` · Note: ${quote.comment.slice(0, 40)}`}`}
    </span>
  ),
);

/**
 * The composer prompt as its callers see it: the element, plus the text-field
 * surface they already read (`value`, the selection, `setSelectionRange`).
 * The prompt is plain text; agent tags and the caller's own inline
 * chips in it render as chips, and a chip counts as its whole text in every
 * offset.
 */
export interface ComposerInputElement extends HTMLElement {
  value: string;
  selectionStart: number;
  selectionEnd: number;
  setSelectionRange(start: number, end: number): void;
}

/** What `onChange` hands a caller: the prompt, with its new value and caret. */
export interface ComposerInputChangeEvent {
  readonly target: ComposerInputElement;
  readonly currentTarget: ComposerInputElement;
}

/** One place a caller's inline chip stands in the prompt. */
export interface ComposerInlineChipPlace {
  readonly start: number;
  readonly end: number;
  readonly text: string;
  /** Names what the chip stands for; two chips can read alike in the text. */
  readonly id: string;
}

/** Reads a chip's range in the value now, as typing before the chip moves it. */
export type LocateComposerChip = () => { readonly start: number; readonly end: number };

/** Chips a caller owns in the prompt's text, such as mentioned threads. */
export interface ComposerInlineChips {
  readonly find: (value: string) => ReadonlyArray<ComposerInlineChipPlace>;
  readonly render: (id: string, locate: LocateComposerChip) => ReactNode;
}

type ForwardedAttributes = Omit<
  HTMLAttributes<HTMLElement>,
  | "children"
  | "contentEditable"
  | "defaultValue"
  | "onBlur"
  | "onChange"
  | "onClick"
  | "onDragOver"
  | "onDrop"
  | "onFocus"
  | "onInput"
  | "onKeyDown"
  | "onKeyUp"
  | "onPaste"
  | "onSelect"
  | "placeholder"
>;

export interface ComposerInputProps extends ForwardedAttributes {
  readonly value: string;
  readonly onChange?: (event: ComposerInputChangeEvent) => void;
  readonly onKeyDown?: (event: KeyboardEvent<ComposerInputElement>) => void;
  readonly onKeyUp?: (event: KeyboardEvent<ComposerInputElement>) => void;
  readonly onClick?: (event: MouseEvent<ComposerInputElement>) => void;
  readonly onPaste?: (event: ClipboardEvent<ComposerInputElement>) => void;
  readonly onDragOver?: (event: DragEvent<ComposerInputElement>) => void;
  readonly onDrop?: (event: DragEvent<ComposerInputElement>) => void;
  /** The caret or selection moved, by key, pointer, or code. */
  readonly onSelect?: (event: ComposerInputChangeEvent) => void;
  readonly onFocus?: (event: FocusEvent<ComposerInputElement>) => void;
  readonly onBlur?: (event: FocusEvent<ComposerInputElement>) => void;
  readonly placeholder?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly readOnly?: boolean | undefined;
  readonly autoFocus?: boolean | undefined;
  /**
   * Draws one tag's chip. `locate` reads the tag's range in the value now, as
   * typing before the chip moves it. Without a renderer a tag shows as its
   * text in a chip.
   */
  readonly renderAgentChip?:
    | ((match: AgentMentionMatch, locate: LocateComposerChip) => ReactNode)
    | undefined;
  readonly inlineChips?: ComposerInlineChips | undefined;
  /**
   * The draft this prompt holds (a thread's or a new task's key), which says
   * whose typing a send may claim. Without one, the prompt is its own draft.
   */
  readonly typedScope?: string | undefined;
  /**
   * The prompts already sent in this thread, newest first. In an empty prompt
   * ArrowUp brings them back one by one and ArrowDown walks forward again,
   * for as long as the recalled text is unedited. A caller with attachments
   * or other context beside the prompt passes none.
   */
  readonly recall?: ReadonlyArray<SentPrompt> | undefined;
  /**
   * Takes a paste too large for the prompt as a text file instead: 32 KiB or
   * more, or enough to push the prompt past what a message may hold. ⌘⇧V
   * (Ctrl+Shift+V) pastes it inline anyway. Without it every paste is text.
   * It answers the reason the file was not taken, or undefined once it was.
   */
  readonly onPasteAsFile?:
    | ((file: File) => string | undefined | Promise<string | undefined>)
    | undefined;
  /**
   * The next message the thread offers. While the prompt is empty it is drawn
   * in the placeholder's place, led by a suggestion mark and followed by the
   * key that takes it, which a click takes too.
   */
  readonly suggestion?: ComposerSuggestionOffer | undefined;
  /**
   * The caller keeps every word as it is typed (a note) and reports what it could
   * not keep, so closing the window does not ask about this as an unsent message.
   */
  readonly savesItself?: boolean | undefined;
}

const TAG_NAME = "octant-composer-input";
const CHIP_ATTRIBUTE = "data-composer-chip";
const CHIP_ID_ATTRIBUTE = "data-composer-chip-id";
const FILLER_ATTRIBUTE = "data-composer-filler";
/** Keystrokes closer together than this undo as one step, as a text field's do. */
const TYPING_COALESCE_MS = 800;
const MAX_HISTORY = 200;
/** A paste this large reads better as a file than as a wall of text in the prompt. */
const PASTE_AS_FILE_BYTES = 32 * 1024;
/** How soon after ⌘⇧V its paste arrives, if the browser sends one at all. */
const PLAIN_PASTE_WINDOW_MS = 500;

type Chip =
  | {
      readonly kind: "agent";
      readonly start: number;
      readonly end: number;
      readonly text: string;
      readonly id: string;
      readonly match: AgentMentionMatch;
    }
  | {
      readonly kind: "quote";
      readonly start: number;
      readonly end: number;
      readonly text: string;
      readonly id: string;
      readonly quote: ComposerQuotePlace;
      readonly result?: ResultQuotePlace | undefined;
    }
  | ({ readonly kind: "inline" } & ComposerInlineChipPlace);

type Segment =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "chip"; readonly chip: Chip };

type FindInlineChips = ComposerInlineChips["find"] | undefined;

function overlaps(
  range: { readonly start: number; readonly end: number },
  chips: ReadonlyArray<Chip>,
): boolean {
  return chips.some((chip) => range.start < chip.end && chip.start < range.end);
}

/**
 * Every chip in the prompt, in order. A quote's words are the quote's own, so
 * a tag inside a quote is quoted text, and a tag inside a caller's chip is that
 * chip's text.
 */
function chipsOf(
  value: string,
  findInline: FindInlineChips,
  results: ReadonlyArray<ResultQuotePlace> = [],
): ReadonlyArray<Chip> {
  // Until the quote code loads no quote Octant wrote can exist, so none is found.
  const quotes = (loadedComposerQuoteTools()?.findComposerQuotes(value) ?? []).map(
    (quote, index): Chip => {
      const result = results.find(
        (place) => place.start === quote.start && place.end === quote.end,
      );
      return {
        kind: "quote",
        start: quote.start,
        end: quote.end,
        text: quote.chipText,
        id:
          result === undefined
            ? `quote:${String(index)}`
            : JSON.stringify(["result", result.source.row, result.source.block]),
        quote,
        result,
      };
    },
  );
  const inline = [
    ...quotes,
    ...(findInline?.(value) ?? [])
      .filter((place) => !overlaps(place, quotes))
      .map((place): Chip => ({ ...place, kind: "inline" })),
  ];
  const agents = findAgentMentions(value)
    .filter((match) => !overlaps(match, inline))
    .map((match): Chip => ({
      kind: "agent",
      start: match.start,
      end: match.end,
      text: match.text,
      id: "",
      match,
    }));
  return [...inline, ...agents].sort((left, right) => left.start - right.start);
}

function segmentsOf(
  value: string,
  findInline: FindInlineChips,
  results: ReadonlyArray<ResultQuotePlace>,
): ReadonlyArray<Segment> {
  const segments: Array<Segment> = [];
  let at = 0;
  for (const chip of chipsOf(value, findInline, results)) {
    if (chip.start > at) segments.push({ kind: "text", text: value.slice(at, chip.start) });
    segments.push({ kind: "chip", chip });
    at = chip.end;
  }
  if (at < value.length) segments.push({ kind: "text", text: value.slice(at) });
  return segments;
}

/** A trailing line break is invisible in an editable box until a node follows it. */
function needsFiller(value: string): boolean {
  return value.length === 0 || value.endsWith("\n");
}

const OPEN_POPUP =
  '[aria-haspopup][aria-expanded="true"], :is([role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"])[data-open=""]';

/**
 * Whether the person is in an open menu or dialog this composer is not part
 * of, or on the button that has just opened one. A menu closes when focus
 * leaves it, so a composer that finished loading meanwhile took away the item
 * under the pointer before the click on it arrived. A dialog that is leaving is
 * inert and holds nothing, though it still counts as open for one step more:
 * a draft opened from New thread's list left the keyboard on a page now gone.
 */
function openPopupHoldsFocus(root: HTMLElement): boolean {
  const popup = document.activeElement?.closest(OPEN_POPUP);
  if (popup === undefined || popup === null) return false;
  return !popup.contains(root) && popup.closest("[inert]") === null;
}

function isElement(node: Node): node is HTMLElement {
  return node.nodeType === Node.ELEMENT_NODE;
}

function isChip(node: Node): boolean {
  return isElement(node) && node.hasAttribute(CHIP_ATTRIBUTE);
}

function chipText(node: Node): string {
  return isElement(node) ? (node.getAttribute(CHIP_ATTRIBUTE) ?? "") : "";
}

const BLOCK_TAGS = new Set(["DIV", "P", "LI", "PRE", "BLOCKQUOTE"]);

/**
 * The text a node stands for. Browsers write `<div>` and `<br>` for line
 * breaks and drops; reading them back as `\n` keeps the value plain text
 * whatever the editing engine did.
 */
function textOf(node: Node): string {
  if (node.nodeType === Node.TEXT_NODE) return node.nodeValue ?? "";
  if (!isElement(node)) return "";
  if (isChip(node)) return chipText(node);
  if (node.tagName === "BR") return node.hasAttribute(FILLER_ATTRIBUTE) ? "" : "\n";
  let text = "";
  for (const child of node.childNodes) text += textOf(child);
  const blockBreak = BLOCK_TAGS.has(node.tagName) && node.previousSibling !== null ? "\n" : "";
  return blockBreak + text;
}

function lineBreaks(text: string): number {
  return text.split("\n").length - 1;
}

function serialize(root: HTMLElement): string {
  let text = "";
  for (const child of root.childNodes) text += textOf(child);
  return text;
}

/** The value offset of a DOM position inside `root`. */
function offsetOf(root: HTMLElement, node: Node, offset: number): number {
  let total = 0;
  const walk = (current: Node): boolean => {
    if (current === node) {
      if (current.nodeType === Node.TEXT_NODE) {
        total += offset;
        return true;
      }
      if (isChip(current)) {
        total += offset === 0 ? 0 : textOf(current).length;
        return true;
      }
      if (isElement(current) && BLOCK_TAGS.has(current.tagName) && current.previousSibling) {
        total += 1;
      }
      for (const child of Array.from(current.childNodes).slice(0, offset)) {
        total += textOf(child).length;
      }
      return true;
    }
    if (current.nodeType === Node.TEXT_NODE || isChip(current)) {
      total += textOf(current).length;
      return false;
    }
    if (isElement(current) && current.tagName === "BR") {
      total += textOf(current).length;
      return false;
    }
    if (isElement(current) && current !== root && BLOCK_TAGS.has(current.tagName)) {
      if (current.previousSibling !== null) total += 1;
    }
    for (const child of current.childNodes) if (walk(child)) return true;
    return false;
  };
  for (const child of root.childNodes) if (walk(child)) return total;
  if (node === root) {
    total = 0;
    for (const child of Array.from(root.childNodes).slice(0, offset)) total += textOf(child).length;
  }
  return total;
}

/**
 * The DOM position for a value offset in a canonical prompt (text nodes,
 * chips, and an optional filler). An offset inside a chip lands after it.
 */
function positionOf(root: HTMLElement, index: number): { node: Node; offset: number } {
  let remaining = index;
  const children = Array.from(root.childNodes);
  for (const [childIndex, child] of children.entries()) {
    const length = textOf(child).length;
    if (child.nodeType === Node.TEXT_NODE) {
      if (remaining <= length) return { node: child, offset: remaining };
    } else if (remaining === 0) {
      return { node: root, offset: childIndex };
    } else if (remaining < length) {
      return { node: root, offset: childIndex + 1 };
    }
    remaining -= length;
  }
  const last = children.at(-1);
  if (last !== undefined && isElement(last) && last.hasAttribute(FILLER_ATTRIBUTE)) {
    return { node: root, offset: children.length - 1 };
  }
  return { node: root, offset: children.length };
}

function chipId(node: Node): string {
  return isElement(node) ? (node.getAttribute(CHIP_ID_ATTRIBUTE) ?? "") : "";
}

type ComposerMarkdownDom = NonNullable<ReturnType<typeof loadedComposerMarkdown>>;

/** What the styled prompt needs beyond the value: its code, the selection, and colours. */
interface StyledPrompt {
  readonly dom: ComposerMarkdownDom;
  readonly selection: { readonly start: number; readonly end: number } | undefined;
  readonly colors: (
    code: string,
    language: string,
  ) => ReturnType<ComposerMarkdownDom["fenceColors"]>;
}

function styledPlan(
  styled: StyledPrompt,
  value: string,
  chips: ReadonlyArray<Chip>,
): ReturnType<ComposerMarkdownDom["markdownPlan"]> {
  return styled.dom.markdownPlan({
    value,
    layout: styled.dom.markdownLayout(value, chips),
    chips,
    selection: styled.selection,
    colors: styled.colors,
  });
}

function isFiller(node: Node | undefined): boolean {
  return node !== undefined && isElement(node) && node.hasAttribute(FILLER_ATTRIBUTE);
}

function isCanonical(
  root: HTMLElement,
  value: string,
  findInline: FindInlineChips,
  results: ReadonlyArray<ResultQuotePlace>,
  styled?: StyledPrompt,
): boolean {
  const nodes = Array.from(root.childNodes);
  const filler = needsFiller(value) ? 1 : 0;
  if (styled !== undefined) {
    if (filler === 1 && !isFiller(nodes.at(-1))) return false;
    const chips = chipsOf(value, findInline, results);
    return styled.dom.matchesPlan(
      filler === 1 ? nodes.slice(0, -1) : nodes,
      styledPlan(styled, value, chips),
      (node, index) => {
        const chip = chips[index];
        return (
          chip !== undefined &&
          isChip(node) &&
          chipText(node) === chip.text &&
          chipId(node) === chip.id
        );
      },
    );
  }
  const expected = segmentsOf(value, findInline, results);
  if (nodes.length !== expected.length + filler) return false;
  for (const [index, segment] of expected.entries()) {
    const node = nodes[index];
    if (node === undefined) return false;
    if (segment.kind === "text") {
      if (node.nodeType !== Node.TEXT_NODE || node.nodeValue !== segment.text) return false;
    } else if (
      !isChip(node) ||
      chipText(node) !== segment.chip.text ||
      chipId(node) !== segment.chip.id
    ) {
      return false;
    }
  }
  if (filler === 1) {
    const last = nodes.at(-1);
    if (last === undefined || !isElement(last) || !last.hasAttribute(FILLER_ATTRIBUTE))
      return false;
  }
  return true;
}

type MarkdownEditResult = ReturnType<ComposerMarkdownDom["formatMarkdown"]>;

/**
 * The Markdown edit a key makes while Markdown as you type is on: Backspace
 * where a styled line's text begins, and the four formatting chords, which are
 * fixed composer keys like Enter. `"none"` leaves the key to the prompt;
 * `undefined` takes the key and changes nothing (a chord inside a fence).
 */
function markdownKeyEdit(
  dom: ComposerMarkdownDom,
  event: KeyboardEvent<ComposerInputElement>,
  value: string,
  selection: { readonly start: number; readonly end: number },
  chips: ReadonlyArray<Chip>,
): MarkdownEditResult | "none" {
  const apple = isApplePlatform();
  const mod = apple ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (event.key === "Backspace") {
    if (mod || event.altKey || event.shiftKey || selection.start !== selection.end) return "none";
    return dom.removeLineMarker(value, selection.start, chips) ?? "none";
  }
  if (!mod || event.altKey) return "none";
  const key = event.key.toLowerCase();
  // The task box's key: checks or clears the task on the caret's line, and
  // the caret stays where it was.
  if (event.shiftKey && key === "c") {
    const lineStart = value.lastIndexOf("\n", selection.start - 1) + 1;
    const edit = dom.toggleTask(value, lineStart, chips);
    return edit === undefined ? "none" : { ...edit, start: selection.start, end: selection.end };
  }
  const mark = event.shiftKey
    ? key === "s"
      ? "strike"
      : undefined
    : key === "b"
      ? "bold"
      : key === "i"
        ? "italic"
        : key === "e"
          ? "code"
          : undefined;
  if (mark === undefined) return "none";
  return dom.formatMarkdown(value, selection.start, selection.end, mark, chips);
}

/** Writes a copy's text, and beside it, under Octant's own type, the quotes Octant wrote in it. */
function copyText(clipboard: DataTransfer, text: string): void {
  clipboard.setData("text/plain", text);
  const quotes = loadedComposerQuoteTools()?.composerQuoteTextsIn(text) ?? [];
  if (quotes.length > 0) clipboard.setData(COMPOSER_QUOTE_CLIPBOARD_TYPE, JSON.stringify(quotes));
}

/** The quotes a paste's clipboard says a composer copied, each still whole in the pasted text. */
function copiedQuotes(clipboard: DataTransfer, text: string): ReadonlyArray<string> {
  const marked = clipboard.getData(COMPOSER_QUOTE_CLIPBOARD_TYPE);
  if (marked === "") return [];
  try {
    const quotes: unknown = JSON.parse(marked);
    return Array.isArray(quotes)
      ? quotes.filter((quote): quote is string => typeof quote === "string" && text.includes(quote))
      : [];
  } catch {
    return [];
  }
}

interface ChipHost {
  readonly key: string;
  readonly node: HTMLElement;
  readonly chip: Chip;
}

/** Rebuilds the prompt's DOM from `value`, reusing chip hosts whose chip is unchanged. */
function render(
  root: HTMLElement,
  value: string,
  keys: WeakMap<HTMLElement, string>,
  nextKey: () => string,
  findInline: FindInlineChips,
  results: ReadonlyArray<ResultQuotePlace>,
  styled?: StyledPrompt,
): ReadonlyArray<ChipHost> {
  const reusable = new Map<string, Array<HTMLElement>>();
  for (const child of Array.from(root.childNodes)) {
    if (!isElement(child) || !isChip(child)) continue;
    const identity = `${chipId(child)}\n${chipText(child)}`;
    reusable.set(identity, [...(reusable.get(identity) ?? []), child]);
  }
  const document = root.ownerDocument;
  const hosts: Array<ChipHost> = [];
  const hostFor = (chip: Chip): HTMLElement => {
    const host =
      reusable.get(`${chip.id}\n${chip.text}`)?.shift() ?? document.createElement("span");
    host.setAttribute(CHIP_ATTRIBUTE, chip.text);
    if (chip.id !== "") host.setAttribute(CHIP_ID_ATTRIBUTE, chip.id);
    host.setAttribute("contenteditable", "false");
    host.className = "composer-chip";
    let key = keys.get(host);
    if (key === undefined) {
      key = nextKey();
      keys.set(host, key);
    }
    hosts.push({ key, node: host, chip });
    return host;
  };
  const nodes: Array<Node> = [];
  if (styled === undefined) {
    for (const segment of segmentsOf(value, findInline, results)) {
      nodes.push(
        segment.kind === "text" ? document.createTextNode(segment.text) : hostFor(segment.chip),
      );
    }
  } else {
    const chips = chipsOf(value, findInline, results);
    nodes.push(
      ...styled.dom.buildPlan(document, styledPlan(styled, value, chips), (index) => {
        const chip = chips[index];
        return chip === undefined ? document.createTextNode("") : hostFor(chip);
      }),
    );
  }
  if (needsFiller(value)) {
    const filler = document.createElement("br");
    filler.setAttribute(FILLER_ATTRIBUTE, "");
    nodes.push(filler);
  }
  root.replaceChildren(...nodes);
  return hosts;
}

interface Snapshot {
  readonly value: string;
  readonly caret: number;
  /**
   * The person's own input left this text. An undo or redo that lands on it
   * counts as typed again; one that lands on text a caller wrote does not.
   */
  readonly typed: boolean;
  readonly resultQuotes: ReadonlyArray<ResultQuotePlace>;
}

/**
 * The prompt every composer shares. It edits like a text field and holds
 * plain text, so drafts, sends, and copies stay text; what it adds is that a
 * agent tag, or a chip its caller finds in the text, sits in the text
 * as one chip. The DOM is rebuilt from the
 * value only when it no longer matches it (a chip appeared or left, a line
 * break, a paste); ordinary typing and IME composition keep the browser's own
 * nodes, so the caret and composition are never disturbed.
 */
export const ComposerInput = forwardRef<ComposerInputElement, ComposerInputProps>(
  function ComposerInput(props, forwardedRef) {
    const {
      value,
      onChange,
      onKeyDown,
      onKeyUp,
      onClick,
      onPaste,
      onDragOver,
      onDrop,
      onSelect,
      onFocus,
      onBlur,
      placeholder,
      disabled,
      readOnly,
      autoFocus,
      renderAgentChip,
      inlineChips,
      typedScope,
      recall,
      onPasteAsFile,
      suggestion,
      savesItself,
      ...attributes
    } = props;
    useLiveComposerDraft(savesItself !== true && readOnly !== true && value.length > 0);
    const ownScope = `composer:${useId()}`;
    const scopeRef = useRef(typedScope ?? ownScope);
    scopeRef.current = typedScope ?? ownScope;
    const rootRef = useRef<ComposerInputElement | null>(null);
    const modelRef = useRef(value);
    // The value the caller last gave or was told; assigning `value` and then
    // firing `input`, as code does to a text field, reports the difference.
    const reportedRef = useRef(value);
    const pendingRef = useRef<
      { readonly start: number; readonly end: number; readonly fromDom?: boolean } | undefined
    >(undefined);
    // Bumped by every explicit selection, so a focus restore queued before it
    // never overwrites it.
    const selectionGenerationRef = useRef(0);
    const lastSelectionRef = useRef<{ start: number; end: number }>({
      start: value.length,
      end: value.length,
    });
    const composingRef = useRef(false);
    const historyRef = useRef<{
      entries: Array<Snapshot>;
      index: number;
      at: number;
      typing: boolean;
    }>({
      entries: [
        {
          value,
          caret: value.length,
          typed: false,
          resultQuotes: resultQuotePlaces(scopeRef.current, value),
        },
      ],
      index: 0,
      at: 0,
      typing: false,
    });
    const keysRef = useRef(new WeakMap<HTMLElement, string>());
    const keyCounterRef = useRef(0);
    const [chipHosts, setChipHosts] = useState<ReadonlyArray<ChipHost>>([]);
    const [, tick] = useReducer((count: number) => count + 1, 0);
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;
    const onSelectRef = useRef(onSelect);
    onSelectRef.current = onSelect;
    const reportedSelectionRef = useRef<string | undefined>(undefined);
    const findInlineRef = useRef(inlineChips?.find);
    findInlineRef.current = inlineChips?.find;
    // With Markdown as you type on, the prompt is drawn styled once its code
    // has loaded; until then, and with the switch off, it is plain text.
    const markdownOn = useMarkdownAsYouType();
    const markdownDomRef = useRef<ComposerMarkdownDom | undefined>(undefined);
    markdownDomRef.current = markdownOn ? loadedComposerMarkdown() : undefined;
    const editorColors = useEditorColorProjection();
    const editorColorsRef = useRef(editorColors);
    editorColorsRef.current = editorColors;
    // A fenced block's colours arrived, or the colours changed: redraw.
    const recolorRef = useRef(false);
    const drawnColorsRef = useRef(editorColors);
    if (drawnColorsRef.current !== editorColors) {
      drawnColorsRef.current = editorColors;
      recolorRef.current = true;
    }
    const lastCanonicalRef = useRef<
      | {
          readonly value: string;
          readonly findInline: FindInlineChips;
          readonly scope: string | undefined;
          readonly chipCount: number;
          readonly styled: boolean;
        }
      | undefined
    >(undefined);

    // React re-renders a controlled text field synchronously after each change,
    // so its caller's state is current before the next key arrives; the prompt
    // reports its changes the same way, or an Enter right after typing would
    // send the draft as it was before. Batch `onChange` and `tick` into one
    // commit, so each keystroke triggers one instead of two.
    const report = (root: ComposerInputElement, typed = true, withTick = false) => {
      // Only the person's own edits come through here: typing, paste, cut, undo,
      // and dictation. A value a caller writes does not, and undoing back to one
      // is not typing it. A quote's words are not the person's, so a draft that
      // carries one is never counted as typed, whatever is typed around it.
      if (
        typed &&
        (loadedComposerQuoteTools()?.findComposerQuotes(modelRef.current).length ?? 0) === 0
      ) {
        noteTypedComposerText(scopeRef.current, modelRef.current);
      } else {
        composerTextReplaced(scopeRef.current, modelRef.current);
      }
      const draw = typed ? drawTypedText : flushSync;
      draw(() => {
        onChangeRef.current?.({ target: root, currentTarget: root });
        if (withTick) tick();
      });
    };

    const nextKey = useCallback(() => {
      keyCounterRef.current += 1;
      return `chip-${keyCounterRef.current}`;
    }, []);

    // A text field keeps its own selection while unfocused; the document's
    // selection only describes the prompt while the prompt has focus.
    const readSelection = (root: HTMLElement): { start: number; end: number } | undefined => {
      if (root.ownerDocument.activeElement !== root) return undefined;
      const selection = root.ownerDocument.getSelection();
      if (selection === null || selection.rangeCount === 0) return undefined;
      const range = selection.getRangeAt(0);
      if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) {
        return undefined;
      }
      const start = offsetOf(root, range.startContainer, range.startOffset);
      const end = offsetOf(root, range.endContainer, range.endOffset);
      return { start: Math.min(start, end), end: Math.max(start, end) };
    };

    const currentSelection = (root: HTMLElement): { start: number; end: number } => {
      if (pendingRef.current !== undefined) return pendingRef.current;
      const read = readSelection(root);
      if (read !== undefined) lastSelectionRef.current = read;
      return lastSelectionRef.current;
    };

    const applySelection = (root: HTMLElement, start: number, end: number) => {
      const length = modelRef.current.length;
      const clampedStart = Math.max(0, Math.min(start, length));
      const clampedEnd = Math.max(clampedStart, Math.min(end, length));
      lastSelectionRef.current = { start: clampedStart, end: clampedEnd };
      if (root.ownerDocument.activeElement !== root) return;
      const selection = root.ownerDocument.getSelection();
      if (selection === null) return;
      // The markers the selection touches show first, so a caret placed
      // between them stays exactly where it was put.
      showMarkersFor(root, { start: clampedStart, end: clampedEnd });
      const from = positionIn(root, clampedStart, clampedStart < clampedEnd);
      const to = positionIn(root, clampedEnd);
      const range = root.ownerDocument.createRange();
      range.setStart(from.node, from.offset);
      range.setEnd(to.node, to.offset);
      selection.removeAllRanges();
      selection.addRange(range);
    };

    // Only attributes change, so the caret and the browser's nodes stay put.
    const showMarkersFor = (
      root: HTMLElement,
      selection: { readonly start: number; readonly end: number } | undefined,
    ) => {
      const dom = markdownDomRef.current;
      if (dom === undefined || composingRef.current) return;
      const value = modelRef.current;
      dom.showTouchedMarkers(
        root,
        dom.markdownLayout(
          value,
          chipsOf(value, findInlineRef.current, resultQuotePlaces(scopeRef.current, value)),
        ),
        selection,
      );
    };

    const positionIn = (root: HTMLElement, index: number, rangeStart = false) => {
      const dom = markdownDomRef.current;
      return dom === undefined
        ? positionOf(root, index)
        : dom.styledPositionOf(
            root,
            index,
            textOf,
            (node) => isChip(node) || (isElement(node) && node.tagName === "BR"),
            rangeStart,
          );
    };

    // The selection a styled rebuild shows markers for: only while the prompt has focus.
    const styledNow = (root: HTMLElement): StyledPrompt | undefined => {
      const dom = markdownDomRef.current;
      if (dom === undefined) return undefined;
      const focused = root.ownerDocument.activeElement === root;
      return {
        dom,
        selection: focused ? (pendingRef.current ?? lastSelectionRef.current) : undefined,
        // Colours that land later redraw the prompt; its text never changes for them.
        colors: (code, language) =>
          dom.fenceColors(code, language, editorColorsRef.current, () => {
            recolorRef.current = true;
            tick();
          }),
      };
    };

    const rebuild = (root: HTMLElement) => {
      setChipHosts(
        render(
          root,
          modelRef.current,
          keysRef.current,
          nextKey,
          findInlineRef.current,
          resultQuotePlaces(scopeRef.current, modelRef.current),
          styledNow(root),
        ),
      );
    };

    const rebuildRef = useRef(rebuild);
    rebuildRef.current = rebuild;

    // Only a run of plain typing undoes as one step; a line break, a paste, a
    // chip added or removed, or an undo each stand alone, as in a text field.
    const remember = (snapshot: Snapshot, typing: boolean) => {
      const history = historyRef.current;
      const now = Date.now();
      const entries = history.entries.slice(0, history.index + 1);
      const coalesce =
        typing && history.typing && entries.length > 1 && now - history.at < TYPING_COALESCE_MS;
      if (coalesce) {
        entries[entries.length - 1] = snapshot;
      } else {
        entries.push(snapshot);
      }
      while (entries.length > MAX_HISTORY) entries.shift();
      historyRef.current = { entries, index: entries.length - 1, at: now, typing };
    };

    const emit = (
      typed: string,
      typedCaret: number,
      options: {
        readonly typing: boolean;
        readonly resultQuotes: ReadonlyArray<ResultQuotePlace>;
        readonly pastedQuotes?: ReadonlyArray<string>;
        /** A selection to keep after the edit, instead of a caret at `typedCaret`. */
        readonly select?: { readonly start: number; readonly end: number };
        /** Native browser edit where DOM selection already sits at `caret` unless rebuilt. */
        readonly fromDom?: boolean;
      },
    ) => {
      const root = rootRef.current;
      if (root === null) return;
      const tools = loadedComposerQuoteTools();
      const {
        value: next,
        caret,
        resultQuotes,
      } = tools === undefined
        ? { value: typed, caret: typedCaret, resultQuotes: options.resultQuotes }
        : tools.separateComposerQuotes(
            typed,
            typedCaret,
            // The quotes it held before the edit, any the edit brought in, and
            // any it pasted: a pasted quote glued to the text after it is not
            // found by its shape, only by its exact text.
            [
              ...tools.composerQuoteTextsIn(modelRef.current),
              ...tools.composerQuoteTextsIn(typed),
              ...(options.pastedQuotes ?? []),
            ],
            options.resultQuotes,
          );
      rememberResultQuotePlaces(scopeRef.current, next, resultQuotes);
      modelRef.current = next;
      const selected =
        options.select !== undefined && next === typed
          ? options.select
          : { start: caret, end: caret };
      pendingRef.current =
        options.fromDom === true && next === typed ? { ...selected, fromDom: true } : selected;
      lastSelectionRef.current = selected;
      remember({ value: next, caret, typed: true, resultQuotes }, options.typing);
      reportedRef.current = next;
      report(root, true, true);
    };

    const replaceSelection = (
      root: HTMLElement,
      text: string,
      pastedQuotes?: ReadonlyArray<string>,
      pastedResults: ReadonlyArray<ResultQuotePlace> = [],
    ) => {
      const { start, end } = currentSelection(root);
      const current = modelRef.current;
      emit(`${current.slice(0, start)}${text}${current.slice(end)}`, start + text.length, {
        typing: false,
        resultQuotes: [
          ...replaceResultQuoteRange(
            resultQuotePlaces(scopeRef.current, current),
            start,
            end,
            text.length,
          ),
          ...shiftResultQuotePlaces(pastedResults, start),
        ],
        ...(pastedQuotes === undefined ? {} : { pastedQuotes }),
      });
    };

    // A Markdown edit (a list continued, a chord's markers, a marker removed,
    // a box checked) is one undo step, like a line break: the value before and
    // after differ in one stretch, and result quotes shift around it.
    const applyMarkdownEdit = (edit: {
      readonly value: string;
      readonly start: number;
      readonly end: number;
    }) => {
      const current = modelRef.current;
      const next = edit.value;
      let head = 0;
      while (head < current.length && head < next.length && current[head] === next[head]) head += 1;
      let tail = 0;
      while (
        tail < current.length - head &&
        tail < next.length - head &&
        current[current.length - 1 - tail] === next[next.length - 1 - tail]
      ) {
        tail += 1;
      }
      emit(next, edit.end, {
        typing: false,
        resultQuotes: replaceResultQuoteRange(
          resultQuotePlaces(scopeRef.current, current),
          head,
          current.length - tail,
          next.length - tail - head,
        ),
        select: { start: edit.start, end: edit.end },
      });
    };

    const chipRanges = () =>
      chipsOf(
        modelRef.current,
        findInlineRef.current,
        resultQuotePlaces(scopeRef.current, modelRef.current),
      );

    const insertTypedText = (start: number, text: string) => {
      const current = modelRef.current;
      emit(`${current.slice(0, start)}${text}${current.slice(start)}`, start + text.length, {
        typing: true,
        resultQuotes: replaceResultQuoteRange(
          resultQuotePlaces(scopeRef.current, current),
          start,
          start,
          text.length,
        ),
      });
    };

    useComposerControl("type", (key) => {
      const root = rootRef.current;
      if (!root || disabled || readOnly || composingRef.current) return false;
      const { start, end } = currentSelection(root);
      if (start !== end) return false;
      root.focus({ preventScroll: true });
      if (root.ownerDocument.activeElement !== root) return false;
      // Focus queued a restore of the old caret. The edit sets the new one.
      selectionGenerationRef.current += 1;
      insertTypedText(start, key);
      return true;
    });

    /**
     * The edits the styled prompt makes itself rather than leave to the
     * browser, which deletes text in elements it hides around them: Chrome left
     * a hidden fence line behind after select-all and Backspace, and merging a
     * line into the styled line above it dropped a line break. A deletion or
     * typing over a selection, and a deletion across a line break, go through
     * the value instead. Answers whether it took the edit.
     */
    const styledEdit = (root: HTMLElement, event: InputEvent): boolean => {
      if (markdownDomRef.current === undefined || composingRef.current || event.isComposing) {
        return false;
      }
      const read = readSelection(root);
      if (read === undefined) return false;
      const { start, end } = read;
      const value = modelRef.current;
      const type = event.inputType;
      if (start !== end) {
        if (type === "insertText" && event.data !== null) {
          replaceSelection(root, event.data);
          return true;
        }
        if (type.startsWith("delete") && type !== "deleteByDrag") {
          replaceSelection(root, "");
          return true;
        }
        return false;
      }
      // Typed at a node's edge (after a hidden line marker, before a line's
      // break), Chrome chose where the text went and swallowed the next line's
      // break ("- " then "ab" joined the line below); typing in the middle of
      // a text node stays the browser's own, with its caret and spelling.
      if (type === "insertText" && event.data !== null) {
        const selection = root.ownerDocument.getSelection();
        const node = selection?.anchorNode ?? null;
        const offset = selection?.anchorOffset ?? 0;
        const inText = node !== null && node.nodeType === Node.TEXT_NODE && offset > 0;
        if (inText) return false;
        insertTypedText(start, event.data);
        return true;
      }
      const across =
        (type === "deleteContentBackward" && start > 0 && value[start - 1] === "\n") ||
        (type === "deleteContentForward" && value[start] === "\n");
      if (!across) return false;
      const at = type === "deleteContentBackward" ? start - 1 : start;
      applyMarkdownEdit({
        value: `${value.slice(0, at)}${value.slice(at + 1)}`,
        start: at,
        end: at,
      });
      return true;
    };

    // A line break continues a list while Markdown as you type is on. With the
    // caret just before the closing markers that end a line (End leaves it
    // there, as they hide), the break comes after them, not inside the run.
    const breakLine = (root: HTMLElement) => {
      const dom = markdownDomRef.current;
      const selection = currentSelection(root);
      let { start, end } = selection;
      if (dom !== undefined && start === end) {
        const value = modelRef.current;
        const lineBreak = value.indexOf("\n", start);
        const lineEnd = lineBreak === -1 ? value.length : lineBreak;
        const closes = dom
          .markdownLayout(value, chipRanges())
          .runs.some(
            (run) =>
              run.end === lineEnd &&
              run.markers.some((marker) => marker.start <= start && marker.end === lineEnd),
          );
        if (closes && start < lineEnd) {
          start = lineEnd;
          end = lineEnd;
          pendingRef.current = { start, end };
        }
      }
      const continued =
        dom === undefined || start !== end
          ? undefined
          : dom.continueMarkdownLine(modelRef.current, start, chipRanges());
      if (continued === undefined) {
        replaceSelection(root, "\n");
        return;
      }
      applyMarkdownEdit({ value: continued.value, start: continued.caret, end: continued.caret });
    };

    // A change made from a chip of the prompt's own (a quote's note, or the
    // quote taken out): one undo step, and not the person's typing.
    const replaceRange = (
      start: number,
      end: number,
      text: string,
      options?: {
        readonly caret?: number;
        readonly result?: ResultQuotePlace | undefined;
        readonly results?: ReadonlyArray<ResultQuotePlace>;
      },
    ) => {
      const root = rootRef.current;
      if (root === null) return;
      const current = modelRef.current;
      const next = `${current.slice(0, start)}${text}${current.slice(end)}`;
      const caret = options?.caret ?? start + text.length;
      const resultQuotes = options?.results ?? [
        ...replaceResultQuoteRange(
          resultQuotePlaces(scopeRef.current, current),
          start,
          end,
          text.length,
        ),
        ...(options?.result === undefined
          ? []
          : [{ start, end: start + text.length, source: options.result.source }]),
      ];
      rememberResultQuotePlaces(scopeRef.current, next, resultQuotes);
      modelRef.current = next;
      pendingRef.current = { start: caret, end: caret };
      lastSelectionRef.current = { start: caret, end: caret };
      remember({ value: next, caret, typed: false, resultQuotes }, false);
      reportedRef.current = next;
      report(root, false);
      tick();
    };

    // Which sent prompt the prompt shows, and its text as recalled: an edit
    // makes the text the person's draft, and the arrows move the caret again.
    const recalledRef = useRef<{ readonly index: number; readonly text: string }>({
      index: -1,
      text: "",
    });

    const plainPasteRef = useRef(0);
    const pastedFilesRef = useRef(0);

    const pasteText = (
      root: HTMLElement,
      text: string,
      plain: boolean,
      pastedQuotes?: ReadonlyArray<string>,
      pastedResults: ReadonlyArray<ResultQuotePlace> = [],
    ) => {
      const { start, end } = currentSelection(root);
      const current = modelRef.current;
      const tooLarge =
        new TextEncoder().encode(text).length >= PASTE_AS_FILE_BYTES ||
        current.length - (end - start) + text.length > MAX_THREAD_MESSAGE_QUEUE_PROMPT_CHARACTERS;
      if (!plain && tooLarge && onPasteAsFile !== undefined) {
        pastedFilesRef.current += 1;
        const name = `pasted-text-${String(pastedFilesRef.current)}.txt`;
        // Every composer sends only a prompt with words in it, so a paste that
        // would be the whole prompt leaves an editable line that points at its
        // file; otherwise the file waits beside an empty prompt that cannot send.
        // Only a file the composer took gets the line: a refused one (past the
        // attachment limit, say) would leave a prompt naming a file not sent.
        const wholePrompt = `${current.slice(0, start)}${current.slice(end)}`.trim() === "";
        const pointAtFile = (refusal: string | undefined) => {
          if (refusal !== undefined || !wholePrompt) return;
          // An answer that comes later finds the prompt as the person left it.
          if (modelRef.current.trim() !== "" && modelRef.current !== current) return;
          replaceSelection(root, `See the attached ${name}.`);
        };
        const answer = onPasteAsFile(new File([text], name, { type: "text/plain" }));
        if (answer instanceof Promise) {
          void answer.then(pointAtFile).catch(() => undefined);
        } else {
          pointAtFile(answer);
        }
        return;
      }
      replaceSelection(root, text, pastedQuotes, pastedResults);
    };

    const recallStep = (root: HTMLElement, direction: "older" | "newer"): boolean => {
      const sent = recall ?? [];
      const current = modelRef.current;
      const recalled = recalledRef.current;
      const showing = current !== "" && recalled.index >= 0 && current === recalled.text;
      if (current !== "" && !showing) return false;
      const { start, end } = currentSelection(root);
      if (start !== end) return false;
      const index = showing ? recalled.index : -1;
      const older = direction === "older";
      if (
        older
          ? current.slice(0, start).includes("\n")
          : !showing || current.slice(end).includes("\n")
      ) {
        return false;
      }
      const entry = sent[older ? index + 1 : index - 1];
      if (older && entry === undefined) return showing;
      const next = entry?.text ?? "";
      recalledRef.current = { index: older ? index + 1 : index - 1, text: next };
      replaceRange(0, current.length, next, {
        ...(older ? { caret: 0 } : {}),
        results: sentResultQuotes(scopeRef.current, entry?.id, next),
      });
      return true;
    };

    const restore = (root: ComposerInputElement, direction: -1 | 1) => {
      const history = historyRef.current;
      const index = history.index + direction;
      const snapshot = history.entries[index];
      if (snapshot === undefined) return;
      historyRef.current = { ...history, index, at: 0, typing: false };
      rememberResultQuotePlaces(scopeRef.current, snapshot.value, snapshot.resultQuotes);
      modelRef.current = snapshot.value;
      pendingRef.current = { start: snapshot.caret, end: snapshot.caret };
      reportedRef.current = snapshot.value;
      report(root, snapshot.typed);
      tick();
    };

    const attach = useCallback((node: HTMLElement | null) => {
      if (node === null) {
        rootRef.current = null;
        return;
      }
      const root = node as ComposerInputElement;
      if (rootRef.current === root) return;
      Object.defineProperties(root, {
        value: {
          configurable: true,
          get: () => modelRef.current,
          // A caller (or a test) that assigns the value replaces the whole
          // prompt, as assigning a text field's value does.
          set: (next: unknown) => {
            modelRef.current = typeof next === "string" ? next : String(next ?? "");
            rebuildRef.current(root);
            lastSelectionRef.current = {
              start: modelRef.current.length,
              end: modelRef.current.length,
            };
          },
        },
        selectionStart: {
          configurable: true,
          get: () => currentSelection(root).start,
          set: (start: number) => {
            const { end } = currentSelection(root);
            pendingRef.current = undefined;
            selectionGenerationRef.current += 1;
            applySelection(root, start, Math.max(start, end));
          },
        },
        selectionEnd: {
          configurable: true,
          get: () => currentSelection(root).end,
          set: (end: number) => {
            const { start } = currentSelection(root);
            pendingRef.current = undefined;
            selectionGenerationRef.current += 1;
            applySelection(root, Math.min(start, end), end);
          },
        },
        setSelectionRange: {
          configurable: true,
          value: (start: number, end: number) => {
            pendingRef.current = undefined;
            selectionGenerationRef.current += 1;
            applySelection(root, start, end);
          },
        },
      });
      rootRef.current = root;
      rebuildRef.current(root);
    }, []);

    useImperativeHandle<ComposerInputElement | null, ComposerInputElement | null>(
      forwardedRef,
      () => rootRef.current,
      [],
    );

    // Bring the DOM back in line with the value after every render: a new
    // value from the caller, a refused change, or an edit this prompt made.
    useLayoutEffect(() => {
      const root = rootRef.current;
      if (root === null) return;
      reportedRef.current = value;
      if (modelRef.current !== value) {
        const external = pendingRef.current === undefined;
        modelRef.current = value;
        if (external) {
          // A value the caller wrote is not the person's typing: the draft's
          // note stays only when it is the very text the person left there.
          composerTextReplaced(scopeRef.current, value);
          pendingRef.current = { start: value.length, end: value.length };
          // A value the caller writes starts a new undo history, as a text
          // field's does: a send's text is gone, and a picked file or model
          // carries state beside the text (the file joins the send) that
          // undoing the text alone would leave behind.
          historyRef.current = {
            entries: [
              {
                value,
                caret: value.length,
                typed: false,
                resultQuotes: resultQuotePlaces(scopeRef.current, value),
              },
            ],
            index: 0,
            at: 0,
            typing: false,
          };
        }
      }
      if (composingRef.current) return;
      const lastSynced = lastCanonicalRef.current;
      const unchangedSinceSync =
        lastSynced !== undefined &&
        lastSynced.value === modelRef.current &&
        lastSynced.findInline === findInlineRef.current &&
        lastSynced.scope === scopeRef.current &&
        lastSynced.chipCount === chipHosts.length &&
        lastSynced.styled === (markdownDomRef.current !== undefined) &&
        !recolorRef.current &&
        pendingRef.current === undefined;
      let rebuilt = false;
      if (!unchangedSinceSync) {
        const recolor = recolorRef.current && markdownDomRef.current !== undefined;
        recolorRef.current = false;
        if (
          recolor ||
          !isCanonical(
            root,
            modelRef.current,
            findInlineRef.current,
            resultQuotePlaces(scopeRef.current, modelRef.current),
            styledNow(root),
          )
        ) {
          // Text can become a chip with no edit of its own (the caller chose it
          // after writing it), and rebuilding the DOM would drop the caret.
          pendingRef.current ??= readSelection(root);
          rebuild(root);
          rebuilt = true;
        }
        lastCanonicalRef.current = {
          value: modelRef.current,
          findInline: findInlineRef.current,
          scope: scopeRef.current,
          chipCount: chipHosts.length,
          styled: markdownDomRef.current !== undefined,
        };
      }
      const pending = pendingRef.current;
      if (pending !== undefined) {
        pendingRef.current = undefined;
        if (rebuilt || pending.fromDom !== true) {
          applySelection(root, pending.start, pending.end);
        }
      }
    });

    useEffect(() => {
      const root = rootRef.current;
      if (root === null) return;
      const onBeforeInput = (event: InputEvent) => {
        switch (event.inputType) {
          case "insertParagraph":
          case "insertLineBreak":
            event.preventDefault();
            breakLine(root);
            return;
          case "historyUndo":
            event.preventDefault();
            restore(root, -1);
            return;
          case "historyRedo":
            event.preventDefault();
            restore(root, 1);
            return;
          default:
            if (event.inputType.startsWith("format")) {
              event.preventDefault();
              return;
            }
            if (styledEdit(root, event)) event.preventDefault();
        }
      };
      // Focusing a text field brings back the selection it held, so a caret
      // set while the prompt was unfocused survives focus. The engine places
      // its own caret as part of focusing (jsdom after the focus event), so
      // the held selection is applied once focusing has finished. A pointer
      // focus keeps the caret where the person clicked.
      let pointerFocus = false;
      const onPointerDown = () => {
        pointerFocus = true;
      };
      const onFocusIn = () => {
        if (pointerFocus) {
          pointerFocus = false;
          return;
        }
        const { start, end } = lastSelectionRef.current;
        const generation = selectionGenerationRef.current;
        queueMicrotask(() => {
          if (generation !== selectionGenerationRef.current) return;
          if (root.ownerDocument.activeElement === root) applySelection(root, start, end);
        });
      };
      // A test (or a caller) that assigns `value` and fires `change`, as it
      // would on a text field, reaches `onChange` here; browsers never fire
      // `change` on an editable element themselves.
      const onNativeChange = () => {
        reportedRef.current = modelRef.current;
        composerTextReplaced(scopeRef.current, modelRef.current);
        remember(
          {
            value: modelRef.current,
            caret: modelRef.current.length,
            typed: false,
            resultQuotes: resultQuotePlaces(scopeRef.current, modelRef.current),
          },
          false,
        );
        onChangeRef.current?.({ target: root, currentTarget: root });
        tick();
      };
      // React raises `onSelect` only for elements it knows are editable, so the
      // prompt raises it itself whenever its caret or selection moved.
      const onSelectionMoved = () => {
        const read = readSelection(root);
        if (read === undefined) return;
        const key = `${read.start}:${read.end}`;
        if (key === reportedSelectionRef.current) return;
        reportedSelectionRef.current = key;
        lastSelectionRef.current = read;
        showMarkersFor(root, read);
        onSelectRef.current?.({ target: root, currentTarget: root });
      };
      const onFocusOut = () => showMarkersFor(root, undefined);
      // A task's box checks or clears its task, and the caret stays where it was.
      const onBoxPointerDown = (event: Event) => {
        const box =
          event.target instanceof Element ? event.target.closest("[data-composer-box]") : null;
        if (box === null) return;
        event.preventDefault();
        // The box keeps the prompt from taking focus, so the next focus is not a pointer's.
        pointerFocus = false;
      };
      const onBoxClick = (event: Event) => {
        const dom = markdownDomRef.current;
        const box =
          event.target instanceof Element ? event.target.closest("[data-composer-box]") : null;
        const line = box?.parentElement;
        if (dom === undefined || line === null || line === undefined || !editableRef.current)
          return;
        event.preventDefault();
        const edit = dom.toggleTask(modelRef.current, offsetOf(root, line, 0), chipRanges());
        if (edit === undefined) return;
        const { start, end } = lastSelectionRef.current;
        applyMarkdownEdit({ value: edit.value, start, end });
      };
      const onCompositionStart = () => {
        composingRef.current = true;
      };
      const onCompositionEnd = () => {
        composingRef.current = false;
        commitCompositionRef.current(root);
      };
      root.addEventListener("beforeinput", onBeforeInput);
      root.addEventListener("focus", onFocusIn);
      root.addEventListener("pointerdown", onPointerDown);
      root.addEventListener("mousedown", onPointerDown);
      root.addEventListener("change", onNativeChange);
      root.addEventListener("compositionstart", onCompositionStart);
      root.addEventListener("compositionend", onCompositionEnd);
      root.addEventListener("keyup", onSelectionMoved);
      root.addEventListener("mouseup", onSelectionMoved);
      root.addEventListener("blur", onFocusOut);
      root.addEventListener("mousedown", onBoxPointerDown);
      root.addEventListener("click", onBoxClick);
      root.ownerDocument.addEventListener("selectionchange", onSelectionMoved);
      return () => {
        root.removeEventListener("keyup", onSelectionMoved);
        root.removeEventListener("mouseup", onSelectionMoved);
        root.removeEventListener("blur", onFocusOut);
        root.removeEventListener("mousedown", onBoxPointerDown);
        root.removeEventListener("click", onBoxClick);
        root.ownerDocument.removeEventListener("selectionchange", onSelectionMoved);
        root.removeEventListener("beforeinput", onBeforeInput);
        root.removeEventListener("focus", onFocusIn);
        root.removeEventListener("pointerdown", onPointerDown);
        root.removeEventListener("mousedown", onPointerDown);
        root.removeEventListener("change", onNativeChange);
        root.removeEventListener("compositionstart", onCompositionStart);
        root.removeEventListener("compositionend", onCompositionEnd);
      };
    }, []);

    useEffect(() => {
      const root = rootRef.current;
      return root === null ? undefined : followComposerEdges(root);
    }, []);

    // A `<label>` names a text field, by `for` or by wrapping it, but not an
    // editable element, so the prompt takes the label's text through
    // `aria-labelledby` instead. A wrapping label also holds the prompt
    // itself, so the name points at the label's own text, not at the label.
    const id = attributes.id;
    const named =
      attributes["aria-label"] !== undefined || attributes["aria-labelledby"] !== undefined;
    const labelId = useId();
    useLayoutEffect(() => {
      const root = rootRef.current;
      if (root === null || named) return;
      const wrapping = root.parentElement?.closest("label");
      const pointing =
        id === undefined
          ? null
          : root.ownerDocument.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(id)}"]`);
      const name =
        wrapping === null || wrapping === undefined
          ? pointing
          : Array.from(wrapping.children).find((child) => child !== root && !child.contains(root));
      if (name === null || name === undefined) return;
      if (name.id === "") name.id = labelId;
      root.setAttribute("aria-labelledby", name.id);
    }, [id, named, labelId]);

    // A label activates its first button when it is clicked, and a chip is the
    // only button a wrapping label holds: clicking the prompt's text opened
    // the chip instead of placing the caret. A click on a chip is its own.
    useEffect(() => {
      const label = rootRef.current?.closest("label");
      if (label === null || label === undefined) return;
      const onLabelClick = (event: Event) => {
        const target = event.target;
        if (target instanceof Element && target.closest(`[${CHIP_ATTRIBUTE}]`) !== null) return;
        event.preventDefault();
      };
      label.addEventListener("click", onLabelClick);
      return () => label.removeEventListener("click", onLabelClick);
    }, []);

    useEffect(() => {
      if (!markdownOn || loadedComposerMarkdown() !== undefined) return;
      let current = true;
      void loadComposerMarkdown()
        .then(() => {
          if (current) tick();
        })
        .catch(() => undefined);
      return () => {
        current = false;
      };
    }, [markdownOn]);

    // A prompt that holds a quote's mark (a restored draft, say) loads the quote
    // code, which then says which of them Octant wrote.
    const marked = value.includes(QUOTE_HEADER_TAIL);
    useEffect(() => {
      if (!marked || loadedComposerQuoteTools() !== undefined) return;
      void loadComposerQuoteTools()
        .then(() => tick())
        .catch(() => undefined);
    }, [marked]);

    useEffect(() => {
      if (!value.includes(LEGACY_RESULT_REFERENCE_MARK)) return;
      let current = true;
      void loadComposerQuoteTools()
        .then(({ restoreLegacyResultQuoteText }) => {
          if (!current || modelRef.current !== value) return;
          const restored = restoreLegacyResultQuoteText(value);
          if (restored !== value) replaceRange(0, value.length, restored);
        })
        .catch(() => undefined);
      return () => {
        current = false;
      };
    }, [value]);

    useEffect(() => {
      if (autoFocus !== true) return;
      const root = rootRef.current;
      if (root === null) return;
      // Never steal focus from the active pane when a background split pane mounts.
      const pane = root.closest<HTMLElement>(".workspace-pane");
      if (pane !== null && pane.dataset.active === "false") return;
      // Nor for a thread in a card on the Zen desk, where several open at once.
      if (root.closest(".zen-el") !== null) return;
      if (openPopupHoldsFocus(root)) return;
      const { start, end } = lastSelectionRef.current;
      root.focus();
      selectionGenerationRef.current += 1;
      applySelection(root, start, end);
    }, []);

    const editable = disabled !== true && readOnly !== true;
    const editableRef = useRef(editable);
    editableRef.current = editable;
    // React writes `true` on a custom element as an empty attribute, which
    // assistive technology reads as no value; ARIA states are spelled out.
    const ariaAttributes = Object.fromEntries(
      Object.entries(attributes).map(([key, attribute]) => [
        key,
        key.startsWith("aria-") && typeof attribute === "boolean" ? String(attribute) : attribute,
      ]),
    );
    const commitDomInput = (
      root: ComposerInputElement,
      options: { readonly deleteHeld?: boolean; readonly tickIfUnchanged?: boolean },
    ) => {
      const read = serialize(root);
      const next =
        options.deleteHeld === true &&
        read.endsWith("\n") &&
        lineBreaks(read) > lineBreaks(modelRef.current)
          ? read.slice(0, -1)
          : read;
      const caret = Math.min(readSelection(root)?.start ?? next.length, next.length);
      if (next === modelRef.current && next === reportedRef.current) {
        if (options.tickIfUnchanged) tick();
        return;
      }
      lastCanonicalRef.current = undefined;
      const nextChipCount = chipsOf(next, findInlineRef.current).length;
      const chipsChanged = nextChipCount !== chipHosts.length;
      // Browser edits leave the surviving chips in the DOM. Read their actual
      // positions so deleting one of two identical excerpts keeps the right source.
      const resultQuotes = chipHosts.flatMap(({ chip, node }) => {
        if (chip.kind !== "quote" || chip.result === undefined || !root.contains(node)) return [];
        const start = offsetOf(root, node, 0);
        return [{ ...chip.result, start, end: start + chip.text.length }];
      });
      emit(next, caret, {
        typing: !chipsChanged,
        resultQuotes,
        fromDom: next === read,
      });
    };
    const commitCompositionRef = useRef((root: ComposerInputElement) => {
      commitDomInput(root, { tickIfUnchanged: true });
    });
    commitCompositionRef.current = (root: ComposerInputElement) => {
      commitDomInput(root, { tickIfUnchanged: true });
    };

    const element = createElement(TAG_NAME, {
      ...ariaAttributes,
      className: `${attributes.className ?? ""} scroll-fade`.trim(),
      ref: attach,
      role: "textbox",
      "aria-multiline": "true",
      "aria-disabled": disabled === true ? "true" : undefined,
      "aria-readonly": readOnly === true ? "true" : undefined,
      "aria-placeholder": placeholder,
      placeholder,
      disabled: disabled === true ? true : undefined,
      readonly: readOnly === true ? "" : undefined,
      "data-empty": value.length === 0 ? "true" : undefined,
      contentEditable: editable ? "true" : "false",
      suppressContentEditableWarning: true,
      spellCheck: attributes.spellCheck ?? true,
      tabIndex: disabled === true ? -1 : (attributes.tabIndex ?? 0),
      onKeyDown: (event: KeyboardEvent<ComposerInputElement>) => {
        onKeyDown?.(event);
        if (event.defaultPrevented || event.nativeEvent.isComposing || !editable) return;
        const root = rootRef.current;
        if (root === null) return;
        if (event.key === "Enter") {
          event.preventDefault();
          breakLine(root);
          return;
        }
        const dom = markdownDomRef.current;
        // Select all takes the whole value: the browser's own stops short of
        // a hidden closing fence, and deleting then left it behind.
        if (
          dom !== undefined &&
          (isApplePlatform() ? event.metaKey : event.ctrlKey) &&
          !event.shiftKey &&
          !event.altKey &&
          event.key.toLowerCase() === "a"
        ) {
          event.preventDefault();
          pendingRef.current = undefined;
          selectionGenerationRef.current += 1;
          applySelection(root, 0, modelRef.current.length);
          return;
        }
        if (dom !== undefined) {
          const edit = markdownKeyEdit(
            dom,
            event,
            modelRef.current,
            currentSelection(root),
            chipRanges(),
          );
          if (edit !== "none") {
            event.preventDefault();
            if (edit !== undefined) applyMarkdownEdit(edit);
            return;
          }
        }
        if (
          (event.metaKey || event.ctrlKey) &&
          event.shiftKey &&
          !event.altKey &&
          event.key.toLowerCase() === "v"
        ) {
          // Some shells never turn ⌘⇧V into a paste, so the clipboard is read
          // here when no paste follows the key.
          plainPasteRef.current = Date.now() + PLAIN_PASTE_WINDOW_MS;
          window.setTimeout(() => {
            if (plainPasteRef.current === 0) return;
            void navigator.clipboard
              ?.readText()
              .then((text) => {
                if (plainPasteRef.current === 0 || text === "") return;
                plainPasteRef.current = 0;
                pasteText(root, text.replace(/\r\n?/g, "\n"), true);
              })
              .catch(() => undefined);
          }, 50);
          return;
        }
        const plainArrow = !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey;
        if (
          plainArrow &&
          (event.key === "ArrowUp" || event.key === "ArrowDown") &&
          recallStep(root, event.key === "ArrowUp" ? "older" : "newer")
        ) {
          event.preventDefault();
          return;
        }
        const modifier = event.metaKey || event.ctrlKey;
        if (modifier && !event.altKey && event.key.toLowerCase() === "z") {
          event.preventDefault();
          restore(root, event.shiftKey ? 1 : -1);
        } else if (modifier && !event.altKey && event.key.toLowerCase() === "y") {
          event.preventDefault();
          restore(root, 1);
        }
      },
      onKeyUp,
      onClick,
      onDragOver,
      onDrop,
      onFocus,
      onBlur,
      onPaste: (event: ClipboardEvent<ComposerInputElement>) => {
        // Any paste answers a ⌘⇧V, even one a caller takes, so the clipboard
        // read that stands in for a shell's missing paste never pastes twice.
        const plain = Date.now() < plainPasteRef.current;
        plainPasteRef.current = 0;
        onPaste?.(event);
        if (event.defaultPrevented || !editable) return;
        const root = rootRef.current;
        if (root === null) return;
        event.preventDefault();
        const text = event.clipboardData.getData("text/plain");
        // A paste with no text (an image the caller did not take) changes nothing.
        if (text === "") return;
        const copied = copiedQuotes(event.clipboardData, text);
        const tools = loadedComposerQuoteTools();
        if (copied.length > 0 && tools === undefined) {
          // Quotes copied in another window: the quote code loads, takes them
          // as Octant's own, puts each back on lines of its own (the paste
          // landed before it could), and the prompt draws them as chips.
          void loadComposerQuoteTools()
            .then((loaded) => {
              const trusted = loaded.trustComposerQuotes(copied);
              const current = modelRef.current;
              const at = lastSelectionRef.current.end;
              const separated = loaded.separateComposerQuotes(current, at, trusted);
              if (separated.value === current) tick();
              else replaceRange(0, current.length, separated.value, { caret: separated.caret });
            })
            .catch(() => undefined);
        }
        // Only whole quotes are kept apart from the text around them; other
        // data under Octant's type is ordinary pasted text.
        const trusted = tools?.trustComposerQuotes(copied) ?? [];
        pasteText(
          root,
          text.replace(/\r\n?/g, "\n"),
          plain,
          trusted,
          tools?.pastedResultQuotes(event.clipboardData, scopeRef.current, text),
        );
      },
      onCopy: (event: ClipboardEvent<ComposerInputElement>) => {
        const root = rootRef.current;
        if (root === null) return;
        const { start, end } = currentSelection(root);
        if (start === end) return;
        event.preventDefault();
        copyText(event.clipboardData, modelRef.current.slice(start, end));
        loadedComposerQuoteTools()?.copyResultQuotes(
          event.clipboardData,
          scopeRef.current,
          modelRef.current,
          start,
          end,
        );
      },
      onCut: (event: ClipboardEvent<ComposerInputElement>) => {
        const root = rootRef.current;
        if (root === null) return;
        const { start, end } = currentSelection(root);
        if (start === end) return;
        event.preventDefault();
        copyText(event.clipboardData, modelRef.current.slice(start, end));
        loadedComposerQuoteTools()?.copyResultQuotes(
          event.clipboardData,
          scopeRef.current,
          modelRef.current,
          start,
          end,
        );
        if (editable) replaceSelection(root, "");
      },
      // Through React's own `onInput`, so the caller's state update lands
      // before the next key event, as it does for a text field's `onChange`.
      onInput: (event: FormEvent<ComposerInputElement>) => {
        if (
          composingRef.current ||
          (event.nativeEvent instanceof InputEvent && event.nativeEvent.isComposing)
        ) {
          return;
        }
        const root = rootRef.current;
        if (root === null) return;
        // Deleting the text after a chip leaves a line break that holds the
        // line open. A deletion adds no line, so it is no part of the prompt.
        const deleteHeld =
          event.nativeEvent instanceof InputEvent &&
          event.nativeEvent.inputType.startsWith("delete");
        commitDomInput(root, { deleteHeld });
      },
    });

    // Grey words in an empty field read as a placeholder; the key after them
    // says they are an offer. The line is drawn for the eye only: the prompt
    // itself names the offer and describes the key.
    const offer =
      suggestion === undefined || value.length > 0 ? null : (
        <span aria-hidden="true" className="composer-suggestion">
          <span className="composer-suggestion__text">{suggestion.text}</span>
          <span
            className="composer-suggestion__hint"
            onClick={() => {
              rootRef.current?.focus();
              suggestion.accept();
            }}
            onMouseDown={(event) => event.preventDefault()}
            title={suggestion.description}
          >
            {suggestion.position === undefined ? null : <span>{suggestion.position}</span>}
            <OctantKbd>Tab</OctantKbd>
          </span>
        </span>
      );

    return (
      <>
        {element}
        {offer}
        {chipHosts.map((host) => {
          const { chip, node } = host;
          const locate = () => {
            const root = rootRef.current;
            const start = root === null ? chip.start : offsetOf(root, node, 0);
            return { start, end: start + chip.text.length };
          };
          const drawn =
            chip.kind === "agent" ? (
              renderAgentChip?.(chip.match, locate)
            ) : chip.kind === "quote" ? (
              <LazyQuoteChip
                editable={editable}
                onChange={(next) => {
                  const { start, end } = locate();
                  const tools = loadedComposerQuoteTools();
                  if (tools !== undefined) {
                    replaceRange(start, end, tools.composerQuoteText(next), {
                      result: chip.result,
                    });
                  }
                }}
                onRemove={() => {
                  const { start, end } = locate();
                  // The line the quote stood on goes with it.
                  const lineAfter = modelRef.current[end] === "\n" ? 1 : 0;
                  replaceRange(start, end + lineAfter, "");
                }}
                quote={chip.quote}
                result={chip.result?.source}
              />
            ) : (
              inlineChips?.render(chip.id, locate)
            );
          return createPortal(
            drawn ?? <span className="composer-chip__label">{chip.text}</span>,
            node,
            host.key,
          );
        })}
      </>
    );
  },
);
