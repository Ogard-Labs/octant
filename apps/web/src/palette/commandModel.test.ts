import { describe, expect, it, vi } from "vitest";
import {
  applySlashCommandToken,
  filterOctantCommands,
  groupOctantCommands,
  parseSkillMentionToken,
  parseSlashCommandToken,
  type OctantCommand,
} from "./commandModel";

function command(overrides: Partial<OctantCommand> & Pick<OctantCommand, "id">): OctantCommand {
  return {
    title: overrides.id,
    group: "Threads",
    action: { kind: "run", run: vi.fn() },
    ...overrides,
  };
}

describe("parseSlashCommandToken", () => {
  it("opens on a bare slash at the start of the draft", () => {
    expect(parseSlashCommandToken("/", 1)).toEqual({ query: "", start: 0, end: 1 });
  });

  it("reads the query the caret is inside", () => {
    expect(parseSlashCommandToken("/chat", 5)).toEqual({ query: "chat", start: 0, end: 5 });
  });

  it("stays closed for a slash that is not at the start of the draft", () => {
    expect(parseSlashCommandToken("read /chat", 10)).toBeUndefined();
    expect(parseSlashCommandToken("and/or", 6)).toBeUndefined();
  });

  it("closes once whitespace separates the caret from the slash", () => {
    expect(parseSlashCommandToken("/new chat", 9)).toBeUndefined();
  });

  it("stays closed while the caret sits before the slash", () => {
    expect(parseSlashCommandToken("/chat", 0)).toBeUndefined();
    expect(parseSlashCommandToken("/chat", null)).toBeUndefined();
  });
});

describe("parseSkillMentionToken", () => {
  it("opens on a bare $ at the start of the draft or after whitespace", () => {
    expect(parseSkillMentionToken("$", 1)).toEqual({ query: "", start: 0, end: 1 });
    expect(parseSkillMentionToken("run $rev", 8)).toEqual({ query: "rev", start: 4, end: 8 });
    expect(parseSkillMentionToken("first\n$tidy", 11)).toEqual({
      query: "tidy",
      start: 6,
      end: 11,
    });
  });

  it("ignores $ glued to preceding non-whitespace text", () => {
    expect(parseSkillMentionToken("price$5", 7)).toBeUndefined();
    expect(parseSkillMentionToken("foo$bar", 7)).toBeUndefined();
  });

  it("closes once whitespace separates the caret from $", () => {
    expect(parseSkillMentionToken("$tidy next", 10)).toBeUndefined();
    expect(parseSkillMentionToken("run $ next", 10)).toBeUndefined();
  });

  it("stays closed while the caret sits before $ or is null", () => {
    expect(parseSkillMentionToken("run $tidy", 4)).toBeUndefined();
    expect(parseSkillMentionToken("$tidy", null)).toBeUndefined();
  });
});

describe("applySlashCommandToken", () => {
  it("removes the token and keeps the prose that followed it", () => {
    const draft = "/cha rest of the message";
    // The caret sits at the end of the token, which is where the affordance is
    // still open; everything the user already typed after it survives.
    const token = parseSlashCommandToken(draft, 4)!;
    expect(applySlashCommandToken(draft, token)).toEqual({
      draft: " rest of the message",
      caretIndex: 0,
    });
  });
});

describe("filterOctantCommands", () => {
  it("ranks a title prefix above a word start above a keyword-only match", () => {
    const results = filterOctantCommands(
      [
        command({ id: "keyword", title: "Open Settings", keywords: ["thread"] }),
        command({ id: "word-start", title: "New thread" }),
        command({ id: "prefix", title: "Thread folders" }),
      ],
      "thread",
    );

    expect(results.map((entry) => entry.id)).toEqual(["prefix", "word-start", "keyword"]);
  });

  it("does not match a command by its group's name alone, so a heading never pulls in its whole group", () => {
    const results = filterOctantCommands(
      [
        command({ id: "dock", title: "Open Files", group: "Workspace" }),
        command({ id: "project", title: "Open Work notes", group: "Projects" }),
      ],
      "work",
    );

    expect(results.map((entry) => entry.id)).toEqual(["project"]);
    expect(
      filterOctantCommands(
        [command({ id: "dock", title: "Open Files", group: "Workspace" })],
        "workspace files",
      ).map((entry) => entry.id),
    ).toEqual(["dock"]);
  });

  it("drops commands that match nothing and keeps caller order for an empty query", () => {
    const commands = [command({ id: "a" }), command({ id: "b" })];
    expect(filterOctantCommands(commands, "zzz")).toEqual([]);
    expect(filterOctantCommands(commands, "  ")).toEqual(commands);
  });
});

describe("groupOctantCommands", () => {
  it("keeps the ranked order both between and inside groups", () => {
    const grouped = groupOctantCommands([
      command({ id: "p1", group: "Projects" }),
      command({ id: "t1", group: "Threads" }),
      command({ id: "p2", group: "Projects" }),
    ]);

    expect(grouped.map((group) => group.group)).toEqual(["Projects", "Threads"]);
    expect(grouped[0]!.commands.map((entry) => entry.id)).toEqual(["p1", "p2"]);
  });
});
