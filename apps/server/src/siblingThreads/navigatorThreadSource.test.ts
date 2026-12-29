import type { ThreadWithoutFolder, ThreadId, WindowId } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { navigatorThreadTools } from "./navigatorThreadSource";
import type { SiblingThreadSource } from "./siblingThreadTools";

const navigatorId = "c0000000-0000-4000-8000-000000000001" as ThreadId;
const windowId = "f0000000-0000-4000-8000-0000000000ff" as WindowId;
const nothing: SiblingThreadSource = {
  thread: () => undefined,
  projectThreads: () => [],
  readTranscript: async () => undefined,
};

function folderlessThread(id: string): ThreadWithoutFolder {
  return { id, title: "Navigator", lifecycle: "active" } as ThreadWithoutFolder;
}

function toolsFor(input: { readonly bound?: boolean; readonly personTurn?: boolean } = {}) {
  return navigatorThreadTools({
    navigatorThreadId: () => (input.bound === false ? undefined : navigatorId),
    personTurn: () => input.personTurn ?? true,
    reach: () => nothing,
    conversation: (threadId) => folderlessThread(String(threadId)),
    service: {
      answer: async () => {
        throw new Error("No call is made here.");
      },
    },
    connectorHistory: { allows: () => true },
    strict: () => true,
    readsPerTurn: () => 8,
    waitsPerTurn: () => 4,
    waitLimitMs: () => 120_000,
    personMessages: () => 0,
    clock: () => "2026-11-30T08:00:00.000Z",
  });
}

function operations(tools: ReturnType<ReturnType<typeof toolsFor>>) {
  const schema = tools?.definitions[0]?.inputSchema as
    | { readonly properties: { readonly operation: { readonly enum: ReadonlyArray<string> } } }
    | undefined;
  return schema?.properties.operation.enum;
}

describe("the threads tool in Navigator's conversation", () => {
  it("offers Navigator's own turn the read operations and no other", () => {
    expect(operations(toolsFor()(windowId, folderlessThread(String(navigatorId))))).toEqual([
      "help",
      "list",
      "read",
      "wait",
    ]);
  });

  it("offers nothing to any other text thread, or before the host has a Navigator", () => {
    const other = folderlessThread("c0000000-0000-4000-8000-000000000002");

    expect(toolsFor()(windowId, other)).toBeUndefined();
    expect(
      toolsFor({ bound: false })(windowId, folderlessThread(String(navigatorId))),
    ).toBeUndefined();
  });

  it("offers nothing on a turn no person sent from a window or a fully paired device", () => {
    expect(
      toolsFor({ personTurn: false })(windowId, folderlessThread(String(navigatorId))),
    ).toBeUndefined();
  });
});
