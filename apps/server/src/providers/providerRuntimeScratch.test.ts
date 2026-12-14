import { randomUUID } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { CommittedAppend } from "@octant/contracts";
import { PERSON_MEMORY_THREAD_UNTRACED } from "@octant/contracts/person-memory";
import { afterEach, describe, expect, it } from "vitest";

import {
  keepsThreadRuntimeScratch,
  removeRuntimeScratchFolder,
  RUNTIME_SCRATCH_DIRECTORY,
  runtimeScratchFolderPath,
  ThreadRuntimeScratch,
  watchThreadRuntimeScratch,
} from "./providerRuntimeScratch";

const directories: string[] = [];

function temporary(): string {
  // macOS reaches its temporary folder through a link, which the store refuses
  // below the home folder, so tests name the real path.
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "octant-runtime-scratch-")));
  directories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

function store(
  dataDirectory: string,
  options: {
    readonly platform?: NodeJS.Platform;
    readonly untraced?: ReadonlySet<string>;
    readonly diagnostics?: string[];
  } = {},
): ThreadRuntimeScratch {
  return new ThreadRuntimeScratch({
    dataDirectory,
    platform: options.platform ?? "darwin",
    uid: process.getuid?.(),
    home: dataDirectory,
    leavesNoTrace: (thread) => options.untraced?.has(thread.threadId) ?? false,
    onDiagnostic: (message) => options.diagnostics?.push(message),
  });
}

async function folderOf(scratch: ThreadRuntimeScratch, threadId: string): Promise<string> {
  const given = await scratch.forLaunch({ mode: "work", threadId });
  if (given?.kind !== "thread") throw new Error("Expected a thread folder.");
  return given.folder;
}

function append(eventName: string, payload: unknown): CommittedAppend {
  return { events: [{ eventName, payload }] } as unknown as CommittedAppend;
}

