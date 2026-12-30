import { describe, expect, it } from "vitest";
import {
  callArgument,
  callDurationLabel,
  countToolKinds,
  thinkingDurationLabel,
  toolCallsAccessibleName,
  toolDisplayName,
  toolKind,
  toolPreview,
} from "./toolKinds";

describe("tool kinds", () => {
  it("reads the kind of work from the name a provider gave the call", () => {
    expect(toolKind("Bash")).toBe("command");
    expect(toolKind("command_execution")).toBe("command");
    // The names every agent that speaks ACP has for a command and for a file
    // it takes away or moves.
    expect(toolKind("execute")).toBe("command");
    expect(toolKind("delete")).toBe("edit");
    expect(toolKind("move")).toBe("edit");
    expect(toolKind("Read")).toBe("read");
    expect(toolKind("Edit")).toBe("edit");
    expect(toolKind("apply_patch")).toBe("edit");
    expect(toolKind("Grep")).toBe("search");
    expect(toolKind("WebFetch")).toBe("web");
    expect(toolKind("mcp__github__create_issue")).toBe("mcp");
    expect(toolKind("provider-tool")).toBe("mcp");
    // Octant's own tools call nothing outside the app, whatever server names them.
    expect(toolKind("octant_canvas")).toBe("artifact");
    expect(toolKind("mcp__octant__octant_html")).toBe("artifact");
    expect(toolKind("Artifact")).toBe("artifact");
    expect(toolKind("mcp__octant__octant_threads")).toBe("other");
    // As Codex has them: a connector's tool is one, whatever the tool's own
    // name would say.
    expect(toolKind("Command")).toBe("command");
    expect(toolKind("File change")).toBe("edit");
    expect(toolKind("MCP filesystem/read_file")).toBe("mcp");
    expect(toolKind("MCP github/search_code")).toBe("mcp");
    expect(toolKind("MCP docs/webhook")).toBe("mcp");
    expect(toolKind("Task")).toBe("agent");
    expect(toolKind("Something new")).toBe("other");
  });

  it("speaks the host's internal kinds as words and leaves a tool's own name alone", () => {
    expect(toolDisplayName("provider-tool")).toBe("Provider tool");
    expect(toolDisplayName("mcp__github__create_issue")).toBe("create issue (github)");
    expect(toolDisplayName("Bash")).toBe("Bash");
  });

  it("gives Octant's own tools a plain name and leaves a provider's alone", () => {
    expect(toolDisplayName("octant_threads")).toBe("Threads");
    expect(toolDisplayName("octant_past_threads")).toBe("Past threads");
    expect(toolDisplayName("mcp__octant__octant_browser")).toBe("Browser");
    expect(toolDisplayName("mcp__octant__web-search")).toBe("Web search");
    expect(toolDisplayName("organize_threads")).toBe("Organize threads");
    // Where the word in the name is not the one the app uses.
    expect(toolDisplayName("octant_canvas")).toBe("Artifact");
    expect(toolDisplayName("octant_propose_routine")).toBe("Propose automation");
    expect(toolDisplayName("octant_github")).toBe("GitHub");
    // Octant does not know these, so the provider's name stands.
    expect(toolDisplayName("read_text_file")).toBe("read_text_file");
    expect(toolDisplayName("octant")).toBe("octant");
    expect(toolDisplayName("mcp__octant__ext_mcp_github_merge")).toBe(
      "ext mcp github merge (octant)",
    );
  });

  it("says how long thinking ran, briefly when it was under a second", () => {
    expect(thinkingDurationLabel(undefined)).toBe("Thinking");
    expect(thinkingDurationLabel(400)).toBe("Thought briefly");
    expect(thinkingDurationLabel(12_300)).toBe("Thought for 12s");
    expect(thinkingDurationLabel(125_000)).toBe("Thought for 2m 5s");
  });
});

describe("tool list summaries", () => {
  const names = [
    "Bash",
    "Bash",
    "Bash",
    "Bash",
    "Read",
    "Read",
    "Read",
    "Read",
    "Read",
    "Edit",
    "Edit",
  ];

  it("counts what ran by kind, most frequent first", () => {
    expect(countToolKinds(names)).toEqual([
      { kind: "read", count: 5 },
      { kind: "command", count: 4 },
      { kind: "edit", count: 2 },
    ]);
  });

  it("puts the total and the breakdown in the group's accessible name", () => {
    expect(toolCallsAccessibleName(names)).toBe("11 tool calls: 5 reads, 4 commands, 2 edits");
    expect(toolCallsAccessibleName(["Bash"])).toBe("1 tool call: 1 command");
    expect(toolCallsAccessibleName(["Task", "Task", "Bash"])).toBe(
      "3 tool calls: 2 agents, 1 command",
    );
  });

  it("previews a call by its command's first line or its file's name", () => {
    expect(toolPreview("command", "git status\nsecond line")).toBe("git status");
    expect(toolPreview("read", "src/app/main.ts")).toBe("main.ts");
    expect(toolPreview("search", "needle in haystack")).toBe("needle in haystack");
    expect(toolPreview("command", undefined)).toBeUndefined();
  });

  it("reads a call's raw JSON arguments as the command or file it names", () => {
    expect(toolPreview("command", '{"command":"git status --short\\ngit log"}')).toBe(
      "git status --short",
    );
    expect(toolPreview("read", '{"file_path":"/repo/src/list.ts","limit":40}')).toBe("list.ts");
    expect(toolPreview("search", '{"pattern":"restoreOffset"}')).toBe("restoreOffset");
  });

  it("shows a call's title, or nothing, and never its raw JSON arguments", () => {
    const plan = '{"title":"Fix the search","steps":[{"title":"Read [CHECKOUT]/src"}]}';
    expect(toolPreview("other", plan)).toBe("Fix the search");
    expect(callArgument("mcp__octant__octant_propose_plan", plan)).toBe("Fix the search");
    for (const summary of [plan.slice(0, 40), '{"value":1}', "{}"]) {
      expect(toolPreview("other", summary)).toBeUndefined();
    }
    expect(toolPreview("command", "{ ls; }")).toBe("{ ls; }");
  });

  it("writes a call's duration in meta-sized words", () => {
    expect(callDurationLabel(420)).toBe("420 ms");
    expect(callDurationLabel(3_200)).toBe("3.2 s");
    expect(callDurationLabel(65_000)).toBe("1 m 5 s");
  });
});
