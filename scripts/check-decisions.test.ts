import { describe, expect, it } from "vitest";
import { findDecisionViolations, type ScannedFile } from "./check-decisions";

function record(number: string, slug: string, body: string): ScannedFile {
  return { path: `docs/legacy/decisions/${number}-${slug}.md`, content: body };
}

function wellFormed(number: string, title: string, status = "Accepted"): string {
  return [
    `# ${number}. ${title}`,
    "",
    `**Status:** ${status}`,
    "",
    "## Context",
    "",
    "Why.",
    "",
    "## Decision",
    "",
    "What.",
    "",
    "## Consequences",
    "",
    "So.",
    "",
  ].join("\n");
}

function index(...rows: ReadonlyArray<string>): ScannedFile {
  return {
    path: "docs/legacy/decisions/README.md",
    content: ["## Index", "", "| ADR | Title | Status |", "| --- | --- | --- |", ...rows, ""].join(
      "\n",
    ),
  };
}

function row(number: string, slug: string, title: string, status = "Accepted"): string {
  return `| [${number}](${number}-${slug}.md) | ${title} | ${status} |`;
}

function reasons(files: ReadonlyArray<ScannedFile>): ReadonlyArray<string> {
  return findDecisionViolations(files).map((violation) => violation.reason);
}

describe("findDecisionViolations", () => {
  it("accepts a record the index agrees with", () => {
    expect(
      reasons([
        record(
          "0001",
          "plugin-architecture",
          wellFormed("0001", "Plugin architecture", "Proposed"),
        ),
        index(row("0001", "plugin-architecture", "Plugin architecture", "Proposed")),
      ]),
    ).toEqual([]);
  });

  it("rejects a status the conventions do not allow", () => {
    expect(
      reasons([
        record("0001", "plugin-architecture", wellFormed("0001", "Plugin architecture", "Draft")),
        index(row("0001", "plugin-architecture", "Plugin architecture", "Draft")),
      ]),
    ).toEqual(["status `Draft` is not Proposed, Accepted, Deprecated, or Superseded by 00NN"]);
  });

  it("rejects a supersession that points at nothing", () => {
    expect(
      reasons([
        record(
          "0001",
          "plugin-architecture",
          wellFormed("0001", "Plugin architecture", "Superseded by 0042"),
        ),
        index(row("0001", "plugin-architecture", "Plugin architecture", "Superseded by 0042")),
      ]),
    ).toEqual(["superseded by 0042, which does not exist"]);
  });

  it("rejects a record missing a required section", () => {
    expect(
      reasons([
        record(
          "0001",
          "plugin-architecture",
          "# 0001. Plugin architecture\n\n**Status:** Accepted\n\n## Context\n\nWhy.\n\n## Decision\n\nWhat.\n",
        ),
        index(row("0001", "plugin-architecture", "Plugin architecture")),
      ]),
    ).toEqual(["no `## Consequences` section"]);
  });

  // A status or title that drifts out of the index is the failure this gate
  // exists for: an agent routed by the index reads a decision as settled that
  // the record itself still calls Proposed.
  it("rejects an index whose status disagrees with the record", () => {
    expect(
      reasons([
        record(
          "0001",
          "plugin-architecture",
          wellFormed("0001", "Plugin architecture", "Proposed"),
        ),
        index(row("0001", "plugin-architecture", "Plugin architecture", "Accepted")),
      ]),
    ).toEqual(["0001 is Accepted in the index but Proposed in the record"]);
  });

  it("rejects a record the index never lists, and a row with no record", () => {
    expect(
      reasons([
        record("0001", "plugin-architecture", wellFormed("0001", "Plugin architecture")),
        index(row("0002", "durable-event-journal", "Durable event journal")),
      ]),
    ).toEqual(["0001 is missing from the index", "0002 is indexed but has no record"]);
  });

  it("refuses a record written to the archive's former folder", () => {
    expect(
      findDecisionViolations([
        record("0001", "plugin-architecture", wellFormed("0001", "Plugin architecture")),
        index(row("0001", "plugin-architecture", "Plugin architecture")),
        { path: "docs/decisions/0165-a-new-rule.md", content: wellFormed("0165", "A new rule") },
      ]),
    ).toEqual([
      {
        path: "docs/decisions/0165-a-new-rule.md",
        reason:
          "the decision archive moved to docs/legacy/decisions and is closed; put the rule and its rationale in the owning specification and the decisions overview",
      },
    ]);
  });

  it("refuses a record added after the archive closed", () => {
    expect(
      findDecisionViolations([
        record("0165", "a-new-rule", wellFormed("0165", "A new rule")),
        index(row("0165", "a-new-rule", "A new rule")),
      ]).filter((violation) => violation.path === "docs/legacy/decisions/0165-a-new-rule.md"),
    ).toEqual([
      {
        path: "docs/legacy/decisions/0165-a-new-rule.md",
        reason:
          "the decision archive closed at 0164 and holds only 0001 to that number; put the rule and its rationale in the owning specification",
      },
    ]);
  });
  it("refuses a record numbered 0000, which the numbering never used", () => {
    expect(
      findDecisionViolations([
        record("0000", "a-new-rule", wellFormed("0000", "A new rule")),
        index(row("0000", "a-new-rule", "A new rule")),
      ]).filter((violation) => violation.path === "docs/legacy/decisions/0000-a-new-rule.md"),
    ).toHaveLength(1);
  });
});

