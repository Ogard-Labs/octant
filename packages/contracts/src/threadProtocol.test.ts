import { describe, expect, it } from "vitest";
import {
  encodeThreadApproval,
  encodeThreadCommand,
  readThreadCommandKind,
  threadWireKind,
  THREAD_COMMAND,
  THREAD_COMMAND_BY_ROUTE,
  THREAD_HEADERS_BY_ROUTE,
  THREAD_PROTOCOL,
  THREAD_ROUTE,
} from "./threadProtocol";

describe("released thread protocol", () => {
  it.each([
    ["text", "chat"],
    ["folder", "work"],
    ["checkout", "code"],
  ] as const)(
    "keeps %s actions and attachment headers readable by an older host",
    (binding, route) => {
      const commands = THREAD_COMMAND[binding];
      expect(THREAD_ROUTE[binding]).toBe(route);
      expect(THREAD_COMMAND_BY_ROUTE[route]).toBe(commands);
      expect(
        Object.fromEntries(
          Object.entries(commands).map(([action, kind]) => [action, threadWireKind(kind)]),
        ),
      ).toMatchObject({
        create: `create-${route}-thread`,
        pin: `pin-${route}-thread`,
        changeLifecycle: `change-${route}-thread-lifecycle`,
        rename: `rename-${route}-thread`,
        move: `move-${route}-thread`,
        scheduleUsageResume: `schedule-${route}-usage-resume`,
        cancelUsageResume: `cancel-${route}-usage-resume`,
        updateSettings: `update-${route}-settings`,
        reopen: `reopen-${route}-thread`,
        snoozeAtUsageReset: `snooze-${route}-thread-at-usage-reset`,
      });
      expect(THREAD_HEADERS_BY_ROUTE[route]).toEqual({
        threadId: `x-octant-${route}-thread-id`,
        attachmentId: `x-octant-${route}-attachment-id`,
        displayName: `x-octant-${route}-display-name`,
      });
    },
  );

  it("keeps draft and recording keys compatible with saved turns", () => {
    expect(THREAD_PROTOCOL).toMatchObject({
      folderDraft: "work-draft",
      checkoutDraft: "code-draft",
      textTurn: "chat-turn",
      folderTurn: "work-turn",
      checkoutOperation: "code-operation",
      checkoutRuntime: "code-runtime",
    });
  });

  it("keeps each command distinct and limits repository operations to checkout requests", () => {
    const commands = Object.values(THREAD_COMMAND).flatMap((group) => Object.values(group));
    expect(new Set(commands).size).toBe(commands.length);
    expect(new Set(commands.map(threadWireKind)).size).toBe(commands.length);
    for (const kind of commands) {
      expect(kind).toMatch(/^thread\.(text|folder|checkout)\.\w+$/);
      expect(threadWireKind(kind)).not.toBe(kind);
      expect(readThreadCommandKind(threadWireKind(kind))).toBe(kind);
    }
    expect(THREAD_COMMAND.text).not.toHaveProperty("selectRepository");
    expect(THREAD_COMMAND.folder).not.toHaveProperty("selectRepository");
    expect(threadWireKind(THREAD_COMMAND.checkout.selectRepository)).toBe(
      "select-code-thread-repository",
    );
    expect(threadWireKind(THREAD_COMMAND.checkout.createManaged)).toBe(
      "create-managed-code-thread",
    );
    expect(threadWireKind(THREAD_COMMAND.checkout.moveToWorktree)).toBe(
      "move-code-thread-to-worktree",
    );
    expect(threadWireKind(THREAD_COMMAND.folder.startTurn)).toBe("start-work-thread-turn");
    expect(threadWireKind(THREAD_COMMAND.text.sendTurn)).toBe("send-chat-turn");
    expect(threadWireKind(THREAD_COMMAND.text.sendToolsOffTurn)).toBe("send-tools-off-chat-turn");
    expect(threadWireKind(THREAD_COMMAND.folder.forceStopTurn)).toBe("force-stop-work-turn");
    expect(threadWireKind(THREAD_COMMAND.checkout.mergeForkContext)).toBe(
      "merge-code-fork-context",
    );
    expect(threadWireKind(THREAD_COMMAND.text.createToolsOff)).toBe("create-tools-off-chat-thread");
  });

  it("translates only the operation of a command or a confirmed proposal", () => {
    const prompt = "create-chat-thread";
    const provider = { kind: THREAD_COMMAND.text.create };
    const send = { kind: THREAD_COMMAND.text.sendTurn, prompt, provider };
    expect(encodeThreadCommand(send)).toEqual({ kind: "send-chat-turn", prompt, provider });
    const proposal = {
      kind: "confirm-planner-work-proposal",
      creation: { kind: THREAD_COMMAND.checkout.createManaged },
    };
    expect(encodeThreadCommand(proposal)).toEqual({
      ...proposal,
      creation: { kind: "create-managed-code-thread" },
    });
    expect(encodeThreadCommand({ kind: "other", creation: send })).toEqual({
      kind: "other",
      creation: send,
    });
  });

  it("only translates the command of a known approval effect", () => {
    const command = { kind: THREAD_COMMAND.checkout.createManaged };
    const managed = { effect: { kind: THREAD_PROTOCOL.managedFullAccess, command } };
    expect(encodeThreadApproval(managed)).toEqual({
      effect: {
        kind: THREAD_PROTOCOL.managedFullAccess,
        command: { kind: "create-managed-code-thread" },
      },
    });
    const other = { effect: { kind: "other", command } };
    expect(encodeThreadApproval(other)).toBe(other);
  });

  it("preserves the original wait endpoints and refusal codes", () => {
    expect(THREAD_PROTOCOL).toMatchObject({
      waits: "/api/code-thread-waits",
      stopWait: "/api/code-thread-waits/stop",
      ownerWakeRead: "/api/hub/owner/code-threads/wake/read",
      ownerWakeChange: "/api/hub/owner/code-threads/wake/change",
      checkoutRequired: "not-a-code-thread",
    });
  });
});
