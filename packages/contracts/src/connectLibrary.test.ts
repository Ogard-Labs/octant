import { describe, expect, it } from "vitest";
import {
  CONNECT_LIBRARY_MAX_GONE,
  CONNECT_LIBRARY_MAX_KEY_FILE_BYTES,
  CONNECT_LIBRARY_MOST,
  decodeConnectLibraryKeyFile,
  decodeConnectLibraryLockedText,
  decodeConnectLibraryStoredKeyFile,
  encodeConnectLibraryKeyFile,
  encodeConnectLibraryLockedText,
  type ConnectLibraryKeyFile,
  type ConnectLibraryLockedText,
} from "./connectLibrary";

const digest = (letter: string) => letter.repeat(64);
const row = "99999999-9999-8999-8999-999999999999";
const signingKey = "MCowBQYDK2VwAyEAsI3Vx6E5C70zWN51mv4VIXZxVQC4M1DBS7XoBYp5/R4=";
/** A P-256 SubjectPublicKeyInfo is 91 bytes. */
const publicKey = "A".repeat(122);
const signature = "A".repeat(86);

const keyFile = {
  format: "octant.library-key-file/1",
  row,
  number: 2,
  previous: digest("a"),
  previousKeys: { number: 1, digest: digest("a") },
  list: { id: digest("b"), entries: 3, last: digest("c") },
  statement: {
    entry: digest("b"),
    number: 1,
    writingKey: signingKey,
    receivingKey: publicKey,
    signature,
  },
  lockKey: digest("d"),
  ring: "r".repeat(80),
  receivers: [{ entry: digest("c"), statement: 1, sealedBy: publicKey, sealed: "s".repeat(80) }],
  knows: [digest("b"), digest("c")],
  stopped: [
    {
      row,
      number: 0,
      digest: digest("0"),
      keys: { number: 0, digest: digest("0") },
      kind: "reading",
    },
  ],
  tookOff: [{ entry: digest("e"), ended: true }],
  codes: [
    {
      signs: signingKey,
      receives: publicKey,
      made: { row, number: 2 },
      sealedBy: publicKey,
      sealed: "s".repeat(80),
    },
  ],
  codesGone: [{ signs: signingKey, why: "replaced" }],
} as unknown as ConnectLibraryKeyFile;

const note = {
  format: "octant.library-file/1",
  row,
  number: 3,
  previous: digest("a"),
  list: { id: digest("b"), entries: 3, last: digest("c") },
  seen: [{ row, number: 1, digest: digest("f") }],
  gone: {
    artifact: {
      projectName: "Launch",
      hostId: "host-north",
      canvasId: "11111111-1111-4111-8111-111111111111",
    },
    files: [{ row, number: 1, digest: digest("f"), previous: digest("0") }],
  },
} as unknown as ConnectLibraryLockedText;

