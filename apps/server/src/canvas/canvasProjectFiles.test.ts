import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { decodeCanvasId, decodeProjectId, decodeWindowId } from "@octant/contracts";
import { CANVAS_PROJECT_FILE_MATCHES } from "@octant/contracts/canvas-project-files";
import { afterEach, describe, expect, it, vi } from "vitest";
import { searchProjectFilesForWindow } from "../canvasRoutes";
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
    const root = projectFolder(Object.fromEntries(names.map((name) => [name, "x"])));
    const candidates = vi.fn(async () => ({
      status: "listed" as const,
      paths: [...names, "notes/gone.md", "../outside.md"],
      truncated: false,
    }));
    const found = await searchCanvasProjectFiles({
      root,
      query: "notes",
      signal: new AbortController().signal,
      candidates,
      protectedRefusal: guarded,
    });
    expect(candidates).toHaveBeenCalledTimes(1);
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

  function dependencies(options: {
    readonly mode: "chat" | "work";
    readonly canvasProjectId: typeof projectId | null;
    readonly search: ReturnType<typeof vi.fn>;
  }) {
    return {
      canvasProjection: {
        getById: () =>
          ({
            currentVersion: {
              definition: {
                title: "Plan",
                provenance: { mode: options.mode, projectId: options.canvasProjectId },
              },
            },
          }) as never,
      },
      activeContextResolver: async () => ({
        mode: options.mode,
        projectId: options.canvasProjectId,
      }),
      projects: {
        bootstrap: async () =>
          ({
            active: [{ id: projectId, type: options.mode, lifecycle: "active" }],
          }) as never,
      },
      projectFiles: { folder: () => "/projects/atlas", search: options.search },
    };
  }

  it("lists a Work Canvas's Project files for this computer's own window", async () => {
    const search = vi.fn(async () => ({
      kind: "listed" as const,
      paths: ["docs/notes.md"],
      truncated: false,
    }));
    const found = await searchProjectFilesForWindow(
      dependencies({ mode: "work", canvasProjectId: projectId, search }),
      localWindow as never,
      windowId,
      canvasId,
      "notes",
      new AbortController().signal,
    );
    expect(found).toEqual({ kind: "listed", paths: ["docs/notes.md"], truncated: false });
    expect(search).toHaveBeenCalledWith(
      expect.objectContaining({ root: "/projects/atlas", query: "notes" }),
    );
  });

  it("refuses before any read for a device paired at a narrower level", async () => {
    const search = vi.fn();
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
    const search = vi.fn();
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
