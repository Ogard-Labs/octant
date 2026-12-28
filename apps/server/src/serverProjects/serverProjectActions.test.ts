import { randomUUID } from "node:crypto";
import { Schema } from "effect";
import { expect, it, vi } from "vitest";
import { decodeCodeCheckoutId, decodeThreadId, decodeWindowId } from "@octant/contracts";
import { ServerProject } from "@octant/contracts/server-projects";
import { createServerProjectActions } from "./serverProjectActions";

it.each(["folder", "checkout"] as const)(
  "keeps only the verified %s binding on a saved action",
  async (binding) => {
    const project = Schema.decodeUnknownSync(ServerProject)({
      id: randomUUID(),
      name: "Reports",
      serverId: randomUUID(),
      folder: "/srv/reports",
      boundAt: "2026-11-07T10:00:00.000Z",
      ...(binding === "folder" ? { mode: "work" } : {}),
      actions: [{ id: randomUUID(), name: "Check", command: "check", directory: "." }],
    });
    const action = project.actions?.[0];
    if (action === undefined) throw new Error("Expected a saved action");
    const windowId = decodeWindowId(randomUUID());
    const threadId = decodeThreadId(randomUUID());
    const thread = { threadId, checkoutId: decodeCodeCheckoutId(randomUUID()) };
    const run = vi.fn(async () => ({
      status: "ran" as const,
      exitCode: 0,
      output: Buffer.from([project.folder, "1:2", "", "", ""].join("\0")),
      truncated: false,
      errorOutput: "",
    }));
    let live = true;
    const grant = {
      root: project.folder,
      current: () => live,
      authorityRevision: "reviewed",
      executionPolicy: "approval-gated" as const,
    };
    const { placeServerAction } = createServerProjectActions({
      store: {
        project: () => project,
        serverOf: () => ({
          serverId: project.serverId,
          alias: "reports",
          user: "owner",
          profile: "operate",
          deployCommands: [],
        }),
      },
      connection: { run, loginCommand: () => ({ command: "unused", args: [], environment: {} }) },
      task: async () => ({ ...grant, ...thread }),
      workTask: async () => ({ ...grant, folderThreadId: threadId }),
    });
    if (placeServerAction === undefined) throw new Error("Expected saved action support");
    const actionInput = {
      kind: "preview-action" as const,
      projectId: project.id,
      actionId: action.id,
    };
    const expected = binding === "checkout" ? { thread } : { folderThreadId: threadId };
    const wrong = binding === "checkout" ? { folderThreadId: threadId } : { thread };

    for (const target of [wrong, { ...wrong, ...expected }]) {
      expect(await placeServerAction(windowId, { ...actionInput, ...target })).toMatchObject({
        kind: "project-terminal-refused",
        reason: "authority-revoked",
      });
    }
    expect(run).not.toHaveBeenCalled();

    const result = await placeServerAction(windowId, { ...actionInput, ...expected });
    if (result.kind !== "placed-on-server") throw new Error("Expected action placement");
    expect(result.receipt).toMatchObject({
      ...expected,
      server: { taskExecutionPolicy: grant.executionPolicy },
    });
    expect(result.receipt).not.toHaveProperty(binding === "checkout" ? "folderThreadId" : "thread");
    expect(result.current()).toBe(true);
    live = false;
    expect(result.current()).toBe(false);
  },
);
