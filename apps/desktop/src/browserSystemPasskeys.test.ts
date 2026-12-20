import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { parse } from "tldts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BROWSER_PASSKEY_CHANNELS, type BrowserPasskeyAnswer } from "./browserPasskeyBridge";
import {
  browserPageView,
  passkeyPublicSuffix,
  serveFidoPasskeys,
  serveSystemPasskeys,
  systemPasskeyCeremonies,
  type SystemPasskeyCeremonies,
  type SystemPasskeyModule,
} from "./browserSystemPasskeys";

type Frame = { origin: string; processId: number; routingId: number };
type Listener = (event: { readonly senderFrame: Frame | null }, ...args: unknown[]) => unknown;

const signedIn: BrowserPasskeyAnswer = {
  status: "signed-in",
  credential: {
    credentialId: "cred-a",
    clientDataJSON: "e30",
    authenticatorData: "AA",
    signature: "AA",
    userHandle: null,
    authenticatorAttachment: "platform",
    extensions: {},
  },
};

function page(origin = "https://example.com") {
  const mainFrame: Frame = { origin, processId: 7, routingId: 1 };
  const handlers = new Map<string, Listener>();
  const navigationListeners = new Set<
    (details: { isMainFrame: boolean; isSameDocument: boolean }) => void
  >();
  const state = { focused: true, destroyed: false, mainFrame };
  const contents = {
    get mainFrame() {
      return state.mainFrame;
    },
    ipc: {
      handle: vi.fn((channel: string, listener: Listener) => handlers.set(channel, listener)),
      removeHandler: vi.fn((channel: string) => handlers.delete(channel)),
    },
    isDestroyed: () => state.destroyed,
    isFocused: () => state.focused,
    on: (
      _event: "did-start-navigation",
      listener: (details: { isMainFrame: boolean; isSameDocument: boolean }) => void,
    ) => navigationListeners.add(listener),
    removeListener: (
      _event: "did-start-navigation",
      listener: (details: { isMainFrame: boolean; isSameDocument: boolean }) => void,
    ) => navigationListeners.delete(listener),
  };
  const call = (
    channel: string,
    request: unknown = { publicKey: {} },
    frame: Frame | null = state.mainFrame,
  ) => Promise.resolve(handlers.get(channel)?.({ senderFrame: frame }, request));
  const navigate = (isSameDocument = false) => {
    for (const listener of navigationListeners) listener({ isMainFrame: true, isSameDocument });
  };
  return { contents, state, handlers, call, navigate };
}

function ceremonies(answer: () => Promise<BrowserPasskeyAnswer> = async () => signedIn) {
  return {
    register: vi.fn(answer),
    signIn: vi.fn(answer),
  } satisfies SystemPasskeyCeremonies;
}

const handle = Buffer.from("window");

afterEach(() => {
  vi.useRealTimers();
});

