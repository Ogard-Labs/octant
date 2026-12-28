import { describe, expect, it } from "vitest";
import {
  decodeConnectLibraryAnswer,
  decodeConnectLibraryParts,
  encodeConnectLibraryPartHead,
  type ConnectLibraryPart,
} from "./connectLibraryStore";

const written = (...parts: ReadonlyArray<ConnectLibraryPart>): Uint8Array => {
  const all = parts.flatMap((part) => {
    const bytes = "bytes" in part ? part.bytes : new Uint8Array();
    return [encodeConnectLibraryPartHead(part.kind, part.number, bytes.byteLength), bytes];
  });
  return new Uint8Array(all.flatMap((each) => [...each]));
};

const keys = { kind: "keys", number: 1, bytes: new Uint8Array([1, 2, 3]) } as const;
const locked = { kind: "locked", number: 4, bytes: new Uint8Array(300) } as const;
const dropped = { kind: "dropped", number: 7 } as const;
const end = { kind: "end", number: 7 } as const;

describe("the files of a row, as they come", () => {
  it("are read as they were written, also with places left out", () => {
    const parts = [keys, locked, dropped, end];
    expect(decodeConnectLibraryParts(written(...parts))).toEqual(parts);
    expect(decodeConnectLibraryParts(written({ kind: "more", number: 0 }))).toEqual([
      { kind: "more", number: 0 },
    ]);
  });

  it("are refused when they were cut off anywhere, or something follows the end", () => {
    const whole = written(keys, locked, dropped, end);
    for (let at = 0; at < whole.byteLength; at += 1) {
      expect(() => decodeConnectLibraryParts(whole.subarray(0, at))).toThrow();
    }
    expect(() => decodeConnectLibraryParts(new Uint8Array([...whole, 0]))).toThrow();
    expect(() => decodeConnectLibraryParts(written(keys, end, end))).toThrow();
  });

  it("are refused out of order, of no kind there is, or with no bytes", () => {
    expect(() => decodeConnectLibraryParts(written(locked, keys, end))).toThrow();
    expect(() => decodeConnectLibraryParts(written(keys, keys, end))).toThrow();
    expect(() => decodeConnectLibraryParts(written(locked, { kind: "end", number: 3 }))).toThrow();
    expect(() =>
      decodeConnectLibraryParts(written({ ...keys, bytes: new Uint8Array() }, end)),
    ).toThrow();
    const other = written(keys, end);
    other[0] = 9;
    expect(() => decodeConnectLibraryParts(other)).toThrow();
  });
});

it("an answer is that it is done, why it was not taken, or any other refusal", () => {
  const answers = [
    { status: "done" },
    { status: "not-taken", why: "full" },
    { status: "refused", kind: "too-many", retryAfterSeconds: 2 },
  ];
  for (const answer of answers) expect(decodeConnectLibraryAnswer(answer)).toEqual(answer);
  expect(() => decodeConnectLibraryAnswer({ status: "not-taken", why: "tired" })).toThrow();
});
