import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  browserDownloadHoldRoot,
  isInsideBrowserDownloadHold,
  prepareBrowserDownloadHoldRoot,
} from "./browserDownloadHold";

const cleanup: string[] = [];
afterEach(async () => {
  for (const path of cleanup.splice(0)) await rm(path, { recursive: true, force: true });
});
async function temporaryFolder(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "hold-test-"));
  cleanup.push(folder);
  return folder;
}

describe("Browser download hold", () => {
  it("empties the hold folder when a host starts, and only its own", async () => {
    const tmp = await temporaryFolder();
    const headless = await prepareBrowserDownloadHoldRoot("headless", "/hosts/mine", tmp);
    const desktop = await prepareBrowserDownloadHoldRoot("desktop", "/hosts/mine", tmp);
    await writeFile(join(headless, "old"), "x");
    await writeFile(join(desktop, "kept"), "x");
    await prepareBrowserDownloadHoldRoot("headless", "/hosts/mine", tmp);
    expect(await isInsideBrowserDownloadHold(join(headless, "old"), "/hosts/mine", tmp)).toBe(
      false,
    );
    expect(await isInsideBrowserDownloadHold(join(desktop, "kept"), "/hosts/mine", tmp)).toBe(true);
  });

  it("recognises only paths inside a hold folder, not links out of one", async () => {
    const tmp = await temporaryFolder();
    const root = await prepareBrowserDownloadHoldRoot("headless", "/hosts/mine", tmp);
    const outside = join(tmp, "secret");
    await writeFile(outside, "x");
    await mkdir(join(root, "a"));
    await symlink(outside, join(root, "a", "link"));
    await writeFile(join(root, "a", "file"), "x");
    expect(await isInsideBrowserDownloadHold(join(root, "a", "file"), "/hosts/mine", tmp)).toBe(
      true,
    );
    expect(await isInsideBrowserDownloadHold(join(root, "a", "link"), "/hosts/mine", tmp)).toBe(
      false,
    );
    expect(await isInsideBrowserDownloadHold(outside, "/hosts/mine", tmp)).toBe(false);
    expect(await isInsideBrowserDownloadHold(join(root, "missing"), "/hosts/mine", tmp)).toBe(
      false,
    );
    expect(browserDownloadHoldRoot("desktop", "/hosts/mine", tmp)).toContain(
      "octant-browser-downloads-",
    );
  });

  it("keeps another host's held downloads when a host prepares its own", async () => {
    const tmp = await temporaryFolder();
    const first = await prepareBrowserDownloadHoldRoot("headless", "/hosts/first", tmp);
    await writeFile(join(first, "held"), "x");
    const second = await prepareBrowserDownloadHoldRoot("headless", "/hosts/second", tmp);
    expect(second).not.toBe(first);
    expect(await isInsideBrowserDownloadHold(join(first, "held"), "/hosts/first", tmp)).toBe(true);
  });

  it("deletes a file an earlier release held in the folders every host shared", async () => {
    const tmp = await temporaryFolder();
    const shared = dirname(dirname(browserDownloadHoldRoot("headless", "/hosts/mine", tmp)));
    await mkdir(join(shared, "headless"), { recursive: true, mode: 0o700 });
    await mkdir(join(shared, "desktop"), { recursive: true, mode: 0o700 });
    await writeFile(join(shared, "headless", "held before the update"), "x");
    await writeFile(join(shared, "desktop", "held before the update"), "x");
    await prepareBrowserDownloadHoldRoot("headless", "/hosts/mine", tmp);
    await expect(readFile(join(shared, "headless", "held before the update"))).rejects.toThrow();
    await expect(readFile(join(shared, "desktop", "held before the update"))).rejects.toThrow();
  });

  it("refuses a file held by another host", async () => {
    const tmp = await temporaryFolder();
    const other = await prepareBrowserDownloadHoldRoot("headless", "/hosts/other", tmp);
    await prepareBrowserDownloadHoldRoot("headless", "/hosts/mine", tmp);
    await writeFile(join(other, "held"), "x");
    expect(await isInsideBrowserDownloadHold(join(other, "held"), "/hosts/mine", tmp)).toBe(false);
  });

  it("replaces a link planted where the folder should be", async () => {
    const tmp = await temporaryFolder();
    const target = await temporaryFolder();
    const hostFolder = dirname(browserDownloadHoldRoot("headless", "/hosts/mine", tmp));
    await symlink(target, dirname(hostFolder));
    const root = await prepareBrowserDownloadHoldRoot("headless", "/hosts/mine", tmp);
    await writeFile(join(root, "f"), "x");
    expect(await isInsideBrowserDownloadHold(join(root, "f"), "/hosts/mine", tmp)).toBe(true);
  });

  it("replaces a link planted where this host's folder should be", async () => {
    const tmp = await temporaryFolder();
    const target = await temporaryFolder();
    await mkdir(join(target, "headless"));
    await writeFile(join(target, "headless", "unrelated"), "x");
    const hostFolder = dirname(browserDownloadHoldRoot("headless", "/hosts/mine", tmp));
    await mkdir(dirname(hostFolder), { mode: 0o700 });
    await symlink(target, hostFolder);
    await prepareBrowserDownloadHoldRoot("headless", "/hosts/mine", tmp);
    expect(await readFile(join(target, "headless", "unrelated"), "utf8")).toBe("x");
  });
});