describe("system passkeys on a Browser page's top frame", () => {
  it("sends a top page's passkey request to the system sheet in an entitled build, whoever drives the page", async () => {
    const { contents, call } = page();
    const sheet = ceremonies();
    serveSystemPasskeys(contents, { windowOf: () => handle, ceremonies: sheet });

    expect(
      await call(BROWSER_PASSKEY_CHANNELS.signIn, { publicKey: { rpId: "example.com" } }),
    ).toEqual(signedIn);
    expect(sheet.signIn).toHaveBeenCalledWith(
      { rpId: "example.com" },
      { origin: "https://example.com", nativeWindowHandle: handle },
    );
    await call(BROWSER_PASSKEY_CHANNELS.register);
    expect(sheet.register).toHaveBeenCalledTimes(1);
    // Only the passkey channels are served.
    expect(contents.ipc.handle.mock.calls.map(([channel]) => channel)).toEqual([
      BROWSER_PASSKEY_CHANNELS.register,
      BROWSER_PASSKEY_CHANNELS.signIn,
      BROWSER_PASSKEY_CHANNELS.cancel,
    ]);
    // Electron may hand back a new object for the same frame: the ids decide.
    const { contents: same, call: callAs } = page();
    serveSystemPasskeys(same, { windowOf: () => handle, ceremonies: ceremonies() });
    expect(
      await callAs(BROWSER_PASSKEY_CHANNELS.signIn, undefined, {
        origin: "https://example.com",
        processId: 7,
        routingId: 1,
      }),
    ).toEqual(signedIn);
    for (const origin of ["http://localhost:3000", "http://127.0.0.1"]) {
      const local = page(origin);
      serveSystemPasskeys(local.contents, { windowOf: () => handle, ceremonies: ceremonies() });
      expect(await local.call(BROWSER_PASSKEY_CHANNELS.signIn)).toEqual(signedIn);
    }
  });

  it("refuses a request from a frame other than the page's top frame, from an untrusted origin, from an unfocused page, or while another ceremony runs", async () => {
    const refused = { status: "refused", name: "NotAllowedError" };

    const nested = page();
    const nestedSheet = ceremonies();
    serveSystemPasskeys(nested.contents, { windowOf: () => handle, ceremonies: nestedSheet });
    expect(
      await nested.call(BROWSER_PASSKEY_CHANNELS.signIn, undefined, {
        origin: "https://example.com",
        processId: 7,
        routingId: 2,
      }),
    ).toEqual(refused);
    expect(await nested.call(BROWSER_PASSKEY_CHANNELS.signIn, undefined, null)).toEqual(refused);

    // `http://[::1]` too: the sheet module reads its host as `[::1]`, not an
    // address, so it would treat the page as insecure and refuse anyway.
    for (const origin of [
      "http://example.com",
      "file://",
      "null",
      "http://localhost.evil.com",
      "http://[::1]:8080",
    ]) {
      const untrusted = page(origin);
      serveSystemPasskeys(untrusted.contents, { windowOf: () => handle, ceremonies: nestedSheet });
      expect(await untrusted.call(BROWSER_PASSKEY_CHANNELS.signIn)).toEqual(refused);
    }

    const background = page();
    background.state.focused = false;
    serveSystemPasskeys(background.contents, { windowOf: () => handle, ceremonies: nestedSheet });
    expect(await background.call(BROWSER_PASSKEY_CHANNELS.register)).toEqual(refused);

    const windowless = page();
    serveSystemPasskeys(windowless.contents, {
      windowOf: () => undefined,
      ceremonies: nestedSheet,
    });
    expect(await windowless.call(BROWSER_PASSKEY_CHANNELS.signIn)).toEqual(refused);
    expect(nestedSheet.signIn).not.toHaveBeenCalled();
    expect(nestedSheet.register).not.toHaveBeenCalled();

    // The main process applies the bridge's size bounds itself: a page
    // process that skipped them gets the browser's TypeError.
    const oversized = page();
    serveSystemPasskeys(oversized.contents, { windowOf: () => handle, ceremonies: nestedSheet });
    expect(
      await oversized.call(BROWSER_PASSKEY_CHANNELS.register, {
        publicKey: { challenge: new Uint8Array([1]), user: { id: new Uint8Array(65) } },
      }),
    ).toEqual({ status: "refused", name: "TypeError" });
    expect(nestedSheet.register).not.toHaveBeenCalled();

    const busy = page();
    let finish: (answer: BrowserPasskeyAnswer) => void = () => {};
    const sheet = ceremonies(() => new Promise((resolve) => (finish = resolve)));
    serveSystemPasskeys(busy.contents, { windowOf: () => handle, ceremonies: sheet });
    const first = busy.call(BROWSER_PASSKEY_CHANNELS.signIn);
    expect(await busy.call(BROWSER_PASSKEY_CHANNELS.register)).toEqual(refused);
    finish(signedIn);
    expect(await first).toEqual(signedIn);
    // The page may ask again once the first ceremony ended.
    const again = busy.call(BROWSER_PASSKEY_CHANNELS.signIn);
    finish(signedIn);
    expect(await again).toEqual(signedIn);
  });

  it("discards a credential when the page navigated or changed origin during the ceremony, and refuses when the ceremony passes its deadline", async () => {
    const refused = { status: "refused", name: "NotAllowedError" };
    for (const change of ["navigate", "origin", "frame", "close"] as const) {
      const moving = page();
      let finish: (answer: BrowserPasskeyAnswer) => void = () => {};
      serveSystemPasskeys(moving.contents, {
        windowOf: () => handle,
        ceremonies: ceremonies(() => new Promise((resolve) => (finish = resolve))),
      });
      const pending = moving.call(BROWSER_PASSKEY_CHANNELS.signIn);
      if (change === "navigate") moving.navigate();
      if (change === "origin") moving.state.mainFrame.origin = "https://other.example";
      if (change === "frame")
        moving.state.mainFrame = { origin: "https://example.com", processId: 8, routingId: 1 };
      if (change === "close") moving.state.destroyed = true;
      finish(signedIn);
      expect(await pending).toEqual(refused);
    }

    // A same-document move (a hash change) is the same page.
    const anchored = page();
    let finishAnchored: (answer: BrowserPasskeyAnswer) => void = () => {};
    serveSystemPasskeys(anchored.contents, {
      windowOf: () => handle,
      ceremonies: ceremonies(() => new Promise((resolve) => (finishAnchored = resolve))),
    });
    const anchoredCall = anchored.call(BROWSER_PASSKEY_CHANNELS.signIn);
    anchored.navigate(true);
    finishAnchored(signedIn);
    expect(await anchoredCall).toEqual(signedIn);

    vi.useFakeTimers();
    const slow = page();
    serveSystemPasskeys(slow.contents, {
      windowOf: () => handle,
      ceremonies: ceremonies(() => new Promise(() => {})),
    });
    const late = slow.call(BROWSER_PASSKEY_CHANNELS.signIn, { publicKey: { timeout: 30_000 } });
    await vi.advanceTimersByTimeAsync(34_999);
    let settled = false;
    void late.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await late).toEqual(refused);
    // The page is free again after the deadline.
    const next = slow.call(BROWSER_PASSKEY_CHANNELS.signIn);
    await vi.advanceTimersByTimeAsync(10 * 60_000 + 5_000);
    expect(await next).toEqual(refused);
  });

  it("refuses a sign-in with a credential the page did not allow, and a registration that does not accept ES256", async () => {
    const getCredential = vi.fn<SystemPasskeyModule["getCredential"]>(async () => ({
      success: true,
      data: { ...signedInData(), credentialId: Buffer.from("other").toString("base64url") },
    }));
    const createCredential = vi.fn<SystemPasskeyModule["createCredential"]>(async () => ({
      success: false,
      error: "NotAllowedError",
    }));
    const isPublicSuffix = (domain: string) => domain === "com" || domain === "github.io";
    const sheet = systemPasskeyCeremonies(async () => ({
      module: { getCredential, createCredential },
      isPublicSuffix,
    }));
    const context = { origin: "https://example.com", nativeWindowHandle: handle };
    const challenge = new Uint8Array([1, 2, 3]);

    expect(
      await sheet.signIn(
        {
          challenge,
          allowCredentials: [{ type: "public-key", id: new TextEncoder().encode("mine") }],
        },
        context,
      ),
    ).toEqual({ status: "refused", name: "NotAllowedError" });
    // With no allow list the sheet's choice stands, and a missing relying party is the page's host.
    expect(await sheet.signIn({ challenge }, context)).toMatchObject({ status: "signed-in" });
    expect(getCredential.mock.calls.at(-1)?.[0]).toMatchObject({ rpId: "example.com" });
    expect(getCredential.mock.calls.at(-1)?.[1]).toMatchObject({
      currentOrigin: "https://example.com",
      nativeWindowHandle: handle,
    });
    // A public suffix is never a relying party.
    expect(await sheet.signIn({ challenge, rpId: "com" }, context)).toEqual({
      status: "refused",
      name: "SecurityError",
    });

    const user = { id: new Uint8Array([9]), name: "a", displayName: "A" };
    expect(
      await sheet.register(
        {
          challenge,
          rp: { name: "Example" },
          user,
          pubKeyCredParams: [{ type: "public-key", alg: -257 }],
        },
        context,
      ),
    ).toEqual({ status: "refused", name: "NotSupportedError" });
    expect(createCredential).not.toHaveBeenCalled();

    await sheet.register(
      {
        challenge,
        rp: { name: "Example" },
        user,
        pubKeyCredParams: [
          { type: "public-key", alg: -257 },
          { type: "public-key", alg: -7 },
        ],
      },
      context,
    );
    expect(createCredential.mock.calls[0]?.[0]).toMatchObject({
      rp: { id: "example.com", name: "Example" },
      pubKeyCredParams: [{ type: "public-key", alg: -7 }],
    });
    expect(await sheet.register({ rp: {}, user }, context)).toEqual({
      status: "refused",
      name: "TypeError",
    });
  });

  it("selects system sheet on entitled macOS, direct FIDO on unentitled macOS/Linux/Nightly, browser on Windows, and none on execution pages", () => {
    const entitled = { octantSystemPasskeys: true };
    const view = (input: Partial<Parameters<typeof browserPageView>[0]>) =>
      browserPageView({
        manifest: entitled,
        platform: "darwin",
        owner: "window",
        shownInNightly: false,
        ...input,
      });
    expect(view({})).toEqual({ kind: "window", systemPasskeys: true, passkeys: "system" });
    for (const input of [
      { manifest: {} },
      { manifest: { octantSystemPasskeys: "true" } },
      { manifest: undefined },
      { platform: "linux" },
    ] as const) {
      expect(view(input)).toEqual({ kind: "window", systemPasskeys: false, passkeys: "fido" });
    }
    expect(view({ platform: "win32" })).toEqual({
      kind: "window",
      systemPasskeys: false,
      passkeys: "browser",
    });
    // Human Nightly-shown pages get direct FIDO on macOS and Linux, not on Windows.
    expect(view({ shownInNightly: true })).toEqual({ kind: "offscreen", fidoPasskeys: true });
    expect(view({ shownInNightly: true, platform: "linux" })).toEqual({
      kind: "offscreen",
      fidoPasskeys: true,
    });
    expect(view({ shownInNightly: true, platform: "win32" })).toEqual({
      kind: "offscreen",
      fidoPasskeys: false,
    });
    // Unattended execution pages never carry an interactive passkey bridge.
    expect(view({ owner: "execution" })).toEqual({ kind: "offscreen", fidoPasskeys: false });
  });

  it("serves direct FIDO ceremonies on visible or focused top frames and aborts on cancel or navigation", async () => {
    const { contents, state, call, navigate } = page("http://[::1]:8080");
    state.focused = false;
    let aborted = false;
    let finish: (answer: BrowserPasskeyAnswer) => void = () => {};
    serveFidoPasskeys(contents, {
      parentWindowOf: () => undefined,
      isVisible: () => true,
      ceremonies: {
        register: vi.fn(async () => signedIn),
        signIn: vi.fn(
          async (_pk, ctx) =>
            await new Promise<BrowserPasskeyAnswer>((resolve) => {
              ctx.signal.addEventListener("abort", () => {
                aborted = true;
                resolve({ status: "refused", name: "AbortError" });
              });
              finish = resolve;
            }),
        ),
      },
    });

    // Visible unfocused page (e.g. agent clicked passkey button) is admitted.
    const pending = call(BROWSER_PASSKEY_CHANNELS.signIn, {
      publicKey: { challenge: new Uint8Array([1]) },
      requestId: 10,
    });
    // A cancel naming a different requestId must not abort the active ceremony.
    await call(BROWSER_PASSKEY_CHANNELS.cancel, 99);
    expect(aborted).toBe(false);
    // Cancel IPC matching the active requestId aborts the in-flight ceremony immediately.
    await call(BROWSER_PASSKEY_CHANNELS.cancel, 10);
    expect(aborted).toBe(true);
    expect(await pending).toEqual({ status: "refused", name: "AbortError" });

    // Navigation aborts an in-flight ceremony too.
    aborted = false;
    const moving = call(BROWSER_PASSKEY_CHANNELS.signIn, {
      publicKey: { challenge: new Uint8Array([2]) },
    });
    navigate();
    expect(aborted).toBe(true);
    finish(signedIn);
    expect(await moving).toEqual({ status: "refused", name: "NotAllowedError" });
  });

  it("refuses a relying party that is a public suffix, an unlisted top-level name included", async () => {
    const isPublicSuffix = (domain: string) => passkeyPublicSuffix(domain, parse);
    for (const suffix of ["com", "co.uk", "github.io", "internal"])
      expect(isPublicSuffix(suffix)).toBe(true);
    for (const host of ["example.com", "a.internal", "localhost", "127.0.0.1", "me.github.io"])
      expect(isPublicSuffix(host)).toBe(false);

    const getCredential = vi.fn<SystemPasskeyModule["getCredential"]>();
    const sheet = systemPasskeyCeremonies(async () => ({
      module: { getCredential, createCredential: vi.fn() },
      isPublicSuffix,
    }));
    expect(
      await sheet.signIn(
        { challenge: new Uint8Array([1]), rpId: "internal" },
        { origin: "https://a.internal", nativeWindowHandle: handle },
      ),
    ).toEqual({ status: "refused", name: "SecurityError" });
    expect(getCredential).not.toHaveBeenCalled();
  });

  // The sheet module is installed on macOS only (its lockfile entry is
  // limited to darwin), so there is nothing to read elsewhere.
  it.runIf(process.platform === "darwin")(
    "ships the sheet module without the line that prints each new credential",
    () => {
      // The module prints every registration result to standard output; the
      // repository patches that line out, and a version bump that drops the
      // patch fails here.
      const desktop = createRequire(join(import.meta.dirname, "..", "package.json"));
      const macos = createRequire(desktop.resolve("electron-webauthn")).resolve(
        "@electron-webauthn/macos",
      );
      const source = readFileSync(join(dirname(macos), "index.js"), "utf8");
      expect(source).toContain("function createCredentialInternal(");
      expect(source).not.toContain('console.log("Authorization succeeded:"');
      expect(source).toContain("ASAuthorizationSecurityKeyPublicKeyCredentialDescriptor");
      expect(source).toContain("securityKeyRequest.setAllowedCredentials$(");
    },
  );
});

function signedInData() {
  return {
    credentialId: "cred-a",
    clientDataJSON: "e30",
    authenticatorData: "AA",
    signature: "AA",
    userHandle: null,
    authenticatorAttachment: "platform" as const,
  };
}
