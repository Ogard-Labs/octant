import {
  decodePreviewHostId,
  decodePreviewOpaqueRef,
  decodePreviewTargetId,
} from "@octant/contracts/previews";
import { decodeProjectId } from "@octant/contracts/projects";
import { decodeWorkThreadId } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import type { WorkArtifactEntry } from "./workArtifactProjection";
import { workFilesystemFixture, type WorkFilesystemFixture } from "./workFilesystemFixture";
import { WorkFileListingService } from "./workFileListingService";

const projectId = decodeProjectId("00000000-0000-4000-8000-0000000009a1");
const threadId = decodeWorkThreadId("00000000-0000-4000-8000-0000000007a1");
const root = "/work";

const encoder = new TextEncoder();

function artifact(overrides: Partial<WorkArtifactEntry> & { relativePath: string }) {
  return {
    artifactId: "00000000-0000-4000-8000-0000000005a1",
    projectId,
    format: "markdown",
    artifactRef: "ref",
    displayName: overrides.relativePath,
    sequence: 1,
    currentSourceVersion: {
      contentSha256: "a".repeat(64),
      byteSize: 1,
      observedAt: "2026-09-04T10:00:00.000Z",
    },
    deleted: false,
    lastMutation: "created",
    ...overrides,
  } as WorkArtifactEntry;
}

async function seed(filesystem: WorkFilesystemFixture, paths: ReadonlyArray<string>) {
  for (const path of paths) {
    const directory = path.split("/").slice(0, -1).join("/");
    if (directory !== "" && directory !== root)
      await filesystem.mkdir(directory, { recursive: true });
    await filesystem.writeFile(path, encoder.encode("x"));
  }
}

function service(
  filesystem: WorkFilesystemFixture,
  artifacts: ReadonlyArray<WorkArtifactEntry> = [],
  options: {
    readonly maxEntries?: number;
    readonly maxDepth?: number;
    readonly writtenByTurns?: ReadonlyArray<string>;
  } = {},
) {
  const { writtenByTurns, ...rest } = options;
  return new WorkFileListingService({
    filesystem,
    artifactsForProject: () => artifacts,
    ...(writtenByTurns === undefined ? {} : { pathsWrittenByTurns: () => writtenByTurns }),
    clock: () => "2026-09-04T10:00:00.000Z",
    ...rest,
  });
}

