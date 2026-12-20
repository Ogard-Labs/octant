/**
 * FIDO2 (CTAP 2.0 / 2.1) and CTAP1 / U2F protocol engine over a CTAPHID session.
 *
 * Implements W3C WebAuthn credential creation and assertion directly against
 * USB HID security keys: `getInfo`, ClientPIN Protocol 1 & 2 (ECDH P-256,
 * HKDF/SHA-256, AES-256-CBC, HMAC-SHA-256), built-in UV (biometric keys),
 * `setPIN`, `makeCredential`, `getAssertion`, `getNextAssertion`,
 * `allowCredentials` batching, COSE→SPKI export, and CTAP1/U2F fallback
 * (including `appid`).
 *
 * Nothing here logs or retains PINs, shared secrets, credential IDs, account
 * names, or relying party identifiers.
 */
import {
  createCipheriv,
  createDecipheriv,
  createECDH,
  createHash,
  createHmac,
  createPublicKey,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import type {
  BrowserPasskeyAssertion,
  BrowserPasskeyErrorName,
  BrowserPasskeyRegistration,
} from "./browserPasskeyBridge";
import {
  asCborArray,
  asCborBoolean,
  asCborBytes,
  asCborMap,
  asCborNumber,
  asCborString,
  cborMap,
  decodeCbor,
  decodeCborPrefix,
  encodeCbor,
  type CborMapKey,
  type CborValue,
} from "./fidoCbor";
import { CtapHidError, type CtapHidSession } from "./fidoCtapHid";

export const CTAP2_CMD = {
  makeCredential: 0x01,
  getAssertion: 0x02,
  getInfo: 0x04,
  clientPin: 0x06,
  getNextAssertion: 0x08,
} as const;

export const CTAP2_STATUS = {
  ok: 0x00,
  invalidCommand: 0x01,
  invalidParameter: 0x02,
  invalidLength: 0x03,
  credentialExcluded: 0x19,
  processing: 0x21,
  invalidCredential: 0x22,
  userActionPending: 0x23,
  operationPending: 0x24,
  noOperations: 0x25,
  unsupportedAlgorithm: 0x26,
  operationDenied: 0x27,
  keyStoreFull: 0x28,
  unsupportedOption: 0x2b,
  invalidOption: 0x2c,
  keepaliveCancel: 0x2d,
  noCredentials: 0x2e,
  userActionTimeout: 0x2f,
  notAllowed: 0x30,
  pinInvalid: 0x31,
  pinBlocked: 0x32,
  pinAuthInvalid: 0x33,
  pinAuthBlocked: 0x34,
  pinNotSet: 0x35,
  puatRequired: 0x36,
  pinPolicyViolation: 0x37,
  requestTooLarge: 0x39,
  actionTimeout: 0x3a,
  upRequired: 0x3b,
  uvBlocked: 0x3c,
  uvInvalid: 0x3f,
} as const;

const PIN_SUBCOMMAND = {
  getRetries: 0x01,
  getKeyAgreement: 0x02,
  setPin: 0x03,
  getPinToken: 0x05,
  getPinUvAuthTokenUsingUvWithPermissions: 0x06,
  getPinUvAuthTokenUsingPinWithPermissions: 0x09,
} as const;

const PIN_PERMISSION = {
  makeCredential: 0x01,
  getAssertion: 0x02,
} as const;

const U2F_SW = {
  noError: 0x9000,
  conditionsNotSatisfied: 0x6985,
  wrongData: 0x6a80,
} as const;

export interface Ctap2AuthenticatorInfo {
  readonly versions: ReadonlyArray<string>;
  readonly extensions: ReadonlyArray<string>;
  readonly aaguid: Uint8Array;
  readonly options: {
    readonly rk: boolean;
    readonly up: boolean;
    readonly uv: boolean | undefined;
    readonly clientPin: boolean | undefined;
    readonly pinUvAuthToken: boolean;
    readonly alwaysUv: boolean;
    readonly makeCredUvNotRqd: boolean;
  };
  readonly maxMsgSize: number;
  readonly pinUvAuthProtocols: ReadonlyArray<number>;
  readonly maxCredentialCountInList: number | undefined;
  readonly maxCredentialIdLength: number | undefined;
  readonly minPinLength: number;
  readonly transports: ReadonlyArray<string>;
}

export interface FidoAccountChoice {
  readonly credentialId: string;
  readonly displayName?: string;
  readonly name?: string;
}

export type FidoPinPromptResult =
  | { readonly status: "submitted"; readonly pin: string }
  | { readonly status: "cancelled" };

export type FidoAccountPromptResult =
  | { readonly status: "selected"; readonly index: number }
  | { readonly status: "cancelled" };

/** UI callbacks invoked by the CTAP2/U2F engine during one ceremony. */
export interface FidoCeremonyCallbacks {
  readonly onTouchNeeded: (reason: "touch" | "fingerprint") => void;
  readonly onProcessing: () => void;
  readonly requestPin: (details: {
    readonly mode: "enter" | "set";
    readonly minLength: number;
    readonly retriesRemaining?: number;
    readonly error?: "invalid-pin" | "pin-policy";
  }) => Promise<FidoPinPromptResult>;
  readonly selectAccount: (
    accounts: ReadonlyArray<FidoAccountChoice>,
  ) => Promise<FidoAccountPromptResult>;
}

export type FidoCeremonyOutcome<T> =
  | { readonly status: "ok"; readonly credential: T }
  | { readonly status: "no-credentials" }
  | { readonly status: "pin-blocked" }
  | { readonly status: "pin-auth-blocked" }
  | { readonly status: "cancelled" }
  | { readonly status: "error"; readonly name: BrowserPasskeyErrorName };

export interface FidoRegisterInput {
  readonly origin: string;
  readonly rpId: string;
  readonly rpName?: string;
  readonly challenge: Uint8Array;
  readonly user: {
    readonly id: Uint8Array;
    readonly name: string;
    readonly displayName?: string;
  };
  readonly pubKeyCredParams: ReadonlyArray<{ readonly type: "public-key"; readonly alg: number }>;
  readonly excludeCredentials: ReadonlyArray<{
    readonly type: "public-key";
    readonly id: Uint8Array;
    readonly transports?: ReadonlyArray<string>;
  }>;
  readonly residentKey: "required" | "preferred" | "discouraged";
  readonly userVerification: "required" | "preferred" | "discouraged";
  readonly attestation: "none" | "indirect" | "direct" | "enterprise";
  readonly credProps?: boolean;
}

export interface FidoSignInInput {
  readonly origin: string;
  readonly rpId: string;
  readonly challenge: Uint8Array;
  readonly allowCredentials: ReadonlyArray<{
    readonly type: "public-key";
    readonly id: Uint8Array;
    readonly transports?: ReadonlyArray<string>;
  }>;
  readonly userVerification: "required" | "preferred" | "discouraged";
  readonly appid?: string;
}

function sha256(data: Uint8Array): Uint8Array {
  return new Uint8Array(createHash("sha256").update(data).digest());
}

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64url");
}

function buildClientData(
  type: "webauthn.create" | "webauthn.get",
  origin: string,
  challenge: Uint8Array,
): { readonly jsonBytes: Uint8Array; readonly hash: Uint8Array } {
  const json = JSON.stringify({
    type,
    challenge: toBase64Url(challenge),
    origin,
    crossOrigin: false,
  });
  const jsonBytes = new TextEncoder().encode(json);
  return { jsonBytes, hash: sha256(jsonBytes) };
}

/** Query the authenticator's CTAP2 capabilities via `authenticatorGetInfo`. */
export async function ctap2GetInfo(
  session: CtapHidSession,
  signal?: AbortSignal,
): Promise<Ctap2AuthenticatorInfo> {
  const reply = await session.cbor(
    CTAP2_CMD.getInfo,
    undefined,
    signal === undefined ? {} : { signal },
  );
  if (reply.status !== CTAP2_STATUS.ok) {
    throw new Ctap2Error(reply.status, "authenticatorGetInfo failed.");
  }
  const decoded = asCborMap(decodeCbor(reply.data));
  if (decoded === undefined)
    throw new Ctap2Error(CTAP2_STATUS.invalidParameter, "Malformed getInfo.");
  const versions = (asCborArray(decoded.get(1)) ?? [])
    .map(asCborString)
    .filter((v): v is string => v !== undefined);
  const extensions = (asCborArray(decoded.get(2)) ?? [])
    .map(asCborString)
    .filter((v): v is string => v !== undefined);
  const aaguid = asCborBytes(decoded.get(3)) ?? new Uint8Array(16);
  const optionsMap = asCborMap(decoded.get(4));
  const pinProtocols = (asCborArray(decoded.get(6)) ?? [])
    .map(asCborNumber)
    .filter((v): v is number => v === 1 || v === 2);
  const transports = (asCborArray(decoded.get(9)) ?? [])
    .map(asCborString)
    .filter((v): v is string => v !== undefined);
  return {
    versions,
    extensions,
    aaguid,
    options: {
      rk: asCborBoolean(optionsMap?.get("rk")) === true,
      up: asCborBoolean(optionsMap?.get("up")) !== false,
      uv: asCborBoolean(optionsMap?.get("uv")),
      clientPin: asCborBoolean(optionsMap?.get("clientPin")),
      pinUvAuthToken: asCborBoolean(optionsMap?.get("pinUvAuthToken")) === true,
      alwaysUv: asCborBoolean(optionsMap?.get("alwaysUv")) === true,
      makeCredUvNotRqd: asCborBoolean(optionsMap?.get("makeCredUvNotRqd")) === true,
    },
    maxMsgSize: asCborNumber(decoded.get(5)) ?? 1024,
    pinUvAuthProtocols: pinProtocols.length > 0 ? pinProtocols : [1],
    maxCredentialCountInList: asCborNumber(decoded.get(7)),
    maxCredentialIdLength: asCborNumber(decoded.get(8)),
    minPinLength: Math.max(4, asCborNumber(decoded.get(13)) ?? 4),
    transports,
  };
}

