import {
  officeFields,
  replaceOfficeField,
  sameField,
  selectionLabel,
  slideBreak,
  slideFields,
  type Field,
  type OfficeSelection,
} from "./officeSelection";
import { cellAddress } from "./workbookSelection";

/** A place in one copy of the file: what the preview would select, and its field. */
export interface OfficePlace {
  readonly selection: OfficeSelection;
  readonly field: Field;
}

/** What stands at the same number in another copy of the file. It may be another text. */
export function officePlaceAt(
  source: string,
  { selection, field }: OfficePlace,
): OfficePlace | undefined {
  const fields = officeFields(source, selection);
  const there = fields.find((entry) => sameField(entry, field));
  if (!there) return undefined;
  switch (selection.kind) {
    case "document":
      return { selection: { ...selection, text: there.value }, field: there };
    case "workbook":
      return { selection, field: there };
    case "slides":
      return { selection: { ...selection, notes: fields.at(-1)?.value ?? "" }, field: there };
  }
}

/** Where each part stands, with no place for one that stands twice. */
function placesOf(parts: readonly string[]): ReadonlyMap<string, number | undefined> {
  const places = new Map<string, number | undefined>();
  parts.forEach((part, index) => places.set(part, places.has(part) ? undefined : index));
  return places;
}

/** A blank line or cell, or a slide with no notes, says nothing about where it stands. */
const filled = (parts: readonly string[]) => parts.filter((words) => /[\p{L}\p{N}]/u.test(words));

/** The length from which words tell a place by themselves. A number or a status can come up again by chance. */
const PHRASE = 16;

/**
 * Where a part of a file stands in a newer copy of it: a paragraph, a slide, a
 * row, or a cell in its row. Undefined when that is not certain, so a person's
 * text never lands on another part that came to hold the same words.
 *
 * The parts that stand once in both copies are landmarks. With as many parts
 * between the two nearest as before, the part keeps its turn there, whatever
 * words it holds now: the caller compares them. With parts added or taken out
 * between them, it must be a landmark itself, and either still stand beside the
 * same one or have moved in a file that is otherwise as it was. A cell never
 * moves in its row: the same value under another heading is another value.
 */
export function placeNow(
  before: readonly string[],
  after: readonly string[],
  at: number,
  cells = false,
): number | undefined {
  const part = before[at];
  if (part === undefined) return undefined;
  const old = placesOf(before);
  const now = placesOf(after);
  const landmark = (index: number): number | undefined => {
    const words = before[index];
    return words === undefined || old.get(words) === undefined ? undefined : now.get(words);
  };
  let above = at - 1;
  while (above >= 0 && landmark(above) === undefined) above--;
  let below = at + 1;
  while (below < before.length && landmark(below) === undefined) below++;
  const top = landmark(above) ?? -1;
  const bottom = landmark(below) ?? after.length;
  if (top < bottom && bottom - top === below - above) {
    const turn = top + at - above;
    // The whole part standing elsewhere means that another one has its turn.
    if (after[turn] !== part) return after.includes(part) ? undefined : turn;
    // Words that stand twice, as a status does, go by what stands above them.
    const over = (parts: readonly string[], index: number) => filled(parts.slice(0, index)).at(-1);
    return cells || landmark(at) !== undefined || over(before, at) === over(after, turn)
      ? turn
      : undefined;
  }
  const moved = landmark(at);
  if (moved === undefined) return undefined;
  const same = (from: number, to: number) =>
    before.slice(from, to).every((words, index) => words === after[from + index + moved - at]);
  if (moved - top === at - above && same(above + 1, at)) return moved;
  // A label stands above its text, so what stands below says less: in a table,
  // a new row can end in the same words. It counts while the parts between the
  // landmarks differ by one at most, blank ones aside.
  const added =
    filled(after.slice(top + 1, bottom)).length - filled(before.slice(above + 1, below)).length;
  if (Math.abs(added) < 2 && bottom - moved === below - at && same(at + 1, below)) return moved;
  const rest = after.filter((_, index) => index !== moved);
  return !cells &&
    before.length === after.length &&
    before.every((words, index) => index === at || words === rest[index < at ? index : index - 1])
    ? moved
    : undefined;
}

