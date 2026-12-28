import { decodeCanvasBlock } from "@octant/contracts/canvas";
import { THREAD_EXPORT_FORMAT, type ThreadExportBundle } from "@octant/contracts/thread-export";
import { decodeMovedConversation } from "@octant/contracts/thread-move-requests";
import { describe, expect, it } from "vitest";
import {
  buildHandoverSummaryPrompt,
  buildThreadHandOffPrompt,
  decideThreadHandOff,
  threadHandOffDocumentBlocks,
  threadHandOffTitle,
} from "./threadHandOffPolicy";

const now = "2026-08-19T12:00:00.000Z";

function bundle(overrides: Partial<ThreadExportBundle> = {}): ThreadExportBundle {
  return {
    octant: {
      format: THREAD_EXPORT_FORMAT,
      threadId: "00000000-0000-4000-8000-000000000901",
      mode: "chat",
      title: "Launch plan",
      projectId: "20000000-0000-4000-8000-000000000001" as never,
      hostId: "local" as never,
      version: 4,
      sequence: 9,
      generatedAt: now as never,
    },
    transcript: {
      entries: [
        {
          role: "user",
          text: "Ship the transcript first.",
          occurredAt: now as never,
          status: "completed",
        },
        {
          role: "assistant",
          text: "Agreed; evidence next.",
          occurredAt: now as never,
          status: "completed",
        },
      ],
      activeCount: 2,
      revisedCount: 0,
    },
    evidence: { artifacts: [], attachments: [], citations: [] },
    provenance: {
      mode: "chat",
      threadId: "00000000-0000-4000-8000-000000000901",
      hostId: "local" as never,
      providerInstanceId: "10000000-0000-4000-8000-000000000001" as never,
      modelId: "model-a" as never,
      createdAt: now as never,
      updatedAt: now as never,
    },
    omissions: [],
    ...overrides,
  };
}