describe("a key file", () => {
  it("has one text, whatever order its keys were in", () => {
    const text = encodeConnectLibraryKeyFile(keyFile);
    const reversed = Object.fromEntries(Object.entries(keyFile).reverse());
    expect(encodeConnectLibraryKeyFile(reversed as ConnectLibraryKeyFile)).toBe(text);
    expect(encodeConnectLibraryKeyFile(decodeConnectLibraryKeyFile(text))).toBe(text);
    expect(text.endsWith("}\n")).toBe(true);
  });

  it("is refused in any other form", () => {
    const text = encodeConnectLibraryKeyFile(keyFile);
    const { format, ...rest } = JSON.parse(text) as Record<string, unknown>;
    for (const other of [
      text.trimEnd(),
      JSON.stringify(JSON.parse(text)),
      `${JSON.stringify({ ...rest, format }, null, 2)}\n`,
      `${JSON.stringify({ format, ...rest, more: 1 }, null, 2)}\n`,
      text.replace('"number": 2,', '"number": 2.0,'),
      text.replace('"number": 2,', '"number": 0,'),
      text.replace('"number": 2,', '"number": 1,\n  "number": 2,'),
      text.replace('"why": "replaced"', '"why": "lost"'),
      text.replace('"codes":', '"leaving": false,\n  "codes":'),
      text.replace(digest("d"), digest("D")),
    ]) {
      expect(other).not.toBe(text);
      expect(() => decodeConnectLibraryKeyFile(other)).toThrow();
    }
  });

  it("has room for the most of everything that it may say", () => {
    const most = <T>(length: number, one: T | undefined): ReadonlyArray<T> =>
      Array.from({ length }, () => one as T);
    const far = Number.MAX_SAFE_INTEGER;
    const [stop] = keyFile.stopped;
    const { codes, codesGone, knows, lockKeys, rows } = CONNECT_LIBRARY_MOST;
    const largest = {
      ...keyFile,
      number: far,
      ring: "r".repeat(Math.ceil(((lockKeys * 32 + 16) * 4) / 3)),
      receivers: most(300, { ...keyFile.receivers[0], statement: far }),
      knows: most(knows, digest("b")),
      stopped: most(rows, { ...stop, number: far, keys: { ...stop?.keys, number: far } }),
      tookOff: most(300, { entry: digest("e"), ended: false }),
      codes: most(codes, { ...keyFile.codes[0], made: { row, number: far } }),
      codesGone: most(codesGone, { signs: signingKey, why: "taken-off" }),
    } as unknown as ConnectLibraryKeyFile;
    const text = encodeConnectLibraryKeyFile(largest);
    expect(text.length).toBeLessThan(CONNECT_LIBRARY_MAX_KEY_FILE_BYTES);
    for (const more of [
      { knows: [...largest.knows, digest("c")] },
      { stopped: [...largest.stopped, stop] },
      { codes: [...largest.codes, keyFile.codes[0]] },
      { codesGone: [...largest.codesGone, keyFile.codesGone[0]] },
      { ring: `${largest.ring}rrrr` },
    ]) {
      expect(() => encodeConnectLibraryKeyFile({ ...largest, ...more } as never)).toThrow();
    }
  });

  it("is kept beside its signature, and the recovery code's where that was at hand", () => {
    const file = "A".repeat(86) + "==";
    const stored = { text: encodeConnectLibraryKeyFile(keyFile), signature: file };
    expect(decodeConnectLibraryStoredKeyFile(stored)).toEqual(stored);
    const withCode = { ...stored, code: { signs: signingKey, signature: file } };
    expect(decodeConnectLibraryStoredKeyFile(withCode)).toEqual(withCode);
    expect(() =>
      decodeConnectLibraryStoredKeyFile({ ...stored, code: { signs: signingKey } }),
    ).toThrow();
    expect(() =>
      decodeConnectLibraryStoredKeyFile({ ...stored, signature: file.slice(1) }),
    ).toThrow();
  });
});

describe("what a locked file says", () => {
  it("has one text for a note, and names no more than 10,000 files", () => {
    const text = encodeConnectLibraryLockedText(note);
    expect(encodeConnectLibraryLockedText(decodeConnectLibraryLockedText(text))).toBe(text);
    const [file] = JSON.parse(text).gone.files as unknown[];
    const many = (length: number) => ({
      ...note,
      gone: { ...("gone" in note ? note.gone : {}), files: Array.from({ length }, () => file) },
    });
    expect(() =>
      encodeConnectLibraryLockedText(many(CONNECT_LIBRARY_MAX_GONE) as never),
    ).not.toThrow();
    expect(() =>
      encodeConnectLibraryLockedText(many(CONNECT_LIBRARY_MAX_GONE + 1) as never),
    ).toThrow();
    expect(() => encodeConnectLibraryLockedText(many(0) as never)).toThrow();
  });

  it("is a change or a note, and never both or a membership record", () => {
    const text = encodeConnectLibraryLockedText(note);
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const { gone: _, ...head } = parsed;
    const written = (value: object) => `${JSON.stringify(value, null, 2)}\n`;
    const member = { kind: "member-joined" };
    for (const other of [head, { ...parsed, entry: member }, { ...head, entry: member }]) {
      expect(() => decodeConnectLibraryLockedText(written(other))).toThrow();
    }
  });
});
