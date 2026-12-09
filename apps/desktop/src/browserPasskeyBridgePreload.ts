/**
 * The top-frame bridge to the system passkey sheet (see `browserSystemPasskeys`).
 *
 * Set as the preload of a Stable window's Browser page only in an entitled
 * macOS build, so it runs in that page's top frame and no other. In the
 * page's own world it replaces `navigator.credentials.create` and `get` for
 * passkey requests; a conditional (autofill) request and any non-passkey
 * credential stay with the browser, so no page can open the system sheet
 * unprompted. It decides nothing: it reaches exactly the two passkey calls,
 * and the main process admits or refuses each one.
 */
import { contextBridge, ipcRenderer } from "electron";
import { BROWSER_PASSKEY_CHANNELS, passkeyRequestWithinBounds } from "./browserPasskeyBridge";

/** The two calls handed to the page's world; nothing else crosses. */
export interface PasskeyBridgeCalls {
  readonly register: (request: unknown) => Promise<unknown>;
  readonly signIn: (request: unknown) => Promise<unknown>;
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
  // The sheet's extension results arrive with binary values as base64url.
  // `binary` turns them into what `getClientExtensionResults()` returns
  // (ArrayBuffers) or what `toJSON()` returns (base64url strings, as the
  // WebAuthn standard's JSON form has them).
  const extensionResults = (
    extensions: unknown,
    binary: (value: unknown) => unknown,
  ): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    if (!isObject(extensions)) return out;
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
  // prototypes, with the sheet's values as own properties.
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
  const ceremony = (
    call: (request: unknown) => Promise<unknown>,
    publicKey: unknown,
    signal: unknown,
  ): Promise<object> =>
    new Promise((resolve, reject) => {
      const abortable = signal instanceof AbortSignal ? signal : undefined;
      const aborted = () =>
        reject(abortable?.reason ?? new DOMException("The operation was aborted.", "AbortError"));
      if (abortable?.aborted === true) return aborted();
      abortable?.addEventListener("abort", aborted, { once: true });
      call({ publicKey: plain(publicKey, 0) }).then(
        (answer) => {
          abortable?.removeEventListener("abort", aborted);
          if (isObject(answer) && (answer.status === "registered" || answer.status === "signed-in"))
            resolve(credentialOf(answer));
          else reject(error(isObject(answer) ? answer.name : undefined));
        },
        () => {
          abortable?.removeEventListener("abort", aborted);
          reject(error("NotAllowedError"));
        },
      );
    });

  const create = (options?: CredentialCreationOptions): Promise<Credential | null> =>
    // A conditional create (an upgrade offered after a password sign-in) has
    // no system sheet to show, so it stays with the browser.
    isObject(options) && isObject(options.publicKey) && options.mediation !== "conditional"
      ? ceremony(calls.register, options.publicKey, options.signal).then(
          (credential) => credential as Credential,
        )
      : browserCreate(options);
  const get = (options?: CredentialRequestOptions): Promise<Credential | null> =>
    isObject(options) && isObject(options.publicKey) && options.mediation !== "conditional"
      ? ceremony(calls.signIn, options.publicKey, options.signal).then(
          (credential) => credential as Credential,
        )
      : browserGet(options);
  Object.defineProperty(credentials, "create", {
    value: create,
    configurable: true,
    writable: true,
  });
  Object.defineProperty(credentials, "get", { value: get, configurable: true, writable: true });
}

// A request outside the bounds is refused here, before it crosses to the
// main process, as the browser refuses it: with `TypeError`.
const send = (channel: string, request: unknown): Promise<unknown> =>
  passkeyRequestWithinBounds(request)
    ? ipcRenderer.invoke(channel, request)
    : Promise.resolve({ status: "refused", name: "TypeError" });

contextBridge.executeInMainWorld({
  func: installPasskeyBridge,
  args: [
    {
      register: (request: unknown) => send(BROWSER_PASSKEY_CHANNELS.register, request),
      signIn: (request: unknown) => send(BROWSER_PASSKEY_CHANNELS.signIn, request),
    } satisfies PasskeyBridgeCalls,
  ],
});
