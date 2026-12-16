import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  readStoredDataLocation,
  writeStoredDataLocation,
} from "@octant/host-runtime/data-location";
import {
  createDataFolderControl,
  DATA_FOLDER_MOVE_MARKER,
  runDataFolderMove,
} from "./dataFolderMove";

/**
 * Folders under these paths act like a FAT disk on macOS: every folder reads
 * back as owner-only and chmod changes nothing.
 */
const permissionless = vi.hoisted(() => ({ roots: [] as string[] }));

vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    chmod: async (...args: Parameters<typeof actual.chmod>) => {
      const [path] = args;
      if (permissionless.roots.some((root) => String(path).startsWith(root))) return;
      return actual.chmod(...args);
    },
  };
});

const platform: "darwin" | "linux" = process.platform === "darwin" ? "darwin" : "linux";
const uid = process.getuid?.() ?? 0;
const roots: string[] = [];

afterEach(async () => {
  permissionless.roots.splice(0);
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** A home with a data folder in use (named in the stored location) and an empty disk folder. */
async function fixture() {
  const home = await realpath(await mkdtemp(join(tmpdir(), "octant-data-move-")));
  roots.push(home);
  const current = join(home, "Current", "Octant");
  await mkdir(join(current, "providers", "claude"), { recursive: true, mode: 0o700 });
  await mkdir(join(current, "run"), { mode: 0o700 });
  await writeFile(join(current, "octant.sqlite3"), "journal".repeat(1_000), { mode: 0o600 });
  await writeFile(join(current, "providers", "claude", "session.jsonl"), "turn\n", {
    mode: 0o600,
  });
  await symlink("providers/claude", join(current, "latest"));
  await symlink("/nowhere/1234", join(current, "SingletonLock"));
  const disk = join(home, "Disk");
  await mkdir(disk, { mode: 0o700 });
  await writeFile(join(disk, "notes.txt"), "the disk already holds files");
  await writeStoredDataLocation(home, { dataDirectory: current });
  return { home, current, disk };
}

function moveIn(home: string, overrides: Partial<Parameters<typeof runDataFolderMove>[0]> = {}) {
  return runDataFolderMove({
    home,
    platform,
    env: {},
    uid,
    cancelled: () => false,
    onProgress: () => undefined,
    ownerAlive: async () => false,
    wait: async () => undefined,
    ...overrides,
  });
}

function controlFor(
  home: string,
  current: string,
  trashItem = vi.fn(async () => undefined),
  serviceDataFolder = async (): Promise<string | undefined> => undefined,
) {
  const requestRelaunch = vi.fn();
  return {
    trashItem,
    requestRelaunch,
    control: createDataFolderControl({
      home,
      platform,
      env: {},
      uid,
      current,
      trashItem,
      serviceDataFolder,
      requestRelaunch,
    }),
  };
}

describe("moving Octant's data folder", () => {
  it("puts the data in an Octant Data folder inside a picked folder that holds files, and only records the move", async () => {
    const { home, current, disk } = await fixture();
    const { control, requestRelaunch } = controlFor(home, current);

    const choice = await control.choose(disk);
    expect(choice).toMatchObject({ kind: "ready", destination: join(disk, "Octant Data") });
    expect(choice.kind === "ready" && choice.bytes).toBeGreaterThan(7_000);

    expect(await control.move()).toEqual({ kind: "relaunching" });
    expect(requestRelaunch).toHaveBeenCalledOnce();
    expect(readStoredDataLocation(home)).toEqual({
      status: "stored",
      location: { dataDirectory: current, moveTo: join(disk, "Octant Data") },
    });
    // Nothing is copied until the next launch.
    await expect(lstat(join(disk, "Octant Data"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("uses a picked folder that is empty as the data folder itself", async () => {
    const { home, current } = await fixture();
    const empty = join(home, "Empty");
    await mkdir(empty, { mode: 0o755 });
    const { control } = controlFor(home, current);

    expect(await control.choose(empty)).toMatchObject({ kind: "ready", destination: empty });
  });

  it("refuses a folder inside the current data folder and one that already holds an Octant Data folder", async () => {
    const { home, current, disk } = await fixture();
    await mkdir(join(disk, "Octant Data"));
    await writeFile(join(disk, "Octant Data", "something.txt"), "kept");
    const { control } = controlFor(home, current);

    expect(await control.choose(join(current, "providers"))).toMatchObject({
      kind: "refused",
      reason: "inside-current",
    });
    expect(await control.choose(disk)).toMatchObject({ kind: "refused", reason: "not-empty" });
    expect(await control.move()).toEqual({ kind: "refused", reason: "unavailable" });
  });

  it("refuses a disk that reads every folder back as owner-only but keeps no permissions, as FAT does on macOS", async () => {
    const { home, current } = await fixture();
    const stick = join(home, "Stick");
    await mkdir(stick, { mode: 0o700 });
    permissionless.roots.push(stick);
    const { control } = controlFor(home, current);

    expect(await control.choose(stick)).toMatchObject({
      kind: "refused",
      reason: "no-permissions",
    });
    expect(await readdir(stick)).toEqual([]);
  });

  it("copies every file with its permissions on the next launch, then opens the new folder", async () => {
    const { home, current, disk } = await fixture();
    const destination = join(disk, "Octant Data");
    await writeStoredDataLocation(home, { dataDirectory: current, moveTo: destination });
    const progress: number[] = [];

    const outcome = await moveIn(home, {
      onProgress: ({ copiedBytes }) => progress.push(copiedBytes),
    });

    expect(outcome).toEqual({ kind: "moved", from: current, to: destination });
    expect(await readFile(join(destination, "octant.sqlite3"), "utf8")).toBe(
      "journal".repeat(1_000),
    );
    expect(await readFile(join(destination, "providers", "claude", "session.jsonl"), "utf8")).toBe(
      "turn\n",
    );
    expect((await lstat(join(destination, "octant.sqlite3"))).mode & 0o777).toBe(0o600);
    expect((await lstat(destination)).mode & 0o777).toBe(0o700);
    expect(await readlink(join(destination, "latest"))).toBe("providers/claude");
    // The window storage's stale process lock and the move's marker stay behind.
    await expect(lstat(join(destination, "SingletonLock"))).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(lstat(join(destination, DATA_FOLDER_MOVE_MARKER))).rejects.toMatchObject({
      code: "ENOENT",
    });
    expect(progress.at(-1)).toBe(7_000 + 5);
    expect(readStoredDataLocation(home)).toEqual({
      status: "stored",
      location: { dataDirectory: destination, previousDataDirectory: current },
    });
    // The old folder is untouched.
    expect(await readFile(join(current, "octant.sqlite3"), "utf8")).toBe("journal".repeat(1_000));
  });

  it("leaves the old host's owner receipt behind, so a host can start on the new folder", async () => {
    const { home, current, disk } = await fixture();
    const destination = join(disk, "Octant Data");
    const receipt = JSON.stringify({ pid: 2_147_483_646, endpoint: "/tmp/octant-0/old.sock" });
    await writeFile(join(current, "run", "owner.json"), receipt, { mode: 0o600 });
    await writeStoredDataLocation(home, { dataDirectory: current, moveTo: destination });

    expect(await moveIn(home)).toEqual({ kind: "moved", from: current, to: destination });
    expect(await readdir(join(destination, "run"))).toEqual([]);
    expect(await readFile(join(current, "run", "owner.json"), "utf8")).toBe(receipt);
  });

  it("removes the partial copy and forgets the move when it is cancelled", async () => {
    const { home, current, disk } = await fixture();
    const destination = join(disk, "Octant Data");
    await writeStoredDataLocation(home, { dataDirectory: current, moveTo: destination });
    let copied = 0;

    const outcome = await moveIn(home, {
      cancelled: () => copied > 0,
      onProgress: ({ copiedBytes }) => {
        copied = copiedBytes;
      },
    });

    expect(outcome).toEqual({ kind: "cancelled", from: current });
    await expect(lstat(destination)).rejects.toMatchObject({ code: "ENOENT" });
    expect(readStoredDataLocation(home)).toEqual({
      status: "stored",
      location: { dataDirectory: current },
    });
  });

  it("removes a full copy holding read-only folders when a host started on the old folder during it", async () => {
    const { home, current, disk } = await fixture();
    // Installed extension packages are kept read-only.
    const extension = join(current, "extensions", "package");
    await mkdir(extension, { recursive: true });
    await writeFile(join(extension, "manifest.json"), "{}");
    await chmod(extension, 0o500);
    const destination = join(disk, "Octant Data");
    await writeStoredDataLocation(home, { dataDirectory: current, moveTo: destination });
    let ownerChecks = 0;

    try {
      const outcome = await moveIn(home, { ownerAlive: async () => ++ownerChecks > 1 });

      expect(outcome).toEqual({
        kind: "refused",
        from: current,
        to: destination,
        reason: "host-running",
      });
      await expect(lstat(destination)).rejects.toMatchObject({ code: "ENOENT" });
      expect(readStoredDataLocation(home)).toEqual({
        status: "stored",
        location: { dataDirectory: current },
      });
    } finally {
      await chmod(extension, 0o700);
    }
  });

  it("leaves a picked folder alone when files arrive in it before the move claims it", async () => {
    const { home, current } = await fixture();
    const picked = join(home, "Empty");
    await mkdir(picked, { mode: 0o700 });
    await writeStoredDataLocation(home, { dataDirectory: current, moveTo: picked });

    const outcome = await moveIn(home, {
      ownerAlive: async () => {
        await writeFile(join(picked, "photo.jpg"), "mine");
        return false;
      },
    });

    expect(outcome).toMatchObject({ kind: "refused", reason: "not-empty" });
    expect(await readdir(picked)).toEqual(["photo.jpg"]);
    expect(await readFile(join(picked, "photo.jpg"), "utf8")).toBe("mine");
  });

  it("keeps a file the person saved into the picked folder during the copy when the move is cancelled", async () => {
    const { home, current } = await fixture();
    const picked = join(home, "Empty");
    await mkdir(picked, { mode: 0o700 });
    await writeStoredDataLocation(home, { dataDirectory: current, moveTo: picked });
    let copied = 0;

    const outcome = await moveIn(home, {
      cancelled: () => copied > 0,
      onProgress: ({ copiedBytes }) => {
        // Written at once, so it is there before any cleanup can run.
        if (copiedBytes > 0 && copied === 0) writeFileSync(join(picked, "notes.txt"), "mine");
        copied = copiedBytes;
      },
    });

    expect(outcome).toEqual({ kind: "cancelled", from: current });
    expect(await readdir(picked)).toEqual(["notes.txt"]);
  });

  it("keeps a file the person saved under a name the copy also needs, and fails the move", async () => {
    const { home, current } = await fixture();
    const picked = join(home, "Empty");
    await mkdir(picked, { mode: 0o700 });
    await writeStoredDataLocation(home, { dataDirectory: current, moveTo: picked });

    const outcome = await moveIn(home, {
      onProgress: ({ copiedBytes }) => {
        // Before the first file is copied.
        if (copiedBytes === 0) writeFileSync(join(picked, "octant.sqlite3"), "mine");
      },
    });

    expect(outcome).toMatchObject({ kind: "failed", from: current, to: picked });
    expect(outcome).not.toHaveProperty("keptCopy");
    expect(await readdir(picked)).toEqual(["octant.sqlite3"]);
    expect(await readFile(join(picked, "octant.sqlite3"), "utf8")).toBe("mine");
    expect(readStoredDataLocation(home)).toEqual({
      status: "stored",
      location: { dataDirectory: current },
    });
  });

  it("refuses to move a folder that a command-line service starts Octant on", async () => {
    const { home, current, disk } = await fixture();
    const { control, requestRelaunch } = controlFor(home, current, undefined, async () => current);

    expect(await control.choose(disk)).toEqual({ kind: "refused", reason: "named-by-service" });
    await writeStoredDataLocation(home, {
      dataDirectory: current,
      moveTo: join(disk, "Octant Data"),
    });
    expect(await control.move()).toEqual({ kind: "refused", reason: "named-by-service" });
    expect(requestRelaunch).not.toHaveBeenCalled();
  });

  it("refuses while a host still owns the old folder, copying nothing", async () => {
    const { home, current, disk } = await fixture();
    const destination = join(disk, "Octant Data");
    await writeStoredDataLocation(home, { dataDirectory: current, moveTo: destination });

    const outcome = await moveIn(home, { ownerAlive: async () => true });

    expect(outcome).toEqual({
      kind: "refused",
      from: current,
      to: destination,
      reason: "host-running",
    });
    await expect(lstat(destination)).rejects.toMatchObject({ code: "ENOENT" });
    expect(readStoredDataLocation(home)).toEqual({
      status: "stored",
      location: { dataDirectory: current },
    });
  });

  it("empties an earlier move's leftover before copying again, and only because it carries the marker", async () => {
    const { home, current, disk } = await fixture();
    const destination = join(disk, "Octant Data");
    await mkdir(destination, { mode: 0o700 });
    await writeFile(join(destination, DATA_FOLDER_MOVE_MARKER), "{}\n");
    await writeFile(join(destination, "octant.sqlite3"), "half");
    await writeStoredDataLocation(home, { dataDirectory: current, moveTo: destination });

    expect(await moveIn(home)).toMatchObject({ kind: "moved" });
    expect(await readFile(join(destination, "octant.sqlite3"), "utf8")).toBe(
      "journal".repeat(1_000),
    );
    expect((await readdir(destination)).sort()).toEqual([
      "latest",
      "octant.sqlite3",
      "providers",
      "run",
    ]);
  });

  it("moves only the recorded previous folder to the Trash, then forgets it", async () => {
    const { home, current, disk } = await fixture();
    const destination = join(disk, "Octant Data");
    await writeStoredDataLocation(home, { dataDirectory: current, moveTo: destination });
    await moveIn(home);
    const { control, trashItem } = controlFor(home, destination);

    expect(await control.state()).toMatchObject({
      status: "available",
      current: destination,
      usual: false,
      previous: current,
    });
    expect(await control.trashPrevious()).toMatchObject({ removal: "trashed" });
    expect(trashItem).toHaveBeenCalledExactlyOnceWith(current);
    expect(readStoredDataLocation(home)).toEqual({
      status: "stored",
      location: { dataDirectory: destination },
    });
  });

  it("says the folder is named by OCTANT_DATA_DIR and moves nothing", async () => {
    const { home, current, disk } = await fixture();
    const control = createDataFolderControl({
      home,
      platform,
      env: { OCTANT_DATA_DIR: current },
      uid,
      current,
      trashItem: async () => undefined,
      serviceDataFolder: async () => undefined,
      requestRelaunch: () => undefined,
    });

    expect(await control.state()).toEqual({ status: "named-by-environment", current });
    expect(await control.choose(disk)).toEqual({ kind: "refused", reason: "unavailable" });
  });
});
