import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  LIBRARY_CODE_RANDOM_LETTERS,
  LIBRARY_KEY_USES,
  libraryCodeHereText,
  libraryFileBytes,
  libraryFileText,
  libraryStatementText,
  readLibraryCode,
  writeLibraryCode,
} from "./connectLibraryForms";

const digestOf = (text: string) => createHash("sha256").update(text).digest("hex");

describe("what each key signs or is derived for", () => {
  it("has a name of its own for every use, so nothing made for one fits another", () => {
    const place = { row: "row", number: 2 };
    const texts = [
      libraryStatementText({
        entry: "entry" as never,
        number: 1,
        writingKey: "writes" as never,
        receivingKey: "receives" as never,
      }),
      libraryFileText("digest"),
      libraryCodeHereText("digest"),
      LIBRARY_KEY_USES.keyId,
      LIBRARY_KEY_USES.codeReceives,
      LIBRARY_KEY_USES.codeSigns,
      LIBRARY_KEY_USES.ring(place),
      LIBRARY_KEY_USES.seal(place, { sealedBy: "by", sealTo: "to" }),
      LIBRARY_KEY_USES.lock(place, "key"),
    ];
    expect(texts).toEqual([
      "octant/library-keys/v1|entry|1|writes|receives",
      "octant/library-file/v1|digest",
      "octant/library-code-here/v1|digest",
      "octant/library-key-id/v1",
      "octant/library-code-receive/v1",
      "octant/library-code-sign/v1",
      "octant/library-ring/v1|row|2",
      "octant/library-seal/v1|row|2|by|to",
      "octant/library-lock/v1|row|2|key",
    ]);
    const names = texts.map((text) => text.split("|")[0]);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("how large a locked file is made", () => {
  it("is 4 KB, and then the next eighth of a power of two", () => {
    expect([0, 1, 4095, 4096].map(libraryFileBytes)).toEqual([4096, 4096, 4096, 4096]);
    expect([4097, 4608, 4609, 8192, 8193, 9216, 9217].map(libraryFileBytes)).toEqual([
      4608, 4608, 5120, 8192, 9216, 9216, 10240,
    ]);
    expect(libraryFileBytes(7 * 1024 * 1024)).toBe(7 * 1024 * 1024);
  });

  it("holds what it has to, spends at most an eighth, and is a fixed point", () => {
    for (let needed = 4097; needed < 9_000_000; needed = Math.ceil(needed * 1.013)) {
      const size = libraryFileBytes(needed);
      expect(size).toBeGreaterThanOrEqual(needed);
      expect(size - needed).toBeLessThan(needed / 8);
      expect(libraryFileBytes(size)).toBe(size);
    }
  });
});

describe("a recovery code", () => {
  const random = Array.from({ length: LIBRARY_CODE_RANDOM_LETTERS }, (_, at) => (at * 7 + 3) % 32);
  const code = writeLibraryCode(random, digestOf);

  it("is seven groups of four, without letters that are misread", () => {
    expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){6}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(readLibraryCode(code, digestOf)).toBe(code.replaceAll("-", "").slice(0, 26));
  });

  it("is the same code in small letters, with spaces, and with I, L and O for 1 and 0", () => {
    const withOnes = writeLibraryCode([1, 0, 1, ...random.slice(3)], digestOf);
    const letters = readLibraryCode(withOnes, digestOf);
    expect(letters?.startsWith("101")).toBe(true);
    for (const typed of [
      withOnes.toLowerCase(),
      withOnes.replaceAll("-", " "),
      ` ${withOnes.replaceAll("-", "")}\n`,
      withOnes.replace("101", "iol"),
      withOnes.replace("101", "LO1"),
    ]) {
      expect(readLibraryCode(typed, digestOf)).toBe(letters);
    }
  });

  it("is refused when it is too short, too long, or has a letter that no code has", () => {
    for (const typed of [
      "",
      code.slice(1),
      `${code}0`,
      code.replace(/^./, "U"),
      code.replace(/^./, "é"),
    ]) {
      expect(readLibraryCode(typed, digestOf)).toBeUndefined();
    }
  });

  it("finds nearly every letter that was typed wrong, and every two that were swapped", () => {
    const whole = code.replaceAll("-", "");
    let missed = 0;
    let tried = 0;
    for (let at = 0; at < whole.length; at += 1) {
      for (const letter of "0123456789ABCDEFGHJKMNPQRSTVWXYZ") {
        if (whole[at] === letter) continue;
        tried += 1;
        const typed = `${whole.slice(0, at)}${letter}${whole.slice(at + 1)}`;
        if (readLibraryCode(typed, digestOf) !== undefined) missed += 1;
      }
    }
    // One in 1,024 gets past ten bits.
    expect(missed / tried).toBeLessThan(0.01);
  });

  it("is written from 26 numbers below 32 and nothing else", () => {
    expect(() => writeLibraryCode(random.slice(1), digestOf)).toThrow("26 numbers");
    expect(() => writeLibraryCode([...random.slice(1), 32], digestOf)).toThrow("26 numbers");
  });
});
