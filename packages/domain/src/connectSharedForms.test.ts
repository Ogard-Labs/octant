import type { ConnectPublicKey, ReplicaDevicePublicKey } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { digestOf } from "./connectSharedArtifact.test-support";
import {
  readSharedCode,
  SHARED_INVITATION_USES,
  SHARED_KEY_USES,
  sharedCardText,
  sharedEntryText,
  sharedIdOf,
  sharedMarkText,
  sharedNoteText,
  sharedMergedText,
  sharedOwnVersionText,
  sharedPlaceText,
  sharedStatementText,
  sharedTakenInText,
  sharedThingText,
  writeSharedCode,
  writeSharedNumber,
} from "./connectSharedForms";

const SHARE = "5a".repeat(16);

describe("what is signed, and what names and keys are made from", () => {
  it("has a name for each use, and every part in its place", () => {
    const key = { share: SHARE, number: 7 };
    const card = {
      signs: "S" as typeof ReplicaDevicePublicKey.Type,
      receives: "R" as typeof ConnectPublicKey.Type,
    };
    const texts = {
      card: sharedCardText(card),
      statement: sharedStatementText({ entry: "E", number: 2, knows: ["K1", "K2"] }, "C"),
      entry: sharedEntryText("D"),
      key: SHARED_KEY_USES.key(key),
      seal: SHARED_KEY_USES.seal(key, { sealedBy: "B", card: "C" }),
      ring: SHARED_KEY_USES.ring(key),
      words: SHARED_KEY_USES.words(key),
      text: SHARED_KEY_USES.text(key),
      piece: SHARED_KEY_USES.piece(SHARE, 3),
      thing: sharedThingText(SHARE, { sha256: "H", bytes: 9, secret: "X" }),
      mark: sharedMarkText(SHARE, "A"),
      own: sharedOwnVersionText(SHARE, "V"),
      takenIn: sharedTakenInText(SHARE, "D"),
      merged: sharedMergedText(SHARE, { base: "V0", first: "V1", second: "V2" }),
      place: sharedPlaceText({ share: SHARE, canvasId: "A" }, "source", "N"),
      invitationName: SHARED_INVITATION_USES.name("https://c.example"),
      invitationKey: SHARED_INVITATION_USES.key("https://c.example"),
      invitationSeal: SHARED_INVITATION_USES.seal("I", { sealedBy: "B", card: "C" }),
      offer: sharedNoteText("offer", "I", "D"),
      answer: sharedNoteText("answer", "I", "D"),
    };
    expect(texts).toEqual({
      card: "octant/share-card/v1|S|R",
      statement: "octant/share-card-of/v1|E|2|C|K1|K2",
      entry: "octant/share-entry/v1|D",
      key: `octant/share-key/v1|${SHARE}|7`,
      seal: `octant/share-seal/v1|${SHARE}|7|B|C`,
      ring: `octant/share-ring/v1|${SHARE}|7`,
      words: `octant/share-words/v1|${SHARE}|7`,
      text: `octant/share-text/v1|${SHARE}|7`,
      piece: `octant/share-piece/v1|${SHARE}|3`,
      thing: `octant/share-thing/v1|${SHARE}|H|9|X`,
      mark: `octant/share-artifact/v1|${SHARE}|A`,
      own: `octant/share-own-version/v1|${SHARE}|V`,
      takenIn: `octant/share-taken-in/v1|${SHARE}|D`,
      merged: `octant/share-merged/v1|${SHARE}|V0|V1|V2`,
      place: `octant/share-place/v1|${SHARE}|A|source|N`,
      invitationName: "octant/share-invitation-name/v1|https://c.example",
      invitationKey: "octant/share-invitation-key/v1|https://c.example",
      invitationSeal: "octant/share-invitation-seal/v1|I|B|C",
      offer: "octant/share-offer/v1|I|D",
      answer: "octant/share-answer/v1|I|D",
    });
    const names = Object.values(texts).map((text) => text.split("|")[0]);
    expect(new Set(names).size).toBe(names.length);
  });

  it("writes the first half of a digest as an id", () => {
    expect(sharedIdOf("0123456789abcdef".repeat(4))).toBe("01234567-89ab-cdef-0123-456789abcdef");
    expect(() => sharedIdOf("short")).toThrow();
  });
});

describe("a card's number", () => {
  it("is twenty digits in fives of four", () => {
    expect(writeSharedNumber(new Uint8Array(16))).toBe("0000 0000 0000 0000 0000");
    expect(
      writeSharedNumber(Uint8Array.from({ length: 16 }, (_, at) => (at === 15 ? 42 : 0))),
    ).toBe("0000 0000 0000 0000 0042");
    // 2 to the 128th, less 1, is 340282366920938463463374607431768211455.
    expect(writeSharedNumber(new Uint8Array(16).fill(255))).toBe("6337 4607 4317 6821 1455");
    expect(() => writeSharedNumber(new Uint8Array(15))).toThrow();
  });
});

describe("the code in an invitation", () => {
  const code = {
    address: "https://connect.example.org",
    random: "AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE",
  };
  const written = writeSharedCode(code, digestOf);

  it("holds the address and the random part, and is no link", () => {
    expect(written).toMatch(/^\[octant-share [A-Za-z0-9_-]+\]$/u);
    expect(written).not.toMatch(/https?:|www\.|\w\.\w/u);
    expect(readSharedCode(written, digestOf)).toEqual(code);
    for (const address of [
      "http://127.0.0.1:8790",
      "https://a.b",
      "https://blåbær.example:44300",
    ]) {
      const other = { ...code, address };
      expect(readSharedCode(writeSharedCode(other, digestOf), digestOf)).toEqual(other);
    }
  });

  it("is found in the whole message, broken over lines and quoted", () => {
    const message = `Anna wants to share something with you.\n\n1. Copy this message.\n\n${written}\n\nBest, Anna [at work]`;
    expect(readSharedCode(message, digestOf)).toEqual(code);
    const quoted = message
      .replace(/(.{30})/gu, "$1\r\n")
      .split("\n")
      .map((line) => `> ${line}`)
      .join("\n");
    expect(readSharedCode(quoted, digestOf)).toEqual(code);
    expect(readSharedCode(written.slice(1, -1), digestOf)).toEqual(code);
    expect(readSharedCode(written.slice("[octant-share ".length, -1), digestOf)).toEqual(code);
  });

  it("is refused when any letter of it was copied wrong or left out", () => {
    const start = written.indexOf(" ") + 1;
    for (let at = start; at < written.length - 1; at += 1) {
      const other = written[at] === "A" ? "B" : "A";
      const wrong = `${written.slice(0, at)}${other}${written.slice(at + 1)}`;
      expect(readSharedCode(wrong, digestOf), `letter ${String(at)}`).toBeUndefined();
      const short = `${written.slice(0, at)}${written.slice(at + 1)}`;
      expect(readSharedCode(short, digestOf), `without ${String(at)}`).toBeUndefined();
    }
  });

  it("is nothing in any other text", () => {
    for (const text of [
      "",
      "[octant-share ]",
      "[octant-share]",
      "Hello [you]",
      "https://a.b/c",
      "æøå",
    ]) {
      expect(readSharedCode(text, digestOf)).toBeUndefined();
    }
  });
});
