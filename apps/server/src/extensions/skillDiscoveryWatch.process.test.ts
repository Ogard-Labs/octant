import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SkillDiscoveryService } from "./skillDiscoveryService";

const directories: string[] = [];
const watchDeadline = { timeout: 5_000, interval: 25 };

afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

// On macOS fs.watch can return before the native stream starts delivering
// events. Keep the first fixture edit out of that window. Subsequent edits
// still run immediately after discovery to exercise watcher replacement.
async function startWatching(service: SkillDiscoveryService) {
  await service.startWatching();
  if (process.platform === "darwin") await new Promise((resolve) => setTimeout(resolve, 100));
}

describe("standalone skill discovery from filesystem notifications", () => {
  it("recovers an unreadable chosen root after permissions are repaired using only existence metadata", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-skill-root-repair-"));
    directories.push(root);
    const added = join(root, "private");
    await mkdir(join(added, "example"), { recursive: true });
    await writeFile(join(added, "example", "SKILL.md"), "# Repaired root\n");
    const service = new SkillDiscoveryService({
      roots: {
        resolve: async () => [
          {
            workingDirectory: root,
            projectRoot: root,
            projectRef: "fixture",
            userGlobalSkillsRoot: join(root, "global"),
            extraSkillRoots: [{ sourceRef: "folder:private", path: added }],
          },
        ],
      },
    });
    try {
      await chmod(added, 0o000);
      await service.reconcile();
      expect(service.rootStatuses()[0]?.status).toBe("unreadable");
      await startWatching(service);
      await chmod(added, 0o700);
      await vi.waitFor(
        () => expect(service.snapshot().skills[0]?.instructions).toBe("# Repaired root\n"),
        watchDeadline,
      );
      expect(service.snapshot().skills[0]).toMatchObject({
        reviewed: false,
        desiredEnabled: false,
      });
    } finally {
      service.close();
      await chmod(added, 0o700);
    }
  });

  it("coalesces package events while one reconciliation is still pending", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-skill-watch-coalesce-"));
    directories.push(root);
    const added = join(root, "added");
    const path = join(added, "example", "SKILL.md");
    await mkdir(join(added, "example"), { recursive: true });
    await writeFile(path, "# First\n");
    const service = new SkillDiscoveryService({
      roots: {
        resolve: async () => [
          {
            workingDirectory: root,
            projectRoot: root,
            projectRef: "fixture",
            userGlobalSkillsRoot: join(root, "global"),
            extraSkillRoots: [{ sourceRef: "folder:fixture", path: added }],
          },
        ],
      },
    });
    const release = Promise.withResolvers<void>();
    await service.reconcile();
    await startWatching(service);
    const original = service.reconcile.bind(service);
    let held = false;
    const spy = vi.spyOn(service, "reconcile").mockImplementation(async () => {
      if (!held) {
        held = true;
        await release.promise;
      }
      return original();
    });
    try {
      await writeFile(path, "# Start\n");
      await vi.waitFor(() => expect(held).toBe(true), watchDeadline);
      for (let i = 0; i < 10; i += 1) await writeFile(path, `# Changed ${i}\n`);
      // Wait through the debounce interval with the first actual scan deliberately held.
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(spy).toHaveBeenCalledTimes(1);
      release.resolve();
      await vi.waitFor(
        () => expect(service.snapshot().skills[0]?.instructions).toBe("# Changed 9\n"),
        watchDeadline,
      );
    } finally {
      release.resolve();
      service.close();
      spy.mockRestore();
    }
  });

  it("discovers a later-created added root and subsequent package changes without a manual reconcile", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-skill-root-watch-"));
    directories.push(root);
    const added = join(root, "later", "skills");
    let resolutions = 0;
    const service = new SkillDiscoveryService({
      roots: {
        resolve: async () => {
          resolutions += 1;
          // Slow every watch-driven refresh, as a loaded host does, so an edit made right after
          // a refresh lands while the watchers are being rebuilt rather than only by chance.
          if (resolutions > 2) await new Promise((settle) => setTimeout(settle, 50));
          return [
            {
              workingDirectory: root,
              projectRoot: root,
              projectRef: "fixture",
              userGlobalSkillsRoot: join(root, "global"),
              extraSkillRoots: [{ sourceRef: "folder:fixture", path: added }],
            },
          ];
        },
      },
    });
    try {
      await service.reconcile();
      await startWatching(service);
      await mkdir(join(added, "example"), { recursive: true });
      await writeFile(join(added, "example", "SKILL.md"), "# First instructions\n");
      await vi.waitFor(
        () => expect(service.snapshot().skills[0]?.instructions).toBe("# First instructions\n"),
        watchDeadline,
      );
      await writeFile(join(added, "example", "SKILL.md"), "# Changed instructions\n");
      await vi.waitFor(
        () => expect(service.snapshot().skills[0]?.instructions).toBe("# Changed instructions\n"),
        watchDeadline,
      );
      expect(service.snapshot().skills[0]).toMatchObject({
        reviewed: false,
        desiredEnabled: false,
        provenance: { reviewed: false },
      });
      await rm(join(added, "example"), { recursive: true });
      await vi.waitFor(() => expect(service.snapshot().skills).toHaveLength(0), watchDeadline);
    } finally {
      service.stopWatching();
      expect(service.rootStatuses().every((status) => status.watching === false)).toBe(true);
    }
  });

  it("watches an existing package's instruction changes under an added root", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-skill-package-watch-"));
    directories.push(root);
    const added = join(root, "added");
    await mkdir(join(added, "example"), { recursive: true });
    const path = join(added, "example", "SKILL.md");
    await writeFile(path, "# First instructions\n");
    const service = new SkillDiscoveryService({
      roots: {
        resolve: async () => [
          {
            workingDirectory: root,
            projectRoot: root,
            projectRef: "fixture",
            userGlobalSkillsRoot: join(root, "global"),
            extraSkillRoots: [{ sourceRef: "folder:fixture", path: added }],
          },
        ],
      },
    });
    try {
      await service.reconcile();
      await startWatching(service);
      expect(service.snapshot().skills[0]?.instructions).toBe("# First instructions\n");
      await writeFile(path, "# Changed instructions\n");
      await vi.waitFor(
        () => expect(service.snapshot().skills[0]?.instructions).toBe("# Changed instructions\n"),
        watchDeadline,
      );
    } finally {
      service.stopWatching();
    }
  });
});
