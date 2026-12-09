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
  await import("./browserPasskeyBridgePreload");
  const script = electron.executeInMainWorld.mock.calls.at(-1)?.[0] as {
    readonly func: (...args: unknown[]) => void;
    readonly args: ReadonlyArray<{
      readonly register: (request: unknown) => Promise<unknown>;
      readonly signIn: (request: unknown) => Promise<unknown>;
    }>;
  };
  const browserCreate = vi.fn(
    async (_options?: unknown): Promise<unknown> => ({ browser: "create" }),
  );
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

    // The bridge reaches exactly the two passkey channels.
    expect(Object.keys(calls ?? {}).sort()).toEqual(["register", "signIn"]);
    await calls?.register({});
    await calls?.signIn({});
    expect(electron.invoke.mock.calls.map(([channel]) => channel)).toEqual([
      BROWSER_PASSKEY_CHANNELS.register,
      BROWSER_PASSKEY_CHANNELS.signIn,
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

    // The page's abort signal ends its wait.
    const controller = new AbortController();
    electron.invoke.mockReturnValueOnce(new Promise(() => {}));
    const aborted = credentials.get({
      publicKey: { challenge },
      signal: controller.signal,
    } as never);
    controller.abort();
    await expect(aborted).rejects.toMatchObject({ name: "AbortError" });
    const already = new AbortController();
    already.abort();
    electron.invoke.mockClear();
    await expect(
      credentials.get({ publicKey: { challenge }, signal: already.signal } as never),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(electron.invoke).not.toHaveBeenCalled();
  });
});
