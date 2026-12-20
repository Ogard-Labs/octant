/**
 * What the top-frame passkey bridge and the main process share. The bridge
 * preload is sandboxed and may load nothing but `electron` at run time, so
 * this module holds constants, types and pure checks the bundler inlines.
 */

/** The calls the bridge can make: register, sign in, or cancel an in-flight ceremony. */
export const BROWSER_PASSKEY_CHANNELS = {
  register: "octant:browser-passkey:register",
  signIn: "octant:browser-passkey:sign-in",
  cancel: "octant:browser-passkey:cancel",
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
  | { readonly status: "fallback-to-browser" }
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

/** The calls handed to the page's world; nothing else crosses. */
export interface PasskeyBridgeCalls {
  readonly register: (request: unknown) => Promise<unknown>;
  readonly signIn: (request: unknown) => Promise<unknown>;
  readonly cancel: (requestId?: number) => void;
}

/**
 * Runs in the page's main world. Electron serializes this function, so it
 * uses nothing from the module around it.
 */
export function installPasskeyBridge(calls: PasskeyBridgeCalls): void {
  const credentials = globalThis.navigator?.credentials;
  if (credentials === undefined || typeof globalThis.PublicKeyCredential !== "function") return;
  const browserCreate = credentials.create.bind(credentials);
  const browserGet = credentials.get.bind(credentials);

  const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === "object" && value !== null;
  const bytes = (value: unknown): Uint8Array | undefined => {
    if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
    if (ArrayBuffer.isView(value))
      return new Uint8Array(
        value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength),
      );
    return undefined;
  };
  // The page's options as plain data: binary fields copied, functions and
  // the abort signal left behind.
  const plain = (value: unknown, depth: number): unknown => {
    const copied = bytes(value);
    if (copied !== undefined) return copied;
    if (depth > 8 || typeof value === "function") return undefined;
    if (Array.isArray(value)) return value.map((entry) => plain(entry, depth + 1));
    if (!isObject(value)) return value;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value))
      if (key !== "signal") out[key] = plain(value[key], depth + 1);
    return out;
  };
  const buffer = (text: unknown): ArrayBuffer => {
    const base64 = String(text).replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(base64 + "===".slice((base64.length + 3) % 4));
    const out = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) out[index] = binary.charCodeAt(index);
    return out.buffer;
  };
  const error = (name: unknown): Error => {
    if (name === "TypeError") return new TypeError("The passkey request is not valid.");
    const known = [
      "NotAllowedError",
      "NotSupportedError",
      "SecurityError",
      "InvalidStateError",
      "AbortError",
    ];
    return new DOMException(
      "The operation either timed out or was not allowed.",
      typeof name === "string" && known.includes(name) ? name : "NotAllowedError",
    );
  };
  const shaped = <T extends object>(target: T, values: Record<string, unknown>): T => {
    for (const key of Object.keys(values))
      Object.defineProperty(target, key, {
        value: values[key],
        enumerable: true,
        configurable: true,
      });
    return target;
  };
  // Extension results arrive with binary values as base64url. `binary` turns
  // them into what `getClientExtensionResults()` returns (ArrayBuffers) or
  // what `toJSON()` returns (base64url strings).
  const extensionResults = (
    extensions: unknown,
    binary: (value: unknown) => unknown,
  ): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    if (!isObject(extensions)) return out;
    if (typeof extensions.appid === "boolean") out.appid = extensions.appid;
    if (isObject(extensions.credProps)) out.credProps = { rk: extensions.credProps.rk === true };
    if (isObject(extensions.prf)) {
      const results = isObject(extensions.prf.results) ? extensions.prf.results : undefined;
      out.prf = {
        ...(typeof extensions.prf.enabled === "boolean" ? { enabled: extensions.prf.enabled } : {}),
        ...(results === undefined
          ? {}
          : {
              results: {
                ...(results.first === undefined ? {} : { first: binary(results.first) }),
                ...(results.second === undefined ? {} : { second: binary(results.second) }),
              },
            }),
      };
    }
    if (isObject(extensions.largeBlob))
      out.largeBlob = {
        ...(typeof extensions.largeBlob.supported === "boolean"
          ? { supported: extensions.largeBlob.supported }
          : {}),
        ...(extensions.largeBlob.blob === undefined
          ? {}
          : { blob: binary(extensions.largeBlob.blob) }),
        ...(typeof extensions.largeBlob.written === "boolean"
          ? { written: extensions.largeBlob.written }
          : {}),
      };
    return out;
  };
  // A credential object the page can use as the browser's own: the real
  // prototypes, with the authenticator's values as own properties.
  const credentialOf = (answer: Record<string, unknown>): object => {
    const credential = isObject(answer.credential) ? answer.credential : {};
    const id = String(credential.credentialId);
    const clientDataJSON = buffer(credential.clientDataJSON);
    const registered = answer.status === "registered";
    const response = registered
      ? shaped(Object.create(AuthenticatorAttestationResponse.prototype), {
          clientDataJSON,
          attestationObject: buffer(credential.attestationObject),
          getTransports: () =>
            Array.isArray(credential.transports) ? [...credential.transports] : [],
          getAuthenticatorData: () => buffer(credential.authenticatorData),
          getPublicKey: () => buffer(credential.publicKey),
          getPublicKeyAlgorithm: () => Number(credential.publicKeyAlgorithm),
        })
      : shaped(Object.create(AuthenticatorAssertionResponse.prototype), {
          clientDataJSON,
          authenticatorData: buffer(credential.authenticatorData),
          signature: buffer(credential.signature),
          userHandle:
            typeof credential.userHandle === "string" ? buffer(credential.userHandle) : null,
        });
    const extensions = extensionResults(credential.extensions, buffer);
    return shaped(Object.create(PublicKeyCredential.prototype), {
      id,
      rawId: buffer(id),
      type: "public-key",
      authenticatorAttachment: credential.authenticatorAttachment ?? null,
      response,
      getClientExtensionResults: () => extensions,
      toJSON: () => ({
        id,
        rawId: id,
        type: "public-key",
        authenticatorAttachment: credential.authenticatorAttachment ?? null,
        clientExtensionResults: extensionResults(credential.extensions, String),
        response: registered
          ? {
              clientDataJSON: credential.clientDataJSON,
              attestationObject: credential.attestationObject,
              authenticatorData: credential.authenticatorData,
              publicKey: credential.publicKey,
              publicKeyAlgorithm: credential.publicKeyAlgorithm,
              transports: credential.transports,
            }
          : {
              clientDataJSON: credential.clientDataJSON,
              authenticatorData: credential.authenticatorData,
              signature: credential.signature,
              userHandle: credential.userHandle,
            },
      }),
    });
  };
  let nextRequestId = 1;
  const ceremony = (
    call: (request: unknown) => Promise<unknown>,
    publicKey: unknown,
    signal: unknown,
    fallback: () => Promise<Credential | null>,
  ): Promise<Credential | null> =>
    new Promise((resolve, reject) => {
      const abortable = signal instanceof AbortSignal ? signal : undefined;
      if (abortable?.aborted === true) {
        reject(abortable.reason ?? new DOMException("The operation was aborted.", "AbortError"));
        return;
      }
      const requestId = nextRequestId;
      nextRequestId += 1;
      let settled = false;
      const aborted = () => {
        if (settled) return;
        settled = true;
        calls.cancel(requestId);
        reject(abortable?.reason ?? new DOMException("The operation was aborted.", "AbortError"));
      };
      abortable?.addEventListener("abort", aborted, { once: true });
      call({ publicKey: plain(publicKey, 0), requestId }).then(
        (answer) => {
          abortable?.removeEventListener("abort", aborted);
          if (settled) return;
          if (isObject(answer) && answer.status === "fallback-to-browser") {
            settled = true;
            fallback().then(resolve, reject);
            return;
          }
          settled = true;
          if (isObject(answer) && (answer.status === "registered" || answer.status === "signed-in"))
            resolve(credentialOf(answer) as Credential);
          else reject(error(isObject(answer) ? answer.name : undefined));
        },
        () => {
          abortable?.removeEventListener("abort", aborted);
          if (settled) return;
          settled = true;
          reject(error("NotAllowedError"));
        },
      );
    });

  const create = (options?: CredentialCreationOptions): Promise<Credential | null> =>
    // A conditional create (an upgrade offered after a password sign-in) has
    // no interactive prompt to show, so it stays with Chromium.
    isObject(options) && isObject(options.publicKey) && options.mediation !== "conditional"
      ? ceremony(calls.register, options.publicKey, options.signal, () => browserCreate(options))
      : browserCreate(options);
  const get = (options?: CredentialRequestOptions): Promise<Credential | null> =>
    isObject(options) && isObject(options.publicKey) && options.mediation !== "conditional"
      ? ceremony(calls.signIn, options.publicKey, options.signal, () => browserGet(options))
      : browserGet(options);
  Object.defineProperty(credentials, "create", {
    value: create,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(credentials, "get", { value: get, configurable: true, writable: true });
}
