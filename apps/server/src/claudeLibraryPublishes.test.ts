import type { CodeOperationEventFrame, FolderTurnState } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { foldClaudePublishes } from "@octant/domain";
import { makeClaudeLibraryPublishes } from "./claudeLibraryPublishes";
import { summarizeThreadHistory } from "./checkout/codeOperationEventStore";

const project = "20000000-0000-4000-8000-000000000001" as never;
const page = {
  url: "https://claude.ai/artifact/hero",
  title: "Hero",
  account: "claude-work",
  artifactType: "Design",
};

function toolFrame(
  cursor: number,
  event: Record<string, unknown>,
  occurredAt = "2026-08-18T09:00:00.000Z",
): CodeOperationEventFrame {
  return {
    threadId: "30000000-0000-4000-8000-000000000001",
    operationId: "40000000-0000-4000-8000-000000000001",
    cursor,
    occurredAt,
    event: { kind: "tool-activity", toolName: "Artifact", ...event },
  } as unknown as CodeOperationEventFrame;
}

describe("Claude pages read from each thread's journal", () => {
  it("keeps every published page in a checkout thread's summary, so the library finds it there", () => {
    const frames = [
      toolFrame(1, { toolCallId: "call-1", state: "running" }),
      toolFrame(2, { toolCallId: "call-1", state: "succeeded", published: page }),
      toolFrame(3, { toolCallId: "call-2", state: "succeeded" }, "2026-08-18T10:00:00.000Z"),
    ];
    const summary = summarizeThreadHistory(frames);
    expect(summary.some((frame) => frame.cursor === 2)).toBe(true);
  });

  it("reads a folder turn's published step and a checkout thread's published frame, each call once", () => {
    const publishes = makeClaudeLibraryPublishes({
      folderThreads: () => [{ id: "thread.folder", projectId: project, title: "Landing page" }],
      folderTurns: () =>
        [
          {
            updatedAt: "2026-08-18T08:00:00.000Z",
            toolSteps: [
              { toolCallId: "work-call", published: { ...page, snapshot: { format: "html" } } },
              { toolCallId: "other-call" },
            ],
          },
        ] as unknown as ReadonlyArray<FolderTurnState>,
      checkoutThreads: () => [{ id: "thread.checkout", projectId: project, title: "Fix header" }],
      codeSummary: () => [
        toolFrame(2, { toolCallId: "code-call", published: page }),
        toolFrame(3, { toolCallId: "code-call", published: page }),
      ],
    })();
    expect(publishes).toEqual([
      expect.objectContaining({
        mode: "work",
        threadId: "thread.folder",
        threadTitle: "Landing page",
        toolCallId: "work-call",
        account: "claude-work",
        artifactType: "Design",
        snapshot: "html",
      }),
      expect.objectContaining({
        mode: "code",
        threadId: "thread.checkout",
        toolCallId: "code-call",
      }),
    ]);
  });

  it("places a publish and its update in one folder turn by step order, so the update is the newest version", () => {
    const records = makeClaudeLibraryPublishes({
      folderThreads: () => [{ id: "thread.folder", projectId: project, title: "Landing page" }],
      folderTurns: () =>
        [
          {
            acceptedAt: "2026-08-18T09:00:00.000Z",
            updatedAt: "2026-08-18T09:05:00.000Z",
            toolSteps: [{ toolCallId: "late-turn", published: { ...page, title: "Later" } }],
          },
          {
            acceptedAt: "2026-08-18T08:00:00.000Z",
            updatedAt: "2026-08-18T08:05:00.000Z",
            toolSteps: [
              { toolCallId: "z-publish", published: { ...page, title: "Draft" } },
              { toolCallId: "a-update", published: { ...page, title: "Final" } },
            ],
          },
        ] as unknown as ReadonlyArray<FolderTurnState>,
      checkoutThreads: () => [],
      codeSummary: () => undefined,
    })();
    expect(records.map((record) => [record.toolCallId, record.sequence])).toEqual([
      ["z-publish", 1],
      ["a-update", 2],
      ["late-turn", 3],
    ]);
    const sameTurn = foldClaudePublishes(
      records
        .filter((record) => record.toolCallId !== "late-turn")
        .map((record) => ({ ...record, projectName: "Storefront" })),
    );
    expect(sameTurn[0]).toMatchObject({ title: "Final", toolCallId: "a-update" });
  });

  it("lists nothing for a checkout thread whose summary must be rebuilt first", () => {
    const publishes = makeClaudeLibraryPublishes({
      folderThreads: () => [],
      folderTurns: () => [],
      checkoutThreads: () => [{ id: "thread.checkout", projectId: project, title: "Fix header" }],
      codeSummary: () => undefined,
    })();
    expect(publishes).toEqual([]);
  });
});
