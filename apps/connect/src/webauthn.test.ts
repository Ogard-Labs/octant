import { describe, expect, test } from "bun:test";
import { generateKeyPairSync, type KeyObject, randomUUID } from "node:crypto";
import { type PasskeyChange, SYNCED_PASSKEY, TestAuthenticator } from "./connect.test-support.ts";
import {
  checkAssertion,
  type NewPasskey,
  type PasskeyCreation,
  passkeySignatureHolds,
  readNewPasskey,
} from "./webauthn.ts";

// From Web Authentication Level 3, sections 16.2, 16.10 and 16.11. None of the
// three has the user-verified flag, which this service always asks for.
const VECTORS = [
  {
    name: "ES256",
    algorithm: -7,
    challenge: "OcDnUhQXulTUPo3JUXT0I97pvzzYBP9tZchXyav01Ag",
    credentialId: "-R85HbTJsv3g6nAYnLo_tj9Xm6YSKzOtlP8-wzAIS-Q",
    publicKey:
      "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEr--hb5fKmy0j64bMtkCY0g25CFYGLrJJwzqbZy8m32GTCla4ei_KZjNLA0WKv4eXF8Esxo7XMpCvLiZkeWuSIA",
    authenticatorData: "v6vDdDKViwYzYNOtZGHJxHNa5_jt1GWSpeDwFFKy5LUZAAAAAA",
    clientDataJSON:
      '{"type":"webauthn.get","challenge":"OcDnUhQXulTUPo3JUXT0I97pvzzYBP9tZchXyav01Ag","origin":"https://example.org","crossOrigin":false}',
    signature:
      "MEYCIQD1Ck4uRAkknEqFO6NhKC8JhB303UVHoTqHeAIY3v_NOAIhAISArA8Lk1OBdPV1vxGh3V14xuSGAT-TcpXqE2U-Mx6H",
  },
  {
    name: "RS256",
    algorithm: -257,
    challenge: "KV9Z9fqP5ixayp4nYmx4yNo3aubYzS3SmuutYB4bxMU",
    credentialId: "mSoYrMg_Z1M2AMETiktMS9I23hNinPAl7RfLALALdN8",
    publicKey:
      "MIIB1TANBgkqhkiG9w0BAQEFAAOCAcIAMIIBvQKCAbQD____________________________________________________________________________________________________________________________________________________________________________________________________________________9_________________________________________________________________________________________________________________________________________________________-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABAgMBAAE",
    authenticatorData: "v6vDdDKViwYzYNOtZGHJxHNa5_jt1GWSpeDwFFKy5LUZAAAAAA",
    clientDataJSON:
      '{"type":"webauthn.get","challenge":"KV9Z9fqP5ixayp4nYmx4yNo3aubYzS3SmuutYB4bxMU","origin":"https://example.org","crossOrigin":false}',
    signature:
      "AQY9UtfDm01DL8cGPF2T5YK9yxaInNcfiI1n2IDqcwpChJjTvI4e4R8rHsvmwpKxGMVf-q3e-oytClTdE3xR8e7Gc_G7bE0XidaCaiIrItD1hfyQH9yTMhLledGZuJ1nKqRIkTM-ahNVU2Al6CslWQJWw1OCKbVXNwg7L2uTd-SeJHLxGVL3n90NoYC1_9kBtASajwgbtAcRvvdsYq7ZQ1cfLQV1MEy1SdaNiJL5UIajD5Nxau6Bj43AbpbA1eDtTPqf2Hc9kEZLaM8UD3mGZm_5yeMwKs0FNdYNdp9GXiq1fviqvIn8z-97oypkFUqLPSa-Ipj0cLjMU3fb49_UsLRfjwHmO95s_Ha2J3H5twqifPQBUsrZOqWs14T9S5D2duLqgo0L8kAK67quQVPlg49Tf4i2IoNGeCqTqJm-Zux33kWz788xHaYyHJLmsM0Rv-ZTvz6YzujjQfAtZ9u2-cmNnoF4CQz7W3D7xtVBWZrHlK4vHU3hKG7I3owtr3sdFchDjpDZJN9cGQRSIKTIQ4wbl5u-AWzz0O7sI8OZnUiCzGRbd23pMHVmEs3G3TmBYP8Cpg",
  },
  {
    name: "Ed25519",
    algorithm: -8,
    challenge: "iVlX4BxjOmmDSKLYoxpUt9sn6MHEOyCA15riGQJnv9I",
    credentialId: "zp-EDtllmVgM0UD7x7syMGM_UPYQQa_3Mwiuccqoor0",
    publicKey: "MCowBQYDK2VwAyEAROBt3TMcNqjcZnurUryuY0hskWql4znmrOuqhJNL-DI",
    authenticatorData: "v6vDdDKViwYzYNOtZGHJxHNa5_jt1GWSpeDwFFKy5LUBAAAAAA",
    clientDataJSON:
      '{"type":"webauthn.get","challenge":"iVlX4BxjOmmDSKLYoxpUt9sn6MHEOyCA15riGQJnv9I","origin":"https://example.org","crossOrigin":false}',
    signature:
      "9cWcfkbDT2-MwZcQHd-ZNPollfaOsZE6Y36EGeubpM_fxI-FOTvA1AsBHw1v7LCX1mB1JXEyI6DcDUU5k9rgCw",
  },
] as const;

