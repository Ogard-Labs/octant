// Puts two changes to a shared artifact together that were made at once, by
// block, and texts by paragraph. Whoever does it gets the same, so two of the
// owner's computers never make two versions of one. docs/design/
// connect-shared-artifacts.md, "Editing", owns the rules.

import type { CanvasBlock, CanvasDefinition } from "@octant/contracts";
import { CanvasPolicyRejected, validateCanvasDefinition } from "./canvasPolicy";
import {
  canvasBlockOwnSettings,
  sameCanvasValue,
  stableCanvasJson,
} from "./canvasSuggestionPolicy";
import { connectSharedSources } from "./connectSharedArtifact";

/** What of an artifact is shared, whether its ids are the owner's or those of the share. */
export type ConnectSharedContent = Pick<
  CanvasDefinition,
  "schemaVersion" | "title" | "designSystem" | "document" | "directions" | "blocks"
>;

/** Whether two say the same to a reader. The format that each is written in is no part of that. */
export const sameConnectShared = (
  { schemaVersion: _first, ...first }: ConnectSharedContent,
  { schemaVersion: _second, ...second }: ConnectSharedContent,
): boolean => sameCanvasValue(first, second);

export type ConnectSharedMerge<Made> =
  | {
      readonly kind: "merged";
      readonly made: Made;
      /** Blocks that stand twice now, or have a paragraph that does. */
      readonly twice: ReadonlyArray<CanvasBlock["blockId"]>;
      /** Blocks of the second whose change is not in it, since two of them cannot stand together. */
      readonly aside: ReadonlyArray<CanvasBlock["blockId"]>;
    }
  /** No artifact comes of it. The first stands as it is. */
  | { readonly kind: "first-stands" };

interface Versions {
  /** What both were made from. */
  readonly base: ConnectSharedContent;
  /** The one that is in the book. */
  readonly first: ConnectSharedContent;
  /** The one that came after it. */
  readonly second: ConnectSharedContent;
  readonly digestOf: (text: string) => string;
}

export function mergeConnectShared<Made>({
  takes,
  ...versions
}: Versions & {
  /** What Octant makes of it, or nothing when no artifact comes of it. */
  readonly takes: (content: ConnectSharedContent) => Made | undefined;
}): ConnectSharedMerge<Made> {
  // Some blocks cannot stand twice, such as two decks of the same slides.
  for (const whenBoth of ["keep-both", "keep-first"] as const) {
    const { aside, content, twice } = put(versions, whenBoth);
    const made = takes(content);
    if (made !== undefined) return { kind: "merged", made, twice, aside };
  }
  return { kind: "first-stands" };
}

/**
 * The same for two versions of the owner's own artifact, with what of it is
 * not shared: that is as in the second where that one changed it, it stands
 * where the second does, and it has every source that its blocks name.
 */
export function mergeConnectSharedOwn({
  base,
  digestOf,
  first,
  second,
}: Readonly<Record<"base" | "first" | "second", CanvasDefinition>> & {
  readonly digestOf: (text: string) => string;
}): ConnectSharedMerge<CanvasDefinition> {
  const field = <Field extends "presentation" | "agentEdits">(name: Field) =>
    sameCanvasValue(base[name], second[name]) ? first[name] : second[name];
  const presentation = field("presentation");
  const agentEdits = field("agentEdits");
  return mergeConnectShared({
    base,
    digestOf,
    first,
    second,
    takes: (content) => {
      try {
        return validateCanvasDefinition({
          ...content,
          provenance: second.provenance,
          sourceManifest: connectSharedSources(content.blocks, second, [first, base]),
          ...(presentation === undefined ? {} : { presentation }),
          ...(agentEdits === undefined ? {} : { agentEdits }),
        });
      } catch (error) {
        if (error instanceof CanvasPolicyRejected) return undefined;
        throw error;
      }
    },
  });
}

type BlockId = CanvasBlock["blockId"];

const same = (one: CanvasBlock, other: CanvasBlock): boolean =>
  sameCanvasValue(canvasBlockOwnSettings(one), canvasBlockOwnSettings(other));

const byId = ({ blocks }: ConnectSharedContent): ReadonlyMap<BlockId, CanvasBlock> =>
  new Map(blocks.map((block) => [block.blockId, block]));