function fakeJournal() {
  const listeners = new Set<(committed: CommittedAppend) => void>();
  return {
    subscribeCommitted: (listener: (committed: CommittedAppend) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit: (committed: CommittedAppend) => {
      for (const listener of listeners) listener(committed);
    },
  };
}

async function until(condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("Timed out.");
}

describe.skipIf(process.platform === "win32")("thread runtime scratch", () => {
  it("gives a thread one private folder in the data directory that is still there, with its files, after the host restarts", async () => {
    const data = temporary();
    const threadId = randomUUID();
    const first = await folderOf(store(data), threadId);
    expect(first).toBe(join(data, RUNTIME_SCRATCH_DIRECTORY, threadId));
    expect(lstatSync(first).mode & 0o777).toBe(0o700);
    expect(lstatSync(join(data, RUNTIME_SCRATCH_DIRECTORY)).mode & 0o777).toBe(0o700);
    writeFileSync(join(first, "note.txt"), "kept");

    const afterRestart = await folderOf(store(data), threadId);
    expect(afterRestart).toBe(first);
    expect(readFileSync(join(afterRestart, "note.txt"), "utf8")).toBe("kept");
  });

  it("refuses a scratch folder reached through a symbolic link and leaves the launch on the runtime's default", async () => {
    const data = temporary();
    const elsewhere = temporary();
    symlinkSync(elsewhere, join(data, RUNTIME_SCRATCH_DIRECTORY));
    const diagnostics: string[] = [];

    await expect(
      store(data, { diagnostics }).forLaunch({ mode: "code", threadId: randomUUID() }),
    ).resolves.toBeUndefined();
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toContain("keeps its default");
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  it("refuses a thread folder that others can write", async () => {
    const data = temporary();
    const threadId = randomUUID();
    const folder = join(data, RUNTIME_SCRATCH_DIRECTORY, threadId);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    chmodSync(folder, 0o777);
    const diagnostics: string[] = [];

    await expect(
      store(data, { diagnostics }).forLaunch({ mode: "chat", threadId }),
    ).resolves.toBeUndefined();
    expect(diagnostics).toHaveLength(1);
  });

  it("makes a thread folder that others can read private again before a launch uses it", async () => {
    const data = temporary();
    const threadId = randomUUID();
    const folder = join(data, RUNTIME_SCRATCH_DIRECTORY, threadId);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    chmodSync(folder, 0o755);
    const diagnostics: string[] = [];

    await expect(
      store(data, { diagnostics }).forLaunch({ mode: "work", threadId }),
    ).resolves.toEqual({ kind: "thread", folder });
    expect(lstatSync(folder).mode & 0o777).toBe(0o700);
    expect(diagnostics).toEqual([]);
  });

  it("gives a Leave no trace thread a folder that lasts only as long as its launch", async () => {
    const data = temporary();
    const threadId = randomUUID();

    await expect(
      store(data, { untraced: new Set([threadId]) }).forLaunch({ mode: "work", threadId }),
    ).resolves.toEqual({ kind: "launch" });
    expect(existsSync(join(data, RUNTIME_SCRATCH_DIRECTORY))).toBe(false);
  });

  it("keeps no folder on Windows", async () => {
    const data = temporary();

    await expect(
      store(data, { platform: "win32" }).forLaunch({ mode: "code", threadId: randomUUID() }),
    ).resolves.toBeUndefined();
    expect(existsSync(join(data, RUNTIME_SCRATCH_DIRECTORY))).toBe(false);
  });

  it("names no folder for an id that is not a thread id", () => {
    expect(runtimeScratchFolderPath("/data", "../outside")).toBeUndefined();
    expect(runtimeScratchFolderPath("/data", "")).toBeUndefined();
  });

  it("removes a thread's folder when the thread is archived, deleted, or marked Leave no trace, and nothing beside it", async () => {
    const data = temporary();
    const scratch = store(data);
    const journal = fakeJournal();
    const unsubscribe = watchThreadRuntimeScratch(journal, scratch);
    const [archived, deleted, marked, unmarked, running] = [
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
    ] as const;
    const folders = new Map<string, string>();
    for (const id of [archived, deleted, marked, unmarked, running]) {
      const folder = await folderOf(scratch, id);
      writeFileSync(join(folder, "output"), id);
      folders.set(id, folder);
    }
    const root = join(data, RUNTIME_SCRATCH_DIRECTORY);
    writeFileSync(join(root, "beside.txt"), "beside");

    journal.emit(
      append("code.thread-updated@1", { thread: { id: archived, lifecycle: "archived" } }),
    );
    journal.emit(append("chat.deleted@1", { threadId: deleted }));
    journal.emit(
      append(PERSON_MEMORY_THREAD_UNTRACED, {
        threadId: marked,
        mode: "work",
        leavesNoTrace: true,
      }),
    );
    journal.emit(
      append(PERSON_MEMORY_THREAD_UNTRACED, {
        threadId: unmarked,
        mode: "work",
        leavesNoTrace: false,
      }),
    );
    journal.emit(
      append("work.thread-updated@1", { thread: { id: running, lifecycle: "running" } }),
    );

    await until(() => [archived, deleted, marked].every((id) => !existsSync(folders.get(id)!)));
    expect(readdirSync(root).sort()).toEqual(["beside.txt", unmarked, running].sort());
    unsubscribe();
  });

  it("at host start removes the folders of threads that are gone, archived, or leave no trace, and keeps active threads' folders and anything not named by a thread id", async () => {
    const data = temporary();
    const scratch = store(data);
    const active = randomUUID();
    const gone = randomUUID();
    const marked = randomUUID();
    for (const id of [active, gone, marked]) await folderOf(scratch, id);
    const root = join(data, RUNTIME_SCRATCH_DIRECTORY);
    mkdirSync(join(root, "not-a-thread"));
    writeFileSync(join(root, "notes.txt"), "keep");

    await expect(scratch.sweep((threadId) => threadId === active)).resolves.toBe(2);
    expect(readdirSync(root).sort()).toEqual([active, "not-a-thread", "notes.txt"].sort());
  });

  it("removes a link left in place of a thread folder without touching what it points at", async () => {
    const data = temporary();
    const elsewhere = temporary();
    writeFileSync(join(elsewhere, "keep.txt"), "keep");
    mkdirSync(join(data, RUNTIME_SCRATCH_DIRECTORY));
    const threadId = randomUUID();
    symlinkSync(elsewhere, join(data, RUNTIME_SCRATCH_DIRECTORY, threadId));

    await store(data).remove(threadId);

    expect(readdirSync(join(data, RUNTIME_SCRATCH_DIRECTORY))).toEqual([]);
    expect(readFileSync(join(elsewhere, "keep.txt"), "utf8")).toBe("keep");
  });

  it("leaves what a linked scratch root points at when a thread's folder is removed, swept or purged", async () => {
    const data = temporary();
    const elsewhere = temporary();
    const threadId = randomUUID();
    mkdirSync(join(elsewhere, threadId));
    writeFileSync(join(elsewhere, threadId, "keep.txt"), "keep");
    symlinkSync(elsewhere, join(data, RUNTIME_SCRATCH_DIRECTORY));
    const diagnostics: string[] = [];
    const scratch = store(data, { diagnostics });

    await scratch.remove(threadId);
    await expect(scratch.sweep(() => false)).resolves.toBe(0);
    await expect(removeRuntimeScratchFolder(data, threadId)).resolves.toBe("refused");

    expect(readFileSync(join(elsewhere, threadId, "keep.txt"), "utf8")).toBe("keep");
    expect(diagnostics).toHaveLength(2);
  });

  it("removes a thread's folder through a linked data directory", async () => {
    const real = temporary();
    const linkedData = join(temporary(), "data");
    symlinkSync(real, linkedData);
    const threadId = randomUUID();
    mkdirSync(join(real, RUNTIME_SCRATCH_DIRECTORY, threadId), { recursive: true });

    await expect(removeRuntimeScratchFolder(linkedData, threadId)).resolves.toBe("removed");
    expect(readdirSync(join(real, RUNTIME_SCRATCH_DIRECTORY))).toEqual([]);
  });

  it("removes a marked thread's folder again when a runtime that still held it exits, and only while the mark stands", async () => {
    const data = temporary();
    const scratch = store(data);
    const journal = fakeJournal();
    const unsubscribe = watchThreadRuntimeScratch(journal, scratch);
    const [marked, other] = [randomUUID(), randomUUID()] as const;
    const markedFolder = await folderOf(scratch, marked);
    const otherFolder = await folderOf(scratch, other);
    const mark = (leavesNoTrace: boolean) =>
      journal.emit(
        append(PERSON_MEMORY_THREAD_UNTRACED, { threadId: marked, mode: "work", leavesNoTrace }),
      );

    mark(true);
    await until(() => !existsSync(markedFolder));
    // The runtime that was running keeps writing to the folder it was given.
    mkdirSync(join(markedFolder, "claude-501"), { recursive: true });
    scratch.launchExited(otherFolder);
    scratch.launchExited(markedFolder);
    await until(() => !existsSync(markedFolder));
    expect(existsSync(otherFolder)).toBe(true);

    mark(false);
    const kept = await folderOf(scratch, marked);
    scratch.launchExited(kept);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(existsSync(kept)).toBe(true);
    unsubscribe();
  });

  it("keeps the folder of a thread in any mode that is still in the lists and leaves a trace", () => {
    const lifecycles = new Map<string, string>([
      ["chat:active", "active"],
      ["work:done", "completed"],
      ["code:interrupted", "interrupted"],
      ["code:archived", "archived"],
      ["work:deleting", "deleting"],
      ["chat:deleted", "deleted"],
      ["work:untraced", "active"],
    ]);
    const read = (mode: string) => (threadId: string) => {
      const lifecycle = lifecycles.get(`${mode}:${threadId}`);
      return lifecycle === undefined ? undefined : { lifecycle };
    };
    const keeps = keepsThreadRuntimeScratch({
      readThread: { chat: read("chat"), work: read("work"), code: read("code") },
      leavesNoTrace: (thread) => thread.threadId === "untraced",
    });

    expect(["active", "done", "interrupted"].map(keeps)).toEqual([true, true, true]);
    expect(["archived", "deleting", "deleted", "untraced", "unknown"].map(keeps)).toEqual([
      false,
      false,
      false,
      false,
      false,
    ]);
  });

  it("keeps a folder whose thread cannot be read", () => {
    const unreadable = () => {
      throw new Error("The projection is unreadable.");
    };
    const keeps = keepsThreadRuntimeScratch({
      readThread: { chat: unreadable, work: unreadable, code: unreadable },
      leavesNoTrace: () => false,
    });

    expect(keeps("any")).toBe(true);
  });

  it("sweeps nothing before any folder exists", async () => {
    await expect(store(temporary()).sweep(() => false)).resolves.toBe(0);
  });
});
