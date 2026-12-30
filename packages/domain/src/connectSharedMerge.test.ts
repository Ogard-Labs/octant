import { CANVAS_SCHEMA_VERSION, type CanvasDefinition } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { validateCanvasDefinition, CanvasPolicyRejected } from "./canvasPolicy";
import { numbersFrom } from "./connectLibrary.test-support";
import { artifactOfHome, digestOf } from "./connectSharedArtifact.test-support";
import {
  mergeConnectShared,
  mergeConnectSharedOwn,
  sameConnectShared,
  type ConnectSharedContent,
} from "./connectSharedMerge";

const at = (blockId: string) => ({ blockId, schemaVersion: CANVAS_SCHEMA_VERSION });
const words = (blockId: string, ...paragraphs: ReadonlyArray<string>) => ({
  ...at(blockId),
  kind: "rich-text",
  text: paragraphs.join("\n\n"),
});
const status = (blockId: string, label: string) => ({
  ...at(blockId),
  kind: "status",
  label,
  value: "So",
  tone: "info",
});

const artifact = (
  blocks: ReadonlyArray<object>,
  change: Readonly<Record<string, unknown>> = {},
): CanvasDefinition =>
  artifactOfHome({ directions: undefined, designSystem: undefined, ...change, blocks });

const takes = (content: ConnectSharedContent): CanvasDefinition | undefined => {
  try {
    const { agentEdits, presentation, provenance, sourceManifest } = artifactOfHome();
    return validateCanvasDefinition({
      ...content,
      provenance,
      sourceManifest,
      presentation,
      agentEdits,
    });
  } catch (error) {
    if (error instanceof CanvasPolicyRejected) return undefined;
    throw error;
  }
};

const merged = (base: CanvasDefinition, first: CanvasDefinition, second: CanvasDefinition) => {
  const result = mergeConnectShared({ base, first, second, digestOf, takes });
  if (result.kind !== "merged") throw new Error("No artifact came of it.");
  return result;
};

const says = ({ blocks }: Pick<CanvasDefinition, "blocks">): ReadonlyArray<string> =>
  blocks.map((block) =>
    block.kind === "rich-text" ? block.text : block.kind === "status" ? block.label : block.kind,
  );

describe("two that say the same", () => {
  it("do so whichever format each is written in, and not when one word is another", () => {
    const content = { title: "Lighthouse", blocks: artifact([words("a", "One")]).blocks };
    const one = { ...content, schemaVersion: CANVAS_SCHEMA_VERSION } as ConnectSharedContent;
    const older: ConnectSharedContent = { ...one, schemaVersion: 1 };
    expect(sameConnectShared(one, older)).toBe(true);
    expect(sameConnectShared(one, { ...older, title: "A lighthouse" })).toBe(false);
    const { blocks } = artifact([words("a", "Two")]);
    expect(sameConnectShared(one, { ...older, blocks })).toBe(false);
  });
});

