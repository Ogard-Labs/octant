/**
 * Holds the conformance vectors of the artifact format reference to the code
 * that writes and reads a replica store.
 *
 * The first group checks the vectors with nothing but JSON and SHA-256 and
 * Ed25519 from the runtime, the way a reader in another codebase would. The
 * second runs every file through the contracts, and the third through the
 * host's own reader, import, comments, and saved answers, as a computer that
 * joins the sample replica. The third runs twice: on the runtime the tests
 * run on, and with a stand-in for the Ed25519 of the runtime the server runs
 * on, which takes signatures the first refuses.
 */

import { createHash, createPrivateKey, createPublicKey, verify, type KeyObject } from "node:crypto";
import { mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Schema } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CredentialStore } from "@octant/host-runtime";
import {
  EventActor,
  LOCAL_HOST_ID,
  REPLICA_ENTRY_FORMAT,
  decodeArtifactBundle,
  decodeReplicaEntry,
  decodeReplicaEntryText,
  encodeArtifactBundle,
  encodeReplicaEntry,
  isCanvasShareSafeText,
  isReplicaMembershipEntry,
  replicaChoiceAnswerContentPreimage,
  replicaCommentContentPreimage,
  replicaEntryContentPreimage,
  type CanvasId,
  type ReplicaChoiceAnswerChange,
  type ReplicaCommentChange,
  type ReplicaEntry,
  type ReplicaInstanceId,
  type ReplicaMembershipResult,
  type ReplicaReadRefusalReason,
  type UtcTimestamp,
} from "@octant/contracts";
import { validateCanvasDefinition } from "@octant/domain";
import { replicaArtifactHeads, replicaArtifactStanding } from "@octant/domain/replica-entry-policy";
import type { ReplicaStore, ReplicaStorePutResult } from "@octant/plugin-host/ports/replica-store";
import { readArtifactBundle } from "../canvas/artifactBundle";
import {
  CanvasChoiceAnswerService,
  registerCanvasChoiceAnswerEvents,
} from "../canvas/canvasChoiceAnswerService";
import { CanvasCommentService, registerCanvasCommentEvents } from "../canvas/canvasCommentService";
import { AggregateHeadsProjection } from "../persistence/aggregateHeadsProjection";
import { EventRegistry } from "../persistence/eventRegistry";
import { Journal } from "../persistence/journal";
import { applyMigrations, MIGRATIONS } from "../persistence/migrations";
import { ProjectionRegistry } from "../persistence/projection";
import { openSqlite } from "../persistence/sqlitePort";
import {
  ed25519EquationHolds,
  ed25519VerifiesByBytes,
  ed25519VerifiesOnTheServerRuntime,
} from "./artifactFormatEd25519.test-support";
import {
  artifactFormatVectorBytes,
  artifactFormatVectorFiles,
  artifactFormatVectorSigner,
  buildArtifactFormatVectors,
  encodeArtifactFormatVectors,
  type ArtifactFormatVectors,
} from "./artifactFormatVectors.test-support";
import { ReplicaArtifactProjection } from "./replicaArtifactProjection";
import { ReplicaArtifactImport, replicaSyncedLibraryEntries } from "./replicaArtifactSyncService";
import {
  createReplicaDeviceKey,
  isReplicaSignature,
  isReplicaSigningKey,
  makeReplicaDeviceSigner,
  verifyReplicaEntrySignature,
} from "./replicaDeviceKeyService";
import {
  createReplicaMembershipJournal,
  registerReplicaMembershipEvents,
  ReplicaMembershipProjection,
} from "./replicaMembershipProjection";
import {
  deriveReplicaJoinMatchingCode,
  ReplicaMembershipService,
} from "./replicaMembershipService";

/**
 * The runtime's own verdict on a signature, which a test can replace to stand
 * in for another runtime. Left alone, it is the verdict of the runtime the
 * tests run on.
 */
const runtime = vi.hoisted(() => ({
  verify: undefined as
    | ((message: Uint8Array, key: KeyObject, signature: Uint8Array) => boolean)
    | undefined,
}));

vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return {
    ...actual,
    verify: (
      algorithm: string | null | undefined,
      message: Uint8Array,
      key: KeyObject,
      signature: Uint8Array,
    ): boolean =>
      runtime.verify === undefined
        ? actual.verify(algorithm, message, key, signature)
        : runtime.verify(message, key, signature),
  };
});

const FIXTURE = fileURLToPath(
  new URL("../../../../docs/design/fixtures/artifact-format/vectors.json", import.meta.url),
);
const NOW_ISO = "2026-10-20T10:00:00.000Z";
const ACTOR = Schema.decodeUnknownSync(EventActor)({
  kind: "local-user",
  actorId: "77777777-7777-4777-8777-777777777777",
});

const fixtureText = readFileSync(FIXTURE, "utf8");
const vectors = JSON.parse(fixtureText) as ArtifactFormatVectors;
const sha256Hex = (bytes: string | Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex");
const pretty = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
const bytesOf = artifactFormatVectorBytes;
/** Every text a JSON value holds, keys included. */
const textsIn = (value: unknown): ReadonlyArray<string> => {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(textsIn);
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, held]) => [key, ...textsIn(held)]);
};
const storeText = (key: string): string => {
  const file = vectors.store.find((candidate) => candidate.key === key);
  if (file === undefined) throw new Error(`The sample store holds no ${key}.`);
  return file.text;
};
const keyNamed = (name: string) => {
  const key = vectors.keys.find((candidate) => candidate.name === name);
  if (key === undefined) throw new Error(`No sample key is named ${name}.`);
  return key;
};
const slotOf = (key: string): string => key.replace(/\.json$/, "");
/** What an entry about a Canvas carries, as JSON reads it from its file. */
const carriedBy = (key: string) =>
  JSON.parse(storeText(key)) as {
    readonly after?: ReadonlyArray<{ readonly instanceId: string; readonly sequence: number }>;
    readonly change?: unknown;
  };

