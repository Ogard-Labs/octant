import { decodeProjectId, decodeWindowId } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import { createProjectIconReader, type ProjectIconLookup } from "./projectIcon";

describe("Project icon reader", () => {
  const windowId = decodeWindowId("00000000-0000-4000-8000-000000000a01");
  const codeId = decodeProjectId("00000000-0000-4000-8000-000000000a02");
  const folderlessThreadId = decodeProjectId("00000000-0000-4000-8000-000000000a03");
  const unknownId = decodeProjectId("00000000-0000-4000-8000-000000000a04");
  const hit: ProjectIconLookup = {
    status: "found",
    bytes: new Uint8Array(new ArrayBuffer(1)),
    mediaType: "image/png",
    etag: '"1-1"',
  };

  function reader() {
    const find = vi.fn(async (_root: string, _accepted?: ReadonlySet<string>) => hit);
    const projects = {
      bootstrap: vi.fn(async () => ({
        active: [
          { id: codeId, type: "code", binding: { canonicalRoot: "/opaque/code" } },
          { id: folderlessThreadId, type: "chat" },
        ],
      })),
    };
    return { find, read: createProjectIconReader({ projects: projects as never, find }).read };
  }

  it("looks in the folder of a Project the window can reach", async () => {
    const { find, read } = reader();
    expect(await read(windowId, codeId)).toBe(hit);
    expect(find).toHaveBeenCalledWith("/opaque/code", undefined);
  });

  it("looks only for the types the asker draws", async () => {
    const { find, read } = reader();
    const accepted = new Set(["image/png"] as const);
    expect(await read(windowId, codeId, accepted)).toBe(hit);
    expect(find).toHaveBeenCalledWith("/opaque/code", accepted);
  });

  it("gives a memory Project no icon because it has no folder", async () => {
    const { find, read } = reader();
    expect(await read(windowId, folderlessThreadId)).toEqual({ status: "none" });
    expect(find).not.toHaveBeenCalled();
  });

  it("gives a Project the window does not know no icon", async () => {
    const { find, read } = reader();
    expect(await read(windowId, unknownId)).toEqual({ status: "none" });
    expect(find).not.toHaveBeenCalled();
  });

  it("serves the chosen icon before the folder's own and says the folder has one", async () => {
    const chosen: ProjectIconLookup = {
      status: "found",
      bytes: new Uint8Array(new ArrayBuffer(2)),
      mediaType: "image/svg+xml",
      etag: '"2-2"',
    };
    const projects = {
      bootstrap: vi.fn(async () => ({
        active: [{ id: codeId, type: "code", binding: { canonicalRoot: "/opaque/code" } }],
      })),
    };
    const read = createProjectIconReader({
      projects: projects as never,
      find: async () => hit,
      custom: { read: async () => chosen },
    }).read;

    expect(await read(windowId, codeId)).toMatchObject({
      status: "found",
      mediaType: "image/svg+xml",
      source: "custom",
      foundAvailable: true,
    });
  });

  it("gives an asker that cannot draw the chosen icon none, not the folder's icon it replaced", async () => {
    const chosen: ProjectIconLookup = {
      status: "found",
      bytes: new Uint8Array(new ArrayBuffer(2)),
      mediaType: "image/svg+xml",
      etag: '"2-2"',
    };
    const projects = {
      bootstrap: vi.fn(async () => ({
        active: [{ id: codeId, type: "code", binding: { canonicalRoot: "/opaque/code" } }],
      })),
    };
    const read = createProjectIconReader({
      projects: projects as never,
      find: async () => hit,
      custom: { read: async () => chosen },
    }).read;

    expect(await read(windowId, codeId, new Set(["image/png"] as const))).toEqual({
      status: "none",
    });
    expect(await read(windowId, codeId, new Set(["image/svg+xml"] as const))).toMatchObject({
      source: "custom",
    });
  });

  it("falls back to the folder's icon when none was chosen, and to nothing when neither exists", async () => {
    const projects = {
      bootstrap: vi.fn(async () => ({
        active: [{ id: codeId, type: "code", binding: { canonicalRoot: "/opaque/code" } }],
      })),
    };
    const none = { read: async () => ({ status: "none" as const }) };
    const withFound = createProjectIconReader({
      projects: projects as never,
      find: async () => hit,
      custom: none,
    }).read;
    const withNothing = createProjectIconReader({
      projects: projects as never,
      find: async () => ({ status: "none" }),
      custom: none,
    }).read;

    expect(await withFound(windowId, codeId)).toBe(hit);
    expect(await withNothing(windowId, codeId)).toEqual({ status: "none" });
  });

  it("lets a memory Project show a chosen icon even though it has no folder", async () => {
    const chosen: ProjectIconLookup = {
      status: "found",
      bytes: new Uint8Array(new ArrayBuffer(2)),
      mediaType: "image/png",
      etag: '"2-2"',
    };
    const find = vi.fn(async (_root: string) => hit);
    const projects = {
      bootstrap: vi.fn(async () => ({ active: [{ id: folderlessThreadId, type: "chat" }] })),
    };
    const read = createProjectIconReader({
      projects: projects as never,
      find,
      custom: { read: async () => chosen },
    }).read;

    expect(await read(windowId, folderlessThreadId)).toMatchObject({
      source: "custom",
      foundAvailable: false,
    });
    expect(find).not.toHaveBeenCalled();
  });
});
