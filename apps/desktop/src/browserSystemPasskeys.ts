/**
 * The system's synced passkeys on Browser pages, through the top-frame bridge.
 *
 * In a macOS build signed with Apple's browser passkey entitlement, a Stable
 * window page's top frame gets the bridge preload, which sends the page's
 * passkey calls here. The main process admits a call only from the page's
 * current top frame, on a trustworthy origin read from that frame, while no
 * other ceremony runs on the page, while the page is its window's focused
 * contents, and while that window exists; these are the browser's own
 * rules, not Octant limits. The system sheet, where the person confirms with
 * Touch ID, the login password, a security key or a phone, is the person's
 * consent; who drives the page is not checked. Every other frame, page and build keeps Octant's own Keychain
 * group (`browserPasskeyCeremony`).
 *
 * Nothing here records, logs or reports a credential, account or site.
 */
import type {
  CreateCredentialResult,
  GetCredentialResult,
  WebauthnCreateRequestOptions,
  WebauthnGetRequestOptions,
} from "electron-webauthn";
import {
  BROWSER_PASSKEY_CHANNELS,
  passkeyRequestWithinBounds,
  type BrowserPasskeyAnswer,
  type BrowserPasskeyErrorName,
} from "./browserPasskeyBridge";

export type SystemPasskeyRefusal =
  | "not-top-frame"
  | "untrustworthy-origin"
  | "ceremony-pending"
  | "page-not-focused"
  | "no-window";

export type SystemPasskeyAdmission =
  | { readonly status: "serve" }
  | { readonly status: "refused"; readonly reason: SystemPasskeyRefusal };

/**
 * `https`, or `http` on `localhost` or `127.0.0.1`. `http://[::1]` is left
 * out for the macOS system sheet: `electron-webauthn` reads its host as `[::1]`,
 * which `net.isIP` does not count as an address, so it treats the page as an
 * insecure context and refuses.
 */
export function trustworthyPasskeyOrigin(origin: string): boolean {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.origin !== origin) return false;
  if (url.protocol === "https:") return true;
  return url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
}

/** Direct FIDO2 ceremonies admit all W3C trustworthy origins, `http://[::1]` included. */
export function trustworthyFidoOrigin(origin: string): boolean {
  if (trustworthyPasskeyOrigin(origin)) return true;
  try {
    const url = new URL(origin);
    return url.origin === origin && url.protocol === "http:" && url.hostname === "[::1]";
  } catch {
    return false;
  }
}

export function systemPasskeyRequestAdmits(input: {
  readonly topFrame: boolean;
  readonly origin: string;
  readonly ceremonyPending: boolean;
  readonly focused: boolean;
  readonly windowExists: boolean;
}): SystemPasskeyAdmission {
  const refuse = (reason: SystemPasskeyRefusal): SystemPasskeyAdmission => ({
    status: "refused",
    reason,
  });
  if (!input.topFrame) return refuse("not-top-frame");
  if (!trustworthyPasskeyOrigin(input.origin)) return refuse("untrustworthy-origin");
  if (input.ceremonyPending) return refuse("ceremony-pending");
  if (!input.focused) return refuse("page-not-focused");
  if (!input.windowExists) return refuse("no-window");
  return { status: "serve" };
}

const DEFAULT_CEREMONY_MS = 10 * 60_000;
const LONGEST_CEREMONY_MS = 60 * 60_000;
const DEADLINE_GRACE_MS = 5_000;

/**
 * The page's own timeout, capped at one hour (ten minutes when it gives
 * none), plus five seconds: the system sheet ends itself at the page's
 * timeout, and this deadline only frees the page if it does not.
 */
export function systemPasskeyDeadlineMs(timeout: unknown): number {
  const asked =
    typeof timeout === "number" && Number.isFinite(timeout) && timeout > 0
      ? Math.min(timeout, LONGEST_CEREMONY_MS)
      : DEFAULT_CEREMONY_MS;
  return asked + DEADLINE_GRACE_MS;
}

/** What a ceremony is told about the page that asked. */
export interface SystemPasskeyContext {
  readonly origin: string;
  readonly nativeWindowHandle: Buffer;
}

export interface SystemPasskeyCeremonies {
  readonly register: (
    publicKey: unknown,
    context: SystemPasskeyContext,
  ) => Promise<BrowserPasskeyAnswer>;
  readonly signIn: (
    publicKey: unknown,
    context: SystemPasskeyContext,
  ) => Promise<BrowserPasskeyAnswer>;
}