export class Ctap2Error extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "Ctap2Error";
    this.status = status;
  }
}

type PinProtocol = 1 | 2;

function choosePinProtocol(info: Ctap2AuthenticatorInfo): PinProtocol {
  // CTAP2 orders `pinUvAuthProtocols` from most-preferred to least-preferred.
  for (const protocol of info.pinUvAuthProtocols) {
    if (protocol === 2 || protocol === 1) return protocol;
  }
  return 1;
}

interface PinAgreement {
  readonly protocol: PinProtocol;
  readonly platformCoseKey: ReadonlyMap<CborMapKey, CborValue>;
  readonly sharedSecret: Uint8Array;
  readonly encrypt: (plaintext: Uint8Array) => Uint8Array;
  readonly decrypt: (ciphertext: Uint8Array) => Uint8Array;
  readonly authenticateShared: (message: Uint8Array) => Uint8Array;
  readonly authenticateToken: (token: Uint8Array, message: Uint8Array) => Uint8Array;
  readonly wipe: () => void;
}

/** Establish an ephemeral ECDH P-256 shared secret for CTAP2 PIN Protocol 1 or 2. */
export async function establishPinAgreement(
  session: CtapHidSession,
  protocol: PinProtocol,
  signal?: AbortSignal,
): Promise<PinAgreement> {
  const reply = await session.cbor(
    CTAP2_CMD.clientPin,
    encodeCbor(
      cborMap([
        [1, protocol],
        [2, PIN_SUBCOMMAND.getKeyAgreement],
      ]),
    ),
    signal === undefined ? {} : { signal },
  );
  if (reply.status !== CTAP2_STATUS.ok) {
    throw new Ctap2Error(reply.status, "authenticatorClientPIN getKeyAgreement failed.");
  }
  const map = asCborMap(decodeCbor(reply.data));
  const peerKey = asCborMap(map?.get(1));
  const peerX = asCborBytes(peerKey?.get(-2));
  const peerY = asCborBytes(peerKey?.get(-3));
  if (
    peerX === undefined ||
    peerY === undefined ||
    peerX.byteLength !== 32 ||
    peerY.byteLength !== 32
  ) {
    throw new Ctap2Error(CTAP2_STATUS.invalidParameter, "Malformed authenticator keyAgreement.");
  }

  const ecdh = createECDH("prime256v1");
  const pub = ecdh.generateKeys();
  if (pub.byteLength !== 65 || pub[0] !== 0x04) {
    throw new Ctap2Error(CTAP2_STATUS.invalidParameter, "Unexpected P-256 key encoding.");
  }
  const platformX = new Uint8Array(pub.subarray(1, 33));
  const platformY = new Uint8Array(pub.subarray(33, 65));
  const platformCoseKey = cborMap([
    [1, 2], // kty: EC2
    [3, -25], // alg: ECDH-ES+HKDF-256
    [-1, 1], // crv: P-256
    [-2, platformX],
    [-3, platformY],
  ]);

  const peerUncompressed = new Uint8Array(65);
  peerUncompressed[0] = 0x04;
  peerUncompressed.set(peerX, 1);
  peerUncompressed.set(peerY, 33);
  const rawZ = new Uint8Array(ecdh.computeSecret(peerUncompressed));

  if (protocol === 1) {
    const sharedSecret = sha256(rawZ);
    rawZ.fill(0);
    const zeroIv = new Uint8Array(16);
    return {
      protocol,
      platformCoseKey,
      sharedSecret,
      encrypt: (plaintext) => {
        const cipher = createCipheriv("aes-256-cbc", sharedSecret, zeroIv);
        cipher.setAutoPadding(false);
        return new Uint8Array(Buffer.concat([cipher.update(plaintext), cipher.final()]));
      },
      decrypt: (ciphertext) => {
        const decipher = createDecipheriv("aes-256-cbc", sharedSecret, zeroIv);
        decipher.setAutoPadding(false);
        return new Uint8Array(Buffer.concat([decipher.update(ciphertext), decipher.final()]));
      },
      authenticateShared: (message) =>
        new Uint8Array(createHmac("sha256", sharedSecret).update(message).digest().subarray(0, 16)),
      authenticateToken: (token, message) =>
        new Uint8Array(createHmac("sha256", token).update(message).digest().subarray(0, 16)),
      wipe: () => {
        sharedSecret.fill(0);
      },
    };
  }

  // PIN/UV Auth Protocol Two (CTAP 2.1 §6.5.7): HKDF-SHA-256 derives distinct
  // 32-byte HMAC and AES keys; AES-256-CBC prepends a fresh 16-byte random IV.
  const salt = new Uint8Array(32);
  const hmacKey = new Uint8Array(
    hkdfSync("sha256", rawZ, salt, Buffer.from("CTAP2 HMAC key", "utf8"), 32),
  );
  const aesKey = new Uint8Array(
    hkdfSync("sha256", rawZ, salt, Buffer.from("CTAP2 AES key", "utf8"), 32),
  );
  rawZ.fill(0);
  const sharedSecret = new Uint8Array(64);
  sharedSecret.set(hmacKey, 0);
  sharedSecret.set(aesKey, 32);

  return {
    protocol,
    platformCoseKey,
    sharedSecret,
    encrypt: (plaintext) => {
      const iv = new Uint8Array(randomBytes(16));
      const cipher = createCipheriv("aes-256-cbc", aesKey, iv);
      cipher.setAutoPadding(false);
      const ct = Buffer.concat([cipher.update(plaintext), cipher.final()]);
      const out = new Uint8Array(16 + ct.byteLength);
      out.set(iv, 0);
      out.set(ct, 16);
      return out;
    },
    decrypt: (ciphertext) => {
      if (ciphertext.byteLength < 32 || (ciphertext.byteLength - 16) % 16 !== 0) {
        throw new Ctap2Error(CTAP2_STATUS.invalidLength, "Invalid Protocol 2 ciphertext.");
      }
      const iv = ciphertext.subarray(0, 16);
      const ct = ciphertext.subarray(16);
      const decipher = createDecipheriv("aes-256-cbc", aesKey, iv);
      decipher.setAutoPadding(false);
      return new Uint8Array(Buffer.concat([decipher.update(ct), decipher.final()]));
    },
    authenticateShared: (message) =>
      new Uint8Array(createHmac("sha256", hmacKey).update(message).digest()),
    authenticateToken: (token, message) =>
      new Uint8Array(createHmac("sha256", token).update(message).digest()),
    wipe: () => {
      hmacKey.fill(0);
      aesKey.fill(0);
      sharedSecret.fill(0);
    },
  };
}

async function getPinRetries(
  session: CtapHidSession,
  protocol: PinProtocol,
  signal?: AbortSignal,
): Promise<number | undefined> {
  const reply = await session.cbor(
    CTAP2_CMD.clientPin,
    encodeCbor(
      cborMap([
        [1, protocol],
        [2, PIN_SUBCOMMAND.getRetries],
      ]),
    ),
    signal === undefined ? {} : { signal },
  );
  if (reply.status !== CTAP2_STATUS.ok) return undefined;
  const map = asCborMap(decodeCbor(reply.data));
  return asCborNumber(map?.get(3));
}

type PinTokenOutcome =
  | { readonly status: "token"; readonly token: Uint8Array; readonly protocol: PinProtocol }
  | { readonly status: "uv-option" }
  | { readonly status: "pin-blocked" }
  | { readonly status: "pin-auth-blocked" }
  | { readonly status: "cancelled" }
  | { readonly status: "error"; readonly name: BrowserPasskeyErrorName };

