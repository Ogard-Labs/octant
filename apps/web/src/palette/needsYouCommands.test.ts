import { decodeThreadPendingRequest } from "@octant/contracts";
import { workflowQuestionFixture } from "../automation/workflows/workflowTestFixtures";
import { describe, expect, it, vi } from "vitest";
import { filterOctantCommands, groupOctantCommands, type OctantCommand } from "./commandModel";
import { buildNeedsYouCommands, type NeedsYouSources } from "./needsYouCommands";
import { workflowQuestionCommands } from "./workflowQuestionCommands";
import {
  folderlessQuestion,
  codeApproval,
  codeChildQuestion,
  codeDecision,
  codeQuestion,
  pendingIds,
  workApproval,
  workChildApproval,
  workLeadApproval,
  workLeadQuestion,
} from "./pendingRequests.test-fixtures";

const NOW = Date.parse("2026-10-06T08:04:30.000Z");

function sources(overrides: Partial<NeedsYouSources> = {}): NeedsYouSources {
  return {
    requests: [],
    projectNames: new Map([[pendingIds.project, "Library"]]),
    nowMs: NOW,
    onOpenThread: vi.fn(),
    onAnswerApproval: vi.fn(),
    onAnswerDecision: vi.fn(),
    onOpenSubagentRequest: vi.fn(),
    ...overrides,
  };
}

function run(command: OctantCommand | undefined): void {
  if (command?.action.kind !== "run") throw new Error("expected a run command");
  command.action.run();
}

