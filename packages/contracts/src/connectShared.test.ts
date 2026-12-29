import { describe, expect, it } from "vitest";
import { CANVAS_SCHEMA_VERSION } from "./canvas";
import {
  connectSharedRulesOf,
  decodeConnectSharedAnswer,
  decodeConnectSharedEntry,
  decodeConnectSharedOffer,
  encodeConnectSharedAnswer,
  encodeConnectSharedEntry,
  encodeConnectSharedOffer,
} from "./connectShared";
import {
  decodeConnectSharedVersionText,
  encodeConnectSharedVersionText,
  isLaterConnectSharedVersion,
} from "./connectSharedVersion";

const DIGEST = "ab".repeat(32);
const SHARE = "5a".repeat(16);
const NAME = "n".repeat(379);
/** An Ed25519 public key in its one written form, and a P-256 one. */
const card = {
  signs: "MCowBQYDK2VwAyEAGb9ECWmEzf6FQbrBZ9w7lshQhqowtrbLDFw4rXAxZuE=",
  receives:
    "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEaxfR8uEsQkf4vOblY6RA8ncDfYEt6zOg9KE5RdiYwpZP40Li_hp_m47n60p8D54WK84zV2sxXs7LtkBoN79R9Q",
};

const entry = (says: object) => ({
  format: "octant.share-entry/1",
  share: SHARE,
  place: 2,
  previous: DIGEST,
  at: "2026-12-29T12:00:00.000Z",
  card: DIGEST,
  says,
});
const file = { digest: DIGEST, bytes: 4_096 };

const EVERY_KIND: ReadonlyArray<Readonly<Record<string, unknown>>> = [
  { kind: "open", rules: 1, cards: [card], mark: DIGEST, key: DIGEST, name: NAME },
  { kind: "give", person: 1, may: "view", cards: [card], answer: DIGEST, name: NAME },
  { kind: "right", person: 1, may: "edit" },
  { kind: "admit", cards: [card] },
  { kind: "drop", cards: [DIGEST] },
  { kind: "end", person: 1 },
  { kind: "left" },
  { kind: "key", number: 2, key: DIGEST, ring: "r".repeat(80) },
  { kind: "version", file, brings: [{ is: DIGEST, files: [file] }], shows: [[1, 1]] },
  { kind: "close", next: SHARE },
];

describe("an entry of a share's book", () => {
  it("is written one way, whatever order its keys came in", () => {
    for (const says of EVERY_KIND) {
      const text = encodeConnectSharedEntry(entry(says) as never);
      expect(decodeConnectSharedEntry(text)).toEqual(entry(says));
      const turned = Object.fromEntries(Object.entries(entry(says)).reverse());
      expect(encodeConnectSharedEntry(turned as never)).toBe(text);
      // The same said in another way would have another digest.
      expect(() => decodeConnectSharedEntry(JSON.stringify(entry(says)))).toThrow();
      expect(() => decodeConnectSharedEntry(`${text}\n`)).toThrow();
    }
  });

  it("holds nothing that its kind does not have", () => {
    for (const says of EVERY_KIND) {
      const written = (value: object) => `${JSON.stringify(value, null, 2)}\n`;
      expect(() => decodeConnectSharedEntry(written(entry({ ...says, more: 1 })))).toThrow();
      expect(() => decodeConnectSharedEntry(written({ ...entry(says), more: 1 }))).toThrow();
      for (const key of Object.keys(says)) {
        if (["answer", "brings", "next"].includes(key)) continue;
        const { [key]: _gone, ...rest } = says;
        expect(() => decodeConnectSharedEntry(written(entry(rest))), key).toThrow();
      }
    }
  });

  it("keeps to the sizes that everybody goes by", () => {
    const refused = [
      { ...EVERY_KIND[0], rules: 2 },
      { ...EVERY_KIND[0], cards: [] },
      { ...EVERY_KIND[0], cards: Array.from({ length: 21 }, () => card) },
      { ...EVERY_KIND[0], name: `${NAME}n` },
      { ...EVERY_KIND[1], may: "own" },
      { ...EVERY_KIND[1], person: 0 },
      { ...EVERY_KIND[8], file: { ...file, bytes: 7 * 1024 * 1024 + 1 } },
      { ...EVERY_KIND[8], brings: [] },
      { ...EVERY_KIND[8], brings: [{ is: DIGEST, files: [] }] },
      { ...EVERY_KIND[8], shows: [[0, 1]] },
    ];
    for (const says of refused) {
      expect(() => encodeConnectSharedEntry(entry(says) as never), JSON.stringify(says)).toThrow();
    }
  });

  it("says by which rules its book is read, also where these are newer", () => {
    const opening = entry({ ...EVERY_KIND[0] });
    expect(connectSharedRulesOf(JSON.stringify(opening))).toBe(1);
    const newer = { ...opening, says: { kind: "open", rules: 2, something: "else" } };
    expect(connectSharedRulesOf(JSON.stringify(newer))).toBe(2);
    for (const text of ["", "null", "[]", '{"says":{"rules":"1"}}', '{"says":{"rules":0.5}}']) {
      expect(connectSharedRulesOf(text)).toBeUndefined();
    }
  });
});

