import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { describe, expect, it, vi } from "vitest";
import {
  THREAD_DIALOGUE_TOOL_NAME,
  decodeThreadId,
  decodeMentionableThreadId,
  type FolderlessThreadView,
  type WindowId,
} from "@octant/contracts";
import { ThreadDialogueService } from "./threadDialogueService";

const windowId = "10000000-0000-4000-8000-000000000001" as WindowId;
const sourceThreadId = decodeThreadId("20000000-0000-4000-8000-000000000001");
const targetFolderlessThreadId = decodeThreadId("30000000-0000-4000-8000-000000000001");
const targetThreadId = decodeMentionableThreadId(String(targetFolderlessThreadId));
const targetTurnId = "40000000-0000-4000-8000-000000000001";

describe("ThreadDialogueService", () => {
  it("sends to an explicitly mentioned Chat and returns its completed reply", async () => {
    const executeFolderless = vi.fn(async () => ({
      kind: "turn-created",
      turn: { id: targetTurnId },
    }));
    const service = new ThreadDialogueService({
      resolveFolderlessTargets: async () => [{ threadId: targetThreadId, title: "Target Chat" }],
      readThreadWithoutFolder: () => targetView(),
      isThreadWithoutFolder: (threadId) => threadId === String(targetFolderlessThreadId),
      executeFolderless,
    });
    const tools = service.forThread({
      windowId,
      sourceThreadId,
      sourceTitle: "Source Chat",
      targetThreadIds: [targetThreadId],
    });

    const result = await tools?.execute({
      name: THREAD_DIALOGUE_TOOL_NAME,
      inputJson: JSON.stringify({ targetThreadId, message: "Check the parser and report back." }),
    });

    expect(result?.result).toMatchObject({
      status: "completed",
      targetThreadId,
      targetTitle: "Target Chat",
      response: "The parser is using the old token.",
    });
    expect(executeFolderless).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: THREAD_COMMAND.text.sendTurn,
        threadId: targetThreadId,
        prompt: 'Message from thread "Source Chat":\n\nCheck the parser and report back.',
      }),
      expect.objectContaining({
        windowId,
        coordinationDepth: 1,
        // The words apart from the heading over them, by where they stand in it.
        sender: { kind: "thread", threadId: sourceThreadId, textAt: { start: 36, end: 69 } },
      }),
    );
  });

  it("never offers a Side Chat a way to message the thread it is about", () => {
    const executeFolderless = vi.fn(async () => ({
      kind: "turn-created",
      turn: { id: targetTurnId },
    }));
    const service = new ThreadDialogueService({
      resolveFolderlessTargets: async () => [{ threadId: targetThreadId, title: "Target Chat" }],
      readThreadWithoutFolder: () => targetView(),
      isThreadWithoutFolder: (threadId) => threadId === String(targetFolderlessThreadId),
      executeFolderless,
      isSideChat: (threadId) => threadId === String(sourceThreadId),
    });

    const tools = service.forThread({
      windowId,
      sourceThreadId,
      sourceTitle: "Side Chat about Target Chat",
      targetThreadIds: [targetThreadId],
    });

    expect(tools).toBeUndefined();
    expect(executeFolderless).not.toHaveBeenCalled();
  });

  it("refuses to start a turn in a Side Chat even when it was mentioned", async () => {
    const executeFolderless = vi.fn(async () => ({
      kind: "turn-created",
      turn: { id: targetTurnId },
    }));
    const service = new ThreadDialogueService({
      resolveFolderlessTargets: async () => [{ threadId: targetThreadId, title: "Target Chat" }],
      readThreadWithoutFolder: () => targetView(),
      isThreadWithoutFolder: (threadId) => threadId === String(targetFolderlessThreadId),
      executeFolderless,
      isSideChat: (threadId) => threadId === String(targetThreadId),
    });
    const tools = service.forThread({
      windowId,
      sourceThreadId,
      sourceTitle: "Source Chat",
      targetThreadIds: [targetThreadId],
    });

    const result = await tools?.execute({
      name: THREAD_DIALOGUE_TOOL_NAME,
      inputJson: JSON.stringify({ targetThreadId, message: "Append this." }),
    });

    expect(result).toMatchObject({ isError: true, result: { status: "refused" } });
    expect(executeFolderless).not.toHaveBeenCalled();
  });

  it("refuses a target that was not explicitly mentioned", async () => {
    const executeFolderless = vi.fn(async () => ({
      kind: "turn-created",
      turn: { id: targetTurnId },
    }));
    const service = new ThreadDialogueService({
      resolveFolderlessTargets: async () => [],
      readThreadWithoutFolder: () => targetView(),
      isThreadWithoutFolder: (threadId) => threadId === String(targetFolderlessThreadId),
      executeFolderless,
    });
    const tools = service.forThread({
      windowId,
      sourceThreadId,
      sourceTitle: "Source Chat",
      targetThreadIds: [targetThreadId],
    });

    const result = await tools?.execute({
      name: THREAD_DIALOGUE_TOOL_NAME,
      inputJson: JSON.stringify({ targetThreadId, message: "Do this." }),
    });

    expect(result?.isError).toBe(true);
    expect(result?.result).toMatchObject({ status: "refused" });
    expect(executeFolderless).not.toHaveBeenCalled();
  });

  it("is offered as octant_ask_thread only when the turn mentions a text thread", async () => {
    const folderThreadId = decodeMentionableThreadId("80000000-0000-4000-8000-000000000001");
    const resolveFolderlessTargets = vi.fn(async () => [
      { threadId: targetThreadId, title: "Target Chat" },
    ]);
    const service = new ThreadDialogueService({
      resolveFolderlessTargets,
      readThreadWithoutFolder: () => targetView(),
      isThreadWithoutFolder: (threadId) => threadId === String(targetFolderlessThreadId),
      executeFolderless: vi.fn(),
    });
    const offered = (targetThreadIds: ReadonlyArray<typeof targetThreadId>) =>
      service.forThread({ windowId, sourceThreadId, sourceTitle: "Source Chat", targetThreadIds });

    // A Work or Code mention is read-only context: there is nothing to ask.
    expect(offered([folderThreadId])).toBeUndefined();
    expect(offered([])).toBeUndefined();
    const mixed = offered([folderThreadId, targetThreadId]);
    expect(mixed?.definitions.map((definition) => definition.name)).toEqual(["octant_ask_thread"]);
    await mixed?.execute({
      name: THREAD_DIALOGUE_TOOL_NAME,
      inputJson: JSON.stringify({ targetThreadId: folderThreadId, message: "Do this." }),
    });
    // Only the Chat mentions are ever resolved as targets.
    expect(resolveFolderlessTargets).toHaveBeenCalledWith(windowId, [targetThreadId]);
  });

  it("does not expose coordination tools to a target turn", () => {
    const service = new ThreadDialogueService({
      resolveFolderlessTargets: async () => [],
      readThreadWithoutFolder: () => targetView(),
      isThreadWithoutFolder: (threadId) => threadId === String(targetFolderlessThreadId),
      executeFolderless: vi.fn(),
    });

    expect(
      service.forThread({
        windowId,
        sourceThreadId,
        sourceTitle: "Target Chat",
        targetThreadIds: [targetThreadId],
        coordinationDepth: 1,
      }),
    ).toBeUndefined();
  });

  it("returns waiting instead of interrupting an active target Chat", async () => {
    const executeFolderless = vi.fn(async () => {
      const error = Object.assign(new Error("A Chat response is already running."), {
        failure: { category: "waiting" },
      });
      throw error;
    });
    const service = new ThreadDialogueService({
      resolveFolderlessTargets: async () => [{ threadId: targetThreadId, title: "Target Chat" }],
      readThreadWithoutFolder: () => targetView(),
      isThreadWithoutFolder: (threadId) => threadId === String(targetFolderlessThreadId),
      executeFolderless,
    });
    const tools = service.forThread({
      windowId,
      sourceThreadId,
      sourceTitle: "Source Chat",
      targetThreadIds: [targetThreadId],
    });

    const result = await tools?.execute({
      name: THREAD_DIALOGUE_TOOL_NAME,
      inputJson: JSON.stringify({ targetThreadId, message: "Do this later." }),
    });

    expect(result?.result).toMatchObject({
      status: "waiting",
      targetThreadId,
      targetTitle: "Target Chat",
    });
    expect(result?.isError).toBe(true);
  });

  it("imposes no per-turn ask cap outside Strict", async () => {
    const executeFolderless = vi.fn(async () => ({
      kind: "turn-created",
      turn: { id: targetTurnId },
    }));
    const service = new ThreadDialogueService({
      resolveFolderlessTargets: async () => [{ threadId: targetThreadId, title: "Target Chat" }],
      readThreadWithoutFolder: () => targetView(),
      isThreadWithoutFolder: (threadId) => threadId === String(targetFolderlessThreadId),
      executeFolderless,
      messagesPerTurn: () => 2,
      strict: () => false,
    });
    const tools = service.forThread({
      windowId,
      sourceThreadId,
      sourceTitle: "Source Chat",
      targetThreadIds: [targetThreadId],
    });

    for (let index = 0; index < 5; index += 1) {
      const result = await tools?.execute({
        name: THREAD_DIALOGUE_TOOL_NAME,
        inputJson: JSON.stringify({ targetThreadId, message: `Question ${String(index + 1)}.` }),
      });
      expect(result?.isError).toBeUndefined();
      expect(result?.result).toMatchObject({ status: "completed" });
    }
    expect(executeFolderless).toHaveBeenCalledTimes(5);
  });

  it("enforces the default three asks and custom configured asks under Strict", async () => {
    const executeFolderless = vi.fn(async () => ({
      kind: "turn-created",
      turn: { id: targetTurnId },
    }));
    let limit: number | undefined;
    const service = new ThreadDialogueService({
      resolveFolderlessTargets: async () => [{ threadId: targetThreadId, title: "Target Chat" }],
      readThreadWithoutFolder: () => targetView(),
      isThreadWithoutFolder: (threadId) => threadId === String(targetFolderlessThreadId),
      executeFolderless,
      ...(limit === undefined ? {} : { messagesPerTurn: () => limit ?? 3 }),
      strict: () => true,
    });
    const defaultTurn = service.forThread({
      windowId,
      sourceThreadId,
      sourceTitle: "Source Chat",
      targetThreadIds: [targetThreadId],
    });
    for (let index = 0; index < 3; index += 1) {
      const result = await defaultTurn?.execute({
        name: THREAD_DIALOGUE_TOOL_NAME,
        inputJson: JSON.stringify({ targetThreadId, message: `Default ask ${String(index + 1)}.` }),
      });
      expect(result?.result).toMatchObject({ status: "completed" });
    }
    const fourth = await defaultTurn?.execute({
      name: THREAD_DIALOGUE_TOOL_NAME,
      inputJson: JSON.stringify({ targetThreadId, message: "Fourth ask." }),
    });
    expect(fourth).toMatchObject({
      isError: true,
      result: {
        status: "failed",
        message: "This turn reached its limit of 3 questions to other threads, set in Settings.",
      },
    });

    const configuredService = new ThreadDialogueService({
      resolveFolderlessTargets: async () => [{ threadId: targetThreadId, title: "Target Chat" }],
      readThreadWithoutFolder: () => targetView(),
      isThreadWithoutFolder: (threadId) => threadId === String(targetFolderlessThreadId),
      executeFolderless,
      messagesPerTurn: () => 5,
      strict: () => true,
    });
    const configuredTurn = configuredService.forThread({
      windowId,
      sourceThreadId,
      sourceTitle: "Source Chat",
      targetThreadIds: [targetThreadId],
    });
    for (let index = 0; index < 5; index += 1) {
      const result = await configuredTurn?.execute({
        name: THREAD_DIALOGUE_TOOL_NAME,
        inputJson: JSON.stringify({ targetThreadId, message: `Custom ask ${String(index + 1)}.` }),
      });
      expect(result?.result).toMatchObject({ status: "completed" });
    }
    const sixth = await configuredTurn?.execute({
      name: THREAD_DIALOGUE_TOOL_NAME,
      inputJson: JSON.stringify({ targetThreadId, message: "Sixth ask." }),
    });
    expect(sixth).toMatchObject({
      isError: true,
      result: {
        status: "failed",
        message: "This turn reached its limit of 5 questions to other threads, set in Settings.",
      },
    });
  });
});

