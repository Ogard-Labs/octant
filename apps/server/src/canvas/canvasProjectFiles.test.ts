import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasId,
  decodeProjectId,
  decodeWindowId,
} from "@octant/contracts";
import { CANVAS_PROJECT_FILE_MATCHES } from "@octant/contracts/canvas-project-files";
import { afterEach, describe, expect, it, vi } from "vitest";
import { searchProjectFilesForWindow } from "../canvasRoutes";
import { OCTANT_LOCAL_ACTOR_ID } from "../shellService";
import { CanvasProjection } from "./canvasProjection";
import { liveCodeDirectoryPort } from "../checkout/codeDirectoryPort";
import { searchCanvasProjectFiles } from "./canvasProjectFiles";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** A Project folder that is no Git checkout, so the search walks it. */
function projectFolder(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), "octant-canvas-files-"));
  folders.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const notGit = async () => ({ status: "not-git" as const });
const guarded = (path: string) => (path.endsWith("/.env") ? "protected" : undefined);

describe("a search of a Canvas's Project files", () => {
  it("offers each file whose path holds the words, by its path in the folder", async () => {
    const root = projectFolder({
      "docs/notes.md": "a",
      "docs/Q3 report.pdf": "b",
      "src/index.ts": "c",
      ".env": "SECRET=1",
      "node_modules/pkg/notes.md": "d",
    });
    const outside = projectFolder({ "notes.md": "elsewhere" });
    symlinkSync(join(outside, "notes.md"), join(root, "linked-notes.md"));

    const found = await searchCanvasProjectFiles({
      root,
      query: "NOTES",
      signal: new AbortController().signal,
      candidates: notGit,
      protectedRefusal: guarded,
    });
    // Not the copy under node_modules, and not the link that leaves the folder.
    expect(found).toEqual({ kind: "listed", paths: ["docs/notes.md"], truncated: false });

    const report = await searchCanvasProjectFiles({
      root,
      query: "q3 rep",
      signal: new AbortController().signal,
      candidates: notGit,
      protectedRefusal: guarded,
    });
    expect(report).toEqual({ kind: "listed", paths: ["docs/Q3 report.pdf"], truncated: false });

    const secrets = await searchCanvasProjectFiles({
      root,
      query: "env",
      signal: new AbortController().signal,
      candidates: notGit,
      protectedRefusal: guarded,
    });
    expect(secrets).toEqual({ kind: "listed", paths: [], truncated: false });
  });

  it("reads Git's list where it can, and says so when more files match than it offers", async () => {
    const names = Array.from({ length: CANVAS_PROJECT_FILE_MATCHES + 3 }, (_, index) => {
      return `notes/${String(index).padStart(2, "0")}.md`;
    });
    // The Project's folder sits beside a file it must never offer.
    const parent = projectFolder({
      "notes-outside.md": "elsewhere",
      ...Object.fromEntries(names.map((name) => [`project/${name}`, "x"])),
    });
    const root = join(parent, "project");
    symlinkSync(join(parent, "notes-outside.md"), join(root, "notes", "linked-notes.md"));
    // Each refusal comes first, so it is reached before the answer fills: a
    // path that climbs out, one that is gone, and a listed link that leaves.
    const candidates = vi.fn(async () => ({
      status: "listed" as const,
      paths: ["../notes-outside.md", "notes/gone.md", "notes/linked-notes.md", ...names],
      truncated: false,
    }));
    const lstat = vi.fn((path: string) => liveCodeDirectoryPort.lstat(path));
    const port = { ...liveCodeDirectoryPort, lstat };
    const found = await searchCanvasProjectFiles({
      root,
      query: "notes",
      signal: new AbortController().signal,
      port,
      candidates,
      protectedRefusal: guarded,
    });
    expect(candidates).toHaveBeenCalledTimes(1);
    // The climbing path is refused by its name, before the host looks it up;
    // the link is looked up, and refused because it leaves the folder.
    expect(lstat).not.toHaveBeenCalledWith(expect.stringContaining("/../"));
    expect(lstat).toHaveBeenCalledWith(expect.stringMatching(/\/notes\/linked-notes\.md$/u));
    expect(found).toEqual({
      kind: "listed",
      paths: names.slice(0, CANVAS_PROJECT_FILE_MATCHES),
      truncated: true,
    });
  });

  it("answers unavailable when the Project's folder is not there", async () => {
    const found = await searchCanvasProjectFiles({
      root: join(tmpdir(), "octant-no-such-project-folder"),
      query: "notes",
      signal: new AbortController().signal,
      candidates: notGit,
    });
    expect(found).toEqual({ kind: "unavailable" });
  });
});

