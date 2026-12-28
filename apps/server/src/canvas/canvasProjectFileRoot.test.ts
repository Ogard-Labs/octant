import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  decodeProject,
  decodeProjectId,
  decodeProjectWorkingFolderId,
  decodeThreadWorkingDirectory,
  type Project,
  type ProjectId,
  type ProjectWorkingFolderId,
  type ThreadWorkingDirectory,
} from "@octant/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { approvedWorkingFolderChoices } from "../approvedWorkingFolders";
import { locateWorkCitedFile } from "../checkout/citedFile";
import { canvasProjectFileRoot } from "./canvasProjectFileRoot";
import { searchCanvasProjectFiles } from "./canvasProjectFiles";

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function folderWith(files: Readonly<Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), "octant-canvas-file-root-"));
  folders.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const now = "2026-12-21T12:00:00.000Z";
const actor = { kind: "local-user", actorId: "11111111-1111-4111-8111-111111111111" };
const projectId = decodeProjectId("22222222-2222-4222-8222-222222222222");
const otherProjectId = decodeProjectId("33333333-3333-4333-8333-333333333333");
const threadId = "44444444-4444-4444-8444-444444444444";

function project(input: {
  readonly type: "work" | "code";
  readonly root: string;
  readonly extraRoot?: string;
  readonly lifecycle?: "active" | "archived";
}): Project {
  return decodeProject({
    id: projectId,
    type: input.type,
    ...(input.type === "code" ? { codeAccessPersistence: "current-session" } : {}),
    name: "Atlas",
    lifecycle: input.lifecycle ?? "active",
    pinned: false,
    rank: "0/1",
    version: 1,
    createdAt: now,
    updatedAt: now,
    binding: { canonicalRoot: input.root },
    bindingHistory: [
      {
        revisionId: "55555555-5555-4555-8555-555555555555",
        revision: 1,
        currentBinding: { canonicalRoot: input.root },
        actor,
        changedAt: now,
      },
    ],
    extraFolders:
      input.extraRoot === undefined
        ? []
        : [{ canonicalRoot: input.extraRoot, addedAt: now, addedBy: actor, addedRevision: 1 }],
  });
}

function sources(input: {
  readonly project: Project;
  readonly thread?: {
    readonly projectId: ProjectId;
    readonly workingFolderId?: ProjectWorkingFolderId;
    readonly workingDirectory?: ThreadWorkingDirectory;
  };
  readonly codeCheckoutRoot?: (threadId: string, projectId: string) => Promise<string | undefined>;
}): Parameters<typeof canvasProjectFileRoot>[1] {
  return {
    readProject: (id) => (String(id) === String(input.project.id) ? input.project : undefined),
    readThreadWithFolderGrant: (id) => (id === threadId ? input.thread : undefined),
    codeCheckoutRoot: input.codeCheckoutRoot ?? (async () => undefined),
  };
}

/** The file a path the search listed opens, the way a cited file opens in the thread. */
async function openedFrom(
  root: string,
  query: string,
  open: (written: string) => ReturnType<typeof locateWorkCitedFile>,
): Promise<ReadonlyArray<string>> {
  const found = await searchCanvasProjectFiles({
    root,
    query,
    signal: new AbortController().signal,
    candidates: async () => ({ status: "not-git" as const }),
    protectedRefusal: () => undefined,
  });
  if (found.kind !== "listed") throw new Error("Expected the search to list files");
  return Promise.all(
    found.paths.map(async (path) => {
      const located = await open(path);
      if (located.kind !== "project") throw new Error(`Expected ${path} to open in the Project`);
      return located.canonicalPath;
    }),
  );
}

