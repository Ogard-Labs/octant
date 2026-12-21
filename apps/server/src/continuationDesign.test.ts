import { randomUUID } from "node:crypto";
import {
  CANVAS_SCHEMA_VERSION,
  LOCAL_HOST_ID,
  decodeCanvasBlock,
  decodeCanvasVersion,
} from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { continuationDesignOnThread } from "./continuationDesign";

const canvasId = "11111111-1111-4111-8111-111111111111";
const threadId = "33333333-3333-4333-8333-333333333333";
const actor = { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" } as const;

function version(blocks: ReadonlyArray<ReturnType<typeof decodeCanvasBlock>>) {
  const createdAt = new Date().toISOString();
  return decodeCanvasVersion({
    schemaVersion: CANVAS_SCHEMA_VERSION,
    canvasId,
    versionId: randomUUID(),
    sequence: 1,
    definition: {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      title: "Site",
      blocks,
      sourceManifest: [],
      provenance: {
        hostId: LOCAL_HOST_ID,
        mode: "work",
        projectId: "22222222-2222-4222-8222-222222222222",
        threadId,
        actor,
        providerInstanceId: "00000000-0000-4000-8000-000000000003",
        modelId: "octant-local",
        createdAt,
      },
    },
    createdBy: actor,
    createdAt,
  });
}

const design = decodeCanvasBlock({
  blockId: "site",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "design",
  title: "Site",
  size: "phone",
  frames: [{ frameId: "home", title: "Home", html: "<h1>Home</h1>" }],
});
const note = decodeCanvasBlock({
  blockId: "note",
  schemaVersion: CANVAS_SCHEMA_VERSION,
  kind: "heading",
  level: 1,
  text: "Notes",
});

describe("a design sent to a phone", () => {
  const target = { mode: "work", threadId, canvas: { canvasId, blockId: "site" } } as const;

  it("names a design on a Canvas this thread made", () => {
    expect(continuationDesignOnThread(target, version([note, design]))).toBe(true);
  });

  it("refuses a missing Canvas, another thread or mode, and a block that is not a design", () => {
    const current = version([note, design]);
    expect(continuationDesignOnThread(target, undefined)).toBe(false);
    expect(continuationDesignOnThread({ ...target, threadId: randomUUID() }, current)).toBe(false);
    expect(continuationDesignOnThread({ ...target, mode: "chat" }, current)).toBe(false);
    for (const blockId of ["note", "gone"])
      expect(
        continuationDesignOnThread({ ...target, canvas: { canvasId, blockId } }, current),
      ).toBe(false);
  });

  it("leaves a place without a design to the thread's own checks", () => {
    expect(continuationDesignOnThread({ mode: "work", threadId }, undefined)).toBe(true);
  });
});