type Ctap2Auth =
  | { readonly kind: "none" }
  | { readonly kind: "uv-option" }
  | { readonly kind: "token"; readonly token: Uint8Array; readonly protocol: PinProtocol };

function isCtap2AuthRejection(status: number): boolean {
  return (
    status === CTAP2_STATUS.puatRequired ||
    status === CTAP2_STATUS.pinAuthInvalid ||
    status === CTAP2_STATUS.pinNotSet
  );
}

/** Acquire a `pinUvAuthToken` via built-in UV (biometric) or interactive PIN entry. */
async function acquirePinUvAuth(
  session: CtapHidSession,
  info: Ctap2AuthenticatorInfo,
  permission: number,
  rpId: string,
  callbacks: FidoCeremonyCallbacks,
  signal?: AbortSignal,
): Promise<PinTokenOutcome> {
  const protocol = choosePinProtocol(info);

  // 1. Prefer built-in UV (e.g. fingerprint sensor on YubiKey Bio) when enrolled.
  if (info.options.uv === true) {
    if (!info.options.pinUvAuthToken) return { status: "uv-option" };
    const agreement = await establishPinAgreement(session, protocol, signal);
    try {
      const reply = await session.cbor(
        CTAP2_CMD.clientPin,
        encodeCbor(
          cborMap([
            [1, protocol],
            [2, PIN_SUBCOMMAND.getPinUvAuthTokenUsingUvWithPermissions],
            [3, agreement.platformCoseKey],
            [9, permission],
            [10, rpId],
          ]),
        ),
        {
          ...(signal === undefined ? {} : { signal }),
          onKeepalive: (status) => {
            if (status === "up-needed") callbacks.onTouchNeeded("fingerprint");
            else callbacks.onProcessing();
          },
        },
      );
      if (reply.status === CTAP2_STATUS.ok) {
        const map = asCborMap(decodeCbor(reply.data));
        const encToken = asCborBytes(map?.get(2));
        if (encToken === undefined) return { status: "error", name: "NotAllowedError" };
        return { status: "token", token: agreement.decrypt(encToken), protocol };
      }
      if (reply.status === CTAP2_STATUS.keepaliveCancel) return { status: "cancelled" };
      // Fall through to PIN if built-in UV failed/blocked and PIN is configured.
      if (
        (reply.status !== CTAP2_STATUS.uvBlocked && reply.status !== CTAP2_STATUS.uvInvalid) ||
        info.options.clientPin !== true
      ) {
        return { status: "error", name: "NotAllowedError" };
      }
    } finally {
      agreement.wipe();
    }
  }

  // 2. If the key supports PIN but none is set yet, let the user create one.
  let pinSet = info.options.clientPin === true;
  if (!pinSet && info.options.clientPin === false) {
    let policyError: "pin-policy" | undefined;
    while (!pinSet) {
      const answer = await callbacks.requestPin({
        mode: "set",
        minLength: info.minPinLength,
        ...(policyError === undefined ? {} : { error: policyError }),
      });
      if (answer.status === "cancelled") return { status: "cancelled" };
      const pinBytes = new TextEncoder().encode(answer.pin);
      if (pinBytes.byteLength < info.minPinLength || pinBytes.byteLength > 63) {
        pinBytes.fill(0);
        policyError = "pin-policy";
        continue;
      }
      const paddedPin = new Uint8Array(64);
      paddedPin.set(pinBytes, 0);
      pinBytes.fill(0);
      const agreement = await establishPinAgreement(session, protocol, signal);
      try {
        const newPinEnc = agreement.encrypt(paddedPin);
        const pinUvAuthParam = agreement.authenticateShared(newPinEnc);
        const reply = await session.cbor(
          CTAP2_CMD.clientPin,
          encodeCbor(
            cborMap([
              [1, protocol],
              [2, PIN_SUBCOMMAND.setPin],
              [3, agreement.platformCoseKey],
              [4, pinUvAuthParam],
              [5, newPinEnc],
            ]),
          ),
          signal === undefined ? {} : { signal },
        );
        if (reply.status === CTAP2_STATUS.ok) {
          pinSet = true;
          // Immediately exchange the newly-set PIN for a token without prompting twice.
          const exchanged = await exchangePinForToken(
            session,
            info,
            protocol,
            answer.pin,
            permission,
            rpId,
            signal,
          );
          return exchanged.status === "invalid-pin"
            ? { status: "error", name: "NotAllowedError" }
            : exchanged;
        }
        if (reply.status === CTAP2_STATUS.pinPolicyViolation) {
          policyError = "pin-policy";
          continue;
        }
        return { status: "error", name: "NotAllowedError" };
      } finally {
        paddedPin.fill(0);
        agreement.wipe();
      }
    }
  }

  // Neither built-in UV nor ClientPIN is supported on this authenticator.
  if (!pinSet) return { status: "error", name: "NotSupportedError" };

  // 3. Prompt for existing PIN with retry feedback until verified, blocked, or cancelled.
  let retriesRemaining = await getPinRetries(session, protocol, signal);
  if (retriesRemaining === 0) return { status: "pin-blocked" };
  let error: "invalid-pin" | undefined;

  while (true) {
    const answer = await callbacks.requestPin({
      mode: "enter",
      minLength: info.minPinLength,
      ...(retriesRemaining === undefined ? {} : { retriesRemaining }),
      ...(error === undefined ? {} : { error }),
    });
    if (answer.status === "cancelled") return { status: "cancelled" };

    const result = await exchangePinForToken(
      session,
      info,
      protocol,
      answer.pin,
      permission,
      rpId,
      signal,
    );
    if (
      result.status === "token" ||
      result.status === "pin-blocked" ||
      result.status === "pin-auth-blocked"
    ) {
      return result;
    }
    if (result.status === "invalid-pin") {
      retriesRemaining = await getPinRetries(session, protocol, signal);
      if (retriesRemaining === 0) return { status: "pin-blocked" };
      error = "invalid-pin";
      continue;
    }
    return { status: "error", name: "NotAllowedError" };
  }
}

async function exchangePinForToken(
  session: CtapHidSession,
  info: Ctap2AuthenticatorInfo,
  protocol: PinProtocol,
  pin: string,
  permission: number,
  rpId: string,
  signal?: AbortSignal,
): Promise<
  | { readonly status: "token"; readonly token: Uint8Array; readonly protocol: PinProtocol }
  | { readonly status: "invalid-pin" }
  | { readonly status: "pin-blocked" }
  | { readonly status: "pin-auth-blocked" }
  | { readonly status: "error"; readonly name: BrowserPasskeyErrorName }
> {
  const pinBytes = new TextEncoder().encode(pin);
  const pinHash = sha256(pinBytes).subarray(0, 16);
  pinBytes.fill(0);

  const agreement = await establishPinAgreement(session, protocol, signal);
  try {
    const pinHashEnc = agreement.encrypt(pinHash);
    const usePermissions = info.options.pinUvAuthToken;
    const sendSubcommand = (subcommand: number) =>
      session.cbor(
        CTAP2_CMD.clientPin,
        encodeCbor(
          subcommand === PIN_SUBCOMMAND.getPinUvAuthTokenUsingPinWithPermissions
            ? cborMap([
                [1, protocol],
                [2, subcommand],
                [3, agreement.platformCoseKey],
                [6, pinHashEnc],
                [9, permission],
                [10, rpId],
              ])
            : cborMap([
                [1, protocol],
                [2, subcommand],
                [3, agreement.platformCoseKey],
                [6, pinHashEnc],
              ]),
        ),
        signal === undefined ? {} : { signal },
      );

    let reply = await sendSubcommand(
      usePermissions
        ? PIN_SUBCOMMAND.getPinUvAuthTokenUsingPinWithPermissions
        : PIN_SUBCOMMAND.getPinToken,
    );
    // CTAP 2.1_PRE authenticators sometimes advertise `pinUvAuthToken` without 0x09.
    if (
      usePermissions &&
      (reply.status === CTAP2_STATUS.invalidCommand ||
        reply.status === CTAP2_STATUS.unsupportedOption)
    ) {
      reply = await sendSubcommand(PIN_SUBCOMMAND.getPinToken);
    }

    if (reply.status === CTAP2_STATUS.ok) {
      const map = asCborMap(decodeCbor(reply.data));
      const encToken = asCborBytes(map?.get(2));
      if (encToken === undefined) return { status: "error", name: "NotAllowedError" };
      return { status: "token", token: agreement.decrypt(encToken), protocol };
    }
    if (reply.status === CTAP2_STATUS.pinInvalid) return { status: "invalid-pin" };
    if (reply.status === CTAP2_STATUS.pinBlocked) return { status: "pin-blocked" };
    if (reply.status === CTAP2_STATUS.pinAuthBlocked) return { status: "pin-auth-blocked" };
    return { status: "error", name: "NotAllowedError" };
  } finally {
    pinHash.fill(0);
    agreement.wipe();
  }
}