describe("WorkFileListingService", () => {
  it("lists the whole bound folder with the files Work wrote first", async () => {
    const filesystem = workFilesystemFixture(root);
    await seed(filesystem, [
      `${root}/agenda.txt`,
      `${root}/summary.md`,
      `${root}/research/interview.txt`,
    ]);

    const result = await service(filesystem, [artifact({ relativePath: "summary.md" })]).list({
      threadId,
      projectId,
      rootPath: root,
    });

    expect(result.status).toBe("listed");
    if (result.status !== "listed") return;
    expect(result.listing.entries.map((entry) => entry.path)).toEqual([
      "summary.md",
      "agenda.txt",
      "research",
      "research/interview.txt",
    ]);
    const summary = result.listing.entries[0];
    expect(summary).toMatchObject({
      kind: "file",
      origin: "authored",
      artifact: { format: "markdown", sequence: 1 },
    });
    expect(result.listing.entries[1]).toMatchObject({ kind: "file", origin: "untouched" });
    expect(result.listing.truncated).toBe(false);
  });

  it("lists each extra folder with the main folder, named by absolute path, and one folder alone", async () => {
    const filesystem = workFilesystemFixture(root);
    await seed(filesystem, [`${root}/agenda.txt`, "/notes/ideas.md", "/notes/deep/plan.md"]);
    const extras = ["/notes"];
    const listing = service(filesystem, [artifact({ relativePath: "/notes/ideas.md" })]);

    const top = await listing.list({ threadId, projectId, rootPath: root, extraFolders: extras });
    expect(top.status).toBe("listed");
    if (top.status !== "listed") return;
    expect(top.listing.entries.map((entry) => entry.path).sort()).toEqual([
      "/notes",
      "/notes/deep",
      "/notes/deep/plan.md",
      "/notes/ideas.md",
      "agenda.txt",
    ]);
    expect(top.listing.entries.find((entry) => entry.path === "/notes/ideas.md")).toMatchObject({
      kind: "file",
      origin: "authored",
    });

    const inside = await listing.list({
      threadId,
      projectId,
      rootPath: root,
      extraFolders: extras,
      directory: "/notes",
    });
    expect(inside.status).toBe("listed");
    if (inside.status !== "listed") return;
    expect(inside.listing.directory).toBe("/notes");
    expect(inside.listing.entries.map((entry) => entry.path)).toEqual([
      "/notes/ideas.md",
      "/notes/deep",
      "/notes/deep/plan.md",
    ]);
    expect(inside.listing.entries[0]).toMatchObject({ kind: "file", origin: "authored" });
  });

  it("refuses to list an absolute folder that is not one of the Project's extra folders", async () => {
    const filesystem = workFilesystemFixture(root);
    await seed(filesystem, [`${root}/agenda.txt`, "/elsewhere/secrets.txt", "/notes/a.md"]);

    for (const directory of ["/elsewhere", "/notes-old", "/notes/../elsewhere"]) {
      const result = await service(filesystem).list({
        threadId,
        projectId,
        rootPath: root,
        extraFolders: ["/notes"],
        directory,
      });
      expect(result).toMatchObject({ status: "failed", failure: { category: "invalid" } });
    }
  });

  it("refuses to report a file a symlink points at outside the bound folder", async () => {
    const filesystem = workFilesystemFixture(root);
    await seed(filesystem, [`${root}/agenda.txt`, "/elsewhere/secrets.txt"]);
    filesystem.putSymlink(`${root}/escape.txt`, "/elsewhere/secrets.txt");

    const result = await service(filesystem).list({ threadId, projectId, rootPath: root });

    expect(result.status).toBe("listed");
    if (result.status !== "listed") return;
    expect(result.listing.entries.map((entry) => entry.path)).toEqual(["agenda.txt"]);
  });

  it("says the listing is incomplete rather than presenting a partial walk as the folder", async () => {
    const filesystem = workFilesystemFixture(root);
    await seed(filesystem, [`${root}/a.txt`, `${root}/b.txt`, `${root}/c.txt`]);

    const result = await service(filesystem, [], { maxEntries: 2 }).list({
      threadId,
      projectId,
      rootPath: root,
    });

    expect(result.status).toBe("listed");
    if (result.status !== "listed") return;
    expect(result.listing.entries).toHaveLength(2);
    expect(result.listing.truncated).toBe(true);
  });

  it("keeps hidden platform entries out of a folder listing", async () => {
    const filesystem = workFilesystemFixture(root);
    await seed(filesystem, [`${root}/.DS_Store`, `${root}/agenda.txt`]);

    const result = await service(filesystem).list({ threadId, projectId, rootPath: root });

    expect(result.status).toBe("listed");
    if (result.status !== "listed") return;
    expect(result.listing.entries.map((entry) => entry.path)).toEqual(["agenda.txt"]);
  });

  it("does not claim Work wrote a file whose artifact was deleted", async () => {
    const filesystem = workFilesystemFixture(root);
    await seed(filesystem, [`${root}/summary.md`]);

    const result = await service(filesystem, [
      artifact({ relativePath: "summary.md", deleted: true }),
    ]).list({ threadId, projectId, rootPath: root });

    expect(result.status).toBe("listed");
    if (result.status !== "listed") return;
    expect(result.listing.entries[0]).toMatchObject({ origin: "untouched" });
    expect(result.listing.entries[0]).not.toHaveProperty("artifact");
  });

  it("counts a file a turn wrote as the work's own even with no artifact record", async () => {
    const filesystem = workFilesystemFixture(root);
    await seed(filesystem, [`${root}/draft.md`, `${root}/stale.txt`]);

    // A provider writes with its own tools, so the host has a path and no
    // format or version. The file still belongs above the rest of the folder.
    const result = await service(filesystem, [], { writtenByTurns: ["draft.md"] }).list({
      threadId,
      projectId,
      rootPath: root,
    });

    expect(result.status).toBe("listed");
    if (result.status !== "listed") return;
    expect(result.listing.entries[0]).toMatchObject({ path: "draft.md", origin: "authored" });
    expect(result.listing.entries[0]).not.toHaveProperty("artifact");
    expect(result.listing.entries[1]).toMatchObject({ path: "stale.txt", origin: "untouched" });
  });

  it("a printed path inside the Project's folder resolves to its preview, and one outside resolves to nothing", async () => {
    const filesystem = workFilesystemFixture(root);
    await seed(filesystem, [`${root}/notes/plan.md`, "/elsewhere/secrets.txt", "/home/me/todo.md"]);
    filesystem.putSymlink(`${root}/escape.txt`, "/elsewhere/secrets.txt");
    const minted: Array<string> = [];
    const service = new WorkFileListingService({
      filesystem,
      artifactsForProject: () => [],
      previewRefs: {
        hostId: decodePreviewHostId("00000000-0000-4000-8000-0000000009f1"),
        mint: (_project, path) => {
          minted.push(path);
          const id = "00000000-0000-4000-8000-000000000001";
          return { targetId: decodePreviewTargetId(id), opaqueRef: decodePreviewOpaqueRef(id) };
        },
      },
      clock: () => "2026-09-04T10:00:00.000Z",
    });
    const resolve = (path: string) =>
      service.resolvePrinted({ projectId, rootPath: root, homeDirectory: "/home/me", path });

    for (const printed of ["notes/plan.md", "./notes/../notes/plan.md", `${root}/notes/plan.md`]) {
      await expect(resolve(printed)).resolves.toEqual({
        status: "resolved",
        path: "notes/plan.md",
        preview: {
          targetId: "00000000-0000-4000-8000-000000000001",
          opaqueRef: "00000000-0000-4000-8000-000000000001",
        },
        previewHostId: "00000000-0000-4000-8000-0000000009f1",
      });
    }
    // A path that leaves the folder, by `..`, absolutely, or from home, is not
    // opened, and neither is a link out of it or a file that is not there.
    for (const printed of ["../elsewhere/secrets.txt", "/elsewhere/secrets.txt", "~/todo.md"]) {
      await expect(resolve(printed)).resolves.toEqual({
        status: "refused",
        reason: "outside-folder",
      });
    }
    await expect(resolve("escape.txt")).resolves.toEqual({ status: "refused", reason: "missing" });
    await expect(resolve("notes/gone.md")).resolves.toEqual({
      status: "refused",
      reason: "missing",
    });
    await expect(resolve("notes")).resolves.toEqual({ status: "refused", reason: "missing" });
    expect(minted).toEqual(["notes/plan.md", "notes/plan.md", "notes/plan.md"]);

    // A shell that started in a subfolder prints paths relative to it; that
    // start does not widen the folder a path may resolve inside.
    const fromNotes = (path: string) =>
      service.resolvePrinted({
        projectId,
        rootPath: root,
        startedIn: `${root}/notes`,
        homeDirectory: "/home/me",
        path,
      });
    await expect(fromNotes("plan.md")).resolves.toMatchObject({
      status: "resolved",
      path: "notes/plan.md",
    });
    await expect(fromNotes("../../elsewhere/secrets.txt")).resolves.toEqual({
      status: "refused",
      reason: "outside-folder",
    });
  });

  it("gives each listed file a token to open it by, and never a path to name", async () => {
    const filesystem = workFilesystemFixture(root);
    await seed(filesystem, [`${root}/summary.md`]);
    let next = 0;
    const service = new WorkFileListingService({
      filesystem,
      artifactsForProject: () => [],
      previewRefs: {
        hostId: decodePreviewHostId("00000000-0000-4000-8000-0000000009f1"),
        mint: () => {
          next += 1;
          const id = `00000000-0000-4000-8000-${String(next).padStart(12, "0")}`;
          return {
            targetId: decodePreviewTargetId(id),
            opaqueRef: decodePreviewOpaqueRef(id),
          };
        },
      },
      clock: () => "2026-09-04T10:00:00.000Z",
    });

    const result = await service.list({ threadId, projectId, rootPath: root });

    expect(result.status).toBe("listed");
    if (result.status !== "listed") return;
    expect(result.listing.entries[0]).toMatchObject({
      path: "summary.md",
      preview: {
        targetId: "00000000-0000-4000-8000-000000000001",
        opaqueRef: "00000000-0000-4000-8000-000000000001",
      },
    });
    expect(result.listing.previewHostId).toBe("00000000-0000-4000-8000-0000000009f1");
  });

  it("lists files without a token on a host that mints none", async () => {
    const filesystem = workFilesystemFixture(root);
    await seed(filesystem, [`${root}/summary.md`]);

    const result = await service(filesystem).list({ threadId, projectId, rootPath: root });

    expect(result.status).toBe("listed");
    if (result.status !== "listed") return;
    // Readable but not openable is the honest state; inviting the renderer to
    // name a path of its own would not be.
    expect(result.listing.entries[0]).not.toHaveProperty("preview");
    expect(result.listing.previewHostId).toBeUndefined();
  });

  it("refuses a directory outside the bound folder", async () => {
    const filesystem = workFilesystemFixture(root);
    await seed(filesystem, [`${root}/agenda.txt`]);

    const result = await service(filesystem).list({
      threadId,
      projectId,
      rootPath: root,
      directory: "../elsewhere",
    });

    expect(result).toMatchObject({ status: "failed", failure: { category: "invalid" } });
  });
});
