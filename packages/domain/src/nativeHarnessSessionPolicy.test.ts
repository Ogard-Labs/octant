import { decodeNativeHarnessRouteDecision } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import {
  AGENT_LEVEL_CHANGE_CLASS,
  agentProviderCallClass,
  nativeHarnessApprovalCall,
  nativeHarnessApprovalDetail,
  nativeHarnessApprovalQuestion,
  nativeHarnessApprovalReason,
  nativeHarnessApprovalSessionAnswer,
  nativeHarnessRestartsLabel,
  nativeHarnessRouteSentence,
} from "./nativeHarnessSessionPolicy";

const candidate = (modelId: string) => ({
  hostId: "00000000-0000-4000-8000-0000000000aa",
  providerInstanceId: "00000000-0000-4000-8000-000000000001",
  modelId,
});
const decided = { decidedAt: "2026-09-05T12:05:00.000Z", rejected: [] };

describe("An approval's own words", () => {
  it("asks what the call does, says why, and shows the call without its tool's name", () => {
    const approval = {
      toolName: "bash",
      approvalClass: "shell-commands",
      summary: "bash: npm test",
    } as const;
    expect(nativeHarnessApprovalQuestion(approval)).toBe("Run a shell command");
    expect(nativeHarnessApprovalReason(approval)).toBe(
      "This thread asks before it runs a command.",
    );
    expect(nativeHarnessApprovalCall(approval)).toBe("npm test");
  });

  it("calls what a thread starts an agent", () => {
    expect(
      nativeHarnessApprovalQuestion({ toolName: "delegate", approvalClass: "agents.delegate" }),
    ).toBe("Start an agent");
  });

  it.each([
    ["Bash", "Run a shell command"],
    ["command", "Run a shell command"],
    ["execute", "Run a shell command"],
    ["file change", "Change files"],
    ["Write", "Change files"],
    ["read", "Read files"],
    ["grep", "Search the files"],
    ["WebFetch", "Use the web"],
    ["mcp__linear__save_issue", "Use a connector"],
    ["Task", "Start an agent"],
    ["permissions", "Get wider access"],
    ["think", "Take an action"],
  ])("names what an agent's provider asks to do by its call, %s", (tool, question) => {
    expect(
      nativeHarnessApprovalQuestion({
        toolName: "provider-action",
        approvalClass: agentProviderCallClass(tool),
      }),
    ).toBe(question);
  });

  it("names what one of Octant's own tools asks to do, and falls back on plain words", () => {
    const asked = (approvalClass: string) =>
      nativeHarnessApprovalQuestion({ toolName: "provider-action", approvalClass });
    expect(asked("routines.manage")).toBe("Manage automations");
    expect(asked("terminal")).toBe("Use the terminal");
    expect(asked(AGENT_LEVEL_CHANGE_CLASS)).toBe("Change its access level");
    expect(asked("something-new")).toBe("Take an action");
    expect(asked("constructor")).toBe("Take an action");
  });

  it("shows an agent's command as it would run, and keeps what else stands before it", () => {
    const call = (summary: string, tool = "Bash") =>
      nativeHarnessApprovalCall({ summary, approvalClass: agentProviderCallClass(tool) });
    expect(call("Bash · npm test")).toBe("npm test");
    expect(call("Command · npm test", "command")).toBe("npm test");
    expect(call("execute: npm test", "execute")).toBe("npm test");
    // Where a call runs is part of what the person decides on.
    expect(call("Bash outside the sandbox · npm test")).toBe("Bash outside the sandbox · npm test");
    // Not the tool's name, but the start of the command.
    expect(call("git · npm test")).toBe("git · npm test");
    // Whether a file is written or edited is told by the tool's own name.
    expect(call("Write · src/app.ts", "Write")).toBe("Write · src/app.ts");
  });

  it("shows a call its summary cut whole, and beside it only a text of its own", () => {
    const command = `bun run test ${"--project web ".repeat(30)}&& git push`;
    const whole = `bash: ${command}`;
    const cut = {
      approvalClass: "shell-commands",
      summary: whole.slice(0, 240).trim(),
      detail: whole,
    };
    expect(nativeHarnessApprovalCall(cut)).toBe(command);
    expect(nativeHarnessApprovalDetail(cut)).toBeUndefined();
    const asked = {
      approvalClass: "terminal",
      summary: "Run this in the task's terminal?",
      detail: command,
    };
    expect(nativeHarnessApprovalCall(asked)).toBe("Run this in the task's terminal?");
    expect(nativeHarnessApprovalDetail(asked)).toBe(command);
  });

  it("still gives a reason for a class it has no words for", () => {
    expect(nativeHarnessApprovalReason({ approvalClass: "something-new" })).toBe(
      "This thread asks before it does this.",
    );
  });

  it("says that an agent asks, where the ask is an agent's own", () => {
    expect(
      nativeHarnessApprovalReason({ approvalClass: "shell-commands", source: {} as never }),
    ).toBe("This agent asks before it does this.");
  });

  it("offers an agent's ask an answer for the session only as the host marks it", () => {
    const id = "00000000-0000-4000-8000-000000000001" as never;
    const other = "00000000-0000-4000-8000-000000000002" as never;
    const agents = { id, source: {} as never };
    // The lead's own ask, as before.
    expect(nativeHarnessApprovalSessionAnswer({ id }, undefined)).toBe("offered");
    expect(nativeHarnessApprovalSessionAnswer({ id, singleUse: true }, undefined)).toBeUndefined();
    expect(nativeHarnessApprovalSessionAnswer(agents, undefined)).toBeUndefined();
    expect(
      nativeHarnessApprovalSessionAnswer(agents, [{ approvalId: other, session: "only" }]),
    ).toBeUndefined();
    for (const session of ["offered", "only", "host-only"] as const)
      expect(nativeHarnessApprovalSessionAnswer(agents, [{ approvalId: id, session }])).toBe(
        session,
      );
  });
});

describe("A session's facts in words", () => {
  it("names the job, the slot and the model of a routing decision", () => {
    expect(
      nativeHarnessRouteSentence(
        decodeNativeHarnessRouteDecision({
          ...decided,
          kind: "primary",
          job: "lead",
          slotId: "default",
          candidate: candidate("frontier-large"),
        }),
      ),
    ).toBe("lead → default (frontier-large)");
    expect(
      nativeHarnessRouteSentence(
        decodeNativeHarnessRouteDecision({
          ...decided,
          kind: "unroutable",
          job: "lead",
          slotId: "default",
          reason: "slot-empty",
        }),
      ),
    ).toBe("lead → default: no model (slot-empty)");
  });

  it("says nothing of a session that never restarted from a summary", () => {
    expect(nativeHarnessRestartsLabel(0)).toBeUndefined();
    expect(nativeHarnessRestartsLabel(1)).toBe("Once");
    expect(nativeHarnessRestartsLabel(3)).toBe("3 times");
  });
});