/** A frame as the main process sees it: Electron's `WebFrameMain`. */
export interface SystemPasskeyFrame {
  readonly origin: string;
  readonly processId: number;
  readonly routingId: number;
}

/**
 * Two frame handles name the same frame when their renderer process and
 * routing ids match. Electron does not promise to hand back the same
 * `WebFrameMain` object for a frame, so object identity could refuse every
 * request from a real top frame.
 */
export function sameFrame(a: SystemPasskeyFrame | null, b: SystemPasskeyFrame | null): boolean {
  return a !== null && b !== null && a.processId === b.processId && a.routingId === b.routingId;
}

/** The part of a Browser page's `webContents` the bridge's two calls use. */
export interface SystemPasskeyContentsPort<TFrame extends SystemPasskeyFrame> {
  readonly mainFrame: TFrame;
  readonly ipc: {
    handle(
      channel: string,
      listener: (event: { readonly senderFrame: TFrame | null }, ...args: unknown[]) => unknown,
    ): void;
    removeHandler(channel: string): void;
  };
  isDestroyed(): boolean;
  isFocused(): boolean;
  on(
    event: "did-start-navigation",
    listener: (details: {
      readonly isMainFrame: boolean;
      readonly isSameDocument: boolean;
    }) => void,
  ): void;
  removeListener(
    event: "did-start-navigation",
    listener: (details: {
      readonly isMainFrame: boolean;
      readonly isSameDocument: boolean;
    }) => void,
  ): void;
}

const refused = (name: BrowserPasskeyErrorName): BrowserPasskeyAnswer => ({
  status: "refused",
  name,
});

/**
 * Puts the bridge's two handlers on one page's own IPC and returns their
 * removal. One ceremony runs at a time; a result is discarded when the page
 * navigated, changed origin or closed meanwhile; any error answers
 * `NotAllowedError`, so a page never receives a credential the system sheet
 * did not produce for it.
 */
export function serveSystemPasskeys<TFrame extends SystemPasskeyFrame>(
  contents: SystemPasskeyContentsPort<TFrame>,
  ports: {
    /** The native handle of the window that shows the page, or undefined. */
    readonly windowOf: () => Buffer | undefined;
    readonly ceremonies: SystemPasskeyCeremonies;
  },
): () => void {
  let pending = false;
  let navigations = 0;
  const navigated = (details: {
    readonly isMainFrame: boolean;
    readonly isSameDocument: boolean;
  }): void => {
    if (details.isMainFrame && !details.isSameDocument) navigations += 1;
  };
  contents.on("did-start-navigation", navigated);

  const serve =
    (ceremony: keyof SystemPasskeyCeremonies) =>
    async (event: { readonly senderFrame: TFrame | null }, request: unknown) => {
      // Read before any wait: the frame may navigate while the sheet is open.
      const frame = event.senderFrame;
      const origin = frame?.origin ?? "";
      const nativeWindowHandle = contents.isDestroyed() ? undefined : ports.windowOf();
      const admission = systemPasskeyRequestAdmits({
        topFrame: sameFrame(frame, contents.mainFrame),
        origin,
        ceremonyPending: pending,
        focused: !contents.isDestroyed() && contents.isFocused(),
        windowExists: nativeWindowHandle !== undefined,
      });
      if (admission.status === "refused" || nativeWindowHandle === undefined)
        return refused("NotAllowedError");
      // The bridge checks this too, but a compromised page process could skip it.
      if (!passkeyRequestWithinBounds(request)) return refused("TypeError");
      const publicKey = isRecord(request) ? request.publicKey : undefined;
      pending = true;
      const started = navigations;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const deadline = new Promise<BrowserPasskeyAnswer>((resolve) => {
          timer = setTimeout(
            () => resolve(refused("NotAllowedError")),
            systemPasskeyDeadlineMs(isRecord(publicKey) ? publicKey.timeout : undefined),
          );
        });
        const answer = await Promise.race([
          ports.ceremonies[ceremony](publicKey, { origin, nativeWindowHandle }),
          deadline,
        ]);
        const samePage =
          !contents.isDestroyed() &&
          navigations === started &&
          sameFrame(contents.mainFrame, frame) &&
          contents.mainFrame.origin === origin;
        return samePage ? answer : refused("NotAllowedError");
      } catch {
        return refused("NotAllowedError");
      } finally {
        if (timer !== undefined) clearTimeout(timer);
        pending = false;
      }
    };

  contents.ipc.handle(BROWSER_PASSKEY_CHANNELS.register, serve("register"));
  contents.ipc.handle(BROWSER_PASSKEY_CHANNELS.signIn, serve("signIn"));
  contents.ipc.handle(BROWSER_PASSKEY_CHANNELS.cancel, () => false);
  return () => {
    contents.removeListener("did-start-navigation", navigated);
    if (contents.isDestroyed()) return;
    contents.ipc.removeHandler(BROWSER_PASSKEY_CHANNELS.register);
    contents.ipc.removeHandler(BROWSER_PASSKEY_CHANNELS.signIn);
    contents.ipc.removeHandler(BROWSER_PASSKEY_CHANNELS.cancel);
  };
}