function authenticatePinToken(
  protocol: PinProtocol,
  token: Uint8Array,
  clientDataHash: Uint8Array,
): Uint8Array {
  const mac = createHmac("sha256", token).update(clientDataHash).digest();
  return new Uint8Array(protocol === 1 ? mac.subarray(0, 16) : mac);
}

/** Export a COSE_Key CBOR map to SubjectPublicKeyInfo DER bytes and algorithm id. */
export function coseKeyToSpki(coseKey: ReadonlyMap<CborMapKey, CborValue>): {
  readonly spki: Uint8Array;
  readonly algorithm: number;
} {
  const kty = asCborNumber(coseKey.get(1));
  const alg = asCborNumber(coseKey.get(3));
  if (kty === undefined || alg === undefined) {
    throw new Ctap2Error(CTAP2_STATUS.invalidParameter, "COSE key missing kty or alg.");
  }

  if (kty === 2) {
    // EC2 (P-256, P-384, P-521)
    const crvNum = asCborNumber(coseKey.get(-1));
    const x = asCborBytes(coseKey.get(-2));
    const y = asCborBytes(coseKey.get(-3));
    const crv =
      crvNum === 1 ? "P-256" : crvNum === 2 ? "P-384" : crvNum === 3 ? "P-521" : undefined;
    if (crv === undefined || x === undefined || y === undefined) {
      throw new Ctap2Error(CTAP2_STATUS.unsupportedAlgorithm, "Unsupported EC2 COSE key.");
    }
    const key = createPublicKey({
      key: { kty: "EC", crv, x: toBase64Url(x), y: toBase64Url(y) },
      format: "jwk",
    });
    return { spki: new Uint8Array(key.export({ type: "spki", format: "der" })), algorithm: alg };
  }

  if (kty === 1) {
    // OKP (Ed25519)
    const crvNum = asCborNumber(coseKey.get(-1));
    const x = asCborBytes(coseKey.get(-2));
    if (crvNum !== 6 || x === undefined) {
      throw new Ctap2Error(CTAP2_STATUS.unsupportedAlgorithm, "Unsupported OKP COSE key.");
    }
    const key = createPublicKey({
      key: { kty: "OKP", crv: "Ed25519", x: toBase64Url(x) },
      format: "jwk",
    });
    return { spki: new Uint8Array(key.export({ type: "spki", format: "der" })), algorithm: alg };
  }

  if (kty === 3) {
    // RSA
    const n = asCborBytes(coseKey.get(-1));
    const e = asCborBytes(coseKey.get(-2));
    if (n === undefined || e === undefined) {
      throw new Ctap2Error(CTAP2_STATUS.unsupportedAlgorithm, "Unsupported RSA COSE key.");
    }
    const key = createPublicKey({
      key: { kty: "RSA", n: toBase64Url(n), e: toBase64Url(e) },
      format: "jwk",
    });
    return { spki: new Uint8Array(key.export({ type: "spki", format: "der" })), algorithm: alg };
  }

  throw new Ctap2Error(
    CTAP2_STATUS.unsupportedAlgorithm,
    `Unsupported COSE key type ${String(kty)}.`,
  );
}

function parseAttestedAuthData(authData: Uint8Array): {
  readonly credentialId: Uint8Array;
  readonly spki: Uint8Array;
  readonly algorithm: number;
} {
  if (authData.byteLength < 55) {
    throw new Ctap2Error(CTAP2_STATUS.invalidLength, "Attested authenticatorData too short.");
  }
  const flags = authData[32] ?? 0;
  if ((flags & 0x40) === 0) {
    throw new Ctap2Error(CTAP2_STATUS.invalidParameter, "Missing attested credential data flag.");
  }
  const view = new DataView(authData.buffer, authData.byteOffset, authData.byteLength);
  const credIdLen = view.getUint16(53, false);
  const coseOffset = 55 + credIdLen;
  if (coseOffset >= authData.byteLength) {
    throw new Ctap2Error(CTAP2_STATUS.invalidLength, "Credential ID exceeds authenticatorData.");
  }
  const credentialId = authData.slice(55, coseOffset);
  const { value } = decodeCborPrefix(authData, coseOffset);
  const coseKey = asCborMap(value);
  if (coseKey === undefined) {
    throw new Ctap2Error(CTAP2_STATUS.invalidParameter, "Malformed COSE public key in authData.");
  }
  const { spki, algorithm } = coseKeyToSpki(coseKey);
  return { credentialId, spki, algorithm };
}

function credentialDescriptorEncodedSize(id: Uint8Array): number {
  return encodeCbor(
    cborMap([
      ["id", id],
      ["type", "public-key"],
    ]),
  ).byteLength;
}

/**
 * Partition credentials into batches that obey both the authenticator's
 * `maxCredentialCountInList` and its `maxMsgSize` CBOR byte budget.
 */