describe("current documents citing the archive", () => {
  it.each([
    ["docs/architecture.md", "[history](legacy/decisions/0001-plugin-architecture.md)"],
    ["DESIGN.md", "`docs/decisions/0001`"],
    ["docs/design/workspace.md", "[history](../legacy/decisions/0001-plugin-architecture.md)"],
    ["AGENTS.md", "| Sandbox | `docs/legacy/decisions/0009` |"],
    ["docs/design/canvas.md", "See the [old plan](../legacy/plans/a-plan.md)."],
  ])("refuses a citation in %s, even of a record that exists", (path, content) => {
    expect(
      findDecisionViolations([
        record("0001", "plugin-architecture", wellFormed("0001", "Plugin architecture")),
        index(row("0001", "plugin-architecture", "Plugin architecture")),
        { path, content },
      ]),
    ).toEqual([
      {
        path,
        reason: `cites the decision archive (\`${content}\`), which has no authority; state the rule or its reason in the owning specification`,
      },
    ]);
  });

  it("lets a document name the legacy folder and link its README", () => {
    expect(
      reasons([
        record("0001", "plugin-architecture", wellFormed("0001", "Plugin architecture")),
        index(row("0001", "plugin-architecture", "Plugin architecture")),
        { path: "docs/design/README.md", content: "History: [legacy](../legacy/README.md).\n" },
        { path: "AGENTS.md", content: "The archive in `docs/legacy/decisions/` is closed.\n" },
        { path: "docs/design/decisions.md", content: "[Decisions](decisions.md#modes)\n" },
      ]),
    ).toEqual([]);
  });

  it("lets the archive cite itself", () => {
    expect(
      reasons([
        record(
          "0002",
          "second",
          wellFormed("0002", "Second").replace(
            "Why.",
            "See [0001](0001-first.md) and docs/decisions/0001.",
          ),
        ),
        record("0001", "first", wellFormed("0001", "First")),
        index(row("0001", "first", "First"), row("0002", "second", "Second")),
      ]),
    ).toEqual([]);
  });
});

describe("decision bullet length", () => {
  const path = "docs/design/decisions.md";
  const register = (body: string): ReadonlyArray<ScannedFile> => [
    index(),
    { path, content: `## Workspace\n\n### Thread view\n\n${body}` },
  ];
  const overlong = `- ${"a".repeat(999)}`;

  it("allows 1,000 Unicode characters and skips status lines and fenced examples", () => {
    expect(
      findDecisionViolations(
        register(
          `- ${"🧭".repeat(998)}\n\nStatus: Built. ${overlong}\n\n\`\`\`md\n${overlong}\n\`\`\``,
        ),
      ),
    ).toEqual([]);
  });

  it("counts a whole Markdown item across wrapped lines and checks nested bullets separately", () => {
    const body = `- ${"a".repeat(600)}\n  ${"b".repeat(399)}\n  - ${"c".repeat(998)}`;
    expect(findDecisionViolations(register(body))).toEqual([
      { path, reason: expect.stringContaining("1,002 characters") },
    ]);
  });

  it("allows only the recorded overages and requires the baseline to shrink with the text", () => {
    const baseline = { "Workspace / Thread view": [1001] };
    expect(findDecisionViolations(register(overlong), baseline)).toEqual([]);
    expect(findDecisionViolations(register(`${overlong}a`), baseline)).toEqual([
      { path, reason: expect.stringContaining("1,002 characters") },
    ]);
    expect(findDecisionViolations(register(`${overlong}\n${overlong}`), baseline)).toEqual([
      { path, reason: expect.stringContaining("1,001 characters") },
    ]);
    expect(findDecisionViolations(register("- Shortened."), baseline)).toEqual([
      { path, reason: expect.stringContaining("lower the baseline") },
    ]);
  });
});

