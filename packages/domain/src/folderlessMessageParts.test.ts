import { describe, expect, it } from "vitest";
import {
  parseFolderlessMessageBody,
  parseMarkdownBlocks,
  resolveFolderlessMessageParts,
  withoutFollowUpBlocks,
  withoutProviderCitationMarkers,
} from "./folderlessMessageParts";

describe("resolveFolderlessMessageParts", () => {
  it.each([
    "```xml\n<think>example payload</think>\n```",
    "Use `<thinking>example</thinking>` literally.",
    "Use ``<reasoning>example `value`</reasoning>`` literally.",
    "~~~xml\n<think>example payload</think>\n~~~",
    "```xml\n<think>streaming example</think>",
  ])("keeps reasoning markers inside code literal: %s", (body) => {
    expect(parseFolderlessMessageBody(body)).toEqual([{ kind: "markdown", text: body }]);
  });

  it("prefers structured parts when present", () => {
    const parts = resolveFolderlessMessageParts({
      role: "assistant",
      body: "ignored fence body",
      parts: [{ kind: "markdown", text: "structured" }],
    });
    expect(parts).toEqual([{ kind: "markdown", text: "structured" }]);
  });

  it("maps research role to reasoning", () => {
    expect(resolveFolderlessMessageParts({ role: "research", body: "notes" })).toEqual([
      { kind: "reasoning", text: "notes" },
    ]);
  });

  it("parses body fences when parts absent", () => {
    const parts = parseFolderlessMessageBody(
      "```reasoning\nConsider the host first.\n```\n\nHello",
    );
    expect(parts[0]).toEqual({ kind: "reasoning", text: "Consider the host first." });
    expect(parts[1]).toMatchObject({ kind: "markdown" });
  });

  it("parses think tags that models emit inline as reasoning", () => {
    const parts = parseFolderlessMessageBody(
      "<think>Weighing the two options.</think>The short answer.",
    );
    expect(parts).toEqual([
      { kind: "reasoning", text: "Weighing the two options." },
      { kind: "markdown", text: "The short answer." },
    ]);
  });

  it("leaves a reply without reasoning parts as one markdown part", () => {
    expect(parseFolderlessMessageBody("Just prose, no tags.")).toEqual([
      { kind: "markdown", text: "Just prose, no tags." },
    ]);
  });
});

describe("parseMarkdownBlocks", () => {
  it("parses headings, lists, and code fences", () => {
    expect(
      parseMarkdownBlocks("# Title\n\n- one\n- two\n\n```ts\nconst x = 1\n```\n\nTail prose."),
    ).toEqual([
      { type: "heading", level: 1, text: "Title" },
      { type: "list", ordered: false, items: ["one", "two"] },
      { type: "code", language: "ts", code: "const x = 1" },
      { type: "paragraph", text: "Tail prose." },
    ]);
  });
});

describe("parseFolderlessMessageBody while streaming", () => {
  it("parses an open think tail as reasoning while a reply streams", () => {
    const parts = parseFolderlessMessageBody("<think>Weighing the two options.");
    expect(parts).toEqual([{ kind: "reasoning", text: "Weighing the two options." }]);
  });

  it("keeps prose before an open reasoning tail as markdown", () => {
    const parts = parseFolderlessMessageBody("The short answer is coming. <think>weighing options");
    expect(parts[0]).toMatchObject({ kind: "markdown" });
    expect(parts[1]).toMatchObject({ kind: "reasoning", text: "weighing options" });
  });

  it("parses an open reasoning fence tail as reasoning", () => {
    const parts = parseFolderlessMessageBody("```reasoning\nWeighing the two options.\n");
    expect(parts).toEqual([{ kind: "reasoning", text: "Weighing the two options." }]);
  });

  it("keeps a reply without any reasoning opener as plain markdown", () => {
    const parts = parseFolderlessMessageBody("Just prose, still streaming.");
    expect(parts).toEqual([{ kind: "markdown", text: "Just prose, still streaming." }]);
  });
});

describe("parseFolderlessMessageBody with follow-up suggestions", () => {
  const block =
    '```octant-follow-ups\n{"suggestions":[{"title":"Tests","prompt":"Add tests.","target":"new-thread"}]}\n```';

  it("leaves the suggestion block out of the reply a person reads", () => {
    expect(parseFolderlessMessageBody(`Done. The parser handles lists.\n\n${block}`)).toEqual([
      { kind: "markdown", text: "Done. The parser handles lists." },
    ]);
  });

  it("hides a suggestion block that is still streaming in", () => {
    expect(
      parseFolderlessMessageBody('Done.\n\n```octant-follow-ups\n{"suggestions":[{"ti'),
    ).toEqual([{ kind: "markdown", text: "Done." }]);
  });

  it("shows nothing rather than raw JSON when the block is the whole reply", () => {
    expect(parseFolderlessMessageBody(block)).toEqual([{ kind: "markdown", text: "" }]);
  });
});