describe("the folder `@` in a Canvas lists", () => {
  it("is a folder thread's sub-folder, so a listed path opens that file and not the main folder's", async () => {
    const main = folderWith({ "README.md": "main", "docs/README.md": "docs" });
    const workingDirectory = decodeThreadWorkingDirectory("docs");
    const root = await canvasProjectFileRoot(
      { projectId, mode: "work", threadId },
      sources({
        project: project({ type: "work", root: main }),
        thread: { projectId, workingDirectory },
      }),
    );
    expect(root).toBe(realpathSync(join(main, "docs")));
    if (root === undefined) throw new Error("Expected a folder");

    const opened = await openedFrom(root, "readme", (written) =>
      locateWorkCitedFile({ mainRoot: main, workingDirectory: String(workingDirectory), written }),
    );
    expect(opened).toEqual([realpathSync(join(main, "docs", "README.md"))]);
  });

  it("stays in the folder thread's folder when a link in its sub-folder leads outside it", async () => {
    const outside = folderWith({ "secrets.md": "elsewhere" });
    const main = folderWith({ "README.md": "main", "docs/README.md": "docs" });
    symlinkSync(outside, join(main, "linked"));
    symlinkSync(join(main, "docs"), join(main, "alias"));
    const rootFor = (workingDirectory: string) =>
      canvasProjectFileRoot(
        { projectId, mode: "work", threadId },
        sources({
          project: project({ type: "work", root: main }),
          thread: { projectId, workingDirectory: decodeThreadWorkingDirectory(workingDirectory) },
        }),
      );
    expect(await rootFor("linked")).toBe(main);
    // A link that stays inside the folder is followed: the listing reads the
    // folder it leads to as the check found it, so swapping the link after
    // the check cannot move the listing.
    const aliased = await rootFor("alias");
    expect(aliased).toBe(realpathSync(join(main, "docs")));
    rmSync(join(main, "alias"));
    symlinkSync(outside, join(main, "alias"));
    if (aliased === undefined) throw new Error("Expected a folder");
    expect(
      await openedFrom(aliased, "readme", (written) =>
        locateWorkCitedFile({ mainRoot: main, workingDirectory: "docs", written }),
      ),
    ).toEqual([realpathSync(join(main, "docs", "README.md"))]);
    // A sub-folder that is gone leaves the folder itself.
    expect(await rootFor("gone")).toBe(main);
  });

  it("is the extra folder a folder thread works in, and the main folder once that one is removed", async () => {
    const main = folderWith({ "plan.md": "main" });
    const extra = folderWith({ "plan.md": "extra" });
    const withExtra = project({ type: "work", root: main, extraRoot: extra });
    if (withExtra.type !== "work") throw new Error("Expected a Work Project");
    const folder = approvedWorkingFolderChoices(withExtra).find(
      (choice) => choice.kind === "extra",
    );
    if (folder === undefined) throw new Error("Expected an approved extra folder");

    const root = await canvasProjectFileRoot(
      { projectId, mode: "work", threadId },
      sources({ project: withExtra, thread: { projectId, workingFolderId: folder.id } }),
    );
    expect(root).toBe(extra);
    if (root === undefined) throw new Error("Expected a folder");
    const opened = await openedFrom(root, "plan", (written) =>
      locateWorkCitedFile({ mainRoot: main, workingRoot: extra, extraFolders: [extra], written }),
    );
    expect(opened).toEqual([realpathSync(join(extra, "plan.md"))]);

    // A folder no longer approved falls back to the Project's own, as the open does.
    const removed = await canvasProjectFileRoot(
      { projectId, mode: "work", threadId },
      sources({
        project: project({ type: "work", root: main }),
        thread: {
          projectId,
          workingFolderId: decodeProjectWorkingFolderId(`folder_${"0".repeat(64)}`),
        },
      }),
    );
    expect(removed).toBe(main);
  });

  it("is a checkout thread's own checkout, a managed worktree included, never the Project's folder", async () => {
    const codeCheckoutRoot = vi.fn<
      (threadId: string, projectId: string) => Promise<string | undefined>
    >(async () => "/worktrees/atlas-feature");
    const root = await canvasProjectFileRoot(
      { projectId, mode: "code", threadId },
      sources({ project: project({ type: "code", root: "/repos/atlas" }), codeCheckoutRoot }),
    );
    expect(root).toBe("/worktrees/atlas-feature");
    expect(codeCheckoutRoot).toHaveBeenCalledWith(threadId, String(projectId));

    const unbound = await canvasProjectFileRoot(
      { projectId, mode: "code", threadId },
      sources({ project: project({ type: "code", root: "/repos/atlas" }) }),
    );
    expect(unbound).toBeUndefined();
  });

  it("is none for a thread of another Project, a Project of another mode, or one put away", async () => {
    const main = folderWith({ "notes.md": "x" });
    const elsewhere = await canvasProjectFileRoot(
      { projectId, mode: "work", threadId },
      sources({
        project: project({ type: "work", root: main }),
        thread: { projectId: otherProjectId },
      }),
    );
    expect(elsewhere).toBeUndefined();

    const codeCheckoutRoot = vi.fn<
      (threadId: string, projectId: string) => Promise<string | undefined>
    >(async () => "/worktrees/atlas-feature");
    const wrongMode = await canvasProjectFileRoot(
      { projectId, mode: "code", threadId },
      sources({ project: project({ type: "work", root: main }), codeCheckoutRoot }),
    );
    expect(wrongMode).toBeUndefined();
    expect(codeCheckoutRoot).not.toHaveBeenCalled();

    const archived = await canvasProjectFileRoot(
      { projectId, mode: "work", threadId },
      sources({
        project: project({ type: "work", root: main, lifecycle: "archived" }),
        thread: { projectId },
      }),
    );
    expect(archived).toBeUndefined();
  });
});