function targetView(): FolderlessThreadView {
  return {
    thread: {
      id: targetFolderlessThreadId,
      title: "Target Chat",
      lifecycle: "active",
      providerInstanceId: "50000000-0000-4000-8000-000000000001",
      modelId: "target-model",
      researchEnabled: false,
      researchRouting: "automatic",
      personalityInstructions: "Be useful.",
      version: 3,
      createdAt: "2026-08-24T10:00:00.000Z",
      updatedAt: "2026-08-24T10:00:00.000Z",
    },
    lastSequence: 4,
    turns: [
      {
        id: targetTurnId,
        threadId: targetFolderlessThreadId,
        sequence: 1,
        userMessageRef: {
          contentId: "60000000-0000-4000-8000-000000000001",
          digest: "a".repeat(64),
          byteLength: 10,
        },
        attachmentIds: [],
        attempts: [
          {
            id: "70000000-0000-4000-8000-000000000001",
            turnId: targetTurnId,
            threadId: targetFolderlessThreadId,
            providerInstanceId: "50000000-0000-4000-8000-000000000001",
            providerSessionId: "80000000-0000-4000-8000-000000000001",
            modelId: "target-model",
            contextManifestId: "90000000-0000-4000-8000-000000000001",
            outcome: "completed",
            responseRefs: [
              {
                contentId: "60000000-0000-4000-8000-000000000002",
                digest: "b".repeat(64),
                byteLength: 40,
              },
            ],
            citationIds: [],
            createdAt: "2026-08-24T10:00:00.000Z",
            updatedAt: "2026-08-24T10:00:00.000Z",
          },
        ],
        createdAt: "2026-08-24T10:00:00.000Z",
      },
    ],
    contents: [
      {
        contentId: "60000000-0000-4000-8000-000000000001",
        role: "user",
        body: "Check the parser and report back.",
        digest: "a".repeat(64),
        byteLength: 35,
      },
      {
        contentId: "60000000-0000-4000-8000-000000000002",
        role: "assistant",
        body: "The parser is using the old token.",
        digest: "b".repeat(64),
        byteLength: 35,
      },
    ],
    attachments: [],
    citations: [],
    workItems: [],
    workListVersion: 0,
    followUpVersion: 0,
  } as unknown as FolderlessThreadView;
}
