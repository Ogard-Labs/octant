/**
 * What the top-frame passkey bridge and the main process share. The bridge
 * preload is sandboxed and may import nothing but `electron`, so this module
 * holds constants and types only.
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
