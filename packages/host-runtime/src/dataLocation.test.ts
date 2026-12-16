import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  dataLocationFilePath,
  decodeStoredDataLocation,
  readStoredDataLocation,
  writeStoredDataLocation,
} from "./dataLocation";
import { HostRuntimePathError, octantDataDirectory, resolveHostRuntimePaths } from "./paths";

const platform: "darwin" | "linux" = process.platform === "darwin" ? "darwin" : "linux";
const uid = process.getuid?.() ?? 0;
const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function temporaryHome(): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), "octant-data-location-")));
  roots.push(root);
  return root;
}

function resolveFor(home: string, env: Readonly<Record<string, string | undefined>> = {}) {
  return resolveHostRuntimePaths(
    { env, platform, home, temporaryDirectory: "/tmp", uid },
    { createDataDirectory: false },
  );
}

function refusal(run: () => unknown): HostRuntimePathError | undefined {
  try {
    run();
    return undefined;
  } catch (error) {
    if (error instanceof HostRuntimePathError) return error;
    throw error;
  }
}

describe("the stored data folder location", () => {
  it("opens the folder chosen in Settings, laid out as a named folder", async () => {
    const home = await temporaryHome();
    const chosen = join(home, "Disk", "Octant");
    await mkdir(chosen, { recursive: true, mode: 0o700 });
    await writeStoredDataLocation(home, { dataDirectory: chosen });

    const paths = resolveFor(home);
    expect(paths.dataDirectory).toBe(chosen);
    expect(paths.configDirectory).toBe(join(chosen, "config"));
    expect(paths.stateDirectory).toBe(join(chosen, "state"));
    expect(paths.ownerReceiptPath).toBe(join(chosen, "run", "owner.json"));
    expect(octantDataDirectory(home, platform, {})).toBe(chosen);
  });

  it("gives way to OCTANT_DATA_DIR, a process's own choice", async () => {
    const home = await temporaryHome();
    const chosen = join(home, "Disk", "Octant");
    await mkdir(chosen, { recursive: true, mode: 0o700 });
    await writeStoredDataLocation(home, { dataDirectory: chosen });
    const explicit = join(home, "explicit");

    expect(resolveFor(home, { OCTANT_DATA_DIR: explicit }).dataDirectory).toBe(explicit);
  });

  it("refuses to start when the chosen folder's disk is not connected, and makes nothing in its place", async () => {
    const home = await temporaryHome();
    const chosen = join(home, "Unmounted", "Octant");
    await writeStoredDataLocation(home, { dataDirectory: chosen });

    for (const createDataDirectory of [true, false]) {
      const error = refusal(() =>
        resolveHostRuntimePaths(
          { env: {}, platform, home, temporaryDirectory: "/tmp", uid },
          { createDataDirectory },
        ),
      );
      expect(error?.code).toBe("data-folder-unavailable");
      expect(error?.path).toBe(chosen);
    }
    await expect(lstat(join(home, "Unmounted"))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("refuses a location file no Octant wrote instead of opening an empty usual folder", async () => {
    const home = await temporaryHome();
    await mkdir(join(home, ".octant"), { mode: 0o700 });
    await writeFile(dataLocationFilePath(home), '{"dataDirectory":"relative/path"}');

    expect(readStoredDataLocation(home)).toEqual({
      status: "unreadable",
      path: dataLocationFilePath(home),
    });
    expect(refusal(() => resolveFor(home))?.code).toBe("data-location-unreadable");
  });

  it("does not follow a linked location file", async () => {
    const home = await temporaryHome();
    const elsewhere = join(home, "elsewhere.json");
    await writeFile(elsewhere, JSON.stringify({ dataDirectory: join(home, "Disk") }));
    await mkdir(join(home, ".octant"), { mode: 0o700 });
    await symlink(elsewhere, dataLocationFilePath(home));

    expect(readStoredDataLocation(home).status).toBe("unreadable");
  });

  it("keeps the usual folder when nothing is stored, or only a pending move is", async () => {
    const home = await temporaryHome();
    const usual = resolveFor(home).dataDirectory;
    expect(readStoredDataLocation(home)).toEqual({ status: "absent" });

    await writeStoredDataLocation(home, { moveTo: join(home, "Disk", "Octant") });
    expect(resolveFor(home).dataDirectory).toBe(usual);
  });

  it("accepts only the known fields, each an absolute normalized path", () => {
    expect(
      decodeStoredDataLocation(
        JSON.stringify({
          dataDirectory: "/Volumes/Data/Octant",
          previousDataDirectory: "/Users/ada/Library/Application Support/Octant",
        }),
      ),
    ).toEqual({
      dataDirectory: "/Volumes/Data/Octant",
      previousDataDirectory: "/Users/ada/Library/Application Support/Octant",
    });
    for (const raw of [
      "[]",
      "not json",
      JSON.stringify({ dataDirectory: "/Volumes/Data/Octant", extra: true }),
      JSON.stringify({ dataDirectory: "/Volumes/Data/../Octant" }),
      JSON.stringify({ dataDirectory: " /Volumes/Data/Octant" }),
      JSON.stringify({ moveTo: 42 }),
    ]) {
      expect(decodeStoredDataLocation(raw)).toBeUndefined();
    }
  });

  it("writes the file privately and removes it once nothing is left in it", async () => {
    const home = await temporaryHome();
    await writeStoredDataLocation(home, { moveTo: "/Volumes/Data/Octant" });
    expect((await lstat(dataLocationFilePath(home))).mode & 0o777).toBe(0o600);
    expect(JSON.parse(await readFile(dataLocationFilePath(home), "utf8"))).toEqual({
      moveTo: "/Volumes/Data/Octant",
    });

    await writeStoredDataLocation(home, { moveTo: undefined });
    expect(readStoredDataLocation(home)).toEqual({ status: "absent" });
  });
});