const base64Url = (text: string) => Buffer.from(text, "utf8").toString("base64url");

describe("the published vectors", () => {
  test.each(VECTORS)("$name holds, and is refused for want of the person", (vector) => {
    const { algorithm, authenticatorData, challenge, credentialId, publicKey, signature } = vector;
    const said = {
      clientDataJSON: base64Url(vector.clientDataJSON),
      authenticatorData,
      signature,
    };
    const held: NewPasskey = { credentialId, publicKey, algorithm, backupEligible: false };
    expect(passkeySignatureHolds(held, said)).toBe(true);
    const other = { ...said, clientDataJSON: base64Url(`${vector.clientDataJSON} `) };
    expect(passkeySignatureHolds(held, other)).toBe(false);
    const eligible = (Buffer.from(authenticatorData, "base64url").readUInt8(32) & 0x08) !== 0;
    expect(
      checkAssertion({
        challenge,
        origin: "https://example.org",
        rpId: "example.org",
        accountId: "",
        held: { ...held, backupEligible: eligible },
        credential: { ...said, id: credentialId, userHandle: "" },
      }),
    ).toBeUndefined();
  });
});

const ORIGIN = "https://octant.example.com";
const asked = { challenge: "c".repeat(43), origin: ORIGIN, rpId: "octant.example.com" };
const accountId = randomUUID();
const creation = {
  challenge: asked.challenge,
  rp: { id: asked.rpId },
  user: { id: base64Url(accountId) },
};

function made(change: PasskeyChange = {}, laid: Partial<PasskeyCreation> = {}) {
  const passkey = new TestAuthenticator(ORIGIN);
  const credential = { ...passkey.create(creation, change), ...laid };
  return { passkey, held: readNewPasskey({ ...asked, credential }) };
}

/** Everything wrong about where, when or by whom: the same for a new passkey and for its use. */
const WRONG: ReadonlyArray<readonly [string, PasskeyChange]> = [
  ["was asked for something else", { client: { type: "payment.get" } }],
  ["answers another challenge", { client: { challenge: "d".repeat(43) } }],
  ["comes from another origin", { client: { origin: "https://octant.example.com:8443" } }],
  ["comes from inside another page", { client: { crossOrigin: true } }],
  ["names the page around it", { client: { topOrigin: ORIGIN } }],
  ["is for another site", { rpId: "example.com" }],
  ["was made with nobody there", { flags: SYNCED_PASSKEY & ~0x01 }],
  ["was not unlocked by the person", { flags: SYNCED_PASSKEY & ~0x04 }],
  ["is backed up and may not be", { flags: SYNCED_PASSKEY & ~0x08 }],
];

