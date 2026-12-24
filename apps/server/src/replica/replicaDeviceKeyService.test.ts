import { createPublicKey, generateKeyPairSync, type KeyObject } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CredentialStore } from "@octant/host-runtime";
import {
  ED25519_BASE,
  ed25519Bytes,
  ed25519Challenge,
  ed25519Encode,
  ed25519EquationHolds,
  ed25519Scalar,
  ed25519Secret,
  ed25519VerifiesOnTheServerRuntime,
} from "./artifactFormatEd25519.test-support";
import { artifactFormatVectorSigner } from "./artifactFormatVectors.test-support";
import {
  createReplicaDeviceKey,
  isReplicaSignature,
  isReplicaSigningKey,
  makeReplicaDeviceSigner,
  replicaInstanceIdOf,
  verifyReplicaEntrySignature,
  ReplicaDeviceKeyFailure,
  type ReplicaDeviceSignOutcome,
} from "./replicaDeviceKeyService";

/**
 * The runtime's own verdict on a signature, which a test can replace to stand
 * in for another runtime. The tests run on one that refuses a point of small
 * order as a key or as the first half of a signature. The server runs on one
 * that takes both.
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

afterEach(() => {
  runtime.verify = undefined;
});

function signedText(outcome: ReplicaDeviceSignOutcome): string {
  if (outcome.status !== "signed") throw new Error(`Signing was refused: ${outcome.reason}`);
  return outcome.signature;
}

/**
 * The y of each point of small order, as 32 bytes write it with the sign of x
 * cleared: 0, 1, the two of order eight, and the field prime less one.
 */
const SMALL_ORDER_Y = [
  "0000000000000000000000000000000000000000000000000000000000000000",
  "0100000000000000000000000000000000000000000000000000000000000000",
  "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
  "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
  "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
] as const;
/** The field prime and the prime plus one: 0 and 1 written a second way. */
const ABOVE_THE_FIELD_PRIME = [
  "edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
  "eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
] as const;
/**
 * The base point and one. Under the neutral point as a key the pair signs
 * any bytes at all, and under another key of small order one message in two,
 * four, or eight: such a key has no secret. Its first half is a sound one.
 */
const SIGNED_BY_NOBODY = Buffer.concat([ed25519Encode(ED25519_BASE), ed25519Bytes(1n)]);

