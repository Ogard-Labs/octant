import { afterEach, describe, expect, it, vi } from "vitest";
import { BROWSER_PASSKEY_CHANNELS } from "./browserPasskeyBridge";

const electron = vi.hoisted(() => ({
  executeInMainWorld: vi.fn(),
  invoke: vi.fn(),
}));
vi.mock("electron", () => ({
  contextBridge: { executeInMainWorld: electron.executeInMainWorld },
  ipcRenderer: { invoke: electron.invoke },
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

class FakePublicKeyCredential {}
class FakeAttestationResponse {}
class FakeAssertionResponse {}

/** Loads the preload and runs its page-world function as Electron would: from source. */
async function installInPage() {
  // Each page loads the preload again, with a fresh history of bridge calls.
  vi.resetModules();
  await import("./browserPasskeyBridgePreload");
  const script = electron.executeInMainWorld.mock.calls.at(-1)?.[0] as {
    readonly func: (...args: unknown[]) => void;
    readonly args: ReadonlyArray<{
      readonly register: (request: unknown) => Promise<unknown>;
      readonly signIn: (request: unknown) => Promise<unknown>;
      readonly cancel: (requestId?: number) => void;
    }>;
  };
  const browserCreate = vi.fn(async (_options?: unknown): Promise<unknown> => ({
    browser: "create",
  }));
  const browserGet = vi.fn(async (_options?: unknown): Promise<unknown> => ({ browser: "get" }));
  const credentials = { create: browserCreate, get: browserGet };
  vi.stubGlobal("navigator", { credentials });
  vi.stubGlobal("PublicKeyCredential", FakePublicKeyCredential);
  vi.stubGlobal("AuthenticatorAttestationResponse", FakeAttestationResponse);
  vi.stubGlobal("AuthenticatorAssertionResponse", FakeAssertionResponse);
  const serialized = new Function(`return (${script.func.toString()})`)() as (
    ...args: unknown[]
  ) => void;
  serialized(...script.args);
  return { credentials, browserCreate, browserGet, calls: script.args[0] };
}

const b64 = (text: string) => Buffer.from(text).toString("base64url");

describe("passkey bridge preload", () => {
  it("leaves conditional requests and non-passkey credentials to the browser and reaches only the two passkey calls", async () => {
    const { credentials, browserCreate, browserGet, calls } = await installInPage();

    // The bridge reaches only the passkey channels (register, signIn, cancel).
    expect(Object.keys(calls ?? {}).sort()).toEqual(["cancel", "register", "signIn"]);
    await calls?.register({});
    await calls?.signIn({});
    calls?.cancel();
    expect(electron.invoke.mock.calls.map(([channel]) => channel)).toEqual([
      BROWSER_PASSKEY_CHANNELS.register,
      BROWSER_PASSKEY_CHANNELS.signIn,
      BROWSER_PASSKEY_CHANNELS.cancel,
    ]);
    electron.invoke.mockClear();

    const conditional = { mediation: "conditional", publicKey: { challenge: new Uint8Array([1]) } };
    expect(await credentials.get(conditional as never)).toEqual({ browser: "get" });
    expect(browserGet).toHaveBeenCalledWith(conditional);
    expect(await credentials.get({ password: true } as never)).toEqual({ browser: "get" });
    expect(await credentials.create({ password: {} } as never)).toEqual({ browser: "create" });
    expect(await credentials.create(conditional as never)).toEqual({ browser: "create" });
    expect(browserCreate).toHaveBeenLastCalledWith(conditional);
    expect(browserCreate).toHaveBeenCalledTimes(2);
    expect(electron.invoke).not.toHaveBeenCalled();

    // A passkey sign-in goes to the main process as plain data and comes back
    // as a credential the page can use.
    electron.invoke.mockResolvedValueOnce({
      status: "signed-in",
      credential: {
        credentialId: b64("cred"),
        clientDataJSON: b64("{}"),
        authenticatorData: b64("auth"),
        signature: b64("sig"),
        userHandle: b64("user"),
        authenticatorAttachment: "platform",
        extensions: {},
      },
    });
    const challenge = new Uint8Array([7, 8]).buffer;
    const signal = new AbortController().signal;
    const credential = (await credentials.get({ publicKey: { challenge }, signal } as never)) as {
      readonly id: string;
      readonly type: string;
      readonly rawId: ArrayBuffer;
      readonly response: { readonly signature: ArrayBuffer; readonly userHandle: ArrayBuffer };
    };
    expect(electron.invoke).toHaveBeenCalledWith(BROWSER_PASSKEY_CHANNELS.signIn, {
      publicKey: { challenge: new Uint8Array([7, 8]) },
      requestId: 1,
    });
    expect(credential).toBeInstanceOf(FakePublicKeyCredential);
    expect(credential.response).toBeInstanceOf(FakeAssertionResponse);
    expect(credential.id).toBe(b64("cred"));
    expect(credential.type).toBe("public-key");
    expect(Buffer.from(credential.response.signature).toString()).toBe("sig");
    expect(Buffer.from(credential.response.userHandle).toString()).toBe("user");

    // A refusal is the usual WebAuthn error.
    electron.invoke.mockResolvedValueOnce({ status: "refused", name: "NotSupportedError" });
    await expect(credentials.create({ publicKey: { challenge } } as never)).rejects.toMatchObject({
      name: "NotSupportedError",
    });

    // The page's abort signal ends its wait and signals cancel for that requestId.
    const controller = new AbortController();
    electron.invoke.mockReturnValueOnce(new Promise(() => {}));
    const aborted = credentials.get({
      publicKey: { challenge },
      signal: controller.signal,
    } as never);
    controller.abort();
    await expect(aborted).rejects.toMatchObject({ name: "AbortError" });
    expect(electron.invoke).toHaveBeenLastCalledWith(BROWSER_PASSKEY_CHANNELS.cancel, 3);
    // A pre-aborted signal rejects immediately without cancelling an unrelated in-flight ceremony.
    const already = new AbortController();
    already.abort();
    electron.invoke.mockClear();
    await expect(
      credentials.get({ publicKey: { challenge }, signal: already.signal } as never),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(electron.invoke).not.toHaveBeenCalled();

    // `fallback-to-browser` delegates cleanly back to Chromium's native call.
    electron.invoke.mockResolvedValueOnce({ status: "fallback-to-browser" });
    expect(await credentials.get({ publicKey: { challenge } } as never)).toEqual({
      browser: "get",
    });
    electron.invoke.mockResolvedValueOnce({ status: "fallback-to-browser" });
    expect(await credentials.create({ publicKey: { challenge } } as never)).toEqual({
      browser: "create",
    });
  });

  it("gives a credential's extension results to the page and to its JSON form", async () => {
    const { credentials } = await installInPage();
    electron.invoke.mockResolvedValueOnce({
      status: "signed-in",
      credential: {
        credentialId: b64("cred"),
        clientDataJSON: b64("{}"),
        authenticatorData: b64("auth"),
        signature: b64("sig"),
        userHandle: null,
        authenticatorAttachment: "platform",
        extensions: {
          credProps: { rk: true },
          prf: { enabled: true, results: { first: b64("first") } },
          largeBlob: { supported: true, blob: b64("blob") },
        },
      },
    });
    const credential = (await credentials.get({
      publicKey: { challenge: new Uint8Array([1]) },
    } as never)) as {
      readonly getClientExtensionResults: () => {
        readonly prf: { readonly results: { readonly first: ArrayBuffer } };
        readonly largeBlob: { readonly blob: ArrayBuffer };
      };
      readonly toJSON: () => { readonly clientExtensionResults: unknown };
    };
    const results = credential.getClientExtensionResults();
    expect(Buffer.from(results.prf.results.first).toString()).toBe("first");
    expect(Buffer.from(results.largeBlob.blob).toString()).toBe("blob");
    // The JSON form carries the same results, binary values as base64url.
    expect(credential.toJSON().clientExtensionResults).toEqual({
      credProps: { rk: true },
      prf: { enabled: true, results: { first: b64("first") } },
      largeBlob: { supported: true, blob: b64("blob") },
    });
  });

  it("refuses an oversized request with TypeError before it reaches the main process", async () => {
    const { credentials } = await installInPage();
    electron.invoke.mockClear();
    const challenge = new Uint8Array([1]);
    const user = (bytes: number) => ({ id: new Uint8Array(bytes), name: "a", displayName: "A" });
    const credentialIds = (count: number, bytes = 16) =>
      Array.from({ length: count }, () => ({ type: "public-key", id: new Uint8Array(bytes) }));
    for (const create of [
      { challenge, rp: { name: "Example" }, user: user(65) },
      { challenge, rp: { name: "Example" }, user: user(0) },
      { challenge: new Uint8Array(64 * 1024 + 1), rp: { name: "Example" }, user: user(16) },
      {
        challenge,
        rp: { name: "Example" },
        user: user(16),
        excludeCredentials: credentialIds(1001),
      },
    ])
      await expect(credentials.create({ publicKey: create } as never)).rejects.toBeInstanceOf(
        TypeError,
      );
    for (const get of [
      { challenge, allowCredentials: credentialIds(1, 1024) },
      { challenge, allowCredentials: credentialIds(1001) },
    ])
      await expect(credentials.get({ publicKey: get } as never)).rejects.toBeInstanceOf(TypeError);
    expect(electron.invoke).not.toHaveBeenCalled();

    // At the standard's limits the request goes through.
    electron.invoke.mockResolvedValueOnce({ status: "refused", name: "NotAllowedError" });
    await expect(
      credentials.create({
        publicKey: {
          challenge,
          rp: { name: "Example" },
          user: user(64),
          excludeCredentials: credentialIds(2, 1023),
        },
      } as never),
    ).rejects.toMatchObject({ name: "NotAllowedError" });
    expect(electron.invoke).toHaveBeenCalledTimes(1);
  });
});
