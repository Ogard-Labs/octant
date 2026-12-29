import { decodeCodeCheckoutId, decodeCheckoutConversationTurn } from "@octant/contracts";
import { expect, it } from "vitest";
import { previewRewindFiles } from "./codeRewindFiles";

it("keeps unreported saves, overlapping writers and unsupported paths in the rewind preview but out of the default", async () => {
  const checkoutId = decodeCodeCheckoutId("91000000-0000-4000-8000-000000000003");
  const checkpoint = { worktree: "1".repeat(40), index: "2".repeat(40) };
  const snapshot = { worktree: "3".repeat(40), index: "4".repeat(40) };
  const changes = ["only-editor", "file", "link", "index-collision"].map((path) => ({
    path,
    insertions: 1,
    deletions: 0,
    binary: false,
  }));
  for (const exclusive of [true, false]) {
    const turn = decodeCheckoutConversationTurn({
      operationId: "91000000-0000-4000-8000-000000000004",
      sessionId: "91000000-0000-4000-8000-000000000005",
      providerInstanceId: "91000000-0000-4000-8000-000000000006",
      startedAt: "2026-07-21T14:00:00.000Z",
      updatedAt: "2026-07-21T14:00:01.000Z",
      prompt: {
        contentId: "91000000-0000-4000-8000-000000000007",
        digest: "a".repeat(64),
        byteLength: 1,
      },
      modelId: "model",
      assistant: [],
      status: "completed",
      executionPolicy: "full-access",
      checkoutId,
      checkpoint,
      changedFiles: {
        ...(exclusive ? { settled: snapshot } : {}),
        total: changes.length,
        truncated: false,
        files: changes.map(({ path, insertions, deletions }) => ({
          path,
          insertions,
          deletions,
          ...(path === "only-editor" ? {} : { confirmedAt: snapshot }),
        })),
      },
    });
    const preview = await previewRewindFiles({
      checkoutId,
      checkoutRoot: "/repo",
      checkpoint,
      removed: [turn],
      current: { status: "ready", changes, snapshot, unsupportedPaths: new Set(["link"]) },
      compare: async ({ rewindPreview }) => ({
        status: "ready",
        changes,
        unsupportedPaths: new Set(rewindPreview ? ["index-collision"] : []),
      }),
    });
    expect(preview).toMatchObject({
      kind: "changes",
      changes: { total: changes.length },
      selection: { threadPaths: exclusive ? ["file"] : [] },
    });
  }
});
