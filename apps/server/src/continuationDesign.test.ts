import { randomUUID } from "node:crypto";
import {
  CANVAS_SCHEMA_VERSION,
  LOCAL_HOST_ID,
  decodeCanvasBlock,
  decodeCanvasVersion,
} from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { continuationDesignOnThread, continuationResolver } from "./continuationDesign";

const canvasId = "11111111-1111-4111-8111-111111111111";
const threadId = "33333333-3333-4333-8333-333333333333";
const actor = { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" } as const;

const projectId = "22222222-2222-4222-8222-222222222222";

function version(
  blocks: ReadonlyArray<ReturnType<typeof decodeCanvasBlock>>,
  filedIn: string | null = projectId,
  mode: "work" | "chat" = "work",
) {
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
        mode,
        projectId: filedIn,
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

describe("the host's check of a place offered to or opened from a phone", () => {
  const target = { mode: "work", threadId, canvas: { canvasId, blockId: "site" } } as const;
  const scope = "44444444-4444-4444-8444-444444444444" as never;

  it("offers a design on a Canvas this thread made while the thread is filed in its Project", async () => {
    const current = version([note, design]);
    const thread = vi.fn(async () => ({ title: "Launch", projectId }));
    const resolve = continuationResolver({
      currentVersion: (id) => (id === canvasId ? current : undefined),
      thread,
    });
    expect(await resolve(scope, target)).toEqual({ title: "Launch", projectId });
    expect(thread).toHaveBeenCalledWith(scope, target);
  });

  it("refuses a design whose thread has moved to another Project, as the phone's Canvas read does", async () => {
    const resolve = continuationResolver({
      currentVersion: () => version([design]),
      thread: async () => ({ title: "Launch", projectId: "55555555-5555-4555-8555-555555555555" }),
    });
    expect(await resolve(scope, target)).toBeUndefined();
    const unfiled = continuationResolver({
      currentVersion: () => version([design]),
      thread: async () => ({ title: "Launch" }),
    });
    expect(await unfiled(scope, target)).toBeUndefined();
  });

  it("keeps a Chat Canvas made outside every Project its thread's wherever the thread is filed", async () => {
    const resolve = continuationResolver({
      currentVersion: () => version([design], null, "chat"),
      thread: async () => ({ title: "Launch", projectId }),
    });
    expect(await resolve(scope, { ...target, mode: "chat" })).toEqual({
      title: "Launch",
      projectId,
    });
  });

  it("reads no thread for a design that is not there, and leaves other places to the thread's read", async () => {
    const thread = vi.fn(async () => ({ title: "Launch", projectId }));
    const missing = continuationResolver({ currentVersion: () => undefined, thread });
    expect(await missing(scope, target)).toBeUndefined();
    expect(thread).not.toHaveBeenCalled();
    const plain = { mode: "work", threadId } as const;
    expect(await missing(scope, plain)).toEqual({ title: "Launch", projectId });
    const refused = continuationResolver({
      currentVersion: () => version([design]),
      thread: async () => undefined,
    });
    expect(await refused(scope, target)).toBeUndefined();
  });
});
