import { statSync } from "node:fs";
import { lstat, readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import {
  decodeHeadlessArtifactManifest,
  HEADLESS_ARTIFACT_MANIFEST_FILENAME,
  HEADLESS_ARTIFACT_SIGNATURE_FILENAME,
} from "@octant/host-runtime";

const PRIVATE_COPY = /^\.install-([0-9A-Za-z][0-9A-Za-z.+-]{0,63})-[0-9a-f]{12}$/;

export async function isOwnedInstallDirectory(path: string): Promise<boolean> {
  const stats = await lstat(path).catch(() => undefined);
  return (
    stats?.isDirectory() === true &&
    (process.platform === "win32" || stats.uid === process.getuid?.())
  );
}

/** Follow the selection, never a proposed removal. Unknown selections stay intact. */
export function isSelectedDirectory(installRoot: string, identity: string): boolean {
  try {
    const selected = statSync(join(installRoot, "current"), { bigint: true });
    return `${selected.dev}:${selected.ino}:${selected.birthtimeNs}` === identity;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ENOENT";
  }
}

/** A crash can leave any subset of the manifest's files, including a partial last file. */
export async function inspectPrivateCopy(staging: string, name: string) {
  const match = PRIVATE_COPY.exec(name);
  if (!match || !(await isOwnedInstallDirectory(staging))) return undefined;
  const path = join(staging, name);
  try {
    const copy = await lstat(path, { bigint: true });
    const uid = process.platform === "win32" ? undefined : process.getuid?.();
    if (!copy.isDirectory() || (uid !== undefined && copy.uid !== BigInt(uid))) return undefined;
    const manifestPath = join(path, HEADLESS_ARTIFACT_MANIFEST_FILENAME);
    const stats = await lstat(manifestPath);
    if (!stats.isFile() || stats.size > 4_194_304) return undefined;
    const manifest = decodeHeadlessArtifactManifest(await readFile(manifestPath, "utf8"));
    if (manifest.artifactVersion !== match[1]) return undefined;
    const files = new Set([
      HEADLESS_ARTIFACT_MANIFEST_FILENAME,
      HEADLESS_ARTIFACT_SIGNATURE_FILENAME,
    ]);
    const directories = new Set<string>();
    for (const component of manifest.components) {
      files.add(component.path);
      for (let i = component.path.indexOf("/"); i >= 0; i = component.path.indexOf("/", i + 1)) {
        directories.add(component.path.slice(0, i));
      }
    }
    let bytes = 0;
    const pending = [""];
    for (const prefix of pending) {
      for (const child of await readdir(join(path, prefix))) {
        const relative = prefix + child;
        const item = await lstat(join(path, relative));
        if (uid !== undefined && item.uid !== uid) return undefined;
        if (item.isDirectory() && directories.has(relative)) pending.push(relative + "/");
        else if (item.isFile() && item.nlink === 1 && files.has(relative)) bytes += item.size;
        else return undefined;
      }
    }
    // A manually recovered installation may point current at a complete copy.
    const identity = `${copy.dev}:${copy.ino}:${copy.birthtimeNs}`;
    if (isSelectedDirectory(dirname(staging), identity)) return undefined;
    if (!(await isOwnedInstallDirectory(staging))) return undefined;
    const latest = await lstat(path, { bigint: true });
    if (latest.dev !== copy.dev || latest.ino !== copy.ino || latest.ctimeNs !== copy.ctimeNs)
      return undefined;
    return { bytes, version: manifest.artifactVersion, identity: `${identity}:${copy.ctimeNs}` };
  } catch {
    // Unknown, unreadable and changing entries do not prove installer ownership.
    return undefined;
  }
}