/**
 * Serves direct FIDO2/CTAP2/U2F hardware security-key ceremonies for one
 * Browser page. Unlike the system sheet, cancelling via `AbortSignal`,
 * navigating away, closing the page, or hitting the deadline immediately aborts
 * the in-flight HID ceremony and sends `CTAPHID_CANCEL` so the key stops
 * blinking right away.
 *
 * Admits calls while the page is focused OR currently visible as the active
 * Browser tab, so agent-driven sign-in clicks on a visible page still prompt
 * the person at their security key.
 */
export function serveFidoPasskeys<TFrame extends SystemPasskeyFrame, TWindow = unknown>(
  contents: SystemPasskeyContentsPort<TFrame>,
  ports: {
    readonly parentWindowOf: () => TWindow | undefined;
    readonly isVisible: () => boolean;
    readonly ceremonies: {
      readonly register: (
        publicKey: unknown,
        context: {
          readonly origin: string;
          readonly parentWindow: TWindow | undefined;
          readonly signal: AbortSignal;
        },
      ) => Promise<BrowserPasskeyAnswer>;
      readonly signIn: (
        publicKey: unknown,
        context: {
          readonly origin: string;
          readonly parentWindow: TWindow | undefined;
          readonly signal: AbortSignal;
        },
      ) => Promise<BrowserPasskeyAnswer>;
    };
  },
): () => void {
  let activeCeremony:
    | { readonly requestId: number | undefined; readonly controller: AbortController }
    | undefined;
  let navigations = 0;

  const cancelActive = (requestId?: unknown) => {
    if (activeCeremony === undefined) return;
    if (
      requestId !== undefined &&
      activeCeremony.requestId !== undefined &&
      requestId !== activeCeremony.requestId
    ) {
      return;
    }
    activeCeremony.controller.abort();
  };

  const navigated = (details: {
    readonly isMainFrame: boolean;
    readonly isSameDocument: boolean;
  }): void => {
    if (details.isMainFrame && !details.isSameDocument) {
      navigations += 1;
      cancelActive();
    }
  };
  contents.on("did-start-navigation", navigated);

  const serve =
    (ceremony: "register" | "signIn") =>
    async (event: { readonly senderFrame: TFrame | null }, request: unknown) => {
      const frame = event.senderFrame;
      const origin = frame?.origin ?? "";
      const focusedOrVisible =
        !contents.isDestroyed() && (contents.isFocused() || ports.isVisible());
      if (
        !sameFrame(frame, contents.mainFrame) ||
        !trustworthyFidoOrigin(origin) ||
        activeCeremony !== undefined ||
        !focusedOrVisible
      ) {
        return refused("NotAllowedError");
      }
      if (!passkeyRequestWithinBounds(request)) return refused("TypeError");

      const publicKey = isRecord(request) ? request.publicKey : undefined;
      const rawRequestId = isRecord(request) ? request.requestId : undefined;
      const requestId =
        typeof rawRequestId === "number" && Number.isInteger(rawRequestId)
          ? rawRequestId
          : undefined;
      const controller = new AbortController();
      const current = { requestId, controller };
      activeCeremony = current;
      const started = navigations;
      const timer = setTimeout(
        () => controller.abort(),
        systemPasskeyDeadlineMs(isRecord(publicKey) ? publicKey.timeout : undefined),
      );

      try {
        const answer = await ports.ceremonies[ceremony](publicKey, {
          origin,
          parentWindow: contents.isDestroyed() ? undefined : ports.parentWindowOf(),
          signal: controller.signal,
        });
        if (answer.status === "fallback-to-browser") return answer;
        const samePage =
          !contents.isDestroyed() &&
          navigations === started &&
          sameFrame(contents.mainFrame, frame) &&
          contents.mainFrame.origin === origin;
        return samePage ? answer : refused("NotAllowedError");
      } catch {
        return refused("NotAllowedError");
      } finally {
        clearTimeout(timer);
        if (activeCeremony === current) activeCeremony = undefined;
      }
    };

  contents.ipc.handle(BROWSER_PASSKEY_CHANNELS.register, serve("register"));
  contents.ipc.handle(BROWSER_PASSKEY_CHANNELS.signIn, serve("signIn"));
  contents.ipc.handle(BROWSER_PASSKEY_CHANNELS.cancel, (event, requestId) => {
    if (!sameFrame(event.senderFrame, contents.mainFrame)) return false;
    cancelActive(requestId);
    return true;
  });

  return () => {
    cancelActive();
    contents.removeListener("did-start-navigation", navigated);
    if (contents.isDestroyed()) return;
    contents.ipc.removeHandler(BROWSER_PASSKEY_CHANNELS.register);
    contents.ipc.removeHandler(BROWSER_PASSKEY_CHANNELS.signIn);
    contents.ipc.removeHandler(BROWSER_PASSKEY_CHANNELS.cancel);
  };
}

