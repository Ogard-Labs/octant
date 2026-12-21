import {
  baseKeymap,
  chainCommands,
  exitCode,
  setBlockType,
  toggleMark,
  wrapIn,
} from "prosemirror-commands";
import { redo, undo } from "prosemirror-history";
import {
  InputRule,
  inputRules,
  textblockTypeInputRule,
  wrappingInputRule,
} from "prosemirror-inputrules";
import { keymap } from "prosemirror-keymap";
import type { MarkType, Node as ProseNode, NodeType } from "prosemirror-model";
import { liftListItem, sinkListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import {
  Selection,
  TextSelection,
  type Command,
  type EditorState,
  type Plugin,
  type Transaction,
} from "prosemirror-state";
import { richTextSchema as schema } from "./richTextSchema";

/** Whether the selection's text wears the mark, for a toolbar button's pressed state. */
export function markActive(state: EditorState, type: MarkType): boolean {
  const { from, $from, to, empty } = state.selection;
  if (empty) return type.isInSet(state.storedMarks ?? $from.marks()) !== undefined;
  return state.doc.rangeHasMark(from, to, type);
}

/** The textblock the selection starts in, and whether it is the given kind. */
export function blockActive(
  state: EditorState,
  type: NodeType,
  attrs?: Readonly<Record<string, unknown>>,
): boolean {
  const parent = state.selection.$from.parent;
  if (parent.type !== type) return false;
  return Object.entries(attrs ?? {}).every(([key, value]) => parent.attrs[key] === value);
}

function ancestor(state: EditorState, type: NodeType): ProseNode | undefined {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type === type) return node;
  }
  return undefined;
}

export function inList(state: EditorState, type: NodeType): boolean {
  return ancestor(state, type) !== undefined;
}

/** A paragraph becomes the heading, and the heading becomes a paragraph again. */
export function toggleHeading(level: number): Command {
  return (state, dispatch) =>
    blockActive(state, schema.nodes.heading, { level })
      ? setBlockType(schema.nodes.paragraph)(state, dispatch)
      : setBlockType(schema.nodes.heading, { level })(state, dispatch);
}

/** Wraps the selection in a list, or lifts it out of the list it is in. */
export function toggleList(type: NodeType, task = false): Command {
  return (state, dispatch) => {
    if (inList(state, type) && !task) return liftListItem(schema.nodes.list_item)(state, dispatch);
    if (task) return toggleTask(state, dispatch);
    return wrapInList(type)(state, dispatch);
  };
}

/** A list item becomes a task with an open box, and a task an ordinary item again. */
const toggleTask: Command = (state, dispatch) => {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const node = $from.node(depth);
    if (node.type !== schema.nodes.list_item) continue;
    if (dispatch !== undefined) {
      dispatch(
        state.tr.setNodeMarkup($from.before(depth), undefined, {
          ...node.attrs,
          checked: node.attrs["checked"] === null ? false : null,
        }),
      );
    }
    return true;
  }
  if (!wrapInList(schema.nodes.bullet_list)(state)) return false;
  if (dispatch === undefined) return true;
  let next = state;
  wrapInList(schema.nodes.bullet_list)(state, (tr) => {
    next = state.apply(tr);
    dispatch(tr);
  });
  return toggleTask(next, dispatch);
};

export function toggleCodeBlock(): Command {
  return (state, dispatch) =>
    blockActive(state, schema.nodes.code_block)
      ? setBlockType(schema.nodes.paragraph)(state, dispatch)
      : setBlockType(schema.nodes.code_block)(state, dispatch);
}

export const wrapInQuote: Command = (state, dispatch) =>
  wrapIn(schema.nodes.blockquote)(state, dispatch);

/** Links the selected text, or the word at the cursor, to the address. */
export function setLink(href: string): Command {
  return (state, dispatch) => {
    const { from, to, empty } = state.selection;
    if (empty) return false;
    if (dispatch !== undefined) {
      dispatch(
        state.tr
          .removeMark(from, to, schema.marks.link)
          .addMark(from, to, schema.marks.link.create({ href, title: null })),
      );
    }
    return true;
  };
}

export const removeLink: Command = (state, dispatch) => {
  const { from, to } = state.selection;
  if (!state.doc.rangeHasMark(from, to, schema.marks.link)) return false;
  if (dispatch !== undefined) dispatch(state.tr.removeMark(from, to, schema.marks.link));
  return true;
};

// ── Tables ────────────────────────────────────────────────────────────────

function emptyRow(columns: number): ProseNode {
  return schema.nodes.table_row.create(
    undefined,
    Array.from({ length: columns }, () => schema.nodes.table_cell.create()),
  );
}

