import { setBlockType, toggleMark } from "prosemirror-commands";
import { dropCursor } from "prosemirror-dropcursor";
import { gapCursor } from "prosemirror-gapcursor";
import { history, redo, undo, undoDepth, redoDepth } from "prosemirror-history";
import { EditorState, type Command } from "prosemirror-state";
import { EditorView } from "prosemirror-view";
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent as ReactFocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type CSSProperties,
} from "react";
import {
  ChartNoAxesColumn,
  ChevronDown,
  Code,
  Ellipsis,
  Image,
  Info,
  Link,
  List,
  ListChecks,
  Quote,
  Redo2,
  Type,
  Undo2,
} from "../../ui/icons";
import {
  Bold,
  CodeBlockIcon,
  HeadingIcon,
  Italic,
  ListOrdered,
  Strikethrough,
  TableIcon,
} from "../../ui/icons/editorIcons";
import { OctantButton, OctantIconButton } from "../../ui/base/OctantButton";
import { OctantInput } from "../../ui/base/OctantInput";
import { OctantListbox, OctantListboxOption } from "../../ui/base/OctantListbox";
import { isSafeLinkHref } from "../canvasRuntime";
import {
  addColumnAfter,
  addRowAfter,
  blockActive,
  deleteColumn,
  deleteRow,
  insertTable,
  inList,
  markActive,
  removeLink,
  richTextInputRules,
  richTextKeymaps,
  selectionAtEnd,
  setLink,
  toggleCodeBlock,
  toggleHeading,
  toggleList,
  wrapInQuote,
} from "./richTextCommands";
import { RichTextListItemView } from "./richTextListItemView";
import { readRichText, writeRichText, type RichTextSource } from "./richTextMarkdown";
import { richTextSchema as schema } from "./richTextSchema";
import "./richTextEditor.css";
import { SelectionAskBar } from "../selectionAsk/SelectionAskBar";
import type { CanvasBlockId } from "@octant/contracts/canvas";

/** A typed block the `/` menu adds after the text, never markup inside it. */
export type RichTextBlockInsert = "callout" | "table";

/** A sheet of this Canvas that `/` may chart: the chart is bound to it, never copied. */
export interface RichTextChartSource {
  readonly id: string;
  readonly label: string;
}

/** Something text may mention: its address in the document, and how the menu names it. */
export interface RichTextReferenceOption {
  readonly href: string;
  readonly title: string;
  readonly meta: string;
}

export interface RichTextEditorProps {
  /** The block's stored Markdown. */
  readonly text: string;
  readonly label: string;
  /** What an empty text says until something is typed. */
  readonly placeholder?: string;
  /** The Markdown after an edit, written a moment after typing pauses. */
  readonly onChange: (text: string) => void;
  /** The person is done: Escape, Mod-Enter, Done, or focus leaving the editor. */
  readonly onDone: () => void;
  /** Edit the Markdown itself instead. */
  readonly onEditSource?: () => void;
  readonly onInsertBlock?: (kind: RichTextBlockInsert) => void;
  /** The sheets `/` may chart, each a chart after the text bound to the sheet. */
  readonly chartSources?: ReadonlyArray<RichTextChartSource>;
  readonly onInsertChart?: (sourceId: string) => void;
  /** Opens the picture picker; `/` offers Image only when it is present. */
  readonly onInsertImage?: () => void;
  /** What `@` may mention, as the host lists it for this window. */
  readonly searchReferences?: (
    query: string,
    signal?: AbortSignal,
  ) => Promise<ReadonlyArray<RichTextReferenceOption>>;
  /**
   * The block this text is, so a passage selected in it offers to ask the
   * agent about it, where the Canvas tab can send one.
   */
  readonly askBlockId?: CanvasBlockId;
}

const TABLE_TOOLS: ReadonlyArray<{ readonly label: string; readonly command: Command }> = [
  { label: "Add row", command: addRowAfter },
  { label: "Add column", command: addColumnAfter },
  { label: "Delete row", command: deleteRow },
  { label: "Delete column", command: deleteColumn },
];

/** How long typing pauses before the edit is written. */
const WRITE_DELAY_MS = 250;

interface MenuItem {
  readonly id: string;
  readonly label: string;
  readonly meta?: string;
  readonly icon?: ReactNode;
  /** The heading it stands under, where the menu has more than one kind of row. */
  readonly group?: string;
  readonly run: (view: EditorView) => void;
}