function put(
  { base, digestOf, first, second }: Versions,
  whenBoth: "keep-both" | "keep-first",
): {
  readonly content: ConnectSharedContent;
  readonly twice: ReadonlyArray<BlockId>;
  readonly aside: ReadonlyArray<BlockId>;
} {
  const before = byId(base);
  const inFirst = byId(first);
  const inSecond = byId(second);
  const twice: BlockId[] = [];
  const aside: BlockId[] = [];
  const staying = new Map<BlockId, ReadonlyArray<CanvasBlock>>();
  for (const id of new Set([...inFirst.keys(), ...inSecond.keys()])) {
    const was = before.get(id);
    const one = inFirst.get(id);
    const other = inSecond.get(id);
    if (one === undefined || other === undefined) {
      // One of them deleted it, or never had it. What the other changed stays.
      const left = one ?? other;
      if (left !== undefined && (was === undefined || !same(was, left))) staying.set(id, [left]);
      continue;
    }
    if (same(one, other) || (was !== undefined && same(was, other))) {
      staying.set(id, [one]);
    } else if (was !== undefined && same(was, one)) {
      staying.set(id, [other]);
    } else if (whenBoth === "keep-first") {
      staying.set(id, [one]);
      aside.push(id);
    } else {
      const text = textOfBoth(was, one, other);
      if (text === undefined || text.twice) twice.push(id);
      staying.set(id, text === undefined ? [one, renamed(other, digestOf)] : [text.block]);
    }
  }
  const field = <Field extends "title" | "designSystem" | "document" | "directions">(
    name: Field,
  ): ConnectSharedContent[Field] =>
    sameCanvasValue(base[name], first[name]) ? second[name] : first[name];
  const designSystem = field("designSystem");
  const document = field("document");
  const directions = field("directions");
  return {
    content: {
      schemaVersion:
        first.schemaVersion > second.schemaVersion ? first.schemaVersion : second.schemaVersion,
      title: field("title"),
      ...(designSystem === undefined ? {} : { designSystem }),
      ...(document === undefined ? {} : { document }),
      ...(directions === undefined ? {} : { directions }),
      blocks: inOrder({ base, first, second, staying }),
    },
    twice,
    aside,
  };
}

/** The same block under another id, which is always the same for the same change. */
function renamed(block: CanvasBlock, digestOf: (text: string) => string): CanvasBlock {
  const digest = digestOf(stableCanvasJson(block)).slice(0, 12);
  return { ...block, blockId: `${block.blockId.slice(0, 100)}-${digest}` as BlockId };
}

/** The order of the first, unless only the second moved something. */
function inOrder({
  base,
  first,
  second,
  staying,
}: Omit<Versions, "digestOf"> & {
  readonly staying: ReadonlyMap<BlockId, ReadonlyArray<CanvasBlock>>;
}): ReadonlyArray<CanvasBlock> {
  const idsOf = ({ blocks }: ConnectSharedContent) => blocks.map(({ blockId }) => blockId);
  const was = idsOf(base);
  const moved = (content: ConnectSharedContent): boolean => {
    const now = idsOf(content);
    const there = new Set(now);
    const before = new Set(was);
    return (
      was.filter((id) => there.has(id)).join("|") !== now.filter((id) => before.has(id)).join("|")
    );
  };
  const bySecond = !moved(first) && moved(second);
  const order = idsOf(bySecond ? second : first).filter((id) => staying.has(id));
  const others = idsOf(bySecond ? first : second);
  others.forEach((id, at) => {
    if (!staying.has(id) || order.includes(id)) return;
    // After the nearest one before it that is there.
    const before = others.slice(0, at).findLast((each) => order.includes(each));
    order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, id);
  });
  const taken = new Set<BlockId>();
  return order.flatMap((id) =>
    (staying.get(id) ?? []).filter(({ blockId }) => {
      if (taken.has(blockId)) return false;
      taken.add(blockId);
      return true;
    }),
  );
}

// Texts.

/** One block with the changes of both, when they changed nothing but its text. */
function textOfBoth(
  was: CanvasBlock | undefined,
  one: CanvasBlock,
  other: CanvasBlock,
): { readonly block: CanvasBlock; readonly twice: boolean } | undefined {
  if (was?.kind !== "rich-text" && was?.kind !== "callout") return undefined;
  if (one.kind !== was.kind || other.kind !== was.kind) return undefined;
  const { text: firstText, ...first } = one;
  const { text: secondText, ...second } = other;
  const { text: baseText, ...rest } = was;
  // Of anything else that both changed, both blocks stay.
  if (!sameCanvasValue(rest, first) && !sameCanvasValue(rest, second)) return undefined;
  const merged = paragraphsOfBoth(
    paragraphs(baseText),
    paragraphs(firstText),
    paragraphs(secondText),
  );
  if (merged === undefined) return undefined;
  const text = merged.paragraphs.join("\n\n");
  const block = { ...(sameCanvasValue(rest, first) ? other : one), text };
  return { block, twice: merged.twice };
}