function memoryStore(): CredentialStore & { readonly values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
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

describe("replica device key service", () => {
  it("stores each new key under the UUIDv8 id its public key certifies", async () => {
    const store = memoryStore();
    const first = await createReplicaDeviceKey(store);
    const second = await createReplicaDeviceKey(store);
    expect(first.instanceId).toBe(replicaInstanceIdOf(first.publicKey));
    expect(first.instanceId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(second.instanceId).not.toBe(first.instanceId);
    expect(first.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect([...store.values.keys()].sort()).toEqual([first.instanceId, second.instanceId].sort());
  });

  it("derives the same id from the same key, and another id from another key", () => {
    const key = Buffer.from(
      generateKeyPairSync("ed25519").publicKey.export({ format: "der", type: "spki" }),
    ).toString("base64");
    const other = Buffer.from(
      generateKeyPairSync("ed25519").publicKey.export({ format: "der", type: "spki" }),
    ).toString("base64");
    expect(replicaInstanceIdOf(key)).toBe(replicaInstanceIdOf(key));
    expect(replicaInstanceIdOf(other)).not.toBe(replicaInstanceIdOf(key));
  });

  it("signs with the stored key and verifies against the public key", async () => {
    const store = memoryStore();
    const key = await createReplicaDeviceKey(store);
    const signer = makeReplicaDeviceSigner(store, key.instanceId);
    const payload = new TextEncoder().encode("octant.replica-entry/2\nbody\n");
    const signature = signedText(await signer.sign(payload));
    expect(
      verifyReplicaEntrySignature({
        publicKeyBase64: key.publicKey,
        payload,
        signatureBase64: signature,
      }),
    ).toBe(true);
  });

  it("refuses a signature made over different bytes", async () => {
    const store = memoryStore();
    const key = await createReplicaDeviceKey(store);
    const signer = makeReplicaDeviceSigner(store, key.instanceId);
    const signature = signedText(await signer.sign(new TextEncoder().encode("original")));
    expect(
      verifyReplicaEntrySignature({
        publicKeyBase64: key.publicKey,
        payload: new TextEncoder().encode("tampered"),
        signatureBase64: signature,
      }),
    ).toBe(false);
  });

  it("refuses to sign before a key exists, and says the key is missing", async () => {
    const store = memoryStore();
    const signer = makeReplicaDeviceSigner(store, "11111111-1111-8111-8111-111111111111");
    expect(await signer.sign(new TextEncoder().encode("bytes"))).toEqual({
      status: "refused",
      reason: "missing",
    });
  });

  it("says the store is unavailable, not that the key is missing, when the store cannot answer", async () => {
    const store = memoryStore();
    const key = await createReplicaDeviceKey(store);
    const locked: CredentialStore = {
      ...store,
      async resolve() {
        throw new Error("keychain locked");
      },
      async has() {
        throw new Error("keychain locked");
      },
    };
    const signer = makeReplicaDeviceSigner(locked, key.instanceId);
    expect(await signer.sign(new TextEncoder().encode("bytes"))).toEqual({
      status: "refused",
      reason: "unavailable",
    });
  });

  it("refuses an instance id that is not a device-key id as invalid, without asking the store", async () => {
    let asked = false;
    const store: CredentialStore = {
      ...memoryStore(),
      async resolve() {
        asked = true;
        throw new Error("unexpected");
      },
    };
    const signer = makeReplicaDeviceSigner(store, "not-an-instance");
    expect(await signer.sign(new TextEncoder().encode("bytes"))).toEqual({
      status: "refused",
      reason: "invalid",
    });
    expect(asked).toBe(false);
  });

  it("reports an unavailable credential store instead of returning a key it did not keep", async () => {
    const store: CredentialStore = {
      ...memoryStore(),
      async set() {
        throw new Error("keychain locked");
      },
    };
    const failure = await createReplicaDeviceKey(store).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ReplicaDeviceKeyFailure);
    expect((failure as ReplicaDeviceKeyFailure).category).toBe("unavailable");
  });

  it("holds a signature to a sound Ed25519 key, whatever the runtime makes of the key", () => {
    // A published test key whose last byte is even. A runtime that clears a
    // declared spare bit reads the very same key from the second text below.
    const sample = artifactFormatVectorSigner("North");
    const spki = Buffer.from(sample.publicKey, "base64");
    expect((spki[43] ?? 1) & 1).toBe(0);
    const payload = new TextEncoder().encode("octant.replica-entry/2\nbody\n");
    const signature = sample.sign(payload);
    const keyText = (head: Uint8Array, key: Uint8Array) =>
      Buffer.concat([head, key]).toString("base64");
    const head = spki.subarray(0, 12);
    const verifies = (publicKeyBase64: string, signatureBase64 = signature) =>
      verifyReplicaEntrySignature({ publicKeyBase64, payload, signatureBase64 });
    expect(isReplicaSigningKey(sample.publicKey)).toBe(true);
    expect(verifies(sample.publicKey)).toBe(true);

    // The same key under a SubjectPublicKeyInfo that declares a spare bit or
    // names another algorithm, and one a byte short. The first would be a
    // second id for one key.
    for (const [at, byte] of [
      [11, 0x01],
      [8, 0x6e],
    ] as const) {
      const other = Buffer.from(head);
      other[at] = byte;
      const text = keyText(other, spki.subarray(12));
      expect(isReplicaSigningKey(text)).toBe(false);
      expect(verifies(text)).toBe(false);
    }
    expect(isReplicaSigningKey(spki.subarray(0, 43).toString("base64"))).toBe(false);

    // A point of small order has no secret, and one runtime takes a
    // signature nobody made under such a key.
    const forged = SIGNED_BY_NOBODY.toString("base64");
    expect(isReplicaSignature(forged)).toBe(true);
    for (const hex of [...SMALL_ORDER_Y, ...ABOVE_THE_FIELD_PRIME]) {
      for (const signOfX of [0x00, 0x80]) {
        const key = Buffer.from(hex, "hex");
        key[31] = (key[31] ?? 0) | signOfX;
        const text = keyText(head, key);
        expect(isReplicaSigningKey(text), hex).toBe(false);
        expect(verifies(text, forged), hex).toBe(false);
      }
    }
    // The largest y below the prime is written one way and is not of small order.
    const largest = Buffer.from(
      "ebffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
      "hex",
    );
    expect(isReplicaSigningKey(keyText(head, largest))).toBe(true);
    // Below the prime with a first byte at or past 0xed: the whole number is
    // compared, not its first and last bytes alone. The last is a real key,
    // from the seed SHA-256("octant artifact format sample key: high y 506").
    for (const hex of [
      `ed${"00".repeat(30)}7f`,
      `ed${"ff".repeat(30)}00`,
      `ed00${"ff".repeat(29)}7f`,
      `ed${"ff".repeat(29)}007f`,
      "f8a4726b1e82032fd9bd3ace8cacdad1d9369afec74589e35d3816c2246def7f",
    ]) {
      expect(isReplicaSigningKey(keyText(head, Buffer.from(hex, "hex"))), hex).toBe(true);
    }
    // Every y from the prime up to 2^255 - 1 is refused, not 0 and 1 written
    // above it alone.
    for (const low of ["ef", "ff"]) {
      for (const signOfX of [0x00, 0x80]) {
        const key = Buffer.from(`${low}${"ff".repeat(30)}7f`, "hex");
        key[31] = (key[31] ?? 0) | signOfX;
        expect(isReplicaSigningKey(keyText(head, key)), key.toString("hex")).toBe(false);
      }
    }
    // A key is 44 bytes, no fewer and no more. A runtime reads the same key
    // from a text with a byte after it, which would be a second id for one key.
    const longer = Buffer.concat([spki, Uint8Array.of(0)]).toString("base64");
    expect(verifies(longer), "a key with a byte after it").toBe(false);
    expect(isReplicaSigningKey(longer)).toBe(false);
    // Each of the twelve fixed bytes is held, not the two above alone.
    for (let at = 0; at < 12; at += 1) {
      const other = Buffer.from(head);
      other[at] = (other[at] ?? 0) ^ 0x01;
      const text = keyText(other, spki.subarray(12));
      expect(isReplicaSigningKey(text), `fixed byte ${String(at)}`).toBe(false);
    }
  });

  it("holds a signature to a first half that is not of small order, whatever the runtime makes of it", () => {
    const sample = artifactFormatVectorSigner("North");
    const keyBytes = Buffer.from(sample.publicKey, "base64").subarray(12);
    const payload = new TextEncoder().encode("octant.replica-entry/2\nbody\n");
    const verifies = (signature: Uint8Array) =>
      verifyReplicaEntrySignature({
        publicKeyBase64: sample.publicKey,
        payload,
        signatureBase64: Buffer.from(signature).toString("base64"),
      });
    const sound = (signature: Uint8Array) =>
      isReplicaSignature(Buffer.from(signature).toString("base64"));

    const honest = Buffer.from(sample.sign(payload), "base64");
    expect(sound(honest)).toBe(true);
    expect(verifies(honest)).toBe(true);
    // A signature is 64 bytes, no fewer and no more.
    expect(sound(honest.subarray(0, 63))).toBe(false);
    expect(sound(Buffer.concat([honest, Uint8Array.of(0)]))).toBe(false);

    // The holder of a key can choose the first half. With the neutral point
    // the second half is the challenge times the secret, and the equation
    // holds: one runtime takes the signature and another refuses it.
    const { scalar } = ed25519Secret(Buffer.from(sample.seed, "hex"));
    const chosen = (firstHalf: Uint8Array) =>
      Buffer.concat([
        firstHalf,
        ed25519Bytes(ed25519Scalar(ed25519Challenge(firstHalf, keyBytes, payload) * scalar)),
      ]);
    const neutral = Buffer.from(SMALL_ORDER_Y[1], "hex");
    expect(ed25519EquationHolds({ keyBytes, message: payload, signature: chosen(neutral) })).toBe(
      true,
    );
    expect(sound(chosen(neutral))).toBe(false);
    expect(verifies(chosen(neutral))).toBe(false);

    // Every point of small order is refused as a first half, with either sign of x.
    for (const hex of SMALL_ORDER_Y) {
      for (const signOfX of [0x00, 0x80]) {
        const firstHalf = Buffer.from(hex, "hex");
        firstHalf[31] = (firstHalf[31] ?? 0) | signOfX;
        expect(sound(chosen(firstHalf)), hex).toBe(false);
        expect(verifies(chosen(firstHalf)), hex).toBe(false);
      }
    }
    // The rule compares bytes, so 0 and 1 written above the field prime pass
    // it. They are no first half any signer writes, the equation between
    // points still holds for the second, and every runtime refuses both.
    for (const hex of ABOVE_THE_FIELD_PRIME) {
      const signature = chosen(Buffer.from(hex, "hex"));
      expect(sound(signature), hex).toBe(true);
      expect(verifies(signature), hex).toBe(false);
    }
    expect(
      ed25519EquationHolds({
        keyBytes,
        message: payload,
        signature: chosen(Buffer.from(ABOVE_THE_FIELD_PRIME[1], "hex")),
      }),
    ).toBe(true);
  });

  it("refuses a key and a first half of small order on a runtime that takes them", () => {
    const sample = artifactFormatVectorSigner("North");
    const spki = Buffer.from(sample.publicKey, "base64");
    const keyBytes = spki.subarray(12);
    const payload = new TextEncoder().encode("octant.replica-entry/2\nbody\n");
    const verifies = (publicKey: Uint8Array, signature: Uint8Array, message = payload) =>
      verifyReplicaEntrySignature({
        publicKeyBase64: Buffer.from(publicKey).toString("base64"),
        payload: message,
        signatureBase64: Buffer.from(signature).toString("base64"),
      });
    const keyObject = (publicKey: Uint8Array) =>
      createPublicKey({ key: Buffer.from(publicKey), format: "der", type: "spki" });
    const honest = Buffer.from(sample.sign(payload), "base64");
    const tampered = new TextEncoder().encode("octant.replica-entry/2\nother\n");

    // The verifier asks the runtime, so a runtime that took everything would
    // let a signature over other bytes through.
    runtime.verify = () => true;
    expect(verifies(spki, honest, tampered)).toBe(true);

    // The server's runtime works out the first half a signature calls for and
    // compares its bytes, whatever order the points have. This stands in for it.
    const onTheServer = ed25519VerifiesOnTheServerRuntime;
    runtime.verify = onTheServer;
    expect(verifies(spki, honest)).toBe(true);
    expect(verifies(spki, honest, tampered)).toBe(false);

    // The neutral point as a key: a pair nobody made signs any bytes at all
    // under it, with a first half the host has nothing against.
    const neutral = Buffer.from(SMALL_ORDER_Y[1], "hex");
    const noSecret = Buffer.concat([spki.subarray(0, 12), neutral]);
    for (const message of [payload, tampered]) {
      expect(onTheServer(message, keyObject(noSecret), SIGNED_BY_NOBODY)).toBe(true);
      expect(verifies(noSecret, SIGNED_BY_NOBODY, message)).toBe(false);
    }

    // The neutral point as a first half, under a key the host takes and
    // written by the holder of that key.
    const { scalar } = ed25519Secret(Buffer.from(sample.seed, "hex"));
    const chosen = Buffer.concat([
      neutral,
      ed25519Bytes(ed25519Scalar(ed25519Challenge(neutral, keyBytes, payload) * scalar)),
    ]);
    expect(onTheServer(payload, keyObject(spki), chosen)).toBe(true);
    expect(verifies(spki, chosen)).toBe(false);
  });

  it("refuses a signature from a different key", async () => {
    const store = memoryStore();
    const key = await createReplicaDeviceKey(store);
    const other = generateKeyPairSync("ed25519");
    const otherPublic = other.publicKey.export({ format: "der", type: "spki" });
    const signer = makeReplicaDeviceSigner(store, key.instanceId);
    const signature = signedText(await signer.sign(new TextEncoder().encode("bytes")));
    expect(
      verifyReplicaEntrySignature({
        publicKeyBase64: Buffer.from(otherPublic).toString("base64"),
        payload: new TextEncoder().encode("bytes"),
        signatureBase64: signature,
      }),
    ).toBe(false);
  });
});
