/**
 * What the top-frame passkey bridge and the main process share. The bridge
 * preload is sandboxed and may load nothing but `electron` at run time, so
 * this module holds constants, types and pure checks the bundler inlines.
 */

/** The only two calls the bridge can make. */
export const BROWSER_PASSKEY_CHANNELS = {
  register: "octant:browser-passkey:register",
  signIn: "octant:browser-passkey:sign-in",
} as const;

/** The WebAuthn errors a page can receive from the bridge. */
export type BrowserPasskeyErrorName =
  | "NotAllowedError"
  | "NotSupportedError"
  | "SecurityError"
  | "InvalidStateError"
  | "AbortError"
  | "TypeError";

/** A registration the system sheet produced; binary fields are base64url. */
export interface BrowserPasskeyRegistration {
  readonly credentialId: string;
  readonly clientDataJSON: string;
  readonly attestationObject: string;
  readonly authenticatorData: string;
  readonly publicKey: string;
  readonly publicKeyAlgorithm: number;
  readonly transports: ReadonlyArray<string>;
  readonly authenticatorAttachment: "platform" | "cross-platform";
  readonly extensions: Readonly<Record<string, unknown>>;
}

/** A sign-in the system sheet produced; binary fields are base64url. */
export interface BrowserPasskeyAssertion {
  readonly credentialId: string;
  readonly clientDataJSON: string;
  readonly authenticatorData: string;
  readonly signature: string;
  readonly userHandle: string | null;
  readonly authenticatorAttachment: "platform" | "cross-platform";
  readonly extensions: Readonly<Record<string, unknown>>;
}

export type BrowserPasskeyAnswer =
  | { readonly status: "registered"; readonly credential: BrowserPasskeyRegistration }
  | { readonly status: "signed-in"; readonly credential: BrowserPasskeyAssertion }
  | { readonly status: "refused"; readonly name: BrowserPasskeyErrorName };

/**
 * Size bounds on a passkey request's binary fields and credential lists,
 * checked before it crosses to the main process. They bound those fields
 * only, not the whole message: a name or an extension input is passed on as
 * the page gave it. None is an Octant limit on what a site may ask:
 *
 * - `userIdBytes`: the WebAuthn standard's rule. A user handle is 1 to 64
 *   bytes, and the browser refuses a registration outside that with
 *   `TypeError`.
 * - `credentialIdBytes`: the WebAuthn standard's rule. A credential id is at
 *   most 1,023 bytes.
 * - `challengeBytes` and `credentialListLength`: the standard sets no maximum.
 *   These are bounds far above anything a site sends (a challenge is usually
 *   16 to 64 bytes, a list a handful of entries), so those fields cannot grow
 *   without limit on their way into the main process.
 */
export const PASSKEY_REQUEST_BOUNDS = {
  userIdBytes: 64,
  credentialIdBytes: 1023,
  challengeBytes: 64 * 1024,
  credentialListLength: 1000,
} as const;

const byteLength = (value: unknown): number | undefined =>
  value instanceof ArrayBuffer || ArrayBuffer.isView(value) ? value.byteLength : undefined;

/**
 * Whether a bridge request (`{ publicKey }`) is within `PASSKEY_REQUEST_BOUNDS`.
 * Fields it does not bound are left to the ceremony's own checks.
 */
export function passkeyRequestWithinBounds(request: unknown): boolean {
  if (typeof request !== "object" || request === null) return true;
  const publicKey = (request as { readonly publicKey?: unknown }).publicKey;
  if (typeof publicKey !== "object" || publicKey === null) return true;
  const options = publicKey as {
    readonly challenge?: unknown;
    readonly user?: unknown;
    readonly allowCredentials?: unknown;
    readonly excludeCredentials?: unknown;
  };
  const challenge = byteLength(options.challenge);
  if (challenge !== undefined && challenge > PASSKEY_REQUEST_BOUNDS.challengeBytes) return false;
  if (typeof options.user === "object" && options.user !== null) {
    const userId = byteLength((options.user as { readonly id?: unknown }).id);
    if (userId !== undefined && (userId < 1 || userId > PASSKEY_REQUEST_BOUNDS.userIdBytes))
      return false;
  }
  for (const list of [options.allowCredentials, options.excludeCredentials]) {
    if (!Array.isArray(list)) continue;
    if (list.length > PASSKEY_REQUEST_BOUNDS.credentialListLength) return false;
    for (const entry of list) {
      const id =
        typeof entry === "object" && entry !== null
          ? byteLength((entry as { readonly id?: unknown }).id)
          : undefined;
      if (id !== undefined && id > PASSKEY_REQUEST_BOUNDS.credentialIdBytes) return false;
    }
  }
  return true;
}