describe("signing in with a passkey", () => {
  function use(change: PasskeyChange = {}) {
    const { held, passkey } = made();
    if (held === undefined) throw new Error("No passkey.");
    return { ...asked, accountId, held, credential: passkey.get(asked, change) };
  }

  test("holds for the account it was made for", () => {
    const input = use();
    expect(checkAssertion(input)).toEqual({ credentialId: input.held.credentialId });
    expect(checkAssertion({ ...input, accountId: randomUUID() })).toBeUndefined();
    const nobody = { ...input.credential, userHandle: "" };
    expect(checkAssertion({ ...input, credential: nobody })).toBeUndefined();
  });

  test.each(WRONG)("is refused when it %s", (_what, change) => {
    expect(checkAssertion(use(change))).toBeUndefined();
  });

  test("is refused when it no longer says what it did about backups", () => {
    expect(checkAssertion(use({ flags: 0x05 }))).toBeUndefined();
  });

  test("is refused when a byte, the key or the passkey is another", () => {
    const input = use();
    const { authenticatorData, clientDataJSON, signature } = input.credential;
    const counted = Buffer.from(authenticatorData, "base64url");
    counted.writeUInt8(1, 36);
    const spaced = Buffer.concat([Buffer.from(clientDataJSON, "base64url"), Buffer.from(" ")]);
    for (const change of [
      { authenticatorData: counted.toString("base64url") },
      {
        authenticatorData: Buffer.from(authenticatorData, "base64url").toString("base64url", 0, 36),
      },
      { clientDataJSON: spaced.toString("base64url") },
      { clientDataJSON: base64Url("not JSON") },
      { clientDataJSON: base64Url("null") },
      { signature: signature.slice(0, -4) },
      { signature: "" },
      { id: new TestAuthenticator(ORIGIN).id },
    ]) {
      const credential = { ...input.credential, ...change };
      expect(checkAssertion({ ...input, credential })).toBeUndefined();
    }
    const other = made().held;
    if (other === undefined) throw new Error("No passkey.");
    const held = { ...input.held, publicKey: other.publicKey };
    expect(checkAssertion({ ...input, held })).toBeUndefined();
    expect(checkAssertion({ ...input, held: { ...input.held, algorithm: -257 } })).toBeUndefined();
  });
});

describe("a new passkey", () => {
  test("is kept with the key and the id its authenticator gave", () => {
    const { held, passkey } = made();
    expect(held).toMatchObject({ credentialId: passkey.id, algorithm: -7, backupEligible: true });
    expect(made({ flags: 0x45 }).held?.backupEligible).toBe(false);
  });

  test.each(WRONG)("is refused when it %s", (_what, change) => {
    const flags = change.flags === undefined ? {} : { flags: change.flags | 0x40 };
    expect(made({ ...change, ...flags }).held).toBeUndefined();
  });

  test("is refused without its own id in what the authenticator said", () => {
    expect(made({ flags: SYNCED_PASSKEY }).held).toBeUndefined();
    expect(made({}, { id: new TestAuthenticator(ORIGIN).id }).held).toBeUndefined();
    const data = Buffer.from(
      new TestAuthenticator(ORIGIN).create(creation).authenticatorData,
      "base64url",
    );
    for (const [length, id] of [
      [0, ""],
      [1024, Buffer.alloc(1024).toString("base64url")],
    ] as const) {
      const long = Buffer.concat([data.subarray(0, 53), Buffer.alloc(2 + 1024)]);
      long.writeUInt16BE(length, 53);
      const authenticatorData = long.toString("base64url");
      expect(made({}, { id, authenticatorData }).held).toBeUndefined();
    }
    const cut = data.subarray(0, 60).toString("base64url");
    expect(made({}, { authenticatorData: cut }).held).toBeUndefined();
  });

  test("is refused with a key of another kind than it says, or a weak one", () => {
    const spki = (pair: { readonly publicKey: KeyObject }) =>
      Buffer.from(pair.publicKey.export({ type: "spki", format: "der" })).toString("base64url");
    const p256 = spki(generateKeyPairSync("ec", { namedCurve: "P-256" }));
    const p384 = spki(generateKeyPairSync("ec", { namedCurve: "P-384" }));
    const ed25519 = spki(generateKeyPairSync("ed25519"));
    const rsa = (modulusLength: number, publicExponent = 65_537) =>
      spki(generateKeyPairSync("rsa", { modulusLength, publicExponent }));
    const rsa2048 = rsa(2048);
    const read = (algorithm: number, publicKey: string) =>
      made({}, { algorithm, publicKey }).held !== undefined;
    expect([read(-7, p256), read(-8, ed25519), read(-257, rsa2048)]).toEqual([true, true, true]);
    expect([
      read(-7, p384),
      read(-7, rsa2048),
      read(-8, p256),
      read(-257, ed25519),
      read(-257, rsa(1024)),
      read(-257, rsa(2048, 3)),
      read(-35, p384),
      read(-7, "AAAA"),
      read(-7, ""),
    ]).toEqual(Array.from({ length: 9 }, () => false));
  });
});
