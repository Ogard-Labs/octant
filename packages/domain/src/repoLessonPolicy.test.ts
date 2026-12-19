import { describe, expect, it } from "vitest";
import {
  parseRepoLesson,
  repoLessonHeadings,
  repoLessonInsertion,
  repoLessonRule,
} from "./repoLessonPolicy";

describe("repoLessonHeadings", () => {
  it("extracts level-2 ATX headings with up to 3 leading spaces and optional closing hashes", () => {
    const markdown = [
      "\uFEFF# Top",
      "## Conventions",
      "   ##\tTesting & Quality   ###   ",
      "  ## C#",
      "## ###",
      "    ## Indented code block, not a heading",
      "### Subsection",
      "####### Seven hashes",
      "##NoSpace",
      "```md",
      "## Inside fenced block",
      "```",
      "## Verification",
    ].join("\n");

    expect(repoLessonHeadings(markdown)).toEqual([
      "Conventions",
      "Testing & Quality",
      "C#",
      "###",
      "Verification",
    ]);
  });

  it("handles pathological whitespace and hash sequences in linear time", () => {
    const longSpaces = `## ${" \t".repeat(25_000)}Heading${" ".repeat(25_000)}not-hashes`;
    const longClosingHashes = `## Heading${" ".repeat(25_000)}${"#".repeat(1_000)}   `;
    const nonHeading = `## ${" ".repeat(50_000)}`;

    const start = performance.now();
    expect(repoLessonHeadings(`${longSpaces}\n${longClosingHashes}\n${nonHeading}`)).toEqual([
      "Heading",
      "",
    ]);
    expect(performance.now() - start).toBeLessThan(500);
  });

  it("rejects ATX heading lines containing U+2028 or U+2029 line/paragraph separators", () => {
    expect(repoLessonHeadings("## \u2028")).toEqual([]);
    expect(repoLessonHeadings("## \u2029")).toEqual([]);
    expect(repoLessonHeadings("## \u2028   ")).toEqual([]);
    expect(repoLessonHeadings("##   \u2029   ")).toEqual([]);
    expect(repoLessonHeadings("## Heading\u2028Tail")).toEqual([]);
    expect(repoLessonHeadings("## Heading\u2029")).toEqual([]);
  });
});

describe("repoLessonInsertion and normalization", () => {
  it("detects duplicate rules across list markers, casing, whitespace, and trailing sentence punctuation", () => {
    const markdown = "## Conventions\n- [x] Keep  adapters   transport-neutral...?!\n";
    expect(
      repoLessonInsertion(markdown, "Conventions", "keep adapters transport-neutral."),
    ).toEqual({ kind: "duplicate" });
  });

  it("handles long runs of sentence punctuation in linear time", () => {
    const markdown = `## Lessons\n- ${".!?".repeat(20_000)}end\n`;
    const start = performance.now();
    const result = repoLessonInsertion(markdown, "Lessons", "Keep state explicit.");
    expect(performance.now() - start).toBeLessThan(500);
    expect(result).toEqual({
      kind: "insert",
      section: "Lessons",
      offset: markdown.length,
      text: "- Keep state explicit.\n",
    });
  });

  it("validates and parses model lesson payloads", () => {
    expect(repoLessonRule("  Keep boundaries pure.  ")).toBe("Keep boundaries pure.");
    expect(repoLessonRule("- Bullet prefix")).toBeUndefined();
    expect(
      parseRepoLesson('{"rule":"Keep boundaries pure.","section":"Conventions"}', ["Conventions"]),
    ).toEqual({
      rule: "Keep boundaries pure.",
      section: "Conventions",
    });
  });
});