describe("findDecisionViolations, on the gaps a weaker gate leaves", () => {
  it("sees a record whose filename does not match the convention", () => {
    // The dangerous case: a misnamed record is invisible to every other rule, so
    // the missing index row this gate exists to catch would pass unnoticed.
    expect(
      reasons([
        { path: "docs/legacy/decisions/0001-first.md", content: wellFormed("0001", "First") },
        {
          path: "docs/legacy/decisions/0002-new_feature.md",
          content: wellFormed("0002", "Second"),
        },
        index(row("0001", "first", "First")),
      ]),
    ).toContain("is not named `00NN-short-slug.md`, so no rule here can see it");
  });

  it("sees a number skipped between records", () => {
    expect(
      reasons([
        record("0001", "first", wellFormed("0001", "First")),
        record("0003", "third", wellFormed("0003", "Third")),
        index(row("0001", "first", "First"), row("0003", "third", "Third")),
      ]),
    ).toContain("numbering skips 0002 before reaching 0003");
  });

  it("sees the same number indexed twice, even when the last row agrees", () => {
    // The last row wins when the rows collapse into a map, so a stale earlier
    // duplicate would otherwise be hidden by the very row that agrees.
    expect(
      reasons([
        record("0001", "first", wellFormed("0001", "First")),
        index(row("0001", "first", "Stale Title"), row("0001", "first", "First")),
      ]),
    ).toContain("0001 is indexed more than once");
  });

  it("refuses a supersession that points at itself or backwards", () => {
    expect(
      reasons([
        record("0001", "first", wellFormed("0001", "First", "Superseded by 0001")),
        record("0002", "second", wellFormed("0002", "Second", "Superseded by 0001")),
        index(
          row("0001", "first", "First", "Superseded by 0001"),
          row("0002", "second", "Second", "Superseded by 0001"),
        ),
      ]),
    ).toEqual(
      expect.arrayContaining([
        "superseded by 0001, which is not a later record",
        "superseded by 0001, which is not a later record",
      ]),
    );
  });

  it("refuses a record that declares its status twice", () => {
    // Only the first line is read, so the index can agree with a stale
    // `Proposed` while the record itself already reads `Accepted` below it.
    const doubled = wellFormed("0001", "First", "Proposed").replace(
      "## Context",
      "**Status:** Accepted\n\n## Context",
    );
    expect(
      reasons([
        { path: "docs/legacy/decisions/0001-first.md", content: doubled },
        index(row("0001", "first", "First", "Proposed")),
      ]),
    ).toContain("declares a status 2 times");
  });

  it("reads the conventions' own examples as examples, not declarations", () => {
    // These documents are where the conventions are written down, so they show
    // what a status line and an index row look like. Judging a record by its
    // own samples would block the documentation for being complete.
    const documented = [
      wellFormed("0001", "First"),
      "",
      "```markdown",
      "**Status:** Proposed",
      "| [0042](0042-example.md) | Example | Accepted |",
      "```",
      "",
    ].join("\n");
    expect(
      reasons([
        { path: "docs/legacy/decisions/0001-first.md", content: documented },
        {
          path: "docs/legacy/decisions/README.md",
          content: [
            "## Index",
            "",
            "| ADR | Title | Status |",
            "| --- | --- | --- |",
            row("0001", "first", "First"),
            "",
            "## Adding an ADR",
            "",
            "```markdown",
            row("0042", "example", "Example"),
            "```",
            "",
          ].join("\n"),
        },
      ]),
    ).toEqual([]);
  });

  it("keeps a shorter fence inside a longer one an example, not a declaration", () => {
    // Showing a fenced record inside a fenced example needs a longer outer
    // marker. Closing on the inner one read the sample status line as the
    // record's own second declaration and blocked the documentation.
    const documented = [
      wellFormed("0001", "First"),
      "",
      "````markdown",
      "```markdown",
      "**Status:** Proposed",
      "```",
      "````",
      "",
    ].join("\n");
    expect(
      reasons([
        { path: "docs/legacy/decisions/0001-first.md", content: documented },
        index(row("0001", "first", "First")),
      ]),
    ).toEqual([]);
  });
});