describe("an offer and its answer", () => {
  const offer = {
    format: "octant.share-offer/1",
    invitation: SHARE,
    share: SHARE,
    first: DIGEST,
    may: "view",
    card,
    name: "Anna",
    until: "2027-01-05T12:00:00.000Z",
  };
  const answer = {
    format: "octant.share-answer/1",
    invitation: SHARE,
    offer: DIGEST,
    card,
    name: "Ben",
  };

  it("are each written one way, and never taken for the other", () => {
    const offered = encodeConnectSharedOffer(offer as never);
    const answered = encodeConnectSharedAnswer(answer as never);
    expect(decodeConnectSharedOffer(offered)).toEqual(offer);
    expect(decodeConnectSharedAnswer(answered)).toEqual(answer);
    expect(() => decodeConnectSharedAnswer(offered)).toThrow();
    expect(() => decodeConnectSharedOffer(answered)).toThrow();
    expect(() => encodeConnectSharedOffer({ ...offer, name: "" } as never)).toThrow();
  });
});

describe("the text of a shared version", () => {
  const version = {
    format: "octant.share-version/1",
    share: SHARE,
    own: DIGEST,
    artifact: {
      schemaVersion: CANVAS_SCHEMA_VERSION,
      title: "Plan",
      blocks: [
        { blockId: "a", schemaVersion: CANVAS_SCHEMA_VERSION, kind: "rich-text", text: "One" },
      ],
    },
    shows: [{ name: "video:x", thing: 1, sha256: DIGEST, bytes: 5, secret: "s".repeat(43) }],
  };

  it("is written one way", () => {
    const text = encodeConnectSharedVersionText(version as never);
    expect(decodeConnectSharedVersionText(text)).toEqual(version);
    expect(() => decodeConnectSharedVersionText(JSON.stringify(version))).toThrow();
  });

  it("has no place for where the artifact was made", () => {
    for (const home of ["provenance", "sourceManifest", "presentation", "agentEdits"]) {
      const artifact = { ...version.artifact, [home]: "inline" };
      expect(() => encodeConnectSharedVersionText({ ...version, artifact } as never)).toThrow();
    }
  });

  it("keeps what is of a newer format apart from what is broken", () => {
    const later = {
      ...version,
      artifact: { ...version.artifact, schemaVersion: CANVAS_SCHEMA_VERSION + 1, new: true },
    };
    const text = JSON.stringify(later);
    expect(() => decodeConnectSharedVersionText(text)).toThrow();
    expect(isLaterConnectSharedVersion(text)).toBe(true);
    expect(isLaterConnectSharedVersion(JSON.stringify(version))).toBe(false);
    expect(isLaterConnectSharedVersion("{")).toBe(false);
    // A block that came with a later format than the artifact says it is of.
    const older = { ...version, artifact: { ...version.artifact, schemaVersion: 1 } };
    const [block] = version.artifact.blocks;
    const withNewer = {
      ...older,
      artifact: { ...older.artifact, blocks: [{ ...block, kind: "math", math: "x" }] },
    };
    expect(() => encodeConnectSharedVersionText(withNewer as never)).toThrow();
  });
});