describe("two changes at once", () => {
  const base = artifact([words("a", "One"), words("b", "Two"), status("c", "Three")]);

  it("are both there when they are to different blocks", () => {
    const first = artifact([words("a", "One, by Ben"), words("b", "Two"), status("c", "Three")]);
    const second = artifact([words("a", "One"), words("b", "Two"), status("c", "Three, by Cara")]);
    const { aside, made, twice } = merged(base, first, second);
    expect(says(made)).toEqual(["One, by Ben", "Two", "Three, by Cara"]);
    expect([twice, aside]).toEqual([[], []]);
  });

  it("count once when they are the same", () => {
    const changed = artifact([words("a", "Same"), words("b", "Two"), status("c", "Same too")]);
    expect(merged(base, changed, changed)).toEqual({
      kind: "merged",
      made: changed,
      twice: [],
      aside: [],
    });
  });

  it("stand beside each other where both changed one block, first the one in the book", () => {
    const first = artifact([words("a", "One"), words("b", "Two"), status("c", "By Ben")]);
    const second = artifact([words("a", "One"), words("b", "Two"), status("c", "By Cara")]);
    const { made, twice } = merged(base, first, second);
    expect(says(made)).toEqual(["One", "Two", "By Ben", "By Cara"]);
    expect(twice).toEqual(["c"]);
    // Whoever does it calls the second one the same, and not as anything else.
    expect(made.blocks.map(({ blockId }) => blockId)).toEqual(
      merged(base, first, second).made.blocks.map(({ blockId }) => blockId),
    );
    expect(made.blocks[3]?.blockId).toMatch(/^c-[0-9a-f]{12}$/u);
  });

  it("stay both where each added something at the same place", () => {
    const first = artifact([...base.blocks, words("d", "By Ben")]);
    const second = artifact([...base.blocks, words("e", "By Cara")]);
    const { made, twice } = merged(base, first, second);
    expect(says(made)).toEqual(["One", "Two", "Three", "By Cara", "By Ben"]);
    expect(twice).toEqual([]);
  });

  it("delete what one deleted, but not what the other changed meanwhile", () => {
    const first = artifact([words("b", "Two"), status("c", "Three")]);
    const untouched = artifact([
      words("a", "One"),
      words("b", "Two, by Cara"),
      status("c", "Three"),
    ]);
    expect(says(merged(base, first, untouched).made)).toEqual(["Two, by Cara", "Three"]);
    const changed = artifact([words("a", "One, by Cara"), words("b", "Two"), status("c", "Three")]);
    expect(says(merged(base, first, changed).made)).toEqual(["One, by Cara", "Two", "Three"]);
    expect(says(merged(base, changed, first).made)).toEqual(["One, by Cara", "Two", "Three"]);
  });

  it("have the order of the one in the book, unless only the other moved something", () => {
    const moved = artifact([status("c", "Three"), words("a", "One"), words("b", "Two")]);
    const other = artifact([words("b", "Two"), words("a", "One"), status("c", "Three")]);
    expect(says(merged(base, moved, other).made)).toEqual(["Three", "One", "Two"]);
    expect(says(merged(base, base, other).made)).toEqual(["Two", "One", "Three"]);
    const added = artifact([
      words("a", "One"),
      words("n", "New"),
      words("b", "Two"),
      status("c", "Three"),
    ]);
    expect(says(merged(base, added, moved).made)).toEqual(["Three", "One", "New", "Two"]);
    expect(says(merged(base, moved, added).made)).toEqual(["Three", "One", "New", "Two"]);
  });

  it("take the title and the header from whoever changed them, or else from the book", () => {
    const { blocks } = base;
    const titled = artifact(blocks, { title: "By Ben" });
    const headed = artifact(blocks, { document: { subtitle: "By Cara" } });
    expect(merged(base, titled, headed).made).toMatchObject({
      title: "By Ben",
      document: { subtitle: "By Cara" },
    });
    const both = artifact(blocks, { title: "By Cara" });
    expect(merged(base, titled, both).made.title).toBe("By Ben");
    // Taking the header away is a change as well.
    const plain = artifact(blocks, { document: undefined });
    expect(merged(base, titled, plain).made.document).toBeUndefined();
  });
});

