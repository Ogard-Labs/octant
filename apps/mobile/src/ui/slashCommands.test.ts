import { describe, expect, it } from "vitest";
import {
  matchingComposerCommandsAndSkills,
  matchingSlashCommands,
  skillMentionToken,
  slashCommandQuery,
} from "./slashCommands";

const command = (name: string) => ({ name });

describe("slash command suggestions", () => {
  it("asks for commands only while the whole message is a slash and a name being typed", () => {
    expect(slashCommandQuery("/")).toBe("");
    expect(slashCommandQuery("/rev")).toBe("rev");
    expect(slashCommandQuery("/review ")).toBeUndefined();
    expect(slashCommandQuery("/review the change")).toBeUndefined();
    expect(slashCommandQuery("run /review")).toBeUndefined();
    expect(slashCommandQuery(" /review")).toBeUndefined();
    expect(slashCommandQuery("")).toBeUndefined();
  });

  it("lists names that start with what was typed before names that only contain it", () => {
    const commands = ["compact", "init", "review", "pr-review"].map(command);
    expect(matchingSlashCommands(commands, "REV").map((entry) => entry.name)).toEqual([
      "review",
      "pr-review",
    ]);
    expect(matchingSlashCommands(commands, "").map((entry) => entry.name)).toEqual([
      "compact",
      "init",
      "review",
      "pr-review",
    ]);
    expect(matchingSlashCommands(commands, "zzz")).toEqual([]);
  });

  it("shows at most eight commands", () => {
    const commands = Array.from({ length: 20 }, (_, index) => command(`c${index}`));
    expect(matchingSlashCommands(commands, "c")).toHaveLength(8);
  });

  it("finds mid-sentence $ skill tokens at word boundaries and consumes the trailing identifier", () => {
    expect(skillMentionToken("$ti")).toEqual({ query: "ti", start: 0, end: 3 });
    expect(skillMentionToken("Run $dep now", 8)).toEqual({ query: "dep", start: 4, end: 8 });
    expect(skillMentionToken("Run $rev now", 8)).toEqual({ query: "rev", start: 4, end: 8 });
    expect(skillMentionToken("Run $review now", 8)).toEqual({ query: "rev", start: 4, end: 11 });
    expect(skillMentionToken("Run $rev.", 8)).toEqual({ query: "rev", start: 4, end: 8 });
    expect(skillMentionToken("price$5", 7)).toBeUndefined();
    expect(skillMentionToken("Run $dep ", 9)).toBeUndefined();
  });

  it("merges provider skills into / and keeps $ limited to skills with deduplication", () => {
    const commands = [command("deploy"), command("compact")];
    const mentions = [
      { kind: "skill" as const, name: "deploy", invocation: "/" as const },
      { kind: "skill" as const, name: "tidy" },
      { kind: "plugin" as const, name: "docs" },
    ];
    expect(
      matchingComposerCommandsAndSkills({ commands, mentions, query: "", trigger: "slash" }).map(
        (item) => item.name,
      ),
    ).toEqual(["/deploy", "$tidy", "/compact"]);
    expect(
      matchingComposerCommandsAndSkills({ commands, mentions, query: "", trigger: "skill" }).map(
        (item) => item.name,
      ),
    ).toEqual(["/deploy", "$tidy"]);
  });
});