/** A table of two columns, a header row and one row, after the selection's block. */
export const insertTable: Command = (state, dispatch) => {
  const table = schema.nodes.table.create({ align: [null, null] }, [
    schema.nodes.table_row.create(undefined, [
      schema.nodes.table_cell.create(undefined, schema.text("Column 1")),
      schema.nodes.table_cell.create(undefined, schema.text("Column 2")),
    ]),
    emptyRow(2),
  ]);
  const { $from } = state.selection;
  const after = $from.depth === 0 ? $from.pos : $from.after(1);
  if (dispatch !== undefined) {
    const tr = state.tr.insert(after, table);
    dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(after + 4))).scrollIntoView());
  }
  return true;
};

interface CellPlace {
  readonly tablePos: number;
  readonly table: ProseNode;
  readonly row: number;
  readonly column: number;
}

function cellPlace(state: EditorState): CellPlace | undefined {
  const { $from } = state.selection;
  for (let depth = $from.depth; depth > 2; depth -= 1) {
    if ($from.node(depth).type !== schema.nodes.table_cell) continue;
    return {
      tablePos: $from.before(depth - 2),
      table: $from.node(depth - 2),
      row: $from.index(depth - 2),
      column: $from.index(depth - 1),
    };
  }
  return undefined;
}

function rebuildTable(
  state: EditorState,
  place: CellPlace,
  rows: ReadonlyArray<ReadonlyArray<ProseNode>>,
  align: ReadonlyArray<unknown>,
  focus: { readonly row: number; readonly column: number },
  dispatch: ((tr: Transaction) => void) | undefined,
): boolean {
  if (rows.length === 0 || (rows[0]?.length ?? 0) === 0) return false;
  if (dispatch === undefined) return true;
  const table = schema.nodes.table.create(
    { align: [...align] },
    rows.map((cells) => schema.nodes.table_row.create(undefined, [...cells])),
  );
  const tr = state.tr.replaceWith(place.tablePos, place.tablePos + place.table.nodeSize, table);
  let pos = place.tablePos + 1;
  table.forEach((row, _offset, rowIndex) => {
    if (rowIndex < focus.row) pos += row.nodeSize;
  });
  pos += 1;
  table.child(focus.row).forEach((cell, _offset, columnIndex) => {
    if (columnIndex < focus.column) pos += cell.nodeSize;
  });
  dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(pos + 1))).scrollIntoView());
  return true;
}

function tableRows(table: ProseNode): ProseNode[][] {
  const rows: ProseNode[][] = [];
  table.forEach((row) => {
    const cells: ProseNode[] = [];
    row.forEach((cell) => cells.push(cell));
    rows.push(cells);
  });
  return rows;
}

function tableAlign(table: ProseNode): unknown[] {
  const align: unknown = table.attrs["align"];
  return Array.isArray(align) ? [...align] : [];
}

export const addRowAfter: Command = (state, dispatch) => {
  const place = cellPlace(state);
  if (place === undefined) return false;
  const rows = tableRows(place.table);
  const columns = rows[0]?.length ?? 0;
  const row = Array.from({ length: columns }, () => schema.nodes.table_cell.create());
  rows.splice(place.row + 1, 0, row);
  return rebuildTable(
    state,
    place,
    rows,
    tableAlign(place.table),
    { row: place.row + 1, column: place.column },
    dispatch,
  );
};

export const addColumnAfter: Command = (state, dispatch) => {
  const place = cellPlace(state);
  if (place === undefined) return false;
  const rows = tableRows(place.table).map((cells) => {
    const next = [...cells];
    next.splice(place.column + 1, 0, schema.nodes.table_cell.create());
    return next;
  });
  const align = tableAlign(place.table);
  align.splice(place.column + 1, 0, null);
  return rebuildTable(
    state,
    place,
    rows,
    align,
    { row: place.row, column: place.column + 1 },
    dispatch,
  );
};

export const deleteRow: Command = (state, dispatch) => {
  const place = cellPlace(state);
  if (place === undefined || place.table.childCount <= 1) return false;
  const rows = tableRows(place.table);
  rows.splice(place.row, 1);
  return rebuildTable(
    state,
    place,
    rows,
    tableAlign(place.table),
    { row: Math.min(place.row, rows.length - 1), column: place.column },
    dispatch,
  );
};

export const deleteColumn: Command = (state, dispatch) => {
  const place = cellPlace(state);
  if (place === undefined || place.table.child(0).childCount <= 1) return false;
  const rows = tableRows(place.table).map((cells) => cells.filter((_, i) => i !== place.column));
  const align = tableAlign(place.table).filter((_, i) => i !== place.column);
  const columns = rows[0]?.length ?? 1;
  return rebuildTable(
    state,
    place,
    rows,
    align,
    { row: place.row, column: Math.min(place.column, columns - 1) },
    dispatch,
  );
};