/** A paragraph, or a row or slide with its own parts, down to the places a person edits. */
interface Part {
  readonly text: string;
  readonly parts?: () => readonly Part[];
  readonly place?: () => OfficePlace | undefined;
}

/** Canonical CSV, cut at a separator that stands outside quotes. */
function cut(csv: string, separator: "," | "\n"): string[] {
  const parts: string[] = [];
  let start = 0;
  let quoted = false;
  for (let i = 0; i < csv.length; i++) {
    if (csv[i] === '"') quoted = !quoted;
    else if (!quoted && csv[i] === separator) {
      parts.push(csv.slice(start, i));
      start = i + 1;
    }
  }
  return [...parts, csv.slice(start)];
}

/**
 * A slide's lines, each with the places on it: one, or a table row's cells by
 * column. The notes come first. Every slide has them, so what is added to the
 * slide never hides which they are.
 */
function slideLines(
  source: string,
  selection: Extract<OfficeSelection, { kind: "slides" }>,
): Part[] {
  const fields = slideFields(source, selection.slide);
  const notes = fields.at(-1)?.value ?? "";
  const lines: { readonly row: string | undefined; readonly cells: Part[] }[] = [];
  for (const field of [...fields.slice(-1), ...fields.slice(0, -1)]) {
    const { identity, tableCell: at } = field;
    // The numbers say where on the slide a place stands, which is what may have
    // changed. What it is and the host's own identity stay.
    const mark = field.speakerNotes ? "> " : field.label === "Title" ? "# " : "- ";
    const kind = identity?.replace(/\d[\d.]*\//, "") ?? mark;
    const row = at && `${at.table}.${at.row}`;
    let line = lines.at(-1);
    if (!line || !row || line.row !== row) lines.push((line = { row, cells: [] }));
    while (at && line.cells.length < at.column - 1) line.cells.push({ text: "" });
    line.cells.push({
      text: kind + field.value,
      place: () => ({ selection: { ...selection, notes }, field }),
    });
  }
  return lines.map(({ cells }) => ({
    text: cells.map(({ text }) => text).join("\n"),
    parts: () => cells,
  }));
}

/** The one place of a paragraph or a cell. */
function onlyPlace(source: string, selection: OfficeSelection): OfficePlace | undefined {
  const [field] = officeFields(source, selection);
  return field && { selection, field };
}

function outline(source: string, selection: OfficeSelection): readonly Part[] {
  switch (selection.kind) {
    case "document":
      return source.split("\n").map((text, index) => ({
        text,
        place: () => onlyPlace(source, { ...selection, index, text }),
      }));
    case "workbook":
      return cut(source, "\n").map((text, y) => ({
        text,
        parts: () =>
          cut(text, ",").map((value, x) => {
            const workbookCell = { ...selection.workbookCell, row: y + 1, column: x + 1 };
            const address = cellAddress(y + 1, x + 1);
            return {
              text: value,
              place: () => onlyPlace(source, { ...selection, workbookCell, address }),
            };
          }),
      }));
    case "slides":
      return source.split(slideBreak).map((text, index) => ({
        text,
        parts: () => slideLines(source, { ...selection, slide: index + 1 }),
      }));
  }
}

/** The steps from the whole file to a place: its paragraph, its row and cell, or its slide, line and cell. */
function steps(parts: readonly Part[], { selection, field }: OfficePlace): readonly number[] {
  switch (selection.kind) {
    case "document":
      return [selection.index];
    case "workbook":
      return [selection.workbookCell.row - 1, selection.workbookCell.column - 1];
    case "slides": {
      const cells = (line: Part | undefined) =>
        line?.parts?.().map((cell) => cell.place?.()?.field) ?? [];
      const has = (entry: Field | undefined) => entry !== undefined && sameField(entry, field);
      const lines = parts[selection.slide - 1]?.parts?.() ?? [];
      const line = lines.findIndex((entry) => cells(entry).some(has));
      return [selection.slide - 1, line, cells(lines[line]).findIndex(has)];
    }
  }
}

function times(parts: readonly Part[], text: string): number {
  let count = 0;
  for (const part of parts)
    count += part.parts ? times(part.parts(), text) : Number(part.text === text);
  return count;
}

const texts = (part: Part): readonly string[] => part.parts?.().map(({ text }) => text) ?? [];

/**
 * Whether a row or a slide that changed is still the same one, by its other
 * words. Those that stand once in both copies tell: they say yes where it kept
 * them, and no where they stand in another one now, or did before. With none of
 * them, any word it kept will do. Undefined when it kept no words at all.
 */
function stayed(
  mine: readonly string[],
  theirs: readonly string[],
  tells: (words: string) => boolean,
): boolean | undefined {
  const [old, now] = [filled(mine), filled(theirs)];
  const kept = old.filter((words) => now.includes(words));
  const told = kept.filter(tells).length;
  const strayed = [...old, ...now].filter(tells).length - told * 2;
  if (told + strayed > 0) return told > strayed;
  return kept.length > 0 || undefined;
}

/** Where the words of a place certainly stand in another copy of the file. */
function placeOf(
  before: string,
  after: string,
  { selection, field }: OfficePlace,
): OfficePlace | undefined {
  const old = outline(before, selection);
  const now = outline(after, selection);
  const path = steps(old, { selection, field });
  let from: Part = { text: before, parts: () => old };
  let to: Part = { text: after, parts: () => now };
  /** The rows or slides that `from` and `to` stand among. */
  let among: readonly (readonly Part[])[] = [];
  let known = true;
  for (const [depth, at] of path.entries()) {
    const [mine, theirs] = [texts(from), texts(to)];
    const index = placeNow(mine, theirs, at, depth > 0 && depth === path.length - 1);
    const parts = [from.parts?.() ?? [], to.parts?.() ?? []] as const;
    const part = parts[0][at];
    const other = index === undefined ? undefined : parts[1][index];
    if (!part || !other) return undefined;
    if (depth > 0 && from.text !== to.text) {
      const once = among.map((rows) => placesOf(rows.flatMap(texts)));
      const same = stayed(
        mine.filter((_, place) => place !== at),
        theirs.filter((_, place) => place !== index),
        (words) => once.every((places) => places.get(words) !== undefined),
      );
      if (same === false) return undefined;
      // With no other words left, only the place itself can tell: the row's own
      // label, the slide's own title (its notes come first), or a phrase.
      const label = filled(mine.slice(selection.kind === "slides" && depth === 1 ? 1 : 0, at));
      if (!same && label.length > 0 && field.value.length < PHRASE) return undefined;
      known &&= same === true;
    }
    among = parts;
    [from, to] = [part, other];
  }
  const place = to.place?.();
  if (!place || to.text !== from.text || place.field.value !== field.value) return undefined;
  const sameNumber =
    selectionLabel(place.selection) === selectionLabel(selection) && sameField(place.field, field);
  if (known && sameNumber) return place;
  // Without its number a place is told by its words, which then stand once.
  const once = [old, now].every((parts) => times(parts, from.text) === 1);
  return once && filled([from.text]).length > 0 ? place : undefined;
}

/**
 * Where a change belongs in a newer copy of the file, or undefined when that is
 * not certain: a person's text is only ever written to the place they edited.
 * The place may hold the change already, after a save nobody heard the answer
 * to. Otherwise it must still hold the words the change was made to.
 */
export function officePlaceNow(
  before: string,
  after: string,
  place: OfficePlace,
  change: string,
): OfficePlace | undefined {
  const changed = replaceOfficeField(before, place.selection, place.field, change);
  return (
    placeOf(changed, after, { ...place, field: { ...place.field, value: change } }) ??
    placeOf(before, after, place)
  );
}