const directories: string[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  runtime.verify = undefined;
  while (directories.length > 0) {
    const directory = directories.pop();
    if (directory !== undefined) rmSync(directory, { recursive: true, force: true });
  }
});

describe("artifact format vectors", () => {
  it("are what the contracts write today", () => {
    // A difference here means the bytes a store holds have changed: either
    // this build no longer writes what earlier builds wrote, or the sample
    // was edited. Rewrite the file only for the second:
    //   bun --no-install docs/design/fixtures/artifact-format.ts vectors
    expect(JSON.parse(JSON.stringify(buildArtifactFormatVectors()))).toEqual(vectors);
  });

  it("are a file every reader of JSON takes, and that no tool that tidies line ends changes", () => {
    // Half of a surrogate pair is text and no character: a strict reader of
    // JSON refuses the file that holds one outside an entry's own text, where
    // it is an escape inside a string.
    for (const text of textsIn(vectors)) {
      expect(Buffer.from(text, "utf8").toString("utf8"), text.slice(0, 80)).toBe(text);
    }
    // The file writes the three characters a record holds raw, and that an
    // editor may take for a line end or not show at all, as escapes.
    expect(/[\u007f\u2028\u2029]/.test(fixtureText)).toBe(false);
    expect(
      textsIn(vectors).filter((text) => /[\u007f\u2028\u2029]/.test(text)).length,
    ).toBeGreaterThan(0);
    expect(JSON.parse(encodeArtifactFormatVectors(vectors))).toEqual(vectors);
  });

  it("lay out as files, each refused file at a key of its own", () => {
    const store = artifactFormatVectorFiles(vectors, { refused: false });
    expect([...store.keys()]).toEqual(vectors.store.map((file) => file.key));
    const all = artifactFormatVectorFiles(vectors, { refused: true });
    const signed = vectors.refused.filter((refusal) => refusal.signature !== null);
    const inStore = vectors.refused.filter((refusal) => refusal.inStore);
    expect(all.size).toBe(
      store.size + 2 * (signed.length - inStore.length) + (vectors.refused.length - signed.length),
    );
    // A refused file takes the key of no record, and no two share one.
    const records = new Set(vectors.entries.map((row) => row.key));
    expect(new Set(vectors.refused.map((refusal) => refusal.key)).size).toBe(
      vectors.refused.length,
    );
    for (const refusal of vectors.refused) {
      expect(records.has(refusal.key), refusal.name).toBe(false);
      expect(Buffer.from(all.get(refusal.key) ?? []), refusal.name).toEqual(
        Buffer.from(bytesOf(refusal.file)),
      );
    }
    // The refused files the store holds are its entry files that are no record.
    expect(inStore.map((refusal) => refusal.key).sort()).toEqual(
      vectors.store
        .map((file) => file.key)
        .filter((key) => key.endsWith(".json") && !records.has(key))
        .sort(),
    );
    for (const key of vectors.ignoredKeys) expect(all.has(key), key).toBe(false);
  });

  describe("read with JSON, SHA-256, and Ed25519 alone", () => {
    it("derives each instance id and fingerprint from its key", () => {
      for (const key of vectors.keys) {
        const spki = Buffer.from(key.publicKey, "base64");
        expect(spki.byteLength).toBe(44);
        // An Ed25519 SubjectPublicKeyInfo is twelve fixed bytes and the 32-byte key.
        expect(spki.subarray(0, 12).toString("hex")).toBe("302a300506032b6570032100");
        const derived = createPublicKey(
          createPrivateKey({
            key: Buffer.concat([
              Buffer.from("302e020100300506032b657004220420", "hex"),
              Buffer.from(key.seed, "hex"),
            ]),
            format: "der",
            type: "pkcs8",
          }).export({ format: "pem", type: "pkcs8" }),
        ).export({ format: "der", type: "spki" });
        expect(derived.toString("base64")).toBe(key.publicKey);
        const digest = createHash("sha256").update(spki).digest();
        expect(digest.toString("hex")).toBe(key.fingerprint);
        const id = Buffer.from(digest.subarray(0, 16));
        id[6] = ((id[6] ?? 0) & 0x0f) | 0x80;
        id[8] = ((id[8] ?? 0) & 0x3f) | 0x80;
        const hex = id.toString("hex");
        expect(
          `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`,
        ).toBe(key.instanceId);
      }
    });

    it("finds every record at its writer's path, in canonical layout, signed by the key it carries", () => {
      for (const row of vectors.entries) {
        const text = storeText(row.key);
        const parsed = JSON.parse(text) as {
          readonly format: string;
          readonly kind: string;
          readonly origin: {
            readonly instanceId: string;
            readonly sequence: number;
            readonly publicKey: string;
          };
        };
        // Two-space indent, one final line feed, and the number and string
        // forms of JSON.stringify: parsing and writing again changes nothing.
        expect(pretty(parsed)).toBe(text);
        expect(parsed.format).toBe(vectors.formats.entry);
        expect(parsed.kind).toBe(row.kind);
        expect(row.key).toBe(`${parsed.origin.instanceId}/${String(parsed.origin.sequence)}.json`);
        expect(parsed.origin.instanceId).toBe(keyNamed(row.writer).instanceId);
        expect(parsed.origin.publicKey).toBe(keyNamed(row.writer).publicKey);
        expect(sha256Hex(text)).toBe(row.sha256);
        const signature = storeText(row.key.replace(/\.json$/, ".sig"));
        expect(signature).toBe(row.signature);
        expect(signature).toHaveLength(88);
        expect(
          verify(
            null,
            Buffer.from(text, "utf8"),
            createPublicKey({
              key: Buffer.from(parsed.origin.publicKey, "base64"),
              format: "der",
              type: "spki",
            }),
            Buffer.from(signature, "base64"),
          ),
        ).toBe(true);
      }
    });

    it("hashes the content of each Canvas entry as the text of that part written alone", () => {
      for (const row of vectors.entries) {
        const parsed = JSON.parse(storeText(row.key)) as {
          readonly contentHash?: string;
          readonly bundle?: unknown;
          readonly change?: unknown;
        };
        if (row.contentHashPreimage === undefined) {
          expect(parsed.contentHash).toBeUndefined();
          continue;
        }
        expect(row.contentHashPreimage).toBe(pretty(parsed.bundle ?? parsed.change));
        // One record carries the hash of another text, and is refused for it.
        expect(parsed.contentHash === sha256Hex(row.contentHashPreimage), row.key).toBe(
          row.refusal !== "hash-mismatch",
        );
      }
      // A member's, one from a computer that is not admitted, and one behind
      // entries that wait: the hash is weighed before each of those.
      expect(
        vectors.entries
          .filter((row) => row.refusal === "hash-mismatch")
          .map((row) => `${row.writer} ${row.standing ?? ""}`),
      ).toEqual(["East member", "Guest unknown", "East member"]);
    });

    it("names for each question a change the store holds for it", () => {
      for (const question of vectors.answers) {
        const key = `${keyNamed(question.writer).instanceId}/${String(question.sequence)}.json`;
        const row = vectors.entries.find((candidate) => candidate.key === key);
        expect(row?.kind, key).toBe("canvas-choice-answer");
        expect(row?.standing, key).toBe("member");
        const { change } = JSON.parse(storeText(key)) as {
          readonly change:
            | { readonly kind: "set"; readonly answer: Record<string, unknown> }
            | { readonly kind: "clear"; readonly blockId: string; readonly questionId: string };
        };
        const target = change.kind === "set" ? change.answer : change;
        expect([target.blockId, target.questionId], key).toEqual([
          question.blockId,
          question.questionId,
        ]);
        expect(change.kind === "set" ? change.answer : null, key).toEqual(question.answer);
      }
    });

    it("holds the edge files of the signature scheme to the equation they are built on", () => {
      const named = (name: string) => {
        const refusal = vectors.refused.find((candidate) => candidate.name === name);
        if (refusal === undefined || refusal.signature === null) {
          throw new Error(`The vectors hold no signed file named ${name}.`);
        }
        const file = Buffer.from(bytesOf(refusal.file));
        const carried = JSON.parse(file.toString("utf8")) as {
          readonly origin: { readonly publicKey: string };
        };
        const signatureText = Buffer.from(bytesOf(refusal.signature)).toString("utf8");
        return {
          publicKeyBase64: carried.origin.publicKey,
          keyBytes: Buffer.from(carried.origin.publicKey, "base64").subarray(12),
          payload: file,
          message: file,
          signatureBase64: signatureText,
          signature: Buffer.from(signatureText, "base64"),
        };
      };
      /** The host's verdict, on the runtime the tests run on and on the stand-in for the server's. */
      const hostVerdicts = (file: ReturnType<typeof named>): ReadonlyArray<boolean> => {
        const here = verifyReplicaEntrySignature(file);
        runtime.verify = ed25519VerifiesOnTheServerRuntime;
        const there = verifyReplicaEntrySignature(file);
        runtime.verify = undefined;
        return [here, there];
      };
      // A key of small order, in each of its texts, and a key written above
      // the field prime: the equation holds, so a library that reads the key
      // takes the file, the server's runtime among them. The host refuses
      // the key by its bytes.
      const keys = vectors.refused
        .map((refusal) => refusal.name)
        .filter((name) => /^(?:other-|second-|third-|fourth-)?key-of-order-/.test(name));
      expect(keys).toHaveLength(10);
      for (const name of [...keys, "key-not-below-the-field-prime"]) {
        const file = named(name);
        expect(ed25519EquationHolds(file), name).toBe(true);
        expect(ed25519VerifiesByBytes(file), name).toBe(true);
        expect(isReplicaSigningKey(file.publicKeyBase64), name).toBe(false);
        expect(isReplicaSignature(file.signatureBase64), name).toBe(true);
        expect(hostVerdicts(file), name).toEqual([false, false]);
      }
      // A first half of small order under a key the host takes: the equation
      // holds, the server's runtime takes the file unless the first half is
      // a second text of its point, the runtime the tests run on refuses it,
      // and the host refuses the first half by its bytes on both.
      for (const [name, byBytes] of [
        ["signature-with-a-first-half-of-small-order", true],
        ["signature-with-a-first-half-of-small-order-in-a-second-text", false],
        ["signature-with-a-first-half-of-small-order-under-a-mixed-key", true],
      ] as const) {
        const file = named(name);
        expect(ed25519EquationHolds(file), name).toBe(true);
        expect(ed25519VerifiesByBytes(file), name).toBe(byBytes);
        expect(isReplicaSigningKey(file.publicKeyBase64), name).toBe(true);
        expect(isReplicaSignature(file.signatureBase64), name).toBe(false);
        expect(hostVerdicts(file), name).toEqual([false, false]);
      }
      // Sound bytes on both sides, and no signature: the first half is a
      // second text of a point, the equation holds only between points or
      // only times eight, or the second half is out of range. A library that
      // compares points, or clears the cofactor first, takes the first two.
      for (const [name, plain, timesEight] of [
        ["signature-with-a-first-half-not-below-the-field-prime", true, true],
        ["signature-that-holds-only-with-the-cofactor", false, true],
        ["signature-with-s-out-of-range", false, false],
      ] as const) {
        const file = named(name);
        expect(ed25519EquationHolds(file), name).toBe(plain);
        expect(ed25519EquationHolds({ ...file, cofactored: true }), name).toBe(timesEight);
        expect(ed25519VerifiesByBytes(file), name).toBe(false);
        expect(isReplicaSigningKey(file.publicKeyBase64), name).toBe(true);
        expect(isReplicaSignature(file.signatureBase64), name).toBe(true);
        expect(hostVerdicts(file), name).toEqual([false, false]);
      }
      // The stand-in is the verdict the host asked for: an honest record
      // verifies under it, and not once a byte of it has changed.
      const honest = vectors.entries[0];
      if (honest === undefined) throw new Error("The vectors hold no record.");
      const record = {
        publicKeyBase64: keyNamed(honest.writer).publicKey,
        payload: Buffer.from(storeText(honest.key), "utf8"),
        signatureBase64: honest.signature,
      };
      runtime.verify = ed25519VerifiesOnTheServerRuntime;
      expect(verifyReplicaEntrySignature(record)).toBe(true);
      expect(
        verifyReplicaEntrySignature({ ...record, payload: Buffer.from(`${record.payload} `) }),
      ).toBe(false);
    });

    it("states the latest Canvas schema version a sample document declares", () => {
      const declared = vectors.entries.flatMap((row) => {
        const parsed = JSON.parse(storeText(row.key)) as {
          readonly bundle?: {
            readonly definition: {
              readonly schemaVersion: number;
              readonly blocks: ReadonlyArray<{ readonly schemaVersion: number }>;
            };
          };
        };
        return parsed.bundle === undefined
          ? []
          : [
              parsed.bundle.definition.schemaVersion,
              ...parsed.bundle.definition.blocks.map((block) => block.schemaVersion),
            ];
      });
      expect(Math.max(...declared)).toBe(vectors.canvasSchemaVersion);
    });

    it("weighs each share-filter case with the three patterns and the URL standard", () => {
      const { patterns, cases } = vectors.shareFilter;
      const secret = new RegExp(patterns.secret.source, patterns.secret.flags);
      const filePath = new RegExp(patterns.filePath.source, patterns.filePath.flags);
      const parameterName = new RegExp(patterns.parameterName.source, patterns.parameterName.flags);
      // The reference's steps, written from its words: the runs around each
      // `://`, taken from left to right, none reaching back into the one before.
      const runsIn = (text: string): string[] => {
        const runs: string[] = [];
        let from = 0;
        for (let at = text.indexOf("://", from); at >= 0; at = text.indexOf("://", from)) {
          let start = at;
          while (start > from && /[A-Za-z0-9+.-]/.test(text.charAt(start - 1))) start -= 1;
          while (start < at && !/[A-Za-z]/.test(text.charAt(start))) start += 1;
          if (start === at) {
            from = at + 3;
            continue;
          }
          let end = at + 3;
          while (end < text.length && !/[\s"'`<>]/.test(text.charAt(end))) end += 1;
          runs.push(text.slice(start, end).replace(/[),.;]+$/, ""));
          from = end;
        }
        return runs;
      };
      const why = (text: string): string | undefined => {
        if (secret.test(text)) return "secret";
        if (filePath.test(text)) return "file path";
        for (const candidate of [text.trim(), ...runsIn(text)]) {
          let url: URL;
          try {
            url = new URL(candidate);
          } catch {
            continue;
          }
          if (url.protocol === "file:") return "file address";
          if (url.username !== "" || url.password !== "") return "user";
          const names = [...url.searchParams.keys()];
          if (url.hash.includes("=")) names.push(...new URLSearchParams(url.hash.slice(1)).keys());
          if (names.some((name) => parameterName.test(name))) return "parameter";
        }
        return undefined;
      };
      const reasons = new Set<string>();
      for (const row of cases) {
        const reason = why(row.text);
        expect(reason === undefined, row.text).toBe(row.safe);
        expect(isCanvasShareSafeText(row.text), row.text).toBe(row.safe);
        if (reason !== undefined) reasons.add(reason);
      }
      // The cases reach every way a text fails. A `file:` address with `//`
      // after a lead character is a file path first; one without, or after
      // another character, fails as a URL alone.
      expect([...reasons].sort()).toEqual([
        "file address",
        "file path",
        "parameter",
        "secret",
        "user",
      ]);
      expect(cases.some((row) => row.safe)).toBe(true);
      // The two entries of the store the filter refuses carry a text it fails.
      const refusedForContent = vectors.entries.filter((row) => row.refusal === "unsafe-content");
      expect(refusedForContent.length).toBeGreaterThan(0);
      for (const row of refusedForContent) {
        expect(
          textsIn(JSON.parse(storeText(row.key))).some((text) => why(text) !== undefined),
        ).toBe(true);
      }
    });

    it("derives each matching code from its nine lines", () => {
      // Two of the four joins go through a computer that is not the founder.
      expect(vectors.joins.map((join) => join.approver === join.founder)).toEqual([
        true,
        true,
        false,
        false,
      ]);
      for (const join of vectors.joins) {
        const joiner = keyNamed(join.joiner);
        const approver = keyNamed(join.approver);
        const founder = keyNamed(join.founder);
        expect(join.preimage).toBe(
          [
            "octant.replica-join.v2",
            joiner.instanceId,
            joiner.name,
            joiner.instanceId,
            joiner.publicKey,
            approver.instanceId,
            approver.publicKey,
            founder.instanceId,
            founder.publicKey,
          ].join("\n"),
        );
        const digest = createHash("sha256").update(join.preimage, "utf8").digest();
        expect(String(digest.readUInt32BE(0) % 1_000_000).padStart(6, "0")).toBe(join.code);
      }
    });

    it("names an accepted approval by the SHA-256 of its file", () => {
      const accepted = vectors.entries.filter((row) => row.kind === "join-accepted");
      expect(accepted).toHaveLength(vectors.joins.length);
      for (const row of accepted) {
        const parsed = JSON.parse(storeText(row.key)) as {
          readonly approver: string;
          readonly approvalSequence: number;
          readonly approvalHash: string;
          readonly founder: string;
        };
        expect(parsed.approvalHash).toBe(
          sha256Hex(storeText(`${parsed.approver}/${String(parsed.approvalSequence)}.json`)),
        );
        expect(parsed.founder).toBe(keyNamed(vectors.membership.founder).instanceId);
      }
    });
  });

  describe("read with the contracts", () => {
    it("decodes every record and writes it back to the same text", () => {
      for (const row of vectors.entries) {
        const text = storeText(row.key);
        const entry = decodeReplicaEntryText(text);
        expect(encodeReplicaEntry(entry)).toBe(text);
        expect(entry.format).toBe(REPLICA_ENTRY_FORMAT);
        if (isReplicaMembershipEntry(entry)) {
          expect(row.contentHashPreimage).toBeUndefined();
          continue;
        }
        if (entry.kind === "canvas-comment") {
          expect(replicaCommentContentPreimage(entry.change)).toBe(row.contentHashPreimage);
          continue;
        }
        if (entry.kind === "canvas-choice-answer") {
          expect(replicaChoiceAnswerContentPreimage(entry.change)).toBe(row.contentHashPreimage);
          continue;
        }
        expect(replicaEntryContentPreimage(entry)).toBe(row.contentHashPreimage);
        expect(encodeArtifactBundle(decodeArtifactBundle(entry.bundle))).toBe(
          row.contentHashPreimage,
        );
        // The definition is a valid Canvas document, not only a decodable one.
        expect(validateCanvasDefinition(entry.bundle.definition)).toEqual(entry.bundle.definition);
      }
    });

    it("covers every kind of entry, comment change, anchor, and answer change", () => {
      // Each list is held to its union by the compiler, so a kind added to a
      // contract fails here until the sample carries it.
      const entryKinds = {
        "artifact-tombstone": true,
        "artifact-version": true,
        "canvas-choice-answer": true,
        "canvas-comment": true,
        "join-accepted": true,
        "join-approved": true,
        "join-request": true,
        "replica-founded": true,
        "replica-left": true,
        revocation: true,
      } satisfies Record<ReplicaEntry["kind"], true>;
      const commentKinds = {
        comment: true,
        reply: true,
        resolve: true,
        tombstone: true,
      } satisfies Record<ReplicaCommentChange["kind"], true>;
      const anchorKinds = {
        block: true,
        node: true,
        edge: true,
        row: true,
        region: true,
        stroke: true,
        frame: true,
        parts: true,
      } satisfies Record<
        Extract<ReplicaCommentChange, { readonly kind: "comment" }>["anchor"]["kind"],
        true
      >;
      const answerKinds = {
        set: true,
        clear: true,
      } satisfies Record<ReplicaChoiceAnswerChange["kind"], true>;

      const entries = vectors.entries.map((row) => decodeReplicaEntryText(storeText(row.key)));
      const comments = entries.flatMap((entry) =>
        entry.kind === "canvas-comment" ? [entry.change] : [],
      );
      const answers = entries.flatMap((entry) =>
        entry.kind === "canvas-choice-answer" ? [entry.change] : [],
      );
      const kindsOf = (values: ReadonlyArray<{ readonly kind: string }>) =>
        [...new Set(values.map((value) => value.kind))].sort();
      expect(kindsOf(entries)).toEqual(Object.keys(entryKinds).sort());
      expect(kindsOf(comments)).toEqual(Object.keys(commentKinds).sort());
      expect(
        kindsOf(comments.flatMap((change) => (change.kind === "comment" ? [change.anchor] : []))),
      ).toEqual(Object.keys(anchorKinds).sort());
      expect(kindsOf(answers)).toEqual(Object.keys(answerKinds).sort());
    });

    it("reads the mirrored bundle, which differs from the replica form in its host alone", () => {
      const read = readArtifactBundle(vectors.mirroredBundle.text);
      expect(read?.header.hostId).toBe("local");
      expect(sha256Hex(vectors.mirroredBundle.text)).toBe(vectors.mirroredBundle.sha256);
      const first = vectors.entries.find((row) => row.kind === "artifact-version");
      const replicaForm = first?.contentHashPreimage?.split("\n") ?? [];
      const mirrorForm = vectors.mirroredBundle.text.split("\n");
      expect(mirrorForm).toHaveLength(replicaForm.length);
      const differing = mirrorForm.flatMap((line, index) =>
        line === replicaForm[index] ? [] : [[line, replicaForm[index]]],
      );
      expect(differing).toEqual([
        ['    "hostId": "local",', `    "hostId": "${keyNamed("North").instanceId}",`],
      ]);
    });

    it("refuses each refused file's text where the fault is in the text", () => {
      const respelt: string[] = [];
      for (const refusal of vectors.refused) {
        if (refusal.verdict !== "unreadable" || !("text" in refusal.file)) continue;
        const text = refusal.file.text;
        let canonical: string | undefined;
        try {
          canonical = encodeReplicaEntry(decodeReplicaEntryText(text));
        } catch {
          canonical = undefined;
        }
        // Either it does not decode, or it decodes and is not the one text
        // its entry has. A key text with a spare bit set is neither: the
        // reader holds a key to its own text, which the contract cannot see.
        if (canonical !== text) continue;
        const carried = JSON.parse(text) as {
          readonly origin: { readonly publicKey: string };
          readonly subjectKey?: string;
        };
        const keys = [carried.origin.publicKey, carried.subjectKey ?? carried.origin.publicKey];
        expect(
          keys.some((key) => Buffer.from(key, "base64").toString("base64") !== key),
          refusal.name,
        ).toBe(true);
        respelt.push(refusal.name);
      }
      expect(respelt).toEqual(["key-text-with-spare-bits", "subject-key-text-with-spare-bits"]);
    });
  });

  describe("read by a computer that joins the sample replica", () => {
    it.each([
      ["the runtime the tests run on", undefined],
      [
        "a runtime that takes a key or a first half of small order",
        ed25519VerifiesOnTheServerRuntime,
      ],
    ] as const)(
      "holds, weighs, and refuses each file as the vectors say, on %s",
      async (_name, verdict) => {
        runtime.verify = verdict;
        // Danish files `aa` after `ab`, as the letter å, and the two heads of
        // the sample differ in just that. A reader that orders ids by the
        // collation of its computer lists them the other way round, here on
        // every computer and not only on a Danish one. The collation is
        // written out, so the test needs no locale data: `aa` is one letter
        // after every other, and the rest is ordered by code unit.
        const filed = (text: string) => text.replaceAll("aa", "\u00e5");
        vi.spyOn(String.prototype, "localeCompare").mockImplementation(function (
          this: string,
          that: string,
        ): number {
          const left = filed(String(this));
          const right = filed(that);
          return left < right ? -1 : left > right ? 1 : 0;
        });
        expect("aa".localeCompare("ab")).toBeGreaterThan(0);
        expect("ab".localeCompare("b0")).toBeLessThan(0);

        const store = memoryStore();
        for (const [key, bytes] of artifactFormatVectorFiles(vectors, { refused: true })) {
          store.files.set(key, bytes);
        }
        for (const key of vectors.ignoredKeys) store.files.set(key, Buffer.from("{}\n", "utf8"));

        const reader = computer(store);
        const requested = expectKind(
          await reader.service.execute({ kind: "write-join-request", displayName: "Reader" }),
          "join-requested",
        );
        // North approves the reader: one more record in North's name, written
        // here with North's published test key.
        const north = artifactFormatVectorSigner("North");
        const northSlots = vectors.entries.filter((row) => row.writer === "North");
        const approvalSequence = Math.max(...northSlots.map((row) => row.sequence)) + 1;
        const approval = encodeReplicaEntry(
          decodeReplicaEntry({
            format: REPLICA_ENTRY_FORMAT,
            kind: "join-approved",
            origin: {
              instanceId: north.instanceId,
              displayName: "North",
              sequence: approvalSequence,
              publicKey: north.publicKey,
            },
            subject: requested.entry.origin.instanceId,
            subjectKey: requested.entry.origin.publicKey,
            subjectName: requested.entry.origin.displayName,
          }),
        );
        const approvalBytes = Buffer.from(approval, "utf8");
        const approvalPath = `${String(north.instanceId)}/${String(approvalSequence)}`;
        store.files.set(`${approvalPath}.json`, approvalBytes);
        store.files.set(`${approvalPath}.sig`, Buffer.from(north.sign(approvalBytes), "utf8"));
        const founder = { instanceId: north.instanceId, publicKey: north.publicKey };
        expectKind(
          await reader.service.execute({
            kind: "confirm-join",
            approver: north.instanceId,
            confirmationCode: deriveReplicaJoinMatchingCode({
              joinRequest: requested.entry,
              approver: founder,
              founder,
            }),
          }),
          "join-confirmed",
        );

        // One pull takes in the whole store. The store lists its keys last
        // first, so nothing here leans on a listing that comes in order.
        const pulled = expectKind(await reader.service.execute({ kind: "pull" }), "pulled");
        const refused = new Map(
          pulled.refused.map((refusal) => [
            `${String(refusal.instanceId)}/${String(refusal.sequence)}`,
            refusal.reason,
          ]),
        );
        const kept = new Set(
          pulled.artifacts.map(
            (outcome) => `${String(outcome.instanceId)}/${String(outcome.sequence)}`,
          ),
        );

        // Files that are not records, each for the reason the vectors give.
        const expected = new Map<string, string>();
        for (const refusal of vectors.refused) expected.set(slotOf(refusal.key), refusal.verdict);
        // Records about a Canvas apply by their writer's standing at that slot,
        // and a member's record can still be refused for what it carries or
        // left waiting for a slot it names.
        const state = reader.membership.state();
        for (const row of vectors.entries) {
          const instanceId = keyNamed(row.writer).instanceId as ReplicaInstanceId;
          if (row.standing === undefined) {
            expect(state.holds(instanceId, row.sequence), row.key).toBe(true);
          } else if (row.refusal !== undefined) {
            // The first check that fails, which for some rows comes before
            // the writer's standing is weighed.
            expected.set(slotOf(row.key), row.refusal);
          } else if (row.standing !== "member") {
            expected.set(slotOf(row.key), `${row.standing}-instance`);
          } else {
            expect(kept.has(slotOf(row.key)), row.key).toBe(true);
          }
        }
        expect(new Map([...refused].sort())).toEqual(new Map([...expected].sort()));
        // Rows with two things wrong say which check comes first: the share
        // filter and the content hash before the writer's standing, the
        // standing before the bundle's own names, the hash before a wait.
        expect(
          vectors.entries
            .filter((row) => row.standing !== "member" && row.refusal !== undefined)
            .map((row) => `${row.writer} ${row.standing ?? ""} ${row.refusal ?? ""}`),
        ).toEqual(["West revoked unsafe-content", "Guest unknown hash-mismatch"]);
        // Every reason a host gives for not taking a file is in the sample.
        // The list is held to the contract's by the compiler.
        const reasons = {
          "bad-signature": true,
          "hash-mismatch": true,
          "names-local-artifact-as-foreign": true,
          "path-mismatch": true,
          "revoked-instance": true,
          "sequence-gap": true,
          "unknown-instance": true,
          unreadable: true,
          "unsafe-content": true,
        } satisfies Record<ReplicaReadRefusalReason, true>;
        expect([...new Set(expected.values())].sort()).toEqual(Object.keys(reasons).sort());

        // Membership, as the host derives it from the records it holds.
        const nameOf = (instanceId: unknown): string =>
          vectors.keys.find((key) => key.instanceId === String(instanceId))?.name ?? "Reader";
        expect(nameOf(state.founder?.instanceId)).toBe(vectors.membership.founder);
        expect(
          state.membership.nodes
            .filter((node) => nameOf(node.instanceId) !== "Reader")
            .map((node) => ({
              name: nameOf(node.instanceId),
              instanceId: String(node.instanceId),
              parent: node.parent === undefined ? null : nameOf(node.parent),
              admitted: node.admitted,
              cut: node.cut ?? null,
              kept:
                node.kept === undefined ? null : node.kept.map(({ from, to }) => ({ from, to })),
              left: node.left,
            })),
        ).toEqual(vectors.membership.computers);

        // The library: which versions it holds of each artifact, what stands,
        // and what it shows for each.
        const byCanvas = (
          left: { readonly canvasId: string },
          right: { readonly canvasId: string },
        ) => (left.canvasId < right.canvasId ? -1 : left.canvasId > right.canvasId ? 1 : 0);
        expect(
          reader.artifacts.state().artifacts.map((artifact) => ({
            canvasId: String(artifact.canvasId),
            origin: nameOf(artifact.originHostId),
            versions: artifact.versions.map((version) => String(version.versionId)).sort(),
            heads: replicaArtifactHeads(artifact).map((head) =>
              head.kind === "version"
                ? { kind: "version", versionId: String(head.versionId) }
                : {
                    kind: "tombstone",
                    writer: nameOf(head.originInstanceId),
                    sequence: head.originSequence,
                  },
            ),
            status: replicaArtifactStanding(artifact).status,
          })),
        ).toEqual(
          vectors.artifacts.map(({ canvasId, origin, versions, heads, status }) => ({
            canvasId,
            origin,
            versions: [...versions].sort(),
            heads,
            status,
          })),
        );
        expect(
          replicaSyncedLibraryEntries(reader.artifacts.state())
            .map((entry) => ({
              canvasId: String(entry.canvasId),
              title: entry.title,
              kind: entry.kind,
              status: entry.status,
              shownAt: String(entry.updatedAt),
              versions: entry.versionCount,
              heads: entry.headCount,
            }))
            .sort(byCanvas),
        ).toEqual(
          vectors.artifacts
            .map((artifact) => ({
              canvasId: artifact.canvasId,
              title: artifact.title,
              kind: artifact.kind,
              status: artifact.status,
              shownAt: artifact.shown.createdAt,
              versions: artifact.versions.length,
              heads: artifact.heads.length,
            }))
            .sort(byCanvas),
        );

        // The version shown is told by its time: of everything the reader
        // holds for the artifact, the bundles that carry that time are one version.
        for (const artifact of vectors.artifacts) {
          const held = reader.artifacts
            .state()
            .artifacts.find((candidate) => String(candidate.canvasId) === artifact.canvasId);
          const carrying = [...(held?.versions ?? []), ...(held?.tombstones ?? [])]
            .map((entry) => entry.bundle.octant)
            .filter((header) => String(header.createdAt) === artifact.shown.createdAt)
            .map((header) => String(header.versionId));
          expect([...new Set(carrying)], artifact.canvasId).toEqual([artifact.shown.versionId]);
        }
        // What the sample is there to tell apart: an artifact that is current
        // beside a deletion, one with two heads whose shown version is not the
        // head listed first, and one that is deleted.
        expect(
          vectors.artifacts.map((artifact) => [
            artifact.status,
            artifact.heads.map((head) => head.kind).join(" "),
            artifact.heads.findIndex(
              (head) => head.kind === "version" && head.versionId === artifact.shown.versionId,
            ),
          ]),
        ).toEqual([
          ["two-versions", "version version", 1],
          ["deleted", "tombstone", -1],
          ["current", "version tombstone", 0],
        ]);

        // Comments reach the Canvas in an order their writers saw, whatever
        // order the store listed them in: each after every entry its `after`
        // names that counts, and after its own writer's earlier ones.
        const counted = vectors.entries.filter(
          (row) =>
            row.kind === "canvas-comment" && row.standing === "member" && row.refusal === undefined,
        );
        const appliedAt = (key: string): number =>
          reader.adopted.indexOf(JSON.stringify(carriedBy(key).change));
        expect(reader.adopted).toHaveLength(counted.length);
        for (const row of counted) {
          expect(appliedAt(row.key), row.key).toBeGreaterThanOrEqual(0);
          const seen = (carriedBy(row.key).after ?? []).map(
            (slot) => `${slot.instanceId}/${String(slot.sequence)}.json`,
          );
          const earlier = counted.filter(
            (other) =>
              seen.includes(other.key) ||
              (other.writer === row.writer && other.sequence < row.sequence),
          );
          for (const other of earlier) {
            expect(appliedAt(other.key), `${other.key} before ${row.key}`).toBeLessThan(
              appliedAt(row.key),
            );
          }
        }
        // The threads and the saved answers it ends with. The order of threads
        // is the order this reader applied them in, which the format does not fix.
        const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
        for (const { canvasId } of vectors.artifacts) {
          expect(
            plain(reader.threads(canvasId))
              .map((thread) => ({
                ...thread,
                writer: nameOf(thread.writer),
                replies: thread.replies.map((reply) => ({
                  ...reply,
                  writer: nameOf(reply.writer),
                })),
              }))
              .sort((left, right) => (left.commentId < right.commentId ? -1 : 1)),
            canvasId,
          ).toEqual(
            vectors.comments
              .filter((thread) => thread.canvasId === canvasId)
              .sort((left, right) => (left.commentId < right.commentId ? -1 : 1)),
          );
          expect(
            [...plain(reader.savedAnswers(canvasId))].sort((left, right) =>
              left.questionId < right.questionId ? -1 : 1,
            ),
            canvasId,
          ).toEqual(
            vectors.answers
              .filter((question) => question.canvasId === canvasId)
              .flatMap((question) => (question.answer === null ? [] : [question.answer]))
              .sort((left, right) => (left.questionId < right.questionId ? -1 : 1)),
          );
        }

        // A key that names no slot is listed and never read, and the one key
        // the reader asked for and did not find is the missing signature.
        for (const key of vectors.ignoredKeys) expect(store.reads.has(key), key).toBe(false);
        const unsigned = vectors.refused.find((refusal) => refusal.name === "no-signature-file");
        expect([...store.reads].filter((key) => !store.files.has(key))).toEqual([
          `${slotOf(unsigned?.key ?? "")}.sig`,
        ]);

        // A second pull takes nothing in again.
        const again = expectKind(await reader.service.execute({ kind: "pull" }), "pulled");
        expect(again.artifacts).toEqual([]);
        expect(reader.adopted).toHaveLength(counted.length);
      },
    );
  });
});

type MemoryStore = ReplicaStore & {
  readonly files: Map<string, Uint8Array>;
  /** Every key a reader asked for. */
  readonly reads: Set<string>;
};

/** A write-once store in memory that lists its keys last first and remembers which were read. */
function memoryStore(): MemoryStore {
  const files = new Map<string, Uint8Array>();
  const reads = new Set<string>();
  return {
    files,
    reads,
    kind: "replica-store",
    async status() {
      return "ready";
    },
    async list() {
      return {
        status: "ready",
        entries: [...files.keys()].reverse().map((key) => ({ key })),
        reports: [],
      };
    },
    async get(key: string) {
      reads.add(key);
      const bytes = files.get(key);
      return bytes === undefined ? { status: "missing" } : { status: "ready", bytes };
    },
    async putIfAbsent(key: string, bytes: Uint8Array): Promise<ReplicaStorePutResult> {
      if (files.has(key)) return { status: "already-exists" };
      files.set(key, bytes);
      return { status: "stored" };
    },
  };
}

function memoryCredentialStore(): CredentialStore {
  const values = new Map<string, string>();
  return {
    async set(id, credential) {
      values.set(id, credential);
    },
    async has(id) {
      return values.has(id);
    },
    async resolve(id) {
      const value = values.get(id);
      if (value === undefined) throw new Error("missing");
      return value;
    },
    async delete(id) {
      values.delete(id);
    },
  };
}

/**
 * One computer with its own journal and key, reading `store` as the host
 * does: the reader, the import, and the comments and saved answers the import
 * hands changes to.
 */
function computer(store: ReplicaStore) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "octant-artifact-format-")));
  directories.push(directory);
  const connection = openSqlite(join(directory, "events.sqlite3"));
  applyMigrations(connection, MIGRATIONS, () => NOW_ISO);
  const membership = new ReplicaMembershipProjection();
  const artifacts = new ReplicaArtifactProjection();
  const journal = new Journal({
    connection,
    registry: registerCanvasChoiceAnswerEvents(
      registerCanvasCommentEvents(registerReplicaMembershipEvents(new EventRegistry())),
    ),
    projections: new ProjectionRegistry()
      .register(new AggregateHeadsProjection())
      .register(membership)
      .register(artifacts),
    clock: () => NOW_ISO,
  });
  let uuid = 0;
  const nextUuid = () => {
    uuid += 1;
    return `00000000-0000-4000-8000-${String(uuid).padStart(12, "0")}`;
  };
  const replicaJournal = createReplicaMembershipJournal({
    journal,
    uuid: nextUuid,
    clock: () => NOW_ISO,
    actor: { kind: "local-user", actorId: ACTOR.actorId },
  });
  const credentials = memoryCredentialStore();
  // Neither service reads a Canvas for a change it takes in from another
  // computer, and none of these artifacts is open in a thread here.
  const comments = new CanvasCommentService(
    {
      journal,
      projection: { getById: () => ({ currentVersion: { sequence: 1 } }) as never },
      uuid: nextUuid,
      actor: ACTOR,
    },
    { authorize: () => true },
  );
  const choiceAnswers = new CanvasChoiceAnswerService(
    {
      journal,
      projection: { getById: () => undefined },
      uuid: nextUuid,
      actor: ACTOR,
      now: () => NOW_ISO as UtcTimestamp,
    },
    { authorize: () => true },
  );
  /** Each comment change the import handed over, in the order it did. */
  const adopted: string[] = [];
  const service = new ReplicaMembershipService({
    store: () => ({ status: "selected", store }),
    credentials: {
      create: () => createReplicaDeviceKey(credentials),
      sign: (instanceId, payload) => makeReplicaDeviceSigner(credentials, instanceId).sign(payload),
      remove: (instanceId) => credentials.delete(instanceId),
    },
    journal: replicaJournal,
    artifacts: new ReplicaArtifactImport({
      membership: () => membership.state(),
      artifacts: () => artifacts.state(),
      localCanvasIds: () => [],
      journal: replicaJournal,
      comments: {
        adopt: ({ canvasId, change, writer }) => {
          adopted.push(JSON.stringify(change));
          comments.adoptReplicaChange({
            canvasId,
            change,
            writer: { instanceId: String(writer.instanceId), displayName: writer.displayName },
          });
        },
      },
      choiceAnswers: {
        adopt: ({ canvasId, change }) => {
          choiceAnswers.adoptReplicaChange({ canvasId, change });
        },
      },
    }),
    state: () => membership.state(),
    localHostId: LOCAL_HOST_ID,
    clock: () => Date.parse(NOW_ISO),
    syncOff: async () => {},
  });
  /** The comment threads the host shows for a Canvas, each named by the computer it came from. */
  const threads = (canvasId: string) => {
    const read = comments.comments(
      canvasId as CanvasId,
      { mode: "work", projectId: null },
      undefined,
    );
    if (read.kind !== "ready") throw new Error(`expected comments, got ${read.kind}`);
    const from = (origin: (typeof read.threads)[number]["comment"]["origin"]): string =>
      origin?.kind === "replica" ? origin.instanceId : "this computer";
    return read.threads.map(({ comment, replies }) => ({
      canvasId,
      commentId: String(comment.commentId),
      writer: from(comment.origin),
      anchor: comment.anchor,
      body: comment.body,
      resolved: comment.resolvedAt !== undefined,
      replies: replies.map((reply) => ({
        replyId: String(reply.replyId),
        writer: from(reply.origin),
        body: reply.body,
      })),
    }));
  };
  const savedAnswers = (canvasId: string) => choiceAnswers.answersForAgent(canvasId as CanvasId);
  return { service, membership, artifacts, adopted, threads, savedAnswers };
}

function expectKind<K extends ReplicaMembershipResult["kind"]>(
  outcome: ReplicaMembershipResult,
  kind: K,
): Extract<ReplicaMembershipResult, { kind: K }> {
  if (outcome.kind !== kind) throw new Error(`expected ${kind}, got ${JSON.stringify(outcome)}`);
  return outcome as Extract<ReplicaMembershipResult, { kind: K }>;
}
