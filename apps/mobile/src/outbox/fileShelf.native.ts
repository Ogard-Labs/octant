import { Directory, File, FileMode, Paths } from "expo-file-system";
import type { FileReader, FileShelf, FileWriter } from "./sealedFiles";

/** In the app's documents: the system may clear the cache, and these are the only copy. */
const folder = () => new Directory(Paths.document, "waiting-files");

const COPY = "waiting-";
// The copies this run of the app opened, which a page may still hold.
const opened = new Set<string>();

function reader(file: File): FileReader | undefined {
  if (!file.exists) return undefined;
  const handle = file.open(FileMode.ReadOnly);
  return {
    size: file.size,
    read: (length) => handle.readBytes(length),
    close: () => handle.close(),
  };
}

function writer(file: File): FileWriter {
  file.create({ overwrite: true, intermediates: true });
  const handle = file.open(FileMode.WriteOnly);
  return { write: (bytes) => handle.writeBytes(bytes), close: () => handle.close() };
}

export const fileShelf: FileShelf = {
  source: (uri) => reader(new File(uri)),
  open: (name) => reader(new File(folder(), name)),
  create: (name) => writer(new File(folder(), name)),
  remove: (name) => {
    const file = new File(folder(), name);
    if (file.exists) file.delete();
  },
  names: () => {
    const at = folder();
    return at.exists ? at.list().map((entry) => entry.name) : [];
  },
  room: () => Paths.availableDiskSpace,
  copyOut: (displayName) => {
    const extension = /\.[A-Za-z0-9]{1,8}$/.exec(displayName)?.[0] ?? "";
    const file = new File(Paths.cache, `${COPY}${globalThis.crypto.randomUUID()}${extension}`);
    opened.add(file.name);
    return { uri: file.uri, file: writer(file) };
  },
  discardCopy: (uri) => {
    if (!uri.startsWith(Paths.cache.uri)) return;
    const file = new File(uri);
    if (file.exists) file.delete();
  },
  discardOldCopies: () => {
    for (const entry of Paths.cache.list())
      if (entry instanceof File && entry.name.startsWith(COPY) && !opened.has(entry.name))
        entry.delete();
  },
};
