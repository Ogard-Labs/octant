import { describe, expect, it } from "vitest";
import {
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
      expect(commands).toMatchObject({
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
    expect(THREAD_COMMAND.text).not.toHaveProperty("selectRepository");
    expect(THREAD_COMMAND.folder).not.toHaveProperty("selectRepository");
    expect(THREAD_COMMAND.checkout.selectRepository).toBe("select-code-thread-repository");
    expect(THREAD_COMMAND.checkout.createManaged).toBe("create-managed-code-thread");
    expect(THREAD_COMMAND.checkout.moveToWorktree).toBe("move-code-thread-to-worktree");
    expect(THREAD_COMMAND.folder.startTurn).toBe("start-work-thread-turn");
    expect(THREAD_COMMAND.text.sendTurn).toBe("send-chat-turn");
    expect(THREAD_COMMAND.text.sendToolsOffTurn).toBe("send-tools-off-chat-turn");
    expect(THREAD_COMMAND.folder.forceStopTurn).toBe("force-stop-work-turn");
    expect(THREAD_COMMAND.checkout.mergeForkContext).toBe("merge-code-fork-context");
    expect(THREAD_COMMAND.text.createToolsOff).toBe("create-tools-off-chat-thread");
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
