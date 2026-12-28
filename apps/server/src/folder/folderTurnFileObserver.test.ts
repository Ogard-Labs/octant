import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { liveWorkFileWatchPort, type WorkFileWatchPort } from "./workFileWatchPort";
import { FolderTurnFileObserver } from "./folderTurnFileObserver";

interface Harness {
  readonly port: WorkFileWatchPort;
  change(relativePath: string | undefined): void;
  fail(): void;
  closed(): number;
}

function watchHarness(): Harness {
  let onChange: ((relativePath: string | undefined) => void) | undefined;
  let onFailure: (() => void) | undefined;
  let closes = 0;
  return {
    port: {
      watch(_root, change, failure) {
        onChange = change;
        onFailure = failure;
        return {
          close: () => {
            closes += 1;
          },
        };
      },
    },
    change: (relativePath) => onChange?.(relativePath),
    fail: () => onFailure?.(),
    closed: () => closes,
  };
}

describe("FolderTurnFileObserver", () => {
  it("records the files that changed while the turn ran", () => {
    const harness = watchHarness();
    const observation = new FolderTurnFileObserver({ watchPort: harness.port }).observe("/work");

    harness.change("summary.md");
    harness.change("research/interview.txt");
    // The same file written twice is one file, not two.
    harness.change("summary.md");

    expect(observation.finish()).toEqual({
      paths: ["research/interview.txt", "summary.md"],
      truncated: false,
    });
    expect(harness.closed()).toBe(1);
  });

  it("records a change in an extra folder by its absolute path and closes every watcher", () => {
    const changes = new Map<string, (relativePath: string | undefined) => void>();
    let closes = 0;
    const port: WorkFileWatchPort = {
      watch(root, change) {
        changes.set(root, change);
        return {
          close: () => {
            closes += 1;
          },
        };
      },
    };
    const observation = new FolderTurnFileObserver({ watchPort: port }).observe("/work", [
      "/notes",
    ]);

    changes.get("/work")?.("summary.md");
    changes.get("/notes")?.("ideas/plan.md");
    changes.get("/notes")?.("../escape.md");

    expect(observation.finish()).toEqual({
      paths: ["/notes/ideas/plan.md", "summary.md"],
      truncated: true,
    });
    expect(closes).toBe(2);
  });

  it("distinguishes an observed empty folder from an interrupted or hidden change for a quiet run", async () => {
    const harness = watchHarness();
    const { signal } = new AbortController();
    const observer = new FolderTurnFileObserver({
      watchPort: { ...harness.port, snapshot: async () => "before" },
    });
    expect(await observer.observe("/work").finishQuietly("before", signal)).toEqual({
      paths: [],
      truncated: false,
    });
    const interrupted = observer.observe("/work");
    harness.fail();
    expect(await interrupted.finishQuietly("before", signal)).toEqual({
      paths: [],
      truncated: true,
    });
    const hidden = observer.observe("/work");
    harness.change(".env");
    expect(await hidden.finishQuietly("before", signal)).toBeUndefined();
  });

  it("keeps the watcher open while checking for a late change", async () => {
    const harness = watchHarness();
    const observer = new FolderTurnFileObserver({
      watchPort: {
        ...harness.port,
        snapshot: async () => {
          await Promise.resolve();
          harness.change("report.md");
          return "before";
        },
      },
    });
    const observation = observer.observe("/work");
    expect(await observation.finishQuietly("before", new AbortController().signal)).toEqual({
      paths: ["report.md"],
      truncated: false,
    });
    expect(harness.closed()).toBe(1);
  });

  it("refuses an empty observation when the final comparison is unavailable", async () => {
    const harness = watchHarness();
    const observer = new FolderTurnFileObserver({
      watchPort: {
        ...harness.port,
        snapshot: async () => {
          throw new Error("unavailable");
        },
      },
    });
    const observation = observer.observe("/work");
    expect(await observation.finishQuietly("before", new AbortController().signal)).toBeUndefined();
    expect(harness.closed()).toBe(1);
  });

  it.runIf(process.platform === "darwin" || process.platform === "linux")(
    "checks hidden and nested extra-folder changes even if the watcher reports nothing",
    async () => {
      const directory = await realpath(await mkdtemp(join(tmpdir(), "octant-quiet-work-")));
      try {
        const root = join(directory, "project");
        const extra = join(directory, "extra");
        await mkdir(root);
        await mkdir(join(extra, "notes"), { recursive: true });
        const path = join(extra, "notes", ".draft");
        await writeFile(path, "draft");
        const observer = new FolderTurnFileObserver({
          watchPort: { ...liveWorkFileWatchPort, watch: () => ({ close: () => undefined }) },
        });
        const { signal } = new AbortController();
        const before = await observer.snapshot(root, [extra], signal);
        if (before === undefined) throw new Error("Expected a complete baseline");
        expect(await observer.observe(root, [extra]).finishQuietly(before, signal)).toEqual({
          paths: [],
          truncated: false,
        });
        const observation = observer.observe(root, [extra]);
        await writeFile(path, "updated draft");
        expect(await observation.finishQuietly(before, signal)).toBeUndefined();
        await symlink(extra, join(root, "alias"));
        expect(await observer.snapshot(root, [extra], signal)).toBeUndefined();
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
  );

  it("records nothing when the folder did not change", () => {
    const harness = watchHarness();
    const observation = new FolderTurnFileObserver({ watchPort: harness.port }).observe("/work");

    expect(observation.finish()).toBeUndefined();
  });

  it("refuses a name that would escape the bound folder and says the record is incomplete", () => {
    const harness = watchHarness();
    const observation = new FolderTurnFileObserver({ watchPort: harness.port }).observe("/work");

    harness.change("../elsewhere/secrets.txt");
    harness.change("summary.md");

    expect(observation.finish()).toEqual({ paths: ["summary.md"], truncated: true });
  });

  it("says the record is incomplete when the host reported a change it could not name", () => {
    const harness = watchHarness();
    const observation = new FolderTurnFileObserver({ watchPort: harness.port }).observe("/work");

    harness.change(undefined);

    expect(observation.finish()).toEqual({ paths: [], truncated: true });
  });

  it("says the record is incomplete when the watcher was dropped mid-turn", () => {
    const harness = watchHarness();
    const observation = new FolderTurnFileObserver({ watchPort: harness.port }).observe("/work");

    harness.change("summary.md");
    harness.fail();

    // The changes made after the drop are already lost, so reporting the paths
    // seen before it as though they were all of them would be undetectable.
    expect(observation.finish()).toEqual({ paths: ["summary.md"], truncated: true });
  });

  it("keeps hidden platform churn out of what a turn is said to have written", () => {
    const harness = watchHarness();
    const observation = new FolderTurnFileObserver({ watchPort: harness.port }).observe("/work");

    harness.change(".DS_Store");
    harness.change("research/.cache/blob");

    expect(observation.finish()).toBeUndefined();
  });

  it("bounds the record and says so rather than naming every path a turn touched", () => {
    const harness = watchHarness();
    const observation = new FolderTurnFileObserver({
      watchPort: harness.port,
      maxPaths: 2,
    }).observe("/work");

    harness.change("a.txt");
    harness.change("b.txt");
    harness.change("c.txt");

    expect(observation.finish()).toEqual({ paths: ["a.txt", "b.txt"], truncated: true });
  });

  it("stops watching once, and ignores a change reported after the turn settled", () => {
    const harness = watchHarness();
    const observation = new FolderTurnFileObserver({ watchPort: harness.port }).observe("/work");

    harness.change("summary.md");
    expect(observation.finish()).toEqual({ paths: ["summary.md"], truncated: false });

    harness.change("late.md");
    expect(observation.finish()).toBeUndefined();
    expect(harness.closed()).toBe(1);
  });
});