/** True only in a macOS build whose manifest says the profile grants the entitlement. */
export function systemPasskeysOn(manifest: unknown, platform: NodeJS.Platform): boolean {
  return (
    platform === "darwin" &&
    typeof manifest === "object" &&
    manifest !== null &&
    (manifest as { readonly octantSystemPasskeys?: unknown }).octantSystemPasskeys === true
  );
}

/** Whether Octant's direct USB HID FIDO2/U2F passkey bridge runs on this platform. */
export function fidoPasskeysSupported(platform: NodeJS.Platform): boolean {
  return platform === "darwin" || platform === "linux";
}

export type BrowserPasskeyMode = "system" | "fido" | "browser";

export type BrowserPageView =
  | { readonly kind: "offscreen"; readonly fidoPasskeys: boolean }
  | {
      readonly kind: "window";
      readonly systemPasskeys: boolean;
      readonly passkeys: BrowserPasskeyMode;
    };

/**
 * How a new Browser page is built. Unattended execution pages are offscreen
 * with no interactive passkey bridge. Nightly-shown pages are offscreen and
 * carry the direct FIDO2 bridge on macOS and Linux. Window pages use the
 * system sheet in an entitled macOS build, the direct FIDO2 bridge on
 * unentitled macOS and Linux, and Chromium's native WinWebAuthn on Windows.
 */
export function browserPageView(input: {
  readonly manifest: unknown;
  readonly platform: NodeJS.Platform;
  readonly owner: "window" | "execution";
  readonly shownInNightly: boolean;
}): BrowserPageView {
  if (input.owner === "execution") return { kind: "offscreen", fidoPasskeys: false };
  if (input.shownInNightly) {
    return { kind: "offscreen", fidoPasskeys: fidoPasskeysSupported(input.platform) };
  }
  const systemPasskeys = systemPasskeysOn(input.manifest, input.platform);
  const passkeys: BrowserPasskeyMode = systemPasskeys
    ? "system"
    : fidoPasskeysSupported(input.platform)
      ? "fido"
      : "browser";
  return { kind: "window", systemPasskeys, passkeys };
}

/** The parts of `electron-webauthn` the ceremonies call. */
export interface SystemPasskeyModule {
  createCredential(
    publicKey: PublicKeyCredentialCreationOptions,
    options: WebauthnCreateRequestOptions,
  ): Promise<CreateCredentialResult>;
  getCredential(
    publicKey: PublicKeyCredentialRequestOptions,
    options: WebauthnGetRequestOptions,
  ): Promise<GetCredentialResult>;
}

/** The only algorithm the system sheet registers (P-256 with SHA-256). */
const ES256 = -7;

const ERROR_NAMES: ReadonlyArray<BrowserPasskeyErrorName> = [
  "NotAllowedError",
  "NotSupportedError",
  "SecurityError",
  "InvalidStateError",
  "AbortError",
  "TypeError",
];
const errorName = (name: string): BrowserPasskeyErrorName =>
  ERROR_NAMES.find((known) => known === name) ?? "NotAllowedError";

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isBufferSource = (value: unknown): value is BufferSource =>
  value instanceof ArrayBuffer || ArrayBuffer.isView(value);

/** The fields a registration cannot do without; the module checks the rest. */
function isCreationOptions(value: unknown): value is PublicKeyCredentialCreationOptions {
  return (
    isRecord(value) &&
    isRecord(value.rp) &&
    isRecord(value.user) &&
    isBufferSource(value.challenge) &&
    (value.pubKeyCredParams === undefined || Array.isArray(value.pubKeyCredParams))
  );
}

