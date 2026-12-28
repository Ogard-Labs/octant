import type { ProjectId } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import type { CanvasProjection, CanvasProvenanceKey } from "../canvas/canvasProjection";
import { composerThreadProjectId, createComposerPromptAdmission } from "./composerPromptAdmission";

const project = "70000000-0000-4000-8000-000000000001" as ProjectId;

function entry(canvasId: string, title: string, kind: string, updatedAt: string) {
  return {
    canvasId,
    updatedAt,
    currentVersion: { definition: { title, blocks: [{ kind }] } },
  };
}

function canvases(
  held: ReadonlyArray<readonly [CanvasProvenanceKey, ReturnType<typeof entry>]>,
): Pick<CanvasProjection, "byThread"> {
  return {
    byThread: (key) =>
      held
        .filter(
          ([owner]) =>
            owner.mode === key.mode &&
            owner.threadId === key.threadId &&
            owner.projectId === key.projectId,
        )
        .map(([, found]) => found) as never,
  };
}

describe("the host's check of an artifact command", () => {
  it("opens the newest artifact of the command's kind, a Project chat's earlier ones included", () => {
    const admit = createComposerPromptAdmission({
      canvases: canvases([
        [
          { mode: "chat", threadId: "t-1", projectId: null },
          entry("deck-old", "Before the Project", "deck", "2026-12-01T00:00:00.000Z"),
        ],
        [
          { mode: "chat", threadId: "t-1", projectId: project },
          entry("deck-new", "In the Project", "deck", "2026-12-02T00:00:00.000Z"),
        ],
        [
          { mode: "chat", threadId: "t-1", projectId: project },
          entry("notes", "Notes", "rich-text", "2026-12-03T00:00:00.000Z"),
        ],
      ]),
      threadProjectId: composerThreadProjectId({ chat: () => ({ projectId: project }) }),
    });
    expect(admit({ mode: "chat", threadId: "t-1", prompt: "/deck" })).toMatchObject({
      kind: "refused",
      artifact: { canvasId: "deck-new", title: "In the Project" },
    });
    expect(admit({ mode: "chat", threadId: "t-1", prompt: "/sheet" })).toEqual({
      kind: "send",
      prompt: "Make a sheet in a new artifact.",
    });
  });

  it("reads a text thread outside any Project as its own, and refuses a thread it cannot find", () => {
    const held = canvases([
      [
        { mode: "chat", threadId: "t-2", projectId: null },
        entry("doc", "Minutes", "rich-text", "2026-12-01T00:00:00.000Z"),
      ],
    ]);
    const threadProjectId = composerThreadProjectId({
      chat: (threadId) => (threadId === "t-2" ? {} : undefined),
      work: () => {
        throw new Error("Not a folder thread id.");
      },
    });
    const admit = createComposerPromptAdmission({ canvases: held, threadProjectId });
    expect(admit({ mode: "chat", threadId: "t-2", prompt: "/doc" })).toMatchObject({
      kind: "refused",
      artifact: { canvasId: "doc" },
    });
    for (const [mode, threadId] of [
      ["chat", "t-missing"],
      ["work", "not-an-id"],
      ["code", "t-2"],
    ] as const) {
      expect(admit({ mode, threadId, prompt: "/doc" })).toMatchObject({
        kind: "refused",
        reason: "artifact-command",
      });
      // Words after the command need no lookup, so they are sent as the request.
      expect(admit({ mode, threadId, prompt: "/doc minutes" })).toEqual({
        kind: "send",
        prompt: "Make a document in a new artifact: minutes",
      });
    }
  });
});