describe("who may search a Canvas's Project files", () => {
  const windowId = decodeWindowId("00000000-0000-4000-8000-000000000203");
  const projectId = decodeProjectId("77777777-7777-4777-8777-777777777777");
  const canvasId = decodeCanvasId("11111111-1111-4111-8111-111111111111");
  const localWindow = { kind: "local-window", windowId: String(windowId), capabilityGeneration: 0 };

  const now = "2026-12-21T12:00:00.000Z";

  function dependencies(options: {
    readonly mode: "chat" | "work";
    readonly canvasProjectId: typeof projectId | null;
    readonly search: typeof searchCanvasProjectFiles;
    readonly folder?: NonNullable<
      Parameters<typeof searchProjectFilesForWindow>[0]["projectFiles"]
    >["folder"];
  }): Parameters<typeof searchProjectFilesForWindow>[0] {
    const common = {
      hostId: "local" as never,
      threadId: "99999999-9999-4999-8999-999999999999" as never,
      actor: { kind: "local-user" as const, actorId: OCTANT_LOCAL_ACTOR_ID },
      providerInstanceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" as never,
      modelId: "octant-test-model" as never,
      createdAt: now as never,
    };
    const provenance =
      options.mode === "work" && options.canvasProjectId !== null
        ? { ...common, mode: "work" as const, projectId: options.canvasProjectId }
        : { ...common, mode: "chat" as const, projectId: options.canvasProjectId };
    const canvasProjection = new CanvasProjection();
    canvasProjection.applyCreated({
      canvasId,
      version: {
        schemaVersion: CANVAS_SCHEMA_VERSION,
        canvasId,
        versionId: "22222222-2222-4222-8222-222222222222" as never,
        sequence: 1,
        definition: {
          schemaVersion: CANVAS_SCHEMA_VERSION,
          title: "Plan",
          provenance,
          sourceManifest: [],
          blocks: [
            {
              blockId: "block-1" as never,
              schemaVersion: CANVAS_SCHEMA_VERSION,
              kind: "heading",
              level: 1,
              text: "Plan",
            },
          ],
        },
        createdBy: { kind: "local-user", actorId: OCTANT_LOCAL_ACTOR_ID },
        createdAt: now as never,
      },
    });
    return {
      canvasProjection,
      activeContextResolver: async () => ({
        mode: options.mode,
        projectId: options.canvasProjectId,
      }),
      projects: {
        bootstrap: async () => ({
          active: [
            {
              id: projectId,
              name: "Atlas",
              type: options.mode,
              lifecycle: "active",
              pinned: false,
              rank: "0/1" as never,
              version: 1 as never,
              createdAt: now as never,
              updatedAt: now as never,
            } as never,
          ],
          archived: [],
          availability: [],
          memory: [],
        }),
      },
      projectFiles: {
        folder: options.folder ?? (() => "/projects/atlas"),
        search: options.search,
      },
    };
  }

  it("lists a Work Canvas's Project files for this computer's own window", async () => {
    const search = vi.fn<typeof searchCanvasProjectFiles>(async () => ({
      kind: "listed",
      paths: ["docs/notes.md"],
      truncated: false,
    }));
    const folder = vi.fn(async () => "/projects/atlas");
    const found = await searchProjectFilesForWindow(
      dependencies({ mode: "work", canvasProjectId: projectId, search, folder }),
      localWindow as never,
      windowId,
      canvasId,
      "notes",
      new AbortController().signal,
    );
    expect(found).toEqual({ kind: "listed", paths: ["docs/notes.md"], truncated: false });
    // The folder the Canvas's own thread opens a cited file from, so a listed
    // path opens that same file.
    expect(folder).toHaveBeenCalledWith({
      projectId,
      mode: "work",
      threadId: "99999999-9999-4999-8999-999999999999",
    });
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({ root: "/projects/atlas", query: "notes" }),
    );
  });

  it("answers unavailable when the Canvas's thread has no folder here", async () => {
    const search = vi.fn<typeof searchCanvasProjectFiles>();
    const found = await searchProjectFilesForWindow(
      dependencies({
        mode: "work",
        canvasProjectId: projectId,
        search,
        folder: async () => undefined,
      }),
      localWindow as never,
      windowId,
      canvasId,
      "notes",
      new AbortController().signal,
    );
    expect(found).toMatchObject({ kind: "refused", reason: "unavailable" });
    expect(search).not.toHaveBeenCalled();
  });

  it("refuses before any read for a device paired at a narrower level", async () => {
    const search = vi.fn<typeof searchCanvasProjectFiles>();
    const found = await searchProjectFilesForWindow(
      dependencies({ mode: "work", canvasProjectId: projectId, search }),
      {
        kind: "remote-device",
        admittedBy: "host-person",
        accessLevel: "read-only",
        deviceId: "16161616-1616-4161-8161-161616161616",
      } as never,
      windowId,
      canvasId,
      "notes",
      new AbortController().signal,
    );
    expect(found).toMatchObject({ kind: "refused", reason: "unauthorized" });
    expect(search).not.toHaveBeenCalled();
  });

  it("refuses a Canvas in no Project with a folder, and one the window cannot reach", async () => {
    const search = vi.fn<typeof searchCanvasProjectFiles>();
    const outside = await searchProjectFilesForWindow(
      dependencies({ mode: "chat", canvasProjectId: null, search }),
      localWindow as never,
      windowId,
      canvasId,
      "notes",
      new AbortController().signal,
    );
    expect(outside).toMatchObject({ kind: "refused", reason: "no-project" });

    const elsewhere = await searchProjectFilesForWindow(
      {
        ...dependencies({ mode: "work", canvasProjectId: projectId, search }),
        activeContextResolver: async () => ({ mode: "chat" as const, projectId: null }),
      },
      localWindow as never,
      windowId,
      canvasId,
      "notes",
      new AbortController().signal,
    );
    expect(elsewhere).toMatchObject({ kind: "refused", reason: "unauthorized" });
    expect(search).not.toHaveBeenCalled();
  });
});