describe("two changes at once to one text", () => {
  const of = (...paragraphs: ReadonlyArray<string>) => artifact([words("a", ...paragraphs)]);
  const textOf = (
    first: CanvasDefinition,
    second: CanvasDefinition,
    base = of("One", "Two", "Three"),
  ) => {
    const { made, twice } = merged(base, first, second);
    return {
      paragraphs: says(made)[0]?.split("\n\n"),
      blocks: made.blocks.length,
      twice: twice.length,
    };
  };

  it("are put together by paragraph", () => {
    expect(
      textOf(of("One, by Ben", "Two", "Three"), of("One", "Two", "Three", "Four, by Cara")),
    ).toEqual({
      paragraphs: ["One, by Ben", "Two", "Three", "Four, by Cara"],
      blocks: 1,
      twice: 0,
    });
    expect(textOf(of("One", "Three"), of("One", "Two", "Three, by Cara"))).toEqual({
      paragraphs: ["One", "Three, by Cara"],
      blocks: 1,
      twice: 0,
    });
  });

  it("have a paragraph twice only where both changed that one", () => {
    expect(
      textOf(of("One", "Two, by Ben", "Three"), of("One", "Two, by Cara", "Three, by Cara")),
    ).toEqual({
      paragraphs: ["One", "Two, by Ben", "Two, by Cara", "Three, by Cara"],
      blocks: 1,
      twice: 1,
    });
  });

  it("keep a paragraph that one changed and the other deleted", () => {
    expect(textOf(of("One", "Three"), of("One", "Two, by Cara", "Three"))).toEqual({
      paragraphs: ["One", "Two, by Cara", "Three"],
      blocks: 1,
      twice: 0,
    });
  });

  it("never cut a code block in two", () => {
    const code = (inside: string) => `\`\`\`ts\nlet a;\n\n${inside}\n\`\`\``;
    const { made } = merged(
      of("One", code("let b;")),
      of("One", code("let ben;")),
      of("One, by Cara", code("let cara;")),
    );
    expect(says(made)[0]).toBe(["One, by Cara", code("let ben;"), code("let cara;")].join("\n\n"));
  });

  it("are two blocks when more than the text was changed by both", () => {
    const callout = (tone: string, text: string) =>
      artifact([{ ...at("a"), kind: "callout", tone, text }]);
    const { made, twice } = merged(
      callout("info", "One"),
      callout("danger", "By Ben"),
      callout("warning", "By Cara"),
    );
    expect(made.blocks).toMatchObject([
      { tone: "danger", text: "By Ben" },
      { tone: "warning", text: "By Cara" },
    ]);
    expect(twice).toEqual(["a"]);
    const onlyText = merged(
      callout("info", "One"),
      callout("danger", "One"),
      callout("info", "Two"),
    );
    expect(onlyText.made.blocks).toMatchObject([{ tone: "danger", text: "Two" }]);
  });
});

describe("two changes at once that cannot stand together", () => {
  const board = (columns: number) => ({
    ...at("board"),
    kind: "dashboard",
    title: "Board",
    columns,
    cells: [{ blockId: "c" }],
  });

  it("leave out the second one's part, and say which", () => {
    const base = artifact([words("a", "One"), status("c", "Three"), board(2)]);
    const first = artifact([words("a", "One"), status("c", "Three"), board(3)]);
    const second = artifact([words("a", "One, by Cara"), status("c", "Three"), board(4)]);
    const { aside, made, twice } = merged(base, first, second);
    expect(says(made)).toEqual(["One, by Cara", "Three", "dashboard"]);
    expect(made.blocks[2]).toMatchObject({ columns: 3 });
    expect([twice, aside]).toEqual([[], ["board"]]);
  });

  it("leave the one in the book when nothing comes of it", () => {
    const base = artifact([words("a", "One"), status("c", "Three")]);
    // Ben deletes what Cara puts into a dashboard at the same time.
    const first = artifact([words("a", "One")]);
    const second = artifact([words("a", "One"), status("c", "Three"), board(2)]);
    expect(mergeConnectShared({ base, first, second, digestOf, takes })).toEqual({
      kind: "first-stands",
    });
  });
});