function chunkCredentials<T extends { readonly id: Uint8Array }>(
  list: ReadonlyArray<T>,
  limits: {
    readonly maxCount: number | undefined;
    readonly maxPayloadBytes: number;
  },
): ReadonlyArray<ReadonlyArray<T>> {
  if (list.length === 0 || limits.maxPayloadBytes <= 0) return [];
  const maxCount =
    limits.maxCount !== undefined && limits.maxCount > 0 ? limits.maxCount : list.length;
  const chunks: Array<Array<T>> = [];
  let current: Array<T> = [];
  let currentBytes = 0;

  for (const entry of list) {
    const entryBytes = credentialDescriptorEncodedSize(entry.id);
    // Drop individual descriptors that cannot fit even as a single-item list.
    if (entryBytes > limits.maxPayloadBytes) continue;
    if (
      current.length > 0 &&
      (current.length >= maxCount || currentBytes + entryBytes > limits.maxPayloadBytes)
    ) {
      chunks.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(entry);
    currentBytes += entryBytes;
  }
  if (current.length > 0) chunks.push(current);
  return chunks;
}

/** Compute the remaining CBOR byte budget for a credential list inside `maxMsgSize`. */
function credentialListByteBudget(
  maxMsgSize: number,
  baseRequestWithoutList: ReadonlyMap<CborMapKey, CborValue>,
): number {
  // Reserve 1 byte CTAP2 command + encoded base map + key/array header (6 bytes)
  // + headroom for pinUvAuthParam (35 bytes) and pinUvAuthProtocol (2 bytes).
  const overhead = 1 + encodeCbor(baseRequestWithoutList).byteLength + 48;
  return Math.max(0, maxMsgSize - overhead);
}

function filterCredentialsByIdLength<T extends { readonly id: Uint8Array }>(
  list: ReadonlyArray<T>,
  maxLength: number | undefined,
): ReadonlyArray<T> {
  if (maxLength === undefined || maxLength <= 0) return list;
  return list.filter((entry) => entry.id.byteLength <= maxLength);
}

/** Run a full WebAuthn registration ceremony on one opened FIDO security key. */
export async function fidoRegister(
  session: CtapHidSession,
  input: FidoRegisterInput,
  callbacks: FidoCeremonyCallbacks,
  signal?: AbortSignal,
): Promise<FidoCeremonyOutcome<BrowserPasskeyRegistration>> {
  const { jsonBytes, hash: clientDataHash } = buildClientData(
    "webauthn.create",
    input.origin,
    input.challenge,
  );

  // CTAP1/U2F-only keys (without CBOR capability) fall back to U2F_REGISTER,
  // which only ever produces ES256 (-7) credentials.
  if (!session.info.supportsCbor) {
    if (!session.info.supportsU2f) return { status: "error", name: "NotSupportedError" };
    if (
      input.pubKeyCredParams.length > 0 &&
      !input.pubKeyCredParams.some((param) => param.alg === -7)
    ) {
      return { status: "error", name: "NotSupportedError" };
    }
    if (input.residentKey === "required" || input.userVerification === "required") {
      return { status: "error", name: "NotSupportedError" };
    }
    return await u2fRegister(session, input, jsonBytes, clientDataHash, callbacks, signal);
  }

  const info = await ctap2GetInfo(session, signal);
  if (input.residentKey === "required" && !info.options.rk) {
    return { status: "error", name: "NotSupportedError" };
  }
  const rk =
    input.residentKey === "required" || (input.residentKey === "preferred" && info.options.rk);

  const uvNeeded =
    input.userVerification === "required" ||
    info.options.alwaysUv ||
    (input.userVerification !== "discouraged" &&
      (info.options.uv === true || info.options.clientPin === true)) ||
    (rk && info.options.clientPin === true && !info.options.makeCredUvNotRqd);

  const allowedParams =
    input.pubKeyCredParams.length > 0
      ? input.pubKeyCredParams
      : [
          { type: "public-key" as const, alg: -7 },
          { type: "public-key" as const, alg: -257 },
        ];
  const filteredExclude = filterCredentialsByIdLength(
    input.excludeCredentials,
    info.maxCredentialIdLength,
  );
  const makeCredBase = cborMap([
    [1, clientDataHash],
    [
      2,
      cborMap([
        ["id", input.rpId],
        ["name", input.rpName ?? input.rpId],
      ]),
    ],
    [
      3,
      cborMap([
        ["id", input.user.id],
        ["name", input.user.name],
        ["displayName", input.user.displayName ?? input.user.name],
      ]),
    ],
    [
      4,
      allowedParams.map((param) =>
        cborMap([
          ["alg", param.alg],
          ["type", param.type],
        ]),
      ),
    ],
    [7, cborMap([["rk", rk]])],
  ]);
  const probeBase = cborMap([
    [1, input.rpId],
    [2, clientDataHash],
    [5, cborMap([["up", false]])],
  ]);
  const makeCredExcludeBudget = credentialListByteBudget(info.maxMsgSize, makeCredBase);
  const inlineExcludeChunks = chunkCredentials(filteredExclude, {
    maxCount: info.maxCredentialCountInList,
    maxPayloadBytes: makeCredExcludeBudget,
  });
  const canInlineAllExcluded =
    inlineExcludeChunks.length === 1 &&
    (inlineExcludeChunks[0]?.length ?? 0) === filteredExclude.length;
  let inlineExclude: ReadonlyArray<{ readonly id: Uint8Array }> = canInlineAllExcluded
    ? (inlineExcludeChunks[0] ?? [])
    : [];
  // If excludeList had to be split or shrunk to fit `makeCredential` within
  // `maxMsgSize`, probe chunks silently via `getAssertion(up=false)` first.
  const excludeProbeChunks = canInlineAllExcluded
    ? []
    : chunkCredentials(filteredExclude, {
        maxCount: info.maxCredentialCountInList,
        maxPayloadBytes: credentialListByteBudget(info.maxMsgSize, probeBase),
      });

  const attemptMakeCredential = async (
    auth: Ctap2Auth,
    excludeList: ReadonlyArray<{ readonly id: Uint8Array }>,
  ) => {
    const pinUvAuthParam =
      auth.kind === "token"
        ? authenticatePinToken(auth.protocol, auth.token, clientDataHash)
        : undefined;

    const optionsEntries: Array<readonly [string, boolean]> = [];
    if (rk) optionsEntries.push(["rk", true]);
    if (auth.kind === "uv-option") optionsEntries.push(["uv", true]);

    const request = cborMap([
      [1, clientDataHash],
      [
        2,
        cborMap([
          ["id", input.rpId],
          ["name", input.rpName ?? input.rpId],
        ]),
      ],
      [
        3,
        cborMap([
          ["id", input.user.id],
          ["name", input.user.name],
          ["displayName", input.user.displayName ?? input.user.name],
        ]),
      ],
      [
        4,
        allowedParams.map((param) =>
          cborMap([
            ["alg", param.alg],
            ["type", param.type],
          ]),
        ),
      ],
      [
        5,
        excludeList.length > 0
          ? excludeList.map((cred) =>
              cborMap([
                ["id", cred.id],
                ["type", "public-key"],
              ]),
            )
          : undefined,
      ],
      [7, optionsEntries.length > 0 ? cborMap(optionsEntries) : undefined],
      [8, pinUvAuthParam],
      [9, auth.kind === "token" ? auth.protocol : undefined],
    ]);

    return await session.cbor(CTAP2_CMD.makeCredential, encodeCbor(request), {
      ...(signal === undefined ? {} : { signal }),
      onKeepalive: (status) => {
        if (status === "up-needed") {
          callbacks.onTouchNeeded(auth.kind === "uv-option" ? "fingerprint" : "touch");
        } else {
          callbacks.onProcessing();
        }
      },
    });
  };

  let tokenToWipe: Uint8Array | undefined;
  try {
    const acquireAuth = async (
      permission: number,
    ): Promise<
      | { readonly status: "ready"; readonly auth: Ctap2Auth }
      | Exclude<FidoCeremonyOutcome<never>, { readonly status: "ok" }>
    > => {
      const uv = await acquirePinUvAuth(session, info, permission, input.rpId, callbacks, signal);
      if (uv.status === "token") {
        tokenToWipe?.fill(0);
        tokenToWipe = uv.token;
        return {
          status: "ready",
          auth: { kind: "token", token: uv.token, protocol: uv.protocol },
        };
      }
      if (uv.status === "uv-option") {
        return { status: "ready", auth: { kind: "uv-option" } };
      }
      return uv;
    };

    // Pass 1: if excludeCredentials had to be chunked, probe silently without UV first
    // so an already-registered key fails fast without prompting for a PIN.
    const inconclusiveExcludeChunks: Array<ReadonlyArray<{ readonly id: Uint8Array }>> = [];
    let anyProbeNeededAuth = false;
    for (const chunk of excludeProbeChunks) {
      const probe = await silentProbeAssertion(
        session,
        input.rpId,
        clientDataHash,
        chunk,
        signal === undefined ? {} : { signal },
      );
      if (probe.outcome === "found") return { status: "error", name: "InvalidStateError" };
      if (probe.status === CTAP2_STATUS.keepaliveCancel) return { status: "cancelled" };
      if (probe.outcome === "inconclusive") {
        inconclusiveExcludeChunks.push(chunk);
        if (isCtap2AuthRejection(probe.status)) anyProbeNeededAuth = true;
      }
    }

    let auth: Ctap2Auth = { kind: "none" };
    if (uvNeeded || anyProbeNeededAuth) {
      const permission =
        inconclusiveExcludeChunks.length > 0
          ? PIN_PERMISSION.makeCredential | PIN_PERMISSION.getAssertion
          : PIN_PERMISSION.makeCredential;
      const acquired = await acquireAuth(permission);
      if (acquired.status !== "ready") return acquired;
      auth = acquired.auth;
    }

    // Pass 2: resolve any inconclusive exclusion chunks before creating a credential so
    // an excluded credential can never be silently skipped.
    let usedAuthForExcludeProbe = false;
    if (inconclusiveExcludeChunks.length > 0) {
      let stillInconclusive: ReadonlyArray<ReadonlyArray<{ readonly id: Uint8Array }>> =
        inconclusiveExcludeChunks;

      if (auth.kind === "token") {
        usedAuthForExcludeProbe = true;
        const remaining: Array<ReadonlyArray<{ readonly id: Uint8Array }>> = [];
        for (const chunk of inconclusiveExcludeChunks) {
          const probe = await silentProbeAssertion(session, input.rpId, clientDataHash, chunk, {
            auth,
            ...(signal === undefined ? {} : { signal }),
          });
          if (probe.outcome === "found") return { status: "error", name: "InvalidStateError" };
          if (probe.status === CTAP2_STATUS.keepaliveCancel) return { status: "cancelled" };
          if (probe.outcome === "inconclusive") remaining.push(chunk);
        }
        stillInconclusive = remaining;
      }

      if (stillInconclusive.length > 0) {
        // Offload as many unresolved exclusions as possible directly into makeCredential's
        // inline excludeList, then resolve any remaining chunks interactively before proceeding.
        const remainingFlat = stillInconclusive.flat();
        const inlineFit = chunkCredentials(remainingFlat, {
          maxCount: info.maxCredentialCountInList,
          maxPayloadBytes: makeCredExcludeBudget,
        });
        let interactiveExcludeChunks: ReadonlyArray<ReadonlyArray<{ readonly id: Uint8Array }>>;
        if (inlineFit.length === 1 && (inlineFit[0]?.length ?? 0) === remainingFlat.length) {
          inlineExclude = inlineFit[0] ?? [];
          interactiveExcludeChunks = [];
        } else {
          const lastChunk = stillInconclusive[stillInconclusive.length - 1];
          const lastFit =
            lastChunk !== undefined
              ? chunkCredentials(lastChunk, {
                  maxCount: info.maxCredentialCountInList,
                  maxPayloadBytes: makeCredExcludeBudget,
                })
              : [];
          if (
            lastChunk !== undefined &&
            lastFit.length === 1 &&
            (lastFit[0]?.length ?? 0) === lastChunk.length
          ) {
            inlineExclude = lastChunk;
            interactiveExcludeChunks = stillInconclusive.slice(0, -1);
          } else {
            interactiveExcludeChunks = stillInconclusive;
          }
        }

        for (const [chunkIndex, chunk] of interactiveExcludeChunks.entries()) {
          let probeReply = await sendInteractiveGetAssertion(
            session,
            input.rpId,
            clientDataHash,
            chunk,
            auth,
            callbacks,
            signal,
          );
          if (
            isCtap2AuthRejection(probeReply.status) &&
            (auth.kind === "none" ||
              (auth.kind === "token" && (usedAuthForExcludeProbe || chunkIndex > 0)))
          ) {
            const acquired = await acquireAuth(
              PIN_PERMISSION.makeCredential | PIN_PERMISSION.getAssertion,
            );
            if (acquired.status !== "ready") return acquired;
            auth = acquired.auth;
            probeReply = await sendInteractiveGetAssertion(
              session,
              input.rpId,
              clientDataHash,
              chunk,
              auth,
              callbacks,
              signal,
            );
          }
          if (auth.kind === "token") usedAuthForExcludeProbe = true;
          if (probeReply.status === CTAP2_STATUS.ok) {
            return { status: "error", name: "InvalidStateError" };
          }
          if (probeReply.status === CTAP2_STATUS.keepaliveCancel) return { status: "cancelled" };
          if (probeReply.status !== CTAP2_STATUS.noCredentials) {
            // Fail closed rather than creating a credential with unverified exclusions.
            return { status: "error", name: "NotAllowedError" };
          }
        }
      }
    }

    let reply = await attemptMakeCredential(auth, inlineExclude);
    // If key requires a PIN even though we started without one, or invalidated a token
    // used during earlier exclusion probes, acquire a makeCredential token and retry once.
    if (
      isCtap2AuthRejection(reply.status) &&
      (auth.kind === "none" || (auth.kind === "token" && usedAuthForExcludeProbe))
    ) {
      const acquired = await acquireAuth(PIN_PERMISSION.makeCredential);
      if (acquired.status !== "ready") return acquired;
      auth = acquired.auth;
      reply = await attemptMakeCredential(auth, inlineExclude);
    }

    if (reply.status === CTAP2_STATUS.keepaliveCancel) return { status: "cancelled" };
    if (reply.status === CTAP2_STATUS.credentialExcluded) {
      return { status: "error", name: "InvalidStateError" };
    }
    if (reply.status === CTAP2_STATUS.unsupportedAlgorithm) {
      return { status: "error", name: "NotSupportedError" };
    }
    if (reply.status !== CTAP2_STATUS.ok) {
      return { status: "error", name: "NotAllowedError" };
    }

    const response = asCborMap(decodeCbor(reply.data));
    const rawFmt = asCborString(response?.get(1));
    const rawAuthData = asCborBytes(response?.get(2));
    const rawAttStmt = asCborMap(response?.get(3));
    if (rawFmt === undefined || rawAuthData === undefined || rawAttStmt === undefined) {
      return { status: "error", name: "NotAllowedError" };
    }

    // Per WebAuthn §6.5.4.1, strip attestation statement & AAGUID when attestation is "none".
    const authData = new Uint8Array(rawAuthData);
    let fmt = rawFmt;
    let attStmt: ReadonlyMap<CborMapKey, CborValue> = rawAttStmt;
    if (input.attestation === "none") {
      fmt = "none";
      attStmt = new Map();
      if (authData.byteLength >= 53) authData.fill(0, 37, 53);
    }
    const attestationObject = encodeCbor(
      cborMap([
        ["fmt", fmt],
        ["attStmt", attStmt],
        ["authData", authData],
      ]),
    );
    const { credentialId, spki, algorithm } = parseAttestedAuthData(authData);
    const transports =
      info.transports.length > 0 ? [...new Set(["usb", ...info.transports])] : ["usb"];

    return {
      status: "ok",
      credential: {
        credentialId: toBase64Url(credentialId),
        clientDataJSON: toBase64Url(jsonBytes),
        attestationObject: toBase64Url(attestationObject),
        authenticatorData: toBase64Url(authData),
        publicKey: toBase64Url(spki),
        publicKeyAlgorithm: algorithm,
        transports,
        authenticatorAttachment: "cross-platform",
        extensions: input.credProps === true ? { credProps: { rk } } : {},
      },
    };
  } finally {
    tokenToWipe?.fill(0);
  }
}

async function sendInteractiveGetAssertion(
  session: CtapHidSession,
  rpId: string,
  clientDataHash: Uint8Array,
  allowChunk: ReadonlyArray<{ readonly id: Uint8Array }> | undefined,
  auth: Ctap2Auth,
  callbacks: FidoCeremonyCallbacks,
  signal?: AbortSignal,
) {
  const pinUvAuthParam =
    auth.kind === "token"
      ? authenticatePinToken(auth.protocol, auth.token, clientDataHash)
      : undefined;
  const optionsEntries: Array<readonly [string, boolean]> = [["up", true]];
  if (auth.kind === "uv-option") optionsEntries.push(["uv", true]);

  const request = cborMap([
    [1, rpId],
    [2, clientDataHash],
    [
      3,
      allowChunk !== undefined && allowChunk.length > 0
        ? allowChunk.map((cred) =>
            cborMap([
              ["id", cred.id],
              ["type", "public-key"],
            ]),
          )
        : undefined,
    ],
    [5, cborMap(optionsEntries)],
    [6, pinUvAuthParam],
    [7, auth.kind === "token" ? auth.protocol : undefined],
  ]);

  return await session.cbor(CTAP2_CMD.getAssertion, encodeCbor(request), {
    ...(signal === undefined ? {} : { signal }),
    onKeepalive: (status) => {
      if (status === "up-needed") {
        callbacks.onTouchNeeded(auth.kind === "uv-option" ? "fingerprint" : "touch");
      } else {
        callbacks.onProcessing();
      }
    },
  });
}

async function silentProbeAssertion(
  session: CtapHidSession,
  rpId: string,
  clientDataHash: Uint8Array,
  allowChunk: ReadonlyArray<{ readonly id: Uint8Array }>,
  options: {
    readonly auth?: Extract<Ctap2Auth, { readonly kind: "token" }>;
    readonly signal?: AbortSignal;
  } = {},
): Promise<{
  readonly outcome: "found" | "not-found" | "inconclusive";
  readonly status: number;
}> {
  const pinUvAuthParam =
    options.auth !== undefined
      ? authenticatePinToken(options.auth.protocol, options.auth.token, clientDataHash)
      : undefined;
  const request = cborMap([
    [1, rpId],
    [2, clientDataHash],
    [
      3,
      allowChunk.map((cred) =>
        cborMap([
          ["id", cred.id],
          ["type", "public-key"],
        ]),
      ),
    ],
    [5, cborMap([["up", false]])],
    [6, pinUvAuthParam],
    [7, options.auth?.protocol],
  ]);
  const reply = await session.cbor(
    CTAP2_CMD.getAssertion,
    encodeCbor(request),
    options.signal === undefined ? {} : { signal: options.signal },
  );
  if (reply.status === CTAP2_STATUS.ok) return { outcome: "found", status: reply.status };
  if (reply.status === CTAP2_STATUS.noCredentials) {
    return { outcome: "not-found", status: reply.status };
  }
  return { outcome: "inconclusive", status: reply.status };
}

/** Run a full WebAuthn sign-in (assertion) ceremony on one opened FIDO security key. */
export async function fidoSignIn(
  session: CtapHidSession,
  input: FidoSignInInput,
  callbacks: FidoCeremonyCallbacks,
  signal?: AbortSignal,
): Promise<FidoCeremonyOutcome<BrowserPasskeyAssertion>> {
  const { jsonBytes, hash: clientDataHash } = buildClientData(
    "webauthn.get",
    input.origin,
    input.challenge,
  );

  // CTAP1/U2F-only keys cannot serve discoverable credentials, only allowCredentials.
  if (!session.info.supportsCbor) {
    if (!session.info.supportsU2f || input.allowCredentials.length === 0) {
      return { status: "no-credentials" };
    }
    if (input.userVerification === "required") {
      return { status: "error", name: "NotSupportedError" };
    }
    return await u2fSignIn(session, input, jsonBytes, clientDataHash, callbacks, signal);
  }

  const info = await ctap2GetInfo(session, signal);
  const discoverable = input.allowCredentials.length === 0;
  const filteredAllow = filterCredentialsByIdLength(
    input.allowCredentials,
    info.maxCredentialIdLength,
  );
  if (!discoverable && filteredAllow.length === 0) {
    // All credential IDs exceed CTAP2 maxCredentialIdLength; try U2F if supported.
    if (session.info.supportsU2f && input.userVerification !== "required") {
      return await u2fSignIn(session, input, jsonBytes, clientDataHash, callbacks, signal);
    }
    return { status: "no-credentials" };
  }

  // For non-discoverable logins, locate a matching chunk silently before asking
  // for a PIN so a key without the credential never wastes a PIN prompt.
  let candidateChunks: ReadonlyArray<ReadonlyArray<{ readonly id: Uint8Array }> | undefined> = [
    undefined,
  ];
  if (!discoverable) {
    const assertionBase = cborMap([
      [1, input.rpId],
      [2, clientDataHash],
      [5, cborMap([["up", true]])],
    ]);
    const chunks = chunkCredentials(filteredAllow, {
      maxCount: info.maxCredentialCountInList,
      maxPayloadBytes: credentialListByteBudget(info.maxMsgSize, assertionBase),
    });
    if (chunks.length === 0) {
      if (session.info.supportsU2f && input.userVerification !== "required") {
        return await u2fSignIn(session, input, jsonBytes, clientDataHash, callbacks, signal);
      }
      return { status: "no-credentials" };
    }
    let probedMatch: ReadonlyArray<{ readonly id: Uint8Array }> | undefined;
    const inconclusiveChunks: Array<ReadonlyArray<{ readonly id: Uint8Array }>> = [];
    for (const chunk of chunks) {
      const probe = await silentProbeAssertion(
        session,
        input.rpId,
        clientDataHash,
        chunk,
        signal === undefined ? {} : { signal },
      );
      if (probe.outcome === "found") {
        probedMatch = chunk;
        break;
      }
      if (probe.status === CTAP2_STATUS.keepaliveCancel) return { status: "cancelled" };
      if (probe.outcome === "inconclusive") inconclusiveChunks.push(chunk);
    }
    if (probedMatch !== undefined) {
      candidateChunks = [probedMatch];
    } else if (inconclusiveChunks.length > 0) {
      candidateChunks = inconclusiveChunks;
    } else {
      // No CTAP2 credential matched; try U2F/appid fallback when permitted.
      if (session.info.supportsU2f && input.userVerification !== "required") {
        return await u2fSignIn(session, input, jsonBytes, clientDataHash, callbacks, signal);
      }
      return { status: "no-credentials" };
    }
  }

  const uvNeeded =
    input.userVerification === "required" ||
    info.options.alwaysUv ||
    (discoverable && (info.options.uv === true || info.options.clientPin === true)) ||
    (input.userVerification !== "discouraged" &&
      (info.options.uv === true || info.options.clientPin === true));

  const attemptGetAssertion = (
    allowChunk: ReadonlyArray<{ readonly id: Uint8Array }> | undefined,
    auth: Ctap2Auth,
  ) =>
    sendInteractiveGetAssertion(
      session,
      input.rpId,
      clientDataHash,
      allowChunk,
      auth,
      callbacks,
      signal,
    );

  let tokenToWipe: Uint8Array | undefined;
  try {
    const acquireAuth = async (): Promise<
      | { readonly status: "ready"; readonly auth: Ctap2Auth }
      | Exclude<FidoCeremonyOutcome<never>, { readonly status: "ok" }>
    > => {
      const uv = await acquirePinUvAuth(
        session,
        info,
        PIN_PERMISSION.getAssertion,
        input.rpId,
        callbacks,
        signal,
      );
      if (uv.status === "token") {
        tokenToWipe?.fill(0);
        tokenToWipe = uv.token;
        return {
          status: "ready",
          auth: { kind: "token", token: uv.token, protocol: uv.protocol },
        };
      }
      if (uv.status === "uv-option") {
        return { status: "ready", auth: { kind: "uv-option" } };
      }
      return uv;
    };

    let auth: Ctap2Auth = { kind: "none" };
    if (uvNeeded) {
      const acquired = await acquireAuth();
      if (acquired.status !== "ready") return acquired;
      auth = acquired.auth;
    }

    let reply: Awaited<ReturnType<typeof attemptGetAssertion>> | undefined;
    let matchedAllowChunk: ReadonlyArray<{ readonly id: Uint8Array }> | undefined;
    for (const [chunkIndex, chunk] of candidateChunks.entries()) {
      reply = await attemptGetAssertion(chunk, auth);
      if (
        isCtap2AuthRejection(reply.status) &&
        (auth.kind === "none" || (auth.kind === "token" && chunkIndex > 0))
      ) {
        const acquired = await acquireAuth();
        if (acquired.status !== "ready") return acquired;
        auth = acquired.auth;
        reply = await attemptGetAssertion(chunk, auth);
      }

      if (reply.status === CTAP2_STATUS.ok) {
        matchedAllowChunk = chunk;
        break;
      }
      if (reply.status !== CTAP2_STATUS.noCredentials) {
        break;
      }
    }

    if (reply === undefined || reply.status === CTAP2_STATUS.noCredentials) {
      if (!discoverable && session.info.supportsU2f && input.userVerification !== "required") {
        return await u2fSignIn(session, input, jsonBytes, clientDataHash, callbacks, signal);
      }
      return { status: "no-credentials" };
    }
    if (reply.status === CTAP2_STATUS.keepaliveCancel) return { status: "cancelled" };
    if (reply.status !== CTAP2_STATUS.ok) {
      return { status: "error", name: "NotAllowedError" };
    }

    const first = parseAssertionMap(reply.data, matchedAllowChunk);
    if (first === undefined) return { status: "error", name: "NotAllowedError" };

    const assertions: Array<ParsedAssertion> = [first];
    const total = Math.min(first.numberOfCredentials ?? 1, 64);
    for (let i = 1; i < total; i += 1) {
      const nextReply = await session.cbor(
        CTAP2_CMD.getNextAssertion,
        undefined,
        signal === undefined ? {} : { signal },
      );
      if (nextReply.status !== CTAP2_STATUS.ok) break;
      const parsed = parseAssertionMap(nextReply.data, matchedAllowChunk);
      if (parsed !== undefined) assertions.push(parsed);
    }

    let chosen = assertions[0];
    if (assertions.length > 1) {
      const choice = await callbacks.selectAccount(
        assertions.map((entry) => ({
          credentialId: entry.credentialId,
          ...(entry.displayName === undefined ? {} : { displayName: entry.displayName }),
          ...(entry.name === undefined ? {} : { name: entry.name }),
        })),
      );
      if (choice.status === "cancelled") return { status: "cancelled" };
      chosen = assertions[choice.index];
    }
    if (chosen === undefined) return { status: "error", name: "NotAllowedError" };

    return {
      status: "ok",
      credential: {
        credentialId: chosen.credentialId,
        clientDataJSON: toBase64Url(jsonBytes),
        authenticatorData: toBase64Url(chosen.authData),
        signature: toBase64Url(chosen.signature),
        userHandle: chosen.userHandle === null ? null : toBase64Url(chosen.userHandle),
        authenticatorAttachment: "cross-platform",
        extensions: {},
      },
    };
  } finally {
    tokenToWipe?.fill(0);
  }
}

interface ParsedAssertion {
  readonly credentialId: string;
  readonly authData: Uint8Array;
  readonly signature: Uint8Array;
  readonly userHandle: Uint8Array | null;
  readonly name?: string;
  readonly displayName?: string;
  readonly numberOfCredentials?: number;
}

function parseAssertionMap(
  bytes: Uint8Array,
  allowChunk: ReadonlyArray<{ readonly id: Uint8Array }> | undefined,
): ParsedAssertion | undefined {
  const map = asCborMap(decodeCbor(bytes));
  if (map === undefined) return undefined;
  const credMap = asCborMap(map.get(1));
  const credId =
    asCborBytes(credMap?.get("id")) ??
    (allowChunk !== undefined && allowChunk.length === 1 ? allowChunk[0]?.id : undefined);
  const authData = asCborBytes(map.get(2));
  const signature = asCborBytes(map.get(3));
  if (credId === undefined || authData === undefined || signature === undefined) return undefined;
  const userMap = asCborMap(map.get(4));
  const userHandle = asCborBytes(userMap?.get("id")) ?? null;
  const name = asCborString(userMap?.get("name"));
  const displayName = asCborString(userMap?.get("displayName"));
  const numberOfCredentials = asCborNumber(map.get(5));
  return {
    credentialId: toBase64Url(credId),
    authData,
    signature,
    userHandle,
    ...(name === undefined ? {} : { name }),
    ...(displayName === undefined ? {} : { displayName }),
    ...(numberOfCredentials === undefined ? {} : { numberOfCredentials }),
  };
}

// ---------------------------------------------------------------------------
// CTAP1 / U2F fallback over CTAPHID_MSG
// ---------------------------------------------------------------------------

function buildExtendedApdu(ins: number, p1: number, data: Uint8Array): Uint8Array {
  // Extended-length APDU: CLA(0) INS P1 P2 0x00 Lc_hi Lc_lo DATA 0x00 0x00
  const out = new Uint8Array(7 + data.byteLength + 2);
  out[0] = 0x00;
  out[1] = ins & 0xff;
  out[2] = p1 & 0xff;
  out[3] = 0x00;
  out[4] = 0x00;
  out[5] = (data.byteLength >>> 8) & 0xff;
  out[6] = data.byteLength & 0xff;
  out.set(data, 7);
  return out;
}

function parseApduResponse(raw: Uint8Array): { readonly data: Uint8Array; readonly sw: number } {
  if (raw.byteLength < 2) throw new CtapHidError("Truncated U2F APDU response.");
  const sw = ((raw[raw.byteLength - 2] ?? 0) << 8) | (raw[raw.byteLength - 1] ?? 0);
  return { data: raw.subarray(0, raw.byteLength - 2), sw };
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted === true) return Promise.reject(new CtapHidError("Operation aborted."));
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new CtapHidError("Operation aborted."));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function derSequenceByteLength(bytes: Uint8Array, offset: number): number {
  if (offset + 2 > bytes.byteLength || bytes[offset] !== 0x30) {
    throw new Ctap2Error(CTAP2_STATUS.invalidParameter, "Malformed U2F attestation certificate.");
  }
  const lenByte = bytes[offset + 1] ?? 0;
  if ((lenByte & 0x80) === 0) return 2 + lenByte;
  const count = lenByte & 0x7f;
  if (count === 0 || count > 4 || offset + 2 + count > bytes.byteLength) {
    throw new Ctap2Error(CTAP2_STATUS.invalidParameter, "Invalid DER certificate length.");
  }
  let len = 0;
  for (let i = 0; i < count; i += 1) {
    len = (len << 8) | (bytes[offset + 2 + i] ?? 0);
  }
  return 2 + count + len;
}

