import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { publishConfinedFile, removeConfinedEntry, statConfinedPath } from "../confinedPathOpen";
import { readConfinedWorkFile } from "../folder/workConfinedRead";
import { liveWorkFilesystem, type WorkFileIdentity } from "../folder/workFilesystemPort";

// Bound the private copy independently of the reviewed patch. Even a one-line
// change can belong to a checkout with an arbitrarily large index.
const maximumIndexBytes = 64 * 1024 * 1024;

async function readIndex(path: string) {
  const stat = await statConfinedPath(path);
  if (!stat.isFile() || stat.nlink !== 1n || stat.size === 0n) return undefined;
  const revision = { device: String(stat.dev), inode: String(stat.ino), changedAt: stat.ctimeNs };
  const bytes = await readConfinedWorkFile({
    filesystem: liveWorkFilesystem,
    canonicalPath: path,
    expected: revision,
    unchangedSince: revision.changedAt,
    maximumBytes: maximumIndexBytes,
  });
  if (bytes === undefined) return undefined;
  return { revision, bytes, mode: Number(stat.mode & 0o777n) };
}

function sameFile(left: WorkFileIdentity, right: WorkFileIdentity) {
  return left.device === right.device && left.inode === right.inode;
}

// Git needs to create and rename a lock beside its index. A private copy
// keeps those operations out of the checkout on both Seatbelt and Linux,
// where a writable bind of the entire Git directory would also expose refs.
export async function replaceThreadRepositoryIndex(input: {
  readonly root: string;
  readonly temporaryDirectory: string;
  readonly current: () => boolean;
  readonly apply: (index: string) => Promise<boolean>;
  readonly reviewed: () => Promise<boolean>;
}): Promise<boolean> {
  const directory = join(input.root, ".git");
  const index = join(directory, "index");
  const lockPath = join(directory, "index.lock");
  const scratch = join(input.temporaryDirectory, "index");
  const before = await readIndex(index);
  if (before === undefined || !input.current()) return false;
  await writeFile(scratch, before.bytes, { flag: "wx", mode: 0o600 });
  const parent = await liveWorkFilesystem.openDirectory(directory);
  try {
    const root = await parent.stat();
    if (!input.current()) return false;
    const lock = await parent.openWriteFile("index.lock", {
      exclusiveCreate: true,
      createMode: before.mode,
    });
    let owned: WorkFileIdentity | undefined;
    let published = false;
    try {
      owned = await lock.stat();
      if (!(await input.apply(scratch))) return false;
      const result = await readIndex(scratch);
      const held = await liveWorkFilesystem.stat(lockPath);
      if (result === undefined || !sameFile(held, owned) || !input.current()) return false;
      await lock.write(result.bytes);
      const staged = await readIndex(lockPath);
      if (
        staged === undefined ||
        !sameFile(staged.revision, owned) ||
        Buffer.compare(result.bytes, staged.bytes) !== 0 ||
        !(await input.reviewed()) ||
        !input.current()
      ) {
        return false;
      }
      await publishConfinedFile({
        directory,
        root,
        from: "index.lock",
        to: "index",
        staged: staged.revision,
        expected: before.revision,
        current: input.current,
      });
      published = true;
      return true;
    } finally {
      await lock.close().catch(() => undefined);
      if (!published && owned !== undefined) {
        const held = await liveWorkFilesystem.stat(lockPath).catch(() => undefined);
        if (held !== undefined && sameFile(held, owned)) {
          await removeConfinedEntry(directory, "index.lock");
        }
      }
    }
  } finally {
    await parent.close().catch(() => undefined);
  }
}