describe("withoutFollowUpBlocks for a surface that prints text", () => {
  const block =
    '```octant-follow-ups\n{"suggestions":[{"title":"Tests","prompt":"Add tests.","target":"new-thread"}]}\n```';

  it("leaves the suggestion block out and the rest of the reply as it was", () => {
    expect(withoutFollowUpBlocks(`Done.\n\n${block}\n\nMore.`, { streaming: false })).toBe(
      "Done.\n\n\n\nMore.",
    );
    expect(
      withoutFollowUpBlocks("No block here.\n```ts\nconst a = 1;\n```", { streaming: false }),
    ).toBe("No block here.\n```ts\nconst a = 1;\n```");
  });

  it("never takes back text it has already shown while the block streams in", () => {
    const reply = `Done.\n\n${block}`;
    let shown = "";
    for (let length = 0; length <= reply.length; length += 1) {
      const next = withoutFollowUpBlocks(reply.slice(0, length), { streaming: true });
      expect(next.startsWith(shown)).toBe(true);
      shown = next;
    }
    expect(shown).toBe("Done.\n\n");
  });

  it.each([1, 2, 3])(
    "holds back a partly arrived opener indented by %i space(s) while streaming",
    (indent) => {
      const margin = " ".repeat(indent);
      const reply = `Done.\n${margin}${block.replaceAll("\n", `\n${margin}`)}`;
      let shown = "";
      for (let length = 0; length <= reply.length; length += 1) {
        const next = withoutFollowUpBlocks(reply.slice(0, length), { streaming: true });
        expect(next.startsWith(shown)).toBe(true);
        expect(next).not.toContain("octant");
        shown = next;
      }
    },
  );

  it("does not hold back a line indented by four spaces, which is a code block", () => {
    expect(withoutFollowUpBlocks("Run:\n    ```octant-fol", { streaming: true })).toBe(
      "Run:\n    ```octant-fol",
    );
  });

  it("keeps a reply that ends in a bare fence once it is no longer streaming", () => {
    expect(withoutFollowUpBlocks("Run it:\n```", { streaming: false })).toBe("Run it:\n```");
    expect(withoutFollowUpBlocks("Run it:\n```", { streaming: true })).toBe("Run it:\n");
  });
});

describe("parseFolderlessMessageBody on hostile model output", () => {
  it("reads a reply full of unclosed reasoning tags without rescanning it from every tag", () => {
    // Rescanning from every opener takes tens of seconds at this size; one
    // pass takes milliseconds, so the bound leaves room for any CI machine.
    const body = "<thinking>a".repeat(100_000);
    const started = performance.now();
    const parts = parseFolderlessMessageBody(body);
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(parts.length).toBeGreaterThan(0);
  });
});

describe("provider citation markers", () => {
  const marker = (id: string) => `\uE200cite\uE202${id}\uE201`;

  it("renders a reply with citation markers as the text on both sides of them", () => {
    expect(
      parseFolderlessMessageBody(
        `First claim.${marker("turn9view0")} Middle text.${marker("turn12search0")} Last sentence.`,
      ),
    ).toEqual([{ kind: "markdown", text: "First claim. Middle text. Last sentence." }]);
  });

  it("holds back a citation marker that is still streaming in", () => {
    expect(parseFolderlessMessageBody("The final sentence.\uE200cite\uE202turn3sea")).toEqual([
      { kind: "markdown", text: "The final sentence." },
    ]);
  });

  it("drops a citation marker inside a fenced code block like any other", () => {
    expect(
      parseFolderlessMessageBody('```ts\nconst cite = "\uE200cite\uE202x\uE201";\n```'),
    ).toEqual([{ kind: "markdown", text: '```ts\nconst cite = "";\n```' }]);
  });

  it("returns a body without markers unchanged", () => {
    const body = "Plain reply, nothing to strip.";
    expect(withoutProviderCitationMarkers(body)).toBe(body);
  });
});

describe("parseFolderlessMessageBody with a closing decision", () => {
  const block =
    '```octant-decision\n{"ask":"Open the pull request now?","options":[{"label":"Open it","recommended":true},{"label":"Wait"}]}\n```';

  it("shows the why under the ask and each option's detail after it", () => {
    const rich =
      '```octant-decision\n{"ask":"Release now?","why":"Tests are green.","options":[{"label":"Tonight","recommended":true,"detail":"Rollback is ready"},{"label":"Wait"}]}\n```';
    expect(parseFolderlessMessageBody(rich)).toEqual([
      {
        kind: "markdown",
        text: "Release now?\n\nTests are green.\n\n1. Tonight (recommended) — Rollback is ready\n2. Wait",
      },
    ]);
  });

  it("reads the decision as its ask and numbered options instead of raw JSON", () => {
    expect(parseFolderlessMessageBody(`The fix is ready.\n\n${block}`)).toEqual([
      { kind: "markdown", text: "The fix is ready." },
      { kind: "markdown", text: "Open the pull request now?\n\n1. Open it (recommended)\n2. Wait" },
    ]);
  });

  it("hides a decision block that is still streaming in or cannot be read", () => {
    expect(parseFolderlessMessageBody('Ready.\n\n```octant-decision\n{"ask":"Op')).toEqual([
      { kind: "markdown", text: "Ready." },
    ]);
    expect(parseFolderlessMessageBody("Ready.\n\n```octant-decision\n{not json}\n```")).toEqual([
      { kind: "markdown", text: "Ready." },
    ]);
  });
});
