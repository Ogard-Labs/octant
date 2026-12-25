import {
  decodeChatThreadId,
  decodeCodeThreadId,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  decodeWorkThreadId,
  type ThreadHelperModel,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { unnamedHelperModelOf } from "./agentRuns";

const project = decodeProjectId("00000000-0000-4000-8000-00000000c040");
const chat = decodeChatThreadId("00000000-0000-4000-8000-00000000c010");
const code = {
  ordinary: decodeCodeThreadId("00000000-0000-4000-8000-00000000c030"),
  coordinator: decodeCodeThreadId("00000000-0000-4000-8000-00000000c031"),
  worker: decodeCodeThreadId("00000000-0000-4000-8000-00000000c032"),
};
const work = {
  ordinary: decodeWorkThreadId("00000000-0000-4000-8000-00000000c050"),
  coordinator: decodeWorkThreadId("00000000-0000-4000-8000-00000000c051"),
  worker: decodeWorkThreadId("00000000-0000-4000-8000-00000000c052"),
};
const pickedModel: ThreadHelperModel = {
  kind: "model",
  providerInstanceId: decodeProviderInstanceId("00000000-0000-4000-8000-00000000c001"),
  modelId: decodeProviderModelId("picked-model"),
  reasoning: "high",
};

/** What the host reads for one helper start: every thread here stores the same choice. */
function unnamed(input: {
  readonly mode: "chat" | "work" | "code";
  readonly threadId: unknown;
  readonly stored: ThreadHelperModel | undefined;
  readonly helpersOfStartedThreads?: "thread-model" | "model-roles" | undefined;
  readonly helperModelsPerThread?: boolean | undefined;
}) {
  const helperModel = input.stored === undefined ? {} : { helperModel: input.stored };
  return unnamedHelperModelOf({
    persistence: {
      readChatThread: (id: unknown) =>
        String(id) === String(chat) ? { id, ...helperModel } : undefined,
      readCodeThread: (id: unknown) =>
        Object.values(code).some((known) => String(known) === String(id))
          ? {
              id,
              projectId: project,
              ...(String(id) === String(code.worker)
                ? { coordinatorThreadId: code.coordinator }
                : {}),
              ...helperModel,
            }
          : undefined,
    } as never,
    workThreadProjection: {
      read: (id: unknown) =>
        Object.values(work).some((known) => String(known) === String(id))
          ? {
              id,
              projectId: project,
              lifecycle: "active",
              ...(String(id) === String(work.worker)
                ? { coordinatorThreadId: work.coordinator }
                : {}),
              ...helperModel,
            }
          : undefined,
    } as never,
    workCoordinatorProjection: {
      readDesignation: () => ({
        kind: "designated",
        projectId: project,
        coordinatorThreadId: work.coordinator,
        designatedAt: "2026-12-01T10:00:00.000Z",
      }),
    } as never,
    isCodeCoordinator: (id) => id === String(code.coordinator),
    helpersOfStartedThreads: input.helpersOfStartedThreads,
    helperModelsPerThread: input.helperModelsPerThread,
    threadId: String(input.threadId),
    mode: input.mode,
  });
}

const started = [
  ["chat", chat],
  ["work", work.ordinary],
  ["code", code.ordinary],
] as const;
const coordinatorSide = [
  ["code", code.coordinator],
  ["code", code.worker],
  ["work", work.coordinator],
  ["work", work.worker],
] as const;

describe("what a thread's helper that names no model runs on", () => {
  it("follows the thread's own choice in Chat, Work and Code while the switch is on, over either setting", () => {
    for (const [mode, threadId] of started)
      for (const helpersOfStartedThreads of [undefined, "thread-model", "model-roles"] as const) {
        const facts = { mode, threadId, helpersOfStartedThreads, helperModelsPerThread: true };
        expect(unnamed({ ...facts, stored: { kind: "thread-model" } })).toEqual({
          kind: "thread-model",
        });
        expect(unnamed({ ...facts, stored: { kind: "model-roles" } })).toEqual({
          kind: "model-roles",
        });
        expect(unnamed({ ...facts, stored: pickedModel })).toEqual({
          kind: "picked-model",
          model: pickedModel,
        });
      }
  });

  it("follows Settings for a thread with no choice, with the switch on or off", () => {
    for (const [mode, threadId] of started)
      for (const helperModelsPerThread of [undefined, false, true]) {
        const facts = { mode, threadId, stored: undefined, helperModelsPerThread };
        expect(unnamed(facts)).toEqual({ kind: "thread-model" });
        expect(unnamed({ ...facts, helpersOfStartedThreads: "thread-model" })).toEqual({
          kind: "thread-model",
        });
        expect(unnamed({ ...facts, helpersOfStartedThreads: "model-roles" })).toEqual({
          kind: "model-roles",
        });
      }
  });

  it("keeps a stored choice unread while the switch is off", () => {
    for (const [mode, threadId] of started)
      for (const helperModelsPerThread of [undefined, false]) {
        expect(unnamed({ mode, threadId, stored: pickedModel, helperModelsPerThread })).toEqual({
          kind: "thread-model",
        });
        expect(
          unnamed({
            mode,
            threadId,
            stored: { kind: "thread-model" },
            helpersOfStartedThreads: "model-roles",
            helperModelsPerThread,
          }),
        ).toEqual({ kind: "model-roles" });
      }
  });

  it("routes a coordinator's and a worker's helpers by model roles whatever is stored on the thread", () => {
    for (const [mode, threadId] of coordinatorSide)
      for (const stored of [undefined, { kind: "thread-model" } as const, pickedModel])
        for (const helperModelsPerThread of [undefined, true])
          expect(
            unnamed({
              mode,
              threadId,
              stored,
              helpersOfStartedThreads: "thread-model",
              helperModelsPerThread,
            }),
          ).toEqual({ kind: "model-roles" });
  });

  it("follows Settings for a thread the host does not know", () => {
    for (const mode of ["chat", "work", "code"] as const) {
      const facts = {
        mode,
        threadId: "00000000-0000-4000-8000-00000000c0ff",
        stored: pickedModel,
        helperModelsPerThread: true,
      };
      expect(unnamed(facts)).toEqual({ kind: "thread-model" });
      expect(unnamed({ ...facts, helpersOfStartedThreads: "model-roles" })).toEqual({
        kind: "model-roles",
      });
      expect(unnamed({ ...facts, threadId: "not-a-thread-id" })).toEqual({ kind: "thread-model" });
    }
  });
});