/** The paragraphs of a text. What stands between the marks of a code block is one. */
function paragraphs(text: string): ReadonlyArray<string> {
  const found: string[] = [];
  let lines: string[] = [];
  let fence: string | undefined;
  const end = () => {
    if (lines.length > 0) found.push(lines.join("\n"));
    lines = [];
  };
  for (const line of text.split("\n")) {
    const mark = /^ {0,3}(`{3,}|~{3,})/u.exec(line)?.[1];
    if (fence === undefined && line.trim() === "") {
      end();
      continue;
    }
    lines.push(line);
    if (mark === undefined) continue;
    if (fence === undefined) fence = mark;
    else if (mark.startsWith(fence)) fence = undefined;
  }
  end();
  return found;
}

/** Above this it takes too long to compare them, and the whole of it counts as changed. */
const MOST_COMPARED = 1_000_000;

/** For each item of the one, which of the other it is, of the longest run that both have in order. */
function matched(
  one: ReadonlyArray<string>,
  other: ReadonlyArray<string>,
): ReadonlyMap<number, number> {
  const width = other.length + 1;
  const lengths = new Uint32Array((one.length + 1) * width);
  const at = (row: number, column: number) => lengths[row * width + column] ?? 0;
  for (let row = one.length - 1; row >= 0; row -= 1) {
    for (let column = other.length - 1; column >= 0; column -= 1) {
      lengths[row * width + column] =
        one[row] === other[column]
          ? at(row + 1, column + 1) + 1
          : Math.max(at(row + 1, column), at(row, column + 1));
    }
  }
  const found = new Map<number, number>();
  for (let row = 0, column = 0; row < one.length && column < other.length;) {
    if (one[row] === other[column]) {
      found.set(row, column);
      row += 1;
      column += 1;
    } else if (at(row + 1, column) >= at(row, column + 1)) row += 1;
    else column += 1;
  }
  return found;
}

/** What somebody made of a text: what stands for each paragraph, and what was added before it. */
interface TextChange {
  readonly instead: ReadonlyArray<ReadonlyArray<string>>;
  /** One more than there were paragraphs: the last is what was added at the end. */
  readonly added: ReadonlyArray<ReadonlyArray<string>>;
}

function changeOf(base: ReadonlyArray<string>, changed: ReadonlyArray<string>): TextChange {
  const instead: string[][] = base.map(() => []);
  const added: string[][] = [...base.map(() => []), []];
  let [baseAt, changedAt] = [0, 0];
  const upTo = (baseTo: number, changedTo: number) => {
    // Each stands for the one at its place, and what there is more of was added.
    for (const paragraph of changed.slice(changedAt, changedTo)) {
      (baseAt < baseTo ? instead[baseAt] : added[baseTo])?.push(paragraph);
      baseAt = Math.min(baseAt + 1, baseTo);
    }
    [baseAt, changedAt] = [baseTo, changedTo];
  };
  for (const [at, to] of matched(base, changed)) {
    upTo(at, to);
    upTo(at + 1, to + 1);
  }
  upTo(base.length, changed.length);
  return { instead, added };
}

const sameTexts = (one: ReadonlyArray<string>, other: ReadonlyArray<string>): boolean =>
  one.length === other.length && one.every((each, at) => each === other[at]);

function paragraphsOfBoth(
  base: ReadonlyArray<string>,
  first: ReadonlyArray<string>,
  second: ReadonlyArray<string>,
): { readonly paragraphs: ReadonlyArray<string>; readonly twice: boolean } | undefined {
  if (base.length * Math.max(first.length, second.length) > MOST_COMPARED) return undefined;
  const one = changeOf(base, first);
  const other = changeOf(base, second);
  const merged: string[] = [];
  let twice = false;
  one.added.forEach((added, at) => {
    const alsoAdded = other.added[at] ?? [];
    merged.push(...added, ...(sameTexts(added, alsoAdded) ? [] : alsoAdded));
    const was = base.slice(at, at + 1);
    const now = one.instead[at] ?? [];
    const alsoNow = other.instead[at] ?? [];
    if (sameTexts(now, alsoNow) || sameTexts(alsoNow, was)) merged.push(...now);
    else if (sameTexts(now, was)) merged.push(...alsoNow);
    else {
      // What one deleted and the other changed is one of these alone.
      merged.push(...now, ...alsoNow);
      if (now.length > 0 && alsoNow.length > 0) twice = true;
    }
  });
  return { paragraphs: merged, twice };
}