async function u2fRegister(
  session: CtapHidSession,
  input: FidoRegisterInput,
  clientDataJsonBytes: Uint8Array,
  clientDataHash: Uint8Array,
  callbacks: FidoCeremonyCallbacks,
  signal?: AbortSignal,
): Promise<FidoCeremonyOutcome<BrowserPasskeyRegistration>> {
  const rpIdHash = sha256(new TextEncoder().encode(input.rpId));
  // Check excludeCredentials silently first.
  for (const excluded of input.excludeCredentials) {
    if (excluded.id.byteLength > 255) continue;
    const probeData = new Uint8Array(65 + excluded.id.byteLength);
    probeData.set(clientDataHash, 0);
    probeData.set(rpIdHash, 32);
    probeData[64] = excluded.id.byteLength;
    probeData.set(excluded.id, 65);
    const probe = parseApduResponse(
      await session.msg(
        buildExtendedApdu(0x02, 0x07, probeData),
        signal === undefined ? {} : { signal },
      ),
    );
    if (probe.sw === U2F_SW.conditionsNotSatisfied) {
      return { status: "error", name: "InvalidStateError" };
    }
  }

  const reqData = new Uint8Array(64);
  reqData.set(clientDataHash, 0);
  reqData.set(rpIdHash, 32);
  const apdu = buildExtendedApdu(0x01, 0x00, reqData);

  callbacks.onTouchNeeded("touch");
  while (true) {
    if (signal?.aborted === true) return { status: "cancelled" };
    const { data, sw } = parseApduResponse(
      await session.msg(apdu, signal === undefined ? {} : { signal }),
    );
    if (sw === U2F_SW.conditionsNotSatisfied) {
      await sleepAbortable(200, signal);
      continue;
    }
    if (sw !== U2F_SW.noError) return { status: "error", name: "NotAllowedError" };
    if (data.byteLength < 67 || data[0] !== 0x05 || data[1] !== 0x04) {
      return { status: "error", name: "NotAllowedError" };
    }
    const x = data.subarray(2, 34);
    const y = data.subarray(34, 66);
    const khLen = data[66] ?? 0;
    const certOffset = 67 + khLen;
    if (certOffset >= data.byteLength) return { status: "error", name: "NotAllowedError" };
    const keyHandle = data.slice(67, certOffset);
    const certLen = derSequenceByteLength(data, certOffset);
    const cert = data.slice(certOffset, certOffset + certLen);
    const sig = data.slice(certOffset + certLen);

    const coseKey = cborMap([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, x],
      [-3, y],
    ]);
    const coseBytes = encodeCbor(coseKey);
    const authData = new Uint8Array(
      32 + 1 + 4 + 16 + 2 + keyHandle.byteLength + coseBytes.byteLength,
    );
    authData.set(rpIdHash, 0);
    authData[32] = 0x41; // UP | AT
    const view = new DataView(authData.buffer);
    view.setUint16(53, keyHandle.byteLength, false);
    authData.set(keyHandle, 55);
    authData.set(coseBytes, 55 + keyHandle.byteLength);

    const fmt = input.attestation === "none" ? "none" : "fido-u2f";
    const attStmt: ReadonlyMap<CborMapKey, CborValue> =
      input.attestation === "none"
        ? new Map()
        : cborMap([
            ["x5c", [cert]],
            ["sig", sig],
          ]);
    const attestationObject = encodeCbor(
      cborMap([
        ["fmt", fmt],
        ["attStmt", attStmt],
        ["authData", authData],
      ]),
    );
    const { spki, algorithm } = coseKeyToSpki(coseKey);
    return {
      status: "ok",
      credential: {
        credentialId: toBase64Url(keyHandle),
        clientDataJSON: toBase64Url(clientDataJsonBytes),
        attestationObject: toBase64Url(attestationObject),
        authenticatorData: toBase64Url(authData),
        publicKey: toBase64Url(spki),
        publicKeyAlgorithm: algorithm,
        transports: ["usb"],
        authenticatorAttachment: "cross-platform",
        extensions: input.credProps === true ? { credProps: { rk: false } } : {},
      },
    };
  }
}