/** Tab moves to the next cell, and from the last cell adds a row. */
function moveCell(direction: 1 | -1): Command {
  return (state, dispatch) => {
    const place = cellPlace(state);
    if (place === undefined) return false;
    const columns = place.table.child(0).childCount;
    const index = place.row * columns + place.column + direction;
    if (index < 0) return true;
    if (index >= place.table.childCount * columns) return addRowAfter(state, dispatch);
    const row = Math.floor(index / columns);
    const column = index % columns;
    if (dispatch === undefined) return true;
    let pos = place.tablePos + 1;
    for (let r = 0; r < row; r += 1) pos += place.table.child(r).nodeSize;
    pos += 1;
    for (let c = 0; c < column; c += 1) pos += place.table.child(row).child(c).nodeSize;
    const cell = place.table.child(row).child(column);
    dispatch(
      state.tr.setSelection(TextSelection.create(state.doc, pos + 1, pos + 1 + cell.content.size)),
    );
    return true;
  };
}

// ── Keys and input rules ──────────────────────────────────────────────────

function markInputRule(pattern: RegExp, type: MarkType): InputRule {
  return new InputRule(pattern, (state, match, start, end) => {
    const inner = match[1];
    if (inner === undefined || inner === "") return null;
    return state.tr
      .replaceWith(start, end, schema.text(inner, [type.create()]))
      .removeStoredMark(type);
  });
}

/** Markdown typed as Markdown turns into what it means. */
export function richTextInputRules(): Plugin {
  return inputRules({
    rules: [
      wrappingInputRule(/^\s*>\s$/, schema.nodes.blockquote),
      wrappingInputRule(/^\s*([-+*])\s$/, schema.nodes.bullet_list),
      wrappingInputRule(
        /^(\d+)\.\s$/,
        schema.nodes.ordered_list,
        (match) => ({ start: Number(match[1]) }),
        (match, node) => node.childCount + Number(node.attrs["start"]) === Number(match[1]),
      ),
      textblockTypeInputRule(/^(#{1,6})\s$/, schema.nodes.heading, (match) => ({
        level: match[1]?.length ?? 2,
      })),
      textblockTypeInputRule(/^```([A-Za-z0-9+#._-]*)\s$/, schema.nodes.code_block, (match) => ({
        language: match[1] ?? "",
      })),
      new InputRule(/^\[( |x)\]\s$/, (state, match, start, end) => {
        const { $from } = state.selection;
        const item = $from.depth >= 2 ? $from.node($from.depth - 1) : undefined;
        if (item?.type !== schema.nodes.list_item) return null;
        return state.tr.delete(start, end).setNodeMarkup($from.before($from.depth - 1), undefined, {
          ...item.attrs,
          checked: match[1] === "x",
        });
      }),
      markInputRule(/\*\*([^*\s][^*]*)\*\*$/, schema.marks.strong),
      markInputRule(/(?<![*\w])\*([^*\s][^*]*)\*$/, schema.marks.em),
      markInputRule(/~~([^~\s][^~]*)~~$/, schema.marks.strike),
      markInputRule(/`([^`\s][^`]*)`$/, schema.marks.code),
    ],
  });
}

const insertHardBreak: Command = (state, dispatch) => {
  if (dispatch !== undefined) {
    dispatch(state.tr.replaceSelectionWith(schema.nodes.hard_break.create()).scrollIntoView());
  }
  return true;
};

/** The editor's keys: Markdown's marks and blocks, lists, tables, and history. */
export function richTextKeymaps(): ReadonlyArray<Plugin> {
  return [
    keymap({
      "Mod-z": undo,
      "Shift-Mod-z": redo,
      "Mod-y": redo,
      "Mod-b": toggleMark(schema.marks.strong),
      "Mod-i": toggleMark(schema.marks.em),
      "Mod-e": toggleMark(schema.marks.code),
      "Shift-Mod-x": toggleMark(schema.marks.strike),
      "Mod-Alt-0": setBlockType(schema.nodes.paragraph),
      "Mod-Alt-1": toggleHeading(1),
      "Mod-Alt-2": toggleHeading(2),
      "Mod-Alt-3": toggleHeading(3),
      "Shift-Mod-7": toggleList(schema.nodes.ordered_list),
      "Shift-Mod-8": toggleList(schema.nodes.bullet_list),
      "Shift-Mod-9": toggleList(schema.nodes.bullet_list, true),
      "Shift-Mod-b": wrapInQuote,
      "Shift-Enter": chainCommands(exitCode, insertHardBreak),
      Enter: splitListItem(schema.nodes.list_item),
      Tab: chainCommands(moveCell(1), sinkListItem(schema.nodes.list_item)),
      "Shift-Tab": chainCommands(moveCell(-1), liftListItem(schema.nodes.list_item)),
    }),
    keymap(baseKeymap),
  ];
}

/** The cursor at the document's end, where a newly opened editor starts. */
export function selectionAtEnd(doc: ProseNode): Selection {
  return Selection.atEnd(doc);
}
