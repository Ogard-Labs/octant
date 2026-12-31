import { describe, expect, it } from "vitest";
import {
  callArgument,
  callDurationLabel,
  finishedToolCallsSentence,
  thinkingDurationLabel,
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

  const said = (...calls: ReadonlyArray<string | readonly [string, string]>) =>
    finishedToolCallsSentence(
      calls.map((call) =>
        typeof call === "string" ? { toolName: call } : { toolName: call[0], file: call[1] },
      ),
    );

  it("says what finished calls did, in the order each kind of work began", () => {
    expect(said(...names)).toBe("Ran 4 commands, read 5 files, edited 2");
    expect(said("Bash")).toBe("Ran 1 command");
    expect(said("Task", "Task", "Bash", "Grep")).toBe(
      "Started 2 agents, ran 1 command, searched 1 time",
    );
    expect(said("Edit", "Bash", "Read")).toBe("Edited 1 file, ran 1 command, read 1 file");
  });

  it("counts a file once however often it was read or changed", () => {
    expect(said(["Read", "a.ts"], ["Read", "a.ts"], ["Edit", "a.ts"], ["Edit", "b.ts"])).toBe(
      "Read 1 file, edited 2",
    );
    // A call whose record names no file is a file of its own.
    expect(said(["Read", "a.ts"], "Read")).toBe("Read 2 files");
  });

  it("keeps plain words for what it cannot sort", () => {
    expect(said("octant_threads", "octant_past_threads")).toBe("Used 2 tools");
    expect(said("Read", "octant_threads")).toBe("Read 1 file, used 1 other tool");
    expect(said("octant_canvas", "octant_canvas")).toBe("Worked on an artifact");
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