const IN_TEXT = "In the text";
const AFTER_TEXT = "Below the text";

interface OpenMenu {
  readonly kind: "slash" | "mention";
  /** Where the `/` or `@` that opened it stands. */
  readonly from: number;
  readonly query: string;
}

const SLASH = /^\/([A-Za-z ]{0,24})$/;
const MENTION = /(?:^|\s)@([^\s@]{0,40})$/;

function openMenuAt(state: EditorState, mentions: boolean): OpenMenu | undefined {
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock || $from.parent.type.spec.code === true) return undefined;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "\ufffc");
  const slash = SLASH.exec(before);
  if (slash !== null) {
    return { kind: "slash", from: $from.pos - slash[0].length, query: slash[1] ?? "" };
  }
  if (!mentions) return undefined;
  const mention = MENTION.exec(before);
  if (mention === null) return undefined;
  const query = mention[1] ?? "";
  return { kind: "mention", from: $from.pos - query.length - 1, query };
}

/** The menu stands under the `/` or `@` that opened it, inside the editor. */
/** Pixels between the caret's line and its menu. */
const MENU_GAP = 4;
/** With this much room under the caret the menu stays there; with less it takes the roomier side. */
const MENU_ROOM = 280;
/** The least the menu is cut to, a few rows, however little room there is. */
const MENU_LEAST = 120;

/** Where the menu stands: under the caret, or over it near the pane's foot, and never past the pane. */
function menuPlace(
  view: EditorView | undefined,
  root: HTMLElement | null,
  from: number,
): CSSProperties | undefined {
  if (view === undefined || root === null) return undefined;
  try {
    const caret = view.coordsAtPos(from);
    const box = root.getBoundingClientRect();
    const left = Math.max(0, caret.left - box.left);
    const pane = root.closest(".canvas-workspace-tab__document")?.getBoundingClientRect();
    if (pane === undefined) return { top: caret.bottom - box.top + MENU_GAP, left };
    const under = pane.bottom - caret.bottom - 2 * MENU_GAP;
    const over = caret.top - pane.top - 2 * MENU_GAP;
    return under >= MENU_ROOM || under >= over
      ? { top: caret.bottom - box.top + MENU_GAP, left, maxHeight: Math.max(under, MENU_LEAST) }
      : { bottom: box.bottom - caret.top + MENU_GAP, left, maxHeight: over };
  } catch {
    return undefined;
  }
}

/** A line of the document that the bar leaves clear above it, such as its title. */
const TITLE_ROOM = 48;

/**
 * Whether the bar goes under the text. It floats over what stands above, and at
 * the head of a page that is the document's own title and, on two lines, the
 * line being typed.
 */
function barGoesUnder(root: HTMLElement | null, bar: HTMLElement | null): boolean {
  const pane = root?.closest(".canvas-workspace-tab__document")?.getBoundingClientRect();
  if (root === null || bar === null || pane === undefined) return false;
  return root.getBoundingClientRect().top - pane.top < bar.offsetHeight + TITLE_ROOM;
}

function runAfterTrigger(view: EditorView, menu: OpenMenu, command: Command): void {
  const { state } = view;
  view.dispatch(state.tr.delete(menu.from, state.selection.from));
  command(view.state, view.dispatch, view);
  view.focus();
}

/** One empty paragraph: nothing typed, and no list or heading begun. */
function isUnwritten({ doc }: EditorState): boolean {
  const only = doc.childCount === 1 ? doc.firstChild : null;
  return only !== null && only.type === schema.nodes.paragraph && only.content.size === 0;
}