describe("two versions of the owner's own artifact", () => {
  const { sourceManifest } = artifactOfHome();
  const quote = (number: number) => ({
    ...at(`said-${String(number)}`),
    kind: "citation",
    sourceId: sourceManifest[number]?.sourceId,
    label: "Somebody",
    quote: `Number ${String(number)}`,
  });
  const some = (numbers: ReadonlyArray<number>, change = {}) =>
    artifact(numbers.map(quote), {
      sourceManifest: sourceManifest.filter((_, number) => numbers.includes(number)),
      ...change,
    });

  it("have the sources of both, and are presented as whoever changed that wants it", () => {
    const base = some([1]);
    const first = some([1, 2], { presentation: undefined });
    const second = some([1, 3], {
      agentEdits: undefined,
      provenance: { ...base.provenance, modelId: "another-model" },
    });
    const result = mergeConnectSharedOwn({ base, first, second, digestOf });
    if (result.kind !== "merged") throw new Error("An artifact comes of it.");
    const { made } = result;
    expect(made.blocks.map(({ blockId }) => blockId)).toEqual(["said-1", "said-3", "said-2"]);
    expect(made.sourceManifest.map(({ displayName }) => displayName)).toEqual([
      "home source 1",
      "home source 3",
      "home source 2",
    ]);
    expect(made.provenance.modelId).toBe("another-model");
    expect([made.presentation, made.agentEdits]).toEqual([undefined, undefined]);
  });

  it("leave the first where no artifact comes of both", () => {
    const base = artifact([words("a", "One"), status("c", "Three")]);
    const first = artifact([words("a", "One")]);
    const board = { ...at("board"), kind: "dashboard", title: "Board", columns: 2 };
    const second = artifact([
      words("a", "One"),
      status("c", "Three"),
      { ...board, cells: [{ blockId: "c" }] },
    ]);
    expect(mergeConnectSharedOwn({ base, first, second, digestOf })).toEqual({
      kind: "first-stands",
    });
  });
});

describe("two changes at once that read a sheet", () => {
  const sheet = (value: number) => ({
    ...at("sheet"),
    kind: "spreadsheet",
    title: "Sheet",
    sheets: [
      {
        sheetId: "one",
        name: "One",
        columns: [{ id: "a", label: "A", type: "number" }],
        rows: [{ id: "r1", cells: [value] }],
      },
    ],
  });
  const metric = (label: string, value: number) => ({
    ...at("metric"),
    kind: "metric",
    label,
    value,
    sourceSheet: { blockId: "sheet", sheetId: "one", range: "A1" },
  });

  it("count a reading that only follows its sheet as no change", () => {
    const base = artifact([sheet(1), metric("Sold", 1)]);
    const first = artifact([sheet(5), metric("Sold", 5)]);
    const second = artifact([sheet(1), metric("Sold today", 1)]);
    const { made, twice } = merged(base, first, second);
    expect(made.blocks).toHaveLength(2);
    expect(made.blocks[1]).toMatchObject({ label: "Sold today", value: 5 });
    expect(twice).toEqual([]);
  });
});

describe("many changes in any order", () => {
  it("lose nothing that somebody wrote, and come out the same for whoever puts them together", () => {
    for (let seed = 1; seed <= 300; seed += 1) {
      const below = numbersFrom(seed);
      const base = Array.from({ length: 1 + below(6) }, (_, id) =>
        words(
          `b${String(id)}`,
          ...Array.from({ length: 1 + below(4) }, (_each, n) => `p${String(id)}.${String(n)}`),
        ),
      );
      const written: string[] = [];
      const change = (who: string) => {
        const blocks = base.flatMap((block) => {
          const deleted = below(6) === 0;
          if (deleted) return [];
          if (below(2) === 0) return [block];
          const paragraphs = block.text.split("\n\n");
          const mine = `${who} ${String(written.length)}`;
          written.push(mine);
          paragraphs.splice(below(paragraphs.length + 1), below(2), mine);
          return [{ ...block, text: paragraphs.join("\n\n") }];
        });
        if (below(2) === 0) {
          const mine = `${who} ${String(written.length)}`;
          written.push(mine);
          blocks.splice(
            below(blocks.length + 1),
            0,
            words(`${who}${String(written.length)}`, mine),
          );
        }
        if (below(3) === 0) blocks.reverse();
        return artifact(blocks);
      };
      const [was, first, second] = [artifact(base), change("ben"), change("cara")];
      const { made } = merged(was, first, second);
      const paragraphs = says(made).flatMap((text) => text.split("\n\n"));
      for (const mine of written) {
        expect(
          paragraphs.filter((each) => each === mine),
          `${mine} in run ${String(seed)}`,
        ).toHaveLength(1);
      }
      expect(merged(was, first, second).made).toEqual(made);
      // The other way around it has the same in another order, and the ids of what stands twice differ.
      const other = says(merged(was, second, first).made).flatMap((text) => text.split("\n\n"));
      expect([...new Set(other)].sort()).toEqual([...new Set(paragraphs)].sort());
    }
  });
});