describe("handing off a thread", () => {
  it("refuses while a turn is still running, outside a Project, or with nothing to hand off", () => {
    expect(decideThreadHandOff(bundle())).toEqual({ kind: "allow" });
    expect(decideThreadHandOff(bundle({ omissions: [{ kind: "in-progress", count: 1 }] }))).toEqual(
      {
        kind: "refuse",
        reason: "turn-running",
      },
    );
    const unfiled = bundle();
    const { projectId: _projectId, ...header } = unfiled.octant;
    expect(decideThreadHandOff({ ...unfiled, octant: header })).toEqual({
      kind: "refuse",
      reason: "project-required",
    });
    expect(
      decideThreadHandOff(bundle({ transcript: { entries: [], activeCount: 0, revisedCount: 0 } })),
    ).toEqual({ kind: "refuse", reason: "empty-thread" });
  });

  it("asks the provider for the six hand-off sections over the export cut", () => {
    const prompt = buildThreadHandOffPrompt(bundle());
    expect(prompt).toContain("## Objective");
    expect(prompt).toContain("## How to continue");
    expect(prompt).toContain("Ship the transcript first.");
    expect(prompt).toContain("Thread: Launch plan (chat mode)");
    expect(threadHandOffTitle(bundle())).toBe("Hand-off: Launch plan");
  });

  it("asks the agent of a handed-over thread where the work stands and what comes next, under the note's heading level", () => {
    const prompt = buildHandoverSummaryPrompt(bundle(), "git-handover");
    expect(prompt).toContain("### Where the work stands");
    expect(prompt).toContain("### What comes next");
    expect(prompt).not.toMatch(/^## /m);
    expect(prompt).toContain("Agreed; evidence next.");
  });

  it("bounds the reviewed move history once and keeps the most recent exchanges", () => {
    const { turns } = decodeMovedConversation({
      title: "Launch plan",
      turns: Array.from({ length: 3 }, (_, index) => ({
        userText: `Question ${index} ${"x".repeat(9000)}`,
        createdAt: now,
        attempts: [
          {
            modelId: "model-a",
            responses: [`Answer ${index} ${"y".repeat(9000)}`],
            createdAt: now,
            updatedAt: now,
          },
        ],
      })),
    });
    const prompt = buildHandoverSummaryPrompt(bundle(), { kind: "move", turns });
    expect(prompt).toMatch(/^This thread is moving to another computer of the same person/);
    expect(prompt).not.toContain("Git branch");
    expect(prompt).toContain("### Where the work stands");
    expect(prompt).toContain("### What comes next");
    expect(prompt).toContain("300 words");
    expect(prompt).toContain("[1 earlier entries omitted for length");
    expect(prompt).not.toContain("Question 0");
    expect(prompt).toContain("Answer 0");
    expect(prompt).toContain("Answer 2");
    expect(prompt).not.toContain("Agreed; evidence next.");
  });

  it("keeps the most recent turns when the transcript is longer than the prompt allows", () => {
    const long = "x".repeat(20_000);
    const entries = Array.from({ length: 6 }, (_, index) => ({
      role: index % 2 === 0 ? ("user" as const) : ("assistant" as const),
      text: `${String(index)} ${long}`,
      occurredAt: now as never,
      status: "completed" as const,
    }));
    const prompt = buildThreadHandOffPrompt(
      bundle({ transcript: { entries, activeCount: 6, revisedCount: 0 } }),
    );
    expect(prompt).toContain("earlier entries omitted for length");
    expect(prompt).toContain("\n5 ");
    expect(prompt).not.toContain("\n0 ");
  });

  it("turns the provider's Markdown into headings and paragraphs the Canvas catalog accepts", () => {
    const blocks = threadHandOffDocumentBlocks(
      [
        "## Objective",
        "Ship **the transcript** first, see [the plan](https://example.com/plan).",
        "",
        "## What is left in [the page](app/(auth)/page.tsx)",
        "- Evidence `bundle`",
        "- Provenance, as in ![the map](maps/(old)/a_(1).png)",
        "",
        "```",
        "a fence the provider was told not to write",
        "```",
        "Then continue.",
      ].join("\n"),
    );
    expect(blocks.map((block) => decodeCanvasBlock(block).kind)).toEqual([
      "heading",
      "rich-text",
      "heading",
      "rich-text",
      "code-excerpt",
      "rich-text",
    ]);
    // Emphasis and code marks stay, since a rich-text block renders Markdown; a
    // link keeps its words and loses its address.
    expect(blocks[1]).toMatchObject({ text: "Ship **the transcript** first, see the plan." });
    expect(blocks[2]).toMatchObject({ text: "What is left in the page" });
    expect(blocks[3]).toMatchObject({ text: "- Evidence `bundle`\n- Provenance, as in the map" });
    expect(blocks[4]).toMatchObject({
      language: "text",
      code: "a fence the provider was told not to write",
    });
    expect(threadHandOffDocumentBlocks("\n\n")).toEqual([]);
  });

  it("keeps code blocks, lists and heading levels when a transcript becomes a hand-off document", () => {
    const blocks = threadHandOffDocumentBlocks(
      [
        "# What I found",
        "- `ThreadList` is keyed by mode.",
        "- The **saved offset** is read first.",
        "",
        "```ts",
        "export function restoreOffset(list: HTMLElement): void {",
        "  requestAnimationFrame(() => {});",
        "}",
        "```",
        "",
        "1. Keep the scroller mounted.",
        "2. Restore after the first layout.",
        "",
        "### Detail",
        "The offset is clamped.",
      ].join("\n"),
    );
    expect(blocks.map((block) => decodeCanvasBlock(block).kind)).toEqual([
      "heading",
      "rich-text",
      "code-excerpt",
      "rich-text",
      "heading",
      "rich-text",
    ]);
    // The document's title is its one first-level heading, so the provider's
    // top level sits under it and deeper levels keep their distance.
    expect(blocks[0]).toMatchObject({ level: 2, text: "What I found" });
    expect(blocks[4]).toMatchObject({ level: 4, text: "Detail" });
    // The list stays a list, one item per line.
    expect(blocks[1]).toMatchObject({
      text: "- `ThreadList` is keyed by mode.\n- The **saved offset** is read first.",
    });
    // The code keeps its lines and indentation.
    expect(blocks[2]).toMatchObject({
      language: "ts",
      code: "export function restoreOffset(list: HTMLElement): void {\n  requestAnimationFrame(() => {});\n}",
    });
    expect(blocks[3]).toMatchObject({
      text: "1. Keep the scroller mounted.\n2. Restore after the first layout.",
    });
  });

  it("starts every block at its first word, so a snippet from inside a function still saves", () => {
    const blocks = threadHandOffDocumentBlocks(
      [
        "## Fix",
        "  - the nested item the provider indented",
        "- the next item",
        "",
        "```python",
        "        return value",
        "    done()",
        "```",
        "```yaml",
        "  key: value",
        "  other:",
        "    - item",
        "```",
      ].join("\n"),
    );
    // The Canvas refuses a text that starts or ends with whitespace, and with
    // it the whole hand-off; decoding each block is that check.
    expect(blocks.map((block) => decodeCanvasBlock(block).kind)).toEqual([
      "heading",
      "rich-text",
      "code-excerpt",
      "code-excerpt",
    ]);
    expect(blocks[1]).toMatchObject({
      text: "- the nested item the provider indented\n- the next item",
    });
    expect(blocks[2]).toMatchObject({ language: "python", code: "return value\ndone()" });
    // The indentation every line shares goes; the rest keeps its shape.
    expect(blocks[3]).toMatchObject({ language: "yaml", code: "key: value\nother:\n  - item" });
  });

  it("takes from code only the indentation its lines share character for character", () => {
    const tabs = threadHandOffDocumentBlocks(
      ["```go", "\tif ok {", "\t\treturn nil", "\t}", "```"].join("\n"),
    );
    expect(tabs[0]).toMatchObject({ language: "go", code: "if ok {\n\treturn nil\n}" });
    // Two spaces and two tabs share nothing, so the second line keeps its tabs.
    const mixed = threadHandOffDocumentBlocks(
      ["```make", "  all: build", "\t\tgo build", "```"].join("\n"),
    );
    expect(mixed[0]).toMatchObject({ language: "make", code: "all: build\n\t\tgo build" });
  });

  it("keeps the sections after a fence the provider never closed", () => {
    const blocks = threadHandOffDocumentBlocks(
      ["## Done", "Shipped.", "```ts", "const shipped = true;", "## Left", "Tests."].join("\n"),
    );
    expect(blocks.map((block) => decodeCanvasBlock(block).kind)).toEqual([
      "heading",
      "rich-text",
      "heading",
      "rich-text",
    ]);
    // The unclosed marker goes and its text reads as prose.
    expect(blocks[1]).toMatchObject({ text: "Shipped.\nconst shipped = true;" });
    expect(blocks[2]).toMatchObject({ level: 2, text: "Left" });
    expect(blocks[3]).toMatchObject({ text: "Tests." });
  });

  it("closes a fence only on its own character, at least as long, and reads no heading inside one", () => {
    const blocks = threadHandOffDocumentBlocks(
      [
        "## Notes",
        "~~~",
        "```ts",
        "inside();",
        "```",
        "~~~",
        "````sh",
        "# install",
        "run",
        "``````",
        "#### Deep",
        "After.",
      ].join("\n"),
    );
    expect(blocks.map((block) => decodeCanvasBlock(block).kind)).toEqual([
      "heading",
      "code-excerpt",
      "code-excerpt",
      "heading",
      "rich-text",
    ]);
    // A backtick fence inside a tilde fence is code.
    expect(blocks[1]).toMatchObject({ language: "text", code: "```ts\ninside();\n```" });
    // A longer closing run closes, and the shell comment is no heading.
    expect(blocks[2]).toMatchObject({ language: "sh", code: "# install\nrun" });
    // Read as a first-level heading, the comment would have pushed both down a level.
    expect(blocks[0]).toMatchObject({ level: 2, text: "Notes" });
    expect(blocks[3]).toMatchObject({ level: 4, text: "Deep" });
  });
});
