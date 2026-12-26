import type { FileReader, FileShelf, FileWriter } from "./sealedFiles";

const files = new Map<string, ReadonlyArray<Uint8Array>>();

function reader(pieces: ReadonlyArray<Uint8Array>): FileReader {
  const whole = joined(pieces);
  let at = 0;
  return {
    size: whole.byteLength,
    read: async (length) => {
      const piece = whole.subarray(at, at + length);
      at += piece.byteLength;
      return piece;
    },
    close: () => undefined,
  };
}

function joined(pieces: ReadonlyArray<Uint8Array>): Uint8Array {
  const whole = new Uint8Array(pieces.reduce((sum, piece) => sum + piece.byteLength, 0));
  let at = 0;
  for (const piece of pieces) {
    whole.set(piece, at);
    at += piece.byteLength;
  }
  return whole;
}

function writer(name: string): FileWriter {
  files.set(name, []);
  return {
    write: async (bytes) => {
      files.set(name, [...(files.get(name) ?? []), bytes.slice()]);
    },
    close: () => undefined,
  };
}

const at = (name: string) => {
  const pieces = files.get(name);
  return pieces === undefined ? undefined : reader(pieces);
};

/** A browser stand-in keeps the files while it is open, and no longer. */
export const fileShelf: FileShelf = {
  source: at,
  open: at,
  create: writer,
  remove: (name) => {
    files.delete(name);
  },
  names: () => [...files.keys()].filter((name) => !name.startsWith("copy:")),
  room: () => undefined,
  copyOut: () => {
    const uri = `copy:${globalThis.crypto.randomUUID()}`;
    return { uri, file: writer(uri) };
  },
  discardCopy: (uri) => {
    files.delete(uri);
  },
};