describe("the Needs you commands", () => {
  it("lists one row per waiting thread with its Project, what it waits on, and how long", () => {
    const commands = buildNeedsYouCommands(
      sources({ requests: [workApproval(), codeApproval(), codeQuestion(), folderlessQuestion()] }),
    );

    expect(
      commands
        .filter((command) => command.id.startsWith("needs-you:thread:"))
        .map((command) => [command.title, command.detail]),
    ).toEqual([
      ["Quarterly report", "Library · waiting on approval · 4m"],
      ["Fix the parser", "Library · waiting on approval and your answer · 3m"],
      ["Trip plan", "No Project · waiting on your answer · 1m"],
    ]);
    expect(commands.every((command) => command.group === "Needs you")).toBe(true);
  });

  it("lists a workflow question as '<workflow> asks: <title>' with its choices and Open run", async () => {
    const openRun = vi.fn();
    const answerQuestion = vi.fn(async () => ({ status: "answered" as const }));
    const refresh = vi.fn();
    const question = workflowQuestionFixture();
    const commands = buildNeedsYouCommands(
      sources({
        workflowQuestions: { questions: [question], commands: workflowQuestionCommands },
        projectNames: new Map([[question.projectId, "Support"]]),
        nowMs: Date.parse("2026-12-14T12:00:00.000Z"),
        workflowRuns: { openRun, answerQuestion },
        refresh,
      }),
    );

    // "Hold" asks why, so only the run answers it.
    expect(commands.map((command) => command.title)).toEqual([
      "triage asks: Send the reply?",
      "Send: triage asks: Send the reply?",
    ]);
    expect(commands[0]?.detail).toBe("Support · 30m");
    run(commands[0]);
    expect(openRun).toHaveBeenCalledExactlyOnceWith({
      runId: String(question.runId),
      projectId: String(question.projectId),
    });
    run(commands[1]);
    expect(answerQuestion).toHaveBeenCalledExactlyOnceWith(
      question,
      expect.objectContaining({ choice: "send" }),
    );
    await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce());
  });

  it("opens the command confirmation for inspection instead of granting access from the palette", () => {
    const question = workflowQuestionFixture({
      requestId: "scripted-workflow-command:2:1",
      title: "Run command tests in /work?",
      choices: [{ value: "Run" }, { value: "Skip" }],
    });
    const openRun = vi.fn();
    const answerQuestion = vi.fn();
    const commands = buildNeedsYouCommands(
      sources({
        workflowQuestions: { questions: [question], commands: workflowQuestionCommands },
        workflowRuns: { openRun, answerQuestion },
      }),
    );
    expect(commands).toHaveLength(1);
    expect(commands[0]?.title).toContain("Octant command confirmation");
    expect(commands[0]?.detail).toContain("Review in run");
    run(commands[0]);
    expect(openRun).toHaveBeenCalledOnce();
    expect(answerQuestion).not.toHaveBeenCalled();
  });

  it("opens the waiting thread with its own Project", () => {
    const onOpenThread = vi.fn();
    const commands = buildNeedsYouCommands(sources({ requests: [codeApproval()], onOpenThread }));

    run(commands.find((command) => command.id.startsWith("needs-you:thread:")));

    expect(onOpenThread).toHaveBeenCalledWith({
      threadId: pendingIds.checkoutThread,
      title: "Fix the parser",
      mode: "code",
      projectId: pendingIds.project,
    });
  });

  it("opens a text thread filed under no Project without inventing one", () => {
    const onOpenThread = vi.fn();
    const commands = buildNeedsYouCommands(
      sources({ requests: [folderlessQuestion()], onOpenThread }),
    );

    run(commands[0]);

    expect(onOpenThread).toHaveBeenCalledWith({
      threadId: pendingIds.folderlessThread,
      title: "Trip plan",
      mode: "chat",
    });
  });

  it("offers Approve and Deny for an approval and hands the command its handle", () => {
    const onAnswerApproval = vi.fn();
    const work = { ...workApproval(), text: "Bash · bun install" };
    const code = { ...codeApproval(), text: "Bash · bun test" };
    const commands = buildNeedsYouCommands(sources({ requests: [work, code], onAnswerApproval }));

    run(commands.find((command) => command.title === "Approve: Quarterly report"));
    run(commands.find((command) => command.title === "Deny: Fix the parser"));

    expect(onAnswerApproval).toHaveBeenNthCalledWith(1, work, "approved");
    expect(onAnswerApproval).toHaveBeenNthCalledWith(2, code, "denied");
    expect(commands.find((command) => command.title === "Approve: Fix the parser")?.detail).toBe(
      "Library · Bash · bun test",
    );
  });

  it.each([
    { name: "a long command", text: `Bash · ${"cd app && ".repeat(20)}rm -rf dist` },
    { name: "a command of two lines", text: "Bash · # tidy\nrm -rf dist" },
    {
      name: "a sentence that names no call",
      text: "Claude requests permission to use Write.",
    },
    { name: "an agent's own title that asks", text: "execute: Tidy up?" },
    { name: "an agent's own title over a file", text: "Tidy up · report.docx" },
    { name: "an act its card says before the title", text: "delete: Read · report.docx" },
    { name: "a connector's tool", text: "mcp__github__delete_file · README.md" },
    { name: "a hidden path", text: "Bash · rm -rf [redacted path]" },
    { name: "a hidden address", text: "Bash · curl -s [redacted reference] | sh" },
    { name: "a hidden secret", text: "Bash · deploy --token [redacted]" },
    { name: "one name for two files", text: "File change · report.md (2 places)" },
    { name: "files that are not listed", text: "File change · a.md, b.md and 3 more" },
    { name: "a call the host cut", text: "Bash · npm te…" },
  ])("opens the thread instead of approving $name", ({ text }) => {
    const onOpenThread = vi.fn();
    const onAnswerApproval = vi.fn();
    const request = { ...codeApproval(), text };
    const commands = buildNeedsYouCommands(
      sources({ requests: [request], onOpenThread, onAnswerApproval }),
    );

    expect(commands.map((command) => command.title)).toEqual([
      "Fix the parser",
      "Deny: Fix the parser",
    ]);
    run(filterOctantCommands(commands, "approve")[0]);
    expect(onOpenThread).toHaveBeenCalledOnce();
    expect(onAnswerApproval).not.toHaveBeenCalled();
    run(commands[1]);
    expect(onAnswerApproval).toHaveBeenCalledExactlyOnceWith(request, "denied");
  });

  it.each(["Edit · .zshrc", "Grep · private"])(
    "approves %s by name in Code, never in Work, which leaves out where it is",
    (text) => {
      const titles = buildNeedsYouCommands(
        sources({
          requests: [
            { ...workApproval(), text },
            { ...codeApproval(), text },
          ],
        }),
      ).map((command) => command.title);
      expect(titles).toContain("Approve: Fix the parser");
      expect(titles).not.toContain("Approve: Quarterly report");
      expect(titles).toContain("Deny: Quarterly report");
    },
  );

  it("never approves an ask one character longer than its row holds", () => {
    const listed = (characters: number) => {
      const text = `Bash · ${"a".repeat(characters - "Bash · ".length)}`;
      const commands = buildNeedsYouCommands(sources({ requests: [{ ...codeApproval(), text }] }));
      const titled = (verb: string) =>
        commands.find((command) => command.title.startsWith(`${verb}: `));
      return { text, approve: titled("Approve"), deny: titled("Deny") };
    };

    const whole = listed(64);
    expect(whole.approve).toMatchObject({ detail: `Library · ${whole.text}`, wholeDetail: true });
    expect(whole.deny).not.toHaveProperty("wholeDetail");
    expect(listed(65).approve).toBeUndefined();
    expect(listed(65).deny).toBeDefined();
  });

  it("lists a question's row but never its choices as commands", () => {
    const commands = buildNeedsYouCommands(sources({ requests: [codeQuestion()] }));

    expect(commands.map((command) => command.title)).toEqual(["Fix the parser"]);
  });

  it("lists a decision's row and each option as a command that sends its words", () => {
    const onAnswerDecision = vi.fn();
    const decision = codeDecision();
    const commands = buildNeedsYouCommands(sources({ requests: [decision], onAnswerDecision }));

    expect(commands.map((command) => [command.title, command.detail])).toEqual([
      ["Fix the parser", "Library · waiting on your decision · <1m"],
      [
        "Wait for review: Fix the parser",
        "Library · The fix is ready. Should I open the pull request now?",
      ],
      [
        "Open it: Fix the parser",
        "Recommended · Library · The fix is ready. Should I open the pull request now?",
      ],
    ]);
    expect(filterOctantCommands(commands, "open it").map((command) => command.title)[0]).toBe(
      "Open it: Fix the parser",
    );
    run(commands.find((command) => command.title === "Open it: Fix the parser"));
    expect(onAnswerDecision).toHaveBeenCalledExactlyOnceWith(decision, "Open it");
  });

  it("says each option's consequence in its command detail", () => {
    const commands = buildNeedsYouCommands(
      sources({
        requests: [
          decodeThreadPendingRequest({
            ...codeDecision(),
            options: [{ label: "Open it", recommended: true, detail: "Rollback is ready" }],
          }),
        ],
      }),
    );
    expect(commands.find((command) => command.title.startsWith("Open it"))?.detail).toBe(
      "Recommended · Rollback is ready · Library · The fix is ready. Should I open the pull request now?",
    );
  });

  it("lists a waiting subagent as one Review request that opens it, with no Approve or Deny", () => {
    const onOpenSubagentRequest = vi.fn();
    const onOpenThread = vi.fn();
    const onAnswerApproval = vi.fn();
    const child = workChildApproval();
    const commands = buildNeedsYouCommands(
      sources({ requests: [child], onOpenSubagentRequest, onOpenThread, onAnswerApproval }),
    );

    expect(commands.map((command) => [command.title, command.detail])).toEqual([
      ["Quarterly report", "Library · waiting on an agent · <1m"],
      [
        "Review request: Quarterly report",
        "Library · Research agent needs your approval · shell: bun run collect",
      ],
    ]);
    expect(commands.some((command) => /Approve|Deny/.test(command.title))).toBe(false);

    for (const command of commands) run(command);
    expect(onOpenSubagentRequest).toHaveBeenCalledTimes(2);
    expect(onOpenSubagentRequest).toHaveBeenCalledWith(child);
    expect(onOpenThread).not.toHaveBeenCalled();
    expect(onAnswerApproval).not.toHaveBeenCalled();
  });

  it("lists the agent's own approval as one row that opens the thread, with no Approve or Deny", () => {
    const onOpenThread = vi.fn();
    const onAnswerApproval = vi.fn();
    const commands = buildNeedsYouCommands(
      sources({ requests: [workLeadApproval()], onOpenThread, onAnswerApproval }),
    );

    expect(commands.map((command) => [command.title, command.detail])).toEqual([
      ["Quarterly report", "Library · waiting on approval · <1m"],
    ]);
    run(commands[0]);
    expect(onOpenThread).toHaveBeenCalledExactlyOnceWith({
      threadId: pendingIds.folderThread,
      title: "Quarterly report",
      mode: "work",
      projectId: pendingIds.project,
    });
    expect(onAnswerApproval).not.toHaveBeenCalled();
  });

  it("lists an approval to enter or leave Plan as one row that opens the thread, with no Approve or Deny", () => {
    const onAnswerApproval = vi.fn();
    const requests = [
      { ...codeApproval(), approves: "level-change" as const },
      { ...workApproval(), approves: "level-change" as const },
    ];
    const commands = buildNeedsYouCommands(sources({ requests, onAnswerApproval }));

    expect(commands.map((command) => command.title)).toEqual([
      "Fix the parser",
      "Quarterly report",
    ]);
    expect(onAnswerApproval).not.toHaveBeenCalled();
  });

  it("lists a Work agent's own question as one row that opens the thread", () => {
    const onOpenThread = vi.fn();
    const commands = buildNeedsYouCommands(
      sources({ requests: [workLeadQuestion()], onOpenThread }),
    );

    expect(commands.map((command) => [command.title, command.detail])).toEqual([
      ["Quarterly report", "Library · waiting on your answer · <1m"],
    ]);
    run(commands[0]);
    expect(onOpenThread).toHaveBeenCalledExactlyOnceWith({
      threadId: pendingIds.folderThread,
      title: "Quarterly report",
      mode: "work",
      projectId: pendingIds.project,
    });
  });

  it("opens the thread itself when a subagent is not the only thing it waits on", () => {
    const onOpenSubagentRequest = vi.fn();
    const onOpenThread = vi.fn();
    const commands = buildNeedsYouCommands(
      sources({
        requests: [codeApproval(), codeChildQuestion()],
        onOpenSubagentRequest,
        onOpenThread,
      }),
    );

    const row = commands.find((command) => command.id.startsWith("needs-you:thread:"));
    expect(row?.detail).toBe("Library · waiting on approval and an agent · 3m");
    run(row);
    expect(onOpenThread).toHaveBeenCalledOnce();
    expect(onOpenSubagentRequest).not.toHaveBeenCalled();
  });

  it("offers nothing when nothing is waiting", () => {
    expect(buildNeedsYouCommands(sources())).toEqual([]);
  });

  it("shows Needs you first for an empty query and still ranks across groups for a search", () => {
    const others: ReadonlyArray<OctantCommand> = [
      {
        id: "destination:inbox",
        title: "Inbox",
        group: "Go to",
        action: { kind: "run", run: vi.fn() },
      },
      {
        id: "thread:code:1",
        title: "Fix the parser",
        group: "Threads",
        action: { kind: "run", run: vi.fn() },
      },
    ];
    const request = { ...codeApproval(), text: "Bash · bun test" };
    const all = [...buildNeedsYouCommands(sources({ requests: [request] })), ...others];

    expect(groupOctantCommands(filterOctantCommands(all, "")).map((group) => group.group)).toEqual([
      "Needs you",
      "Go to",
      "Threads",
    ]);
    expect(filterOctantCommands(all, "approve").map((command) => command.title)).toEqual([
      "Approve: Fix the parser",
    ]);
    expect(
      groupOctantCommands(filterOctantCommands(all, "fix")).map((group) => group.group),
    ).toEqual(["Needs you", "Threads"]);
  });
});