function isRequestOptions(value: unknown): value is PublicKeyCredentialRequestOptions {
  return isRecord(value) && isBufferSource(value.challenge);
}

/** base64url without padding, as the module reports credential ids. */
function base64Url(value: unknown): string | undefined {
  if (value instanceof ArrayBuffer) return Buffer.from(value).toString("base64url");
  if (ArrayBuffer.isView(value))
    return Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString("base64url");
  return undefined;
}

/**
 * The macOS ceremonies. `electron-webauthn` is loaded only when a ceremony
 * runs: the native addon is shipped only on macOS and stays out of the
 * process until a page asks (`tldts` is staged on every desktop platform).
 */
export function systemPasskeyCeremonies(
  load: () => Promise<{
    readonly module: SystemPasskeyModule;
    readonly isPublicSuffix: (domain: string) => boolean;
  }> = loadSystemPasskeyModule,
): SystemPasskeyCeremonies {
  // A missing relying party id is the page's own host; a public suffix is never one.
  const relyingParty = (
    asked: unknown,
    origin: string,
    isPublicSuffix: (domain: string) => boolean,
  ): string | undefined => {
    const id = typeof asked === "string" ? asked : new URL(origin).hostname;
    return isPublicSuffix(id) ? undefined : id;
  };
  return {
    register: async (publicKey, context) => {
      if (!isCreationOptions(publicKey)) return refused("TypeError");
      const offered = (publicKey.pubKeyCredParams ?? []).map((param) => param.alg);
      if (offered.length > 0 && !offered.includes(ES256)) return refused("NotSupportedError");
      const { module, isPublicSuffix } = await load();
      const rpId = relyingParty(publicKey.rp.id, context.origin, isPublicSuffix);
      if (rpId === undefined) return refused("SecurityError");
      const result = await module.createCredential(
        {
          ...publicKey,
          rp: { ...publicKey.rp, id: rpId },
          pubKeyCredParams: [{ type: "public-key", alg: ES256 }],
        },
        {
          currentOrigin: context.origin,
          topFrameOrigin: undefined,
          isPublicSuffix,
          nativeWindowHandle: context.nativeWindowHandle,
        },
      );
      if (!result.success) return refused(errorName(result.error));
      const { authData, ...data } = result.data;
      return { status: "registered", credential: { ...data, authenticatorData: authData } };
    },
    signIn: async (publicKey, context) => {
      if (!isRequestOptions(publicKey)) return refused("TypeError");
      const allowed = (publicKey.allowCredentials ?? []).flatMap((entry) => {
        const id = base64Url(entry.id);
        return id === undefined ? [] : [id];
      });
      const { module, isPublicSuffix } = await load();
      const rpId = relyingParty(publicKey.rpId, context.origin, isPublicSuffix);
      if (rpId === undefined) return refused("SecurityError");
      const result = await module.getCredential(
        { ...publicKey, rpId },
        {
          currentOrigin: context.origin,
          topFrameOrigin: undefined,
          isPublicSuffix,
          nativeWindowHandle: context.nativeWindowHandle,
        },
      );
      if (!result.success) return refused(errorName(result.error));
      // The sheet may offer any of the site's passkeys; the page named which it accepts.
      if (allowed.length > 0 && !allowed.includes(result.data.credentialId))
        return refused("NotAllowedError");
      return {
        status: "signed-in",
        credential: { ...result.data, extensions: result.data.extensions ?? {} },
      };
    },
  };
}

/**
 * Whether a relying party id is a public suffix, which no site may claim.
 * Listed suffixes count, and so does an unlisted top-level name such as
 * `internal`, as the browser counts an unknown registry; otherwise a page on
 * `a.internal` could claim every `*.internal` site. `localhost` is a host.
 */
export function passkeyPublicSuffix(
  domain: string,
  parse: (
    domain: string,
    options: { readonly allowPrivateDomains: boolean },
  ) => { readonly publicSuffix: string | null; readonly isIp: boolean | null },
): boolean {
  if (domain === "localhost") return false;
  const parsed = parse(domain, { allowPrivateDomains: true });
  return parsed.isIp !== true && parsed.publicSuffix === domain;
}

async function loadSystemPasskeyModule() {
  const [module, { parse }] = await Promise.all([import("electron-webauthn"), import("tldts")]);
  return { module, isPublicSuffix: (domain: string) => passkeyPublicSuffix(domain, parse) };
}