async function u2fSignIn(
  session: CtapHidSession,
  input: FidoSignInInput,
  clientDataJsonBytes: Uint8Array,
  clientDataHash: Uint8Array,
  callbacks: FidoCeremonyCallbacks,
  signal?: AbortSignal,
): Promise<FidoCeremonyOutcome<BrowserPasskeyAssertion>> {
  const candidates: Array<{ readonly appHash: Uint8Array; readonly usedAppId: boolean }> = [
    { appHash: sha256(new TextEncoder().encode(input.rpId)), usedAppId: false },
  ];
  if (input.appid !== undefined && input.appid.trim() !== "") {
    candidates.push({ appHash: sha256(new TextEncoder().encode(input.appid)), usedAppId: true });
  }

  let matched:
    | { readonly keyHandle: Uint8Array; readonly appHash: Uint8Array; readonly usedAppId: boolean }
    | undefined;

  for (const candidate of candidates) {
    for (const cred of input.allowCredentials) {
      if (cred.id.byteLength > 255) continue;
      const body = new Uint8Array(65 + cred.id.byteLength);
      body.set(clientDataHash, 0);
      body.set(candidate.appHash, 32);
      body[64] = cred.id.byteLength;
      body.set(cred.id, 65);
      const { sw } = parseApduResponse(
        await session.msg(
          buildExtendedApdu(0x02, 0x07, body),
          signal === undefined ? {} : { signal },
        ),
      );
      if (sw === U2F_SW.conditionsNotSatisfied || sw === U2F_SW.noError) {
        matched = {
          keyHandle: cred.id,
          appHash: candidate.appHash,
          usedAppId: candidate.usedAppId,
        };
        break;
      }
    }
    if (matched !== undefined) break;
  }

  if (matched === undefined) return { status: "no-credentials" };

  const body = new Uint8Array(65 + matched.keyHandle.byteLength);
  body.set(clientDataHash, 0);
  body.set(matched.appHash, 32);
  body[64] = matched.keyHandle.byteLength;
  body.set(matched.keyHandle, 65);
  const apdu = buildExtendedApdu(0x02, 0x03, body);

  callbacks.onTouchNeeded("touch");
  while (true) {
    if (signal?.aborted === true) return { status: "cancelled" };
    const { data, sw } = parseApduResponse(
      await session.msg(apdu, signal === undefined ? {} : { signal }),
    );
    if (sw === U2F_SW.conditionsNotSatisfied) {
      await sleepAbortable(200, signal);
      continue;
    }
    if (sw !== U2F_SW.noError || data.byteLength < 6) {
      return { status: "error", name: "NotAllowedError" };
    }
    const authData = new Uint8Array(37);
    authData.set(matched.appHash, 0);
    authData[32] = data[0] ?? 0x01; // UP flag
    authData.set(data.subarray(1, 5), 33); // 4-byte sign counter
    const signature = data.subarray(5);
    return {
      status: "ok",
      credential: {
        credentialId: toBase64Url(matched.keyHandle),
        clientDataJSON: toBase64Url(clientDataJsonBytes),
        authenticatorData: toBase64Url(authData),
        signature: toBase64Url(signature),
        userHandle: null,
        authenticatorAttachment: "cross-platform",
        extensions: matched.usedAppId ? { appid: true } : {},
      },
    };
  }
}
