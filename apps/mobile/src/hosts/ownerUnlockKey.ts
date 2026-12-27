// The phone's unlock key: a P-256 key an owner phone uses to answer a host's
// challenge. Its private half lives only in the platform's secure store, which
// asks the person (biometrics or the passcode) on every read, and the person
// is also asked through the system prompt before the store is read at all, so
// a signature never comes from a key read for another reason. It is a narrower
// form than a Secure Enclave or Keystore key: the store protects the stored
// bytes, but the key is not bound to hardware and is in memory while an action
// is open, until the session is closed. The private key is never returned,
// logged, or sent.

import {
  base64UrlEncode,
  unlockKeyFingerprint,
  type OwnerUnlockSigner,
  type RawUnlockSession,
  type UnlockAttempt,
} from "@octant/client-runtime";
import type { BiometricAuthenticator } from "../security/BiometricGate";
import { beginMobileHighRiskPrompt } from "../security/mobileAuthPromptState";
import { t } from "../language/translate";

const KEY_ALGORITHM = { name: "ECDSA", namedCurve: "P-256" } as const;
const PROMPT = t("Unlock this action on your computer");

export type UnlockKeyRead =
  | { readonly status: "read"; readonly pkcs8: string }
  | { readonly status: "missing" }
  /** The platform did not release the key: the person declined or could not authenticate. */
  | { readonly status: "refused" };

/** Secure storage that requires user authentication for every read of the private key. */
export interface UnlockKeyVault {
  readonly read: () => Promise<UnlockKeyRead>;
  readonly write: (pkcs8: string) => Promise<void>;
  readonly remove: () => Promise<void>;
}

/** Where the public half is kept. It is not secret, so reading it asks for nothing. */
export interface UnlockPublicKeyStore {
  readonly get: () => Promise<string | null>;
  readonly set: (publicKey: string) => Promise<void>;
  readonly remove: () => Promise<void>;
}

export interface PhoneUnlockKeyPorts {
  readonly vault: UnlockKeyVault;
  readonly publicKey: UnlockPublicKeyStore;
  readonly presence: Pick<BiometricAuthenticator, "authenticate">;
  readonly subtle?: SubtleCrypto;
}

export interface UnlockKeyIdentity {
  /** SubjectPublicKeyInfo, base64url: what a host records for this phone. */
  readonly publicKey: string;
  readonly fingerprint: string;
}

export interface PhoneUnlockKey {
  /** The key's public half, made on first use. Never asks the person. */
  readonly ensure: () => Promise<UnlockKeyIdentity>;
  readonly existing: () => Promise<UnlockKeyIdentity | undefined>;
  /** A raw-shape signer that asks the person each time the key is opened for an action; absent until a key exists. */
  readonly signer: () => Promise<OwnerUnlockSigner | undefined>;
  readonly forget: () => Promise<void>;
}

function toBase64(buffer: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): ArrayBuffer {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

export function createPhoneUnlockKey(ports: PhoneUnlockKeyPorts): PhoneUnlockKey {
  const subtle = ports.subtle ?? globalThis.crypto.subtle;

  const identityOf = async (publicKey: string): Promise<UnlockKeyIdentity> => ({
    publicKey,
    fingerprint: await unlockKeyFingerprint(publicKey),
  });

  const existing = async (): Promise<UnlockKeyIdentity | undefined> => {
    const publicKey = await ports.publicKey.get();
    return publicKey === null || publicKey === "" ? undefined : identityOf(publicKey);
  };

  // One authentication and one read of the store open the key for one action;
  // `close` drops it, so a confirmation and the proof for its action never ask twice.
  const open = async (): Promise<UnlockAttempt<RawUnlockSession>> => {
    // The system prompt comes first, and the store is read only after it passes.
    // If the app comes back from the background during either step, keep
    // the vault from opening another system prompt over this one.
    const releasePrompt = beginMobileHighRiskPrompt();
    let present: Awaited<ReturnType<typeof ports.presence.authenticate>>;
    let read: UnlockKeyRead;
    try {
      present = await ports.presence
        .authenticate({ reason: "approve", promptMessage: PROMPT })
        .catch(() => "unavailable" as const);
      if (present === "denied") return { status: "cancelled" };
      if (present !== "confirmed") return { status: "unavailable" };
      read = await ports.vault.read().catch((): UnlockKeyRead => ({ status: "refused" }));
    } finally {
      releasePrompt();
    }
    if (read.status === "refused") return { status: "cancelled" };
    if (read.status === "missing") return { status: "unavailable" };
    try {
      let privateKey: CryptoKey | undefined = await subtle.importKey(
        "pkcs8",
        fromBase64(read.pkcs8),
        KEY_ALGORITHM,
        false,
        ["sign"],
      );
      return {
        status: "signed",
        value: {
          sign: async (text) => {
            if (privateKey === undefined) throw new Error("The unlock key was closed.");
            const signature = await subtle.sign(
              { name: "ECDSA", hash: "SHA-256" },
              privateKey,
              new TextEncoder().encode(text),
            );
            return base64UrlEncode(signature);
          },
          close: () => {
            privateKey = undefined;
          },
        },
      };
    } catch {
      return { status: "unavailable" };
    }
  };

  return {
    existing,
    async ensure() {
      const held = await existing();
      if (held !== undefined) return held;
      const pair = await subtle.generateKey(KEY_ALGORITHM, true, ["sign", "verify"]);
      const publicKey = base64UrlEncode(await subtle.exportKey("spki", pair.publicKey));
      // The private key is stored first, so a public key never exists without one.
      await ports.vault.write(toBase64(await subtle.exportKey("pkcs8", pair.privateKey)));
      await ports.publicKey.set(publicKey);
      return identityOf(publicKey);
    },
    async signer() {
      const held = await existing();
      if (held === undefined) return undefined;
      return {
        shape: "raw",
        publicKey: held.publicKey,
        open,
      };
    },
    async forget() {
      await ports.vault.remove();
      await ports.publicKey.remove();
    },
  };
}