export function RichTextEditor(props: RichTextEditorProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const barRef = useRef<HTMLDivElement | null>(null);
  const [barUnder, setBarUnder] = useState(false);
  useLayoutEffect(() => setBarUnder(barGoesUnder(rootRef.current, barRef.current)), []);
  const viewRef = useRef<EditorView | undefined>(undefined);
  const sourceRef = useRef<RichTextSource>(readRichText(props.text));
  const writtenRef = useRef(props.text);
  /** The hint the editor opened over. The owner drops it once something is typed. */
  const hintRef = useRef(props.placeholder);
  const timerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const propsRef = useRef(props);
  propsRef.current = props;
  const [state, setState] = useState<EditorState | undefined>(undefined);
  const [menu, setMenu] = useState<OpenMenu | undefined>(undefined);
  const [menuIndex, setMenuIndex] = useState(0);
  const [mentionItems, setMentionItems] = useState<ReadonlyArray<MenuItem>>([]);
  const [linkDraft, setLinkDraft] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState<string | undefined>(undefined);
  /** What the bar has open under it: the tools a narrow bar leaves out, or a table's. */
  const [flyout, setFlyout] = useState<"more" | "table" | undefined>(undefined);
  const flyoutRef = useRef(flyout);
  flyoutRef.current = flyout;
  const menuId = useId();
  const moreId = useId();
  const tableId = useId();
  const menuRef = useRef<{ items: ReadonlyArray<MenuItem>; index: number; open?: OpenMenu }>({
    items: [],
    index: 0,
  });

  const write = useCallback(() => {
    if (timerRef.current !== undefined) clearTimeout(timerRef.current);
    timerRef.current = undefined;
    const view = viewRef.current;
    if (view === undefined) return;
    const result = writeRichText(sourceRef.current, view.state.doc);
    if (result.kind === "refused") {
      setNotice("This change would add HTML, which a document does not keep. Undo it to save.");
      return;
    }
    // Text opened over a hint is the hint again when nothing is left of it.
    if (result.kind === "empty" && hintRef.current !== undefined) {
      setNotice(undefined);
      if (writtenRef.current !== "") {
        writtenRef.current = "";
        propsRef.current.onChange(hintRef.current);
      }
      return;
    }
    if (result.kind === "empty") {
      setNotice("Empty text is not saved. Write something, or delete the block.");
      return;
    }
    setNotice(undefined);
    if (result.text === writtenRef.current) return;
    writtenRef.current = result.text;
    propsRef.current.onChange(result.text);
  }, []);

  const finish = useCallback(() => {
    write();
    propsRef.current.onDone();
  }, [write]);

  const slashItems = useCallback((): ReadonlyArray<MenuItem> => {
    const command = (
      id: string,
      label: string,
      Icon: typeof Type,
      run: Command,
      after?: { readonly meta?: string },
    ): MenuItem => ({
      id,
      label,
      icon: <Icon aria-hidden="true" size={16} />,
      group: after === undefined ? IN_TEXT : AFTER_TEXT,
      ...(after?.meta === undefined ? {} : { meta: after.meta }),
      run: (view) => {
        const open = menuRef.current.open;
        if (open !== undefined) runAfterTrigger(view, open, run);
      },
    });
    const items: MenuItem[] = [
      command("paragraph", "Text", Type, setBlockType(schema.nodes.paragraph)),
      command("h2", "Heading", HeadingIcon, toggleHeading(2)),
      command("h3", "Subheading", HeadingIcon, toggleHeading(3)),
      command("bullet", "Bulleted list", List, toggleList(schema.nodes.bullet_list)),
      command("ordered", "Numbered list", ListOrdered, toggleList(schema.nodes.ordered_list)),
      command("checklist", "Checklist", ListChecks, toggleList(schema.nodes.bullet_list, true)),
      command("quote", "Quote", Quote, wrapInQuote),
      command("code", "Code", CodeBlockIcon, toggleCodeBlock()),
      command("table", "Simple table", TableIcon, insertTable),
    ];
    // What stands below the text is a block of its own, never markup inside it.
    const below = (
      id: string,
      label: string,
      icon: typeof Type,
      add: () => void,
      meta?: string,
    ): void => {
      items.push(
        command(
          id,
          label,
          icon,
          (_state, dispatch) => {
            if (dispatch !== undefined) add();
            return true;
          },
          meta === undefined ? {} : { meta },
        ),
      );
    };
    const insert = propsRef.current.onInsertBlock;
    if (insert !== undefined) {
      below("block-callout", "Callout", Info, () => insert("callout"));
      below("block-table", "Table", TableIcon, () => insert("table"), "To sort and filter");
    }
    // A chart and a picture need what they show: a chart reads one of the
    // Canvas's sheets, and a picture is one the person picks.
    const chart = propsRef.current.onInsertChart;
    if (chart !== undefined) {
      for (const source of propsRef.current.chartSources ?? []) {
        below(
          `chart-${source.id}`,
          `Chart of ${source.label}`,
          ChartNoAxesColumn,
          () => chart(source.id),
          "Drawn from the sheet",
        );
      }
    }
    const image = propsRef.current.onInsertImage;
    if (image !== undefined) below("image", "Image…", Image, () => image());
    return items;
  }, []);

  const visibleItems: ReadonlyArray<MenuItem> =
    menu === undefined
      ? []
      : menu.kind === "slash"
        ? slashItems().filter((item) =>
            item.label.toLowerCase().includes(menu.query.trim().toLowerCase()),
          )
        : mentionItems;
  menuRef.current = {
    items: visibleItems,
    index: Math.min(menuIndex, Math.max(0, visibleItems.length - 1)),
    ...(menu === undefined ? {} : { open: menu }),
  };

  useEffect(() => {
    const mount = mountRef.current;
    if (mount === null) return undefined;
    const doc = sourceRef.current.doc;
    const view: EditorView = new EditorView(mount, {
      state: EditorState.create({
        doc,
        selection: selectionAtEnd(doc),
        plugins: [
          history(),
          ...richTextKeymaps(),
          richTextInputRules(),
          dropCursor({ class: "rich-text-editor__drop", color: false }),
          gapCursor(),
        ],
      }),
      nodeViews: {
        list_item: (node, itemView, getPos) => new RichTextListItemView(node, itemView, getPos),
      },
      attributes: (current) => {
        const placeholder = hintRef.current;
        return {
          class: "rich-text-editor__content thread-rich-text",
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": propsRef.current.label,
          "aria-controls": menuId,
          ...(placeholder === undefined || !isUnwritten(current)
            ? {}
            : { "aria-placeholder": placeholder, "data-placeholder": placeholder }),
        };
      },
      handleKeyDown: (_view, event) => {
        const current = menuRef.current;
        if (current.open !== undefined && current.items.length > 0) {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            const step = event.key === "ArrowDown" ? 1 : -1;
            setMenuIndex((index) => (index + step + current.items.length) % current.items.length);
            return true;
          }
          if (event.key === "Enter" || event.key === "Tab") {
            current.items[current.index]?.run(view);
            setMenu(undefined);
            return true;
          }
        }
        if (event.key === "Escape") {
          if (current.open !== undefined) setMenu(undefined);
          else if (flyoutRef.current !== undefined) setFlyout(undefined);
          else finish();
          return true;
        }
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          finish();
          return true;
        }
        return false;
      },
      dispatchTransaction: (tr) => {
        const next = view.state.apply(tr);
        view.updateState(next);
        setState(next);
        const opened = openMenuAt(next, propsRef.current.searchReferences !== undefined);
        setMenu((previous) => {
          if (opened === undefined) return undefined;
          if (previous?.kind !== opened.kind || previous.query !== opened.query) setMenuIndex(0);
          return opened;
        });
        if (tr.docChanged) {
          if (timerRef.current !== undefined) clearTimeout(timerRef.current);
          timerRef.current = setTimeout(write, WRITE_DELAY_MS);
        }
      },
    });
    viewRef.current = view;
    setState(view.state);
    view.focus();
    return () => {
      write();
      view.destroy();
      viewRef.current = undefined;
    };
  }, [finish, menuId, write]);

  // The mention list follows the query, as the host answers it.
  const mentionQuery = menu?.kind === "mention" ? menu.query : undefined;
  useEffect(() => {
    const search = propsRef.current.searchReferences;
    if (mentionQuery === undefined || search === undefined) {
      setMentionItems([]);
      return undefined;
    }
    let current = true;
    // Words typed within the pause make one search, and each search the words
    // move past is dropped, on the host too.
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void search(mentionQuery, controller.signal).then(
        (options) => {
          if (!current) return;
          setMentionItems(
            options.map((option) => ({
              id: option.href,
              label: option.title,
              meta: option.meta,
              run: (view) => {
                const open = menuRef.current.open;
                if (open === undefined) return;
                const link = schema.marks.link.create({ href: option.href, title: null });
                const tr = view.state.tr.replaceWith(
                  open.from,
                  view.state.selection.from,
                  schema.text(option.title, [link]),
                );
                tr.insertText(" ").removeStoredMark(schema.marks.link);
                view.dispatch(tr);
                view.focus();
              },
            })),
          );
        },
        () => {
          if (current) setMentionItems([]);
        },
      );
    }, 120);
    return () => {
      current = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [mentionQuery]);

  const run = (command: Command) => {
    const view = viewRef.current;
    if (view === undefined) return;
    command(view.state, view.dispatch, view);
    view.focus();
  };

  const applyLink = () => {
    const href = linkDraft?.trim() ?? "";
    setLinkDraft(undefined);
    if (href === "") {
      run(removeLink);
      return;
    }
    if (!isSafeLinkHref(href)) {
      setNotice("A link goes to an http or https address.");
      return;
    }
    run(setLink(href));
  };

  const onBlur = (event: ReactFocusEvent<HTMLDivElement>) => {
    const next = event.relatedTarget;
    if (next instanceof Node && rootRef.current?.contains(next) === true) return;
    finish();
  };

  /**
   * A tool of the bar, and of the panel under it. One the bar `overflow`s is
   * hidden while the editor is too narrow for the whole bar on one line, and
   * stands in More formatting instead, where it is named.
   */
  const tool = (
    label: string,
    icon: ReactNode,
    command: Command,
    pressed?: boolean,
    place: "bar" | "overflow" | "panel" = "bar",
  ): ReactNode =>
    place === "panel" ? (
      <OctantButton
        aria-pressed={pressed}
        disabled={state === undefined || !command(state)}
        key={label}
        onClick={() => {
          setFlyout(undefined);
          run(command);
        }}
        onMouseDown={(event) => event.preventDefault()}
        type="button"
        variant="ghost"
      >
        {icon}
        {label}
      </OctantButton>
    ) : (
      <OctantIconButton
        aria-pressed={pressed}
        data-overflow={place === "overflow" ? "" : undefined}
        disabled={state === undefined || !command(state)}
        key={label}
        label={label}
        onClick={() => run(command)}
        onMouseDown={(event) => event.preventDefault()}
      >
        {icon}
      </OctantIconButton>
    );

  // The less-used tools, drawn in the bar where it has room and in More
  // formatting where it does not.
  const subheadingTool = () =>
    tool(
      "Subheading",
      <HeadingIcon aria-hidden="true" size={16} />,
      toggleHeading(3),
      state !== undefined && blockActive(state, schema.nodes.heading, { level: 3 }),
      "panel",
    );
  const strikethroughTool = (place: "overflow" | "panel") =>
    tool(
      "Strikethrough",
      <Strikethrough aria-hidden="true" size={16} />,
      toggleMark(schema.marks.strike),
      state !== undefined && markActive(state, schema.marks.strike),
      place,
    );
  const quoteTool = (place: "overflow" | "panel") =>
    tool("Quote", <Quote aria-hidden="true" size={16} />, wrapInQuote, undefined, place);
  const codeBlockTool = (place: "overflow" | "panel") =>
    tool(
      "Code block",
      <CodeBlockIcon aria-hidden="true" size={16} />,
      toggleCodeBlock(),
      state !== undefined && blockActive(state, schema.nodes.code_block),
      place,
    );
  const tableTool = (place: "overflow" | "panel") =>
    tool("Table", <TableIcon aria-hidden="true" size={16} />, insertTable, undefined, place);
  const undoTool = (place: "bar" | "panel") =>
    tool(
      "Undo",
      <Undo2 aria-hidden="true" size={16} />,
      (s, d) => (undoDepth(s) > 0 ? undo(s, d) : false),
      undefined,
      place,
    );
  const redoTool = (place: "bar" | "panel") =>
    tool(
      "Redo",
      <Redo2 aria-hidden="true" size={16} />,
      (s, d) => (redoDepth(s) > 0 ? redo(s, d) : false),
      undefined,
      place,
    );
  const markdownTool = (overflow: boolean) =>
    props.onEditSource === undefined ? null : (
      <OctantButton
        data-overflow={overflow ? "" : undefined}
        onClick={() => {
          write();
          props.onEditSource?.();
        }}
        type="button"
        variant="ghost"
      >
        {overflow ? null : <Code aria-hidden="true" size={16} />}
        Markdown
      </OctantButton>
    );
  /** Opens or closes a panel under the bar; the caret stays in the text. */
  const toggleFlyout = (kind: "more" | "table") => {
    setLinkDraft(undefined);
    setFlyout((open) => (open === kind ? undefined : kind));
  };

  // The passage selected, as text: the bar under the editor asks about it.
  const selectedText =
    state === undefined || state.selection.empty
      ? ""
      : state.doc.textBetween(state.selection.from, state.selection.to, "\n", " ").trim();
  const inTable =
    state !== undefined &&
    state.selection.$from.depth > 2 &&
    state.selection.$from.node(state.selection.$from.depth).type === schema.nodes.table_cell;
  const activeIndex = menuRef.current.index;
  const menuShown = menu !== undefined && visibleItems.length > 0;
  // The caret can leave the table with its tools still open.
  const openFlyout = flyout === "table" && !inTable ? undefined : flyout;
  const onFlyoutKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    setFlyout(undefined);
    setLinkDraft(undefined);
    viewRef.current?.focus();
  };

  return (
    <div className="rich-text-editor" onBlur={onBlur} ref={rootRef}>
      {/* One bar over the text, and nothing else: what a table, a link or
          the tools a narrow bar leaves out need opens under it. Its tools
          stand in groups that wrap whole, never a lone button: marks,
          headings, lists and blocks, history, and the way out. */}
      <div
        className="rich-text-editor__bar"
        {...(barUnder ? { "data-under": "" } : {})}
        {...(menuShown ? { "data-menu-open": "" } : {})}
      >
        <div
          aria-label="Formatting"
          className="rich-text-editor__toolbar"
          ref={barRef}
          role="toolbar"
        >
          <div className="rich-text-editor__group">
            {tool(
              "Bold",
              <Bold aria-hidden="true" size={16} />,
              toggleMark(schema.marks.strong),
              state !== undefined && markActive(state, schema.marks.strong),
            )}
            {tool(
              "Italic",
              <Italic aria-hidden="true" size={16} />,
              toggleMark(schema.marks.em),
              state !== undefined && markActive(state, schema.marks.em),
            )}
            {strikethroughTool("overflow")}
            {tool(
              "Code",
              <Code aria-hidden="true" size={16} />,
              toggleMark(schema.marks.code),
              state !== undefined && markActive(state, schema.marks.code),
            )}
            <OctantIconButton
              aria-pressed={linkDraft !== undefined}
              disabled={state === undefined || state.selection.empty}
              label="Link"
              onClick={() => {
                setFlyout(undefined);
                setLinkDraft((draft) => (draft === undefined ? "https://" : undefined));
              }}
              onMouseDown={(event) => event.preventDefault()}
            >
              <Link aria-hidden="true" size={16} />
            </OctantIconButton>
            {linkDraft === undefined ? null : (
              <form
                className="rich-text-editor__flyout rich-text-editor__link-form"
                noValidate
                onKeyDown={onFlyoutKeyDown}
                onSubmit={(event) => {
                  event.preventDefault();
                  applyLink();
                }}
              >
                <OctantInput
                  aria-label="Link address"
                  autoFocus
                  onChange={(event) => setLinkDraft(event.target.value)}
                  type="url"
                  value={linkDraft}
                />
                <OctantButton type="submit" variant="secondary">
                  Apply
                </OctantButton>
              </form>
            )}
          </div>
          <div className="rich-text-editor__group">
            <span aria-hidden="true" className="rich-text-editor__rule" />
            {[2, 3].map((level) => (
              <OctantButton
                aria-pressed={
                  state !== undefined && blockActive(state, schema.nodes.heading, { level })
                }
                data-overflow={level === 2 ? undefined : ""}
                key={level}
                onClick={() => run(toggleHeading(level))}
                onMouseDown={(event) => event.preventDefault()}
                type="button"
                variant="ghost"
              >
                {level === 2 ? "Heading" : "Subheading"}
              </OctantButton>
            ))}
          </div>
          <div className="rich-text-editor__group">
            {tool(
              "Bulleted list",
              <List aria-hidden="true" size={16} />,
              toggleList(schema.nodes.bullet_list),
              state !== undefined && inList(state, schema.nodes.bullet_list),
            )}
            {tool(
              "Numbered list",
              <ListOrdered aria-hidden="true" size={16} />,
              toggleList(schema.nodes.ordered_list),
              state !== undefined && inList(state, schema.nodes.ordered_list),
            )}
            {tool(
              "Checklist",
              <ListChecks aria-hidden="true" size={16} />,
              toggleList(schema.nodes.bullet_list, true),
            )}
            {quoteTool("overflow")}
            {codeBlockTool("overflow")}
            {inTable ? (
              <OctantButton
                aria-controls={openFlyout === "table" ? tableId : undefined}
                aria-expanded={openFlyout === "table"}
                aria-label="Table"
                onClick={() => toggleFlyout("table")}
                onMouseDown={(event) => event.preventDefault()}
                type="button"
                variant="ghost"
              >
                <TableIcon aria-hidden="true" size={16} />
                <span data-overflow="">Table</span>
                <ChevronDown aria-hidden="true" size={12} />
              </OctantButton>
            ) : (
              tableTool("overflow")
            )}
            {openFlyout !== "table" ? null : (
              <div
                aria-label="Table"
                aria-orientation="vertical"
                className="rich-text-editor__flyout"
                id={tableId}
                onKeyDown={onFlyoutKeyDown}
                role="toolbar"
              >
                {TABLE_TOOLS.map((entry) => (
                  <OctantButton
                    disabled={state === undefined || !entry.command(state)}
                    key={entry.label}
                    onClick={() => run(entry.command)}
                    onMouseDown={(event) => event.preventDefault()}
                    type="button"
                    variant="ghost"
                  >
                    {entry.label}
                  </OctantButton>
                ))}
              </div>
            )}
          </div>
          <div className="rich-text-editor__group" data-overflow="">
            <span aria-hidden="true" className="rich-text-editor__rule" />
            {undoTool("bar")}
            {redoTool("bar")}
          </div>
          <div className="rich-text-editor__group rich-text-editor__group--end">
            <span aria-hidden="true" className="rich-text-editor__rule" />
            <OctantIconButton
              aria-controls={openFlyout === "more" ? moreId : undefined}
              aria-expanded={openFlyout === "more"}
              className="rich-text-editor__more"
              label="More formatting"
              onClick={() => toggleFlyout("more")}
              onMouseDown={(event) => event.preventDefault()}
            >
              <Ellipsis aria-hidden="true" size={16} />
            </OctantIconButton>
            {markdownTool(true)}
            <OctantButton onClick={finish} type="button" variant="secondary">
              Done
            </OctantButton>
            {openFlyout !== "more" ? null : (
              <div
                aria-label="More formatting"
                aria-orientation="vertical"
                className="rich-text-editor__flyout rich-text-editor__more-tools"
                id={moreId}
                onKeyDown={onFlyoutKeyDown}
                role="toolbar"
              >
                {subheadingTool()}
                {strikethroughTool("panel")}
                {quoteTool("panel")}
                {codeBlockTool("panel")}
                {inTable ? null : tableTool("panel")}
                {undoTool("panel")}
                {redoTool("panel")}
                {markdownTool(false)}
              </div>
            )}
          </div>
        </div>
      </div>
      <div onPointerDown={() => setFlyout(undefined)} ref={mountRef} />
      {props.askBlockId === undefined || selectedText === "" ? null : (
        <SelectionAskBar part={{ kind: "text", blockId: props.askBlockId, quote: selectedText }} />
      )}
      {!menuShown ? null : (
        <div
          className="thread-mention__typeahead rich-text-editor__menu"
          style={menuPlace(viewRef.current, rootRef.current, menu.from)}
        >
          <OctantListbox
            activeDescendantId={`${menuId}-${String(activeIndex)}`}
            aria-label={menu.kind === "slash" ? "Insert" : "Artifacts and threads you can name"}
            as="ul"
            className="thread-mention__list"
            id={menuId}
          >
            {visibleItems.map((item, index) => (
              <Fragment key={item.id}>
                {item.group === undefined ||
                item.group === visibleItems[index - 1]?.group ? null : (
                  <li aria-hidden="true" className="rich-text-editor__menu-group">
                    {item.group}
                  </li>
                )}
                <li className="thread-mention__option" role="presentation">
                  <OctantListboxOption
                    id={`${menuId}-${String(index)}`}
                    onClick={() => {
                      const view = viewRef.current;
                      if (view !== undefined) item.run(view);
                      setMenu(undefined);
                    }}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setMenuIndex(index)}
                    selected={index === activeIndex}
                    variant={index === activeIndex ? "secondary" : "ghost"}
                  >
                    {item.icon === undefined ? null : (
                      <span className="rich-text-editor__menu-icon">{item.icon}</span>
                    )}
                    <span className="rich-text-editor__menu-label">{item.label}</span>
                    {item.meta === undefined ? null : (
                      <span className="thread-mention__meta">{item.meta}</span>
                    )}
                  </OctantListboxOption>
                </li>
              </Fragment>
            ))}
          </OctantListbox>
        </div>
      )}
      {notice === undefined ? null : (
        <p className="rich-text-editor__notice" role="status">
          {notice}
        </p>
      )}
    </div>
  );
}
