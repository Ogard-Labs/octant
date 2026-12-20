/**
 * Direct FIDO2 / CTAP2 / U2F hardware security-key ceremonies for Browser pages.
 *
 * Runs on macOS (without Apple's restricted browser passkey entitlement, or
 * Nightly-shown pages) and on Linux. Handles hot-plugged USB FIDO keys,
 * ClientPIN entry & setup, biometric UV, multi-account selection, CTAP1/U2F
 * fallback, cancellation (`CTAPHID_CANCEL`), and optional Touch ID fallback
 * when Octant's Keychain group is configured.
 *
 * Nothing here records, logs, or reports a PIN, credential, account, or site.
 */
import type { BrowserWindow } from "electron";
import { parse } from "tldts";
import type { BrowserPasskeyAnswer, BrowserPasskeyErrorName } from "./browserPasskeyBridge";
import type { FidoPromptHandle, FidoPromptOpener } from "./browserFidoPrompt";
import type { FidoCeremonyMode, FidoPromptState } from "./browserFidoPromptProtocol";
import { CtapHidSession } from "./fidoCtapHid";
import {
  fidoRegister,
  fidoSignIn,
  type FidoAccountChoice,
  type FidoCeremonyCallbacks,
  type FidoCeremonyOutcome,
  type FidoRegisterInput,
  type FidoSignInInput,
} from "./fidoCtap2";
import type { FidoHidDeviceInfo, FidoHidTransportFactory } from "./fidoHidTransport";
import { passkeyPublicSuffix } from "./browserSystemPasskeys";

export interface FidoCeremonyContext {
  readonly origin: string;
  readonly parentWindow: BrowserWindow | undefined;
  readonly signal: AbortSignal;
}

export interface FidoPasskeyCeremonies {
  readonly register: (
    publicKey: unknown,
    context: FidoCeremonyContext,
  ) => Promise<BrowserPasskeyAnswer>;
  readonly signIn: (
    publicKey: unknown,
    context: FidoCeremonyContext,
  ) => Promise<BrowserPasskeyAnswer>;
}

const refused = (name: BrowserPasskeyErrorName): BrowserPasskeyAnswer => ({
  status: "refused",
  name,
});

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toUint8Array(value: unknown): Uint8Array | undefined {
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(
      value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength),
    );
  }
  return undefined;
}

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("base64url");
}

function isIpHostname(hostname: string): boolean {
  // IPv4 or bracketed IPv6 literal from `URL.hostname`
  return (
    /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname) || hostname.startsWith("[") || hostname.includes(":")
  );
}

/**
 * Resolve and validate the effective WebAuthn Relying Party ID against `origin`
 * per W3C WebAuthn Level 3 §13.4.9: must equal the origin's hostname or be a
 * registrable domain suffix of it, and must never be a public suffix.
 */
export function resolveEffectiveRpId(
  askedRpId: unknown,
  origin: string,
  isPublicSuffix: (domain: string) => boolean = (domain) => passkeyPublicSuffix(domain, parse),
): string | undefined {
  let hostname: string;
  try {
    hostname = new URL(origin).hostname.toLowerCase();
  } catch {
    return undefined;
  }
  if (hostname === "") return undefined;
  if (askedRpId === undefined || askedRpId === null || askedRpId === "") {
    return isPublicSuffix(hostname) ? undefined : hostname;
  }
  if (typeof askedRpId !== "string") return undefined;
  const rpId = askedRpId.toLowerCase();
  if (rpId === "" || rpId.includes("/") || rpId.includes(":") || isPublicSuffix(rpId)) {
    return undefined;
  }
  if (rpId === hostname) return rpId;
  if (isIpHostname(hostname)) return undefined;
  return hostname.endsWith(`.${rpId}`) ? rpId : undefined;
}

function accountLabel(account: FidoAccountChoice): string {
  const displayName = account.displayName?.trim() ?? "";
  const name = account.name?.trim() ?? "";
  if (displayName === "") return name === "" ? "Passkey" : name;
  return name === "" || name === displayName ? displayName : `${displayName} (${name})`;
}

function parseCredentialDescriptors(list: unknown): ReadonlyArray<{
  readonly type: "public-key";
  readonly id: Uint8Array;
  readonly transports?: ReadonlyArray<string>;
}> {
  if (!Array.isArray(list)) return [];
  const out: Array<{
    readonly type: "public-key";
    readonly id: Uint8Array;
    readonly transports?: ReadonlyArray<string>;
  }> = [];
  for (const entry of list) {
    if (!isRecord(entry) || entry.type !== "public-key") continue;
    const id = toUint8Array(entry.id);
    if (id === undefined || id.byteLength === 0) continue;
    const transports = Array.isArray(entry.transports)
      ? entry.transports.filter((t): t is string => typeof t === "string")
      : undefined;
    out.push({
      type: "public-key",
      id,
      ...(transports === undefined ? {} : { transports }),
    });
  }
  return out;
}

function parseUserVerification(value: unknown): "required" | "preferred" | "discouraged" {
  return value === "required" || value === "discouraged" ? value : "preferred";
}

function parseAttestation(value: unknown): "none" | "indirect" | "direct" | "enterprise" {
  return value === "indirect" || value === "direct" || value === "enterprise" ? value : "none";
}

function parseResidentKey(
  selection: Readonly<Record<string, unknown>> | undefined,
): "required" | "preferred" | "discouraged" {
  if (selection === undefined) return "discouraged";
  if (selection.residentKey === "required") return "required";
  if (selection.residentKey === "preferred") return "preferred";
  if (selection.residentKey === "discouraged") return "discouraged";
  return selection.requireResidentKey === true ? "required" : "discouraged";
}

function parseRegisterOptions(
  publicKey: unknown,
  origin: string,
  isPublicSuffix: (domain: string) => boolean,
):
  | {
      readonly status: "ok";
      readonly input: FidoRegisterInput;
      readonly attachment: string | undefined;
    }
  | { readonly status: "refused"; readonly name: BrowserPasskeyErrorName } {
  if (!isRecord(publicKey) || !isRecord(publicKey.rp) || !isRecord(publicKey.user)) {
    return { status: "refused", name: "TypeError" };
  }
  const challenge = toUint8Array(publicKey.challenge);
  const userId = toUint8Array(publicKey.user.id);
  const userName = typeof publicKey.user.name === "string" ? publicKey.user.name : undefined;
  if (challenge === undefined || userId === undefined || userName === undefined) {
    return { status: "refused", name: "TypeError" };
  }
  const rpId = resolveEffectiveRpId(publicKey.rp.id, origin, isPublicSuffix);
  if (rpId === undefined) return { status: "refused", name: "SecurityError" };

  const pubKeyCredParams: Array<{ readonly type: "public-key"; readonly alg: number }> = [];
  if (Array.isArray(publicKey.pubKeyCredParams)) {
    for (const param of publicKey.pubKeyCredParams) {
      if (isRecord(param) && param.type === "public-key" && typeof param.alg === "number") {
        pubKeyCredParams.push({ type: "public-key", alg: param.alg });
      }
    }
  }
  const selection = isRecord(publicKey.authenticatorSelection)
    ? publicKey.authenticatorSelection
    : undefined;
  const attachment =
    typeof selection?.authenticatorAttachment === "string"
      ? selection.authenticatorAttachment
      : undefined;
  const extensions = isRecord(publicKey.extensions) ? publicKey.extensions : undefined;

  return {
    status: "ok",
    attachment,
    input: {
      origin,
      rpId,
      ...(typeof publicKey.rp.name === "string" ? { rpName: publicKey.rp.name } : {}),
      challenge,
      user: {
        id: userId,
        name: userName,
        ...(typeof publicKey.user.displayName === "string"
          ? { displayName: publicKey.user.displayName }
          : {}),
      },
      pubKeyCredParams,
      excludeCredentials: parseCredentialDescriptors(publicKey.excludeCredentials),
      residentKey: parseResidentKey(selection),
      userVerification: parseUserVerification(selection?.userVerification),
      attestation: parseAttestation(publicKey.attestation),
      credProps: extensions?.credProps === true,
    },
  };
}

function parseSignInOptions(
  publicKey: unknown,
  origin: string,
  isPublicSuffix: (domain: string) => boolean,
):
  | { readonly status: "ok"; readonly input: FidoSignInInput }
  | { readonly status: "refused"; readonly name: BrowserPasskeyErrorName } {
  if (!isRecord(publicKey)) return { status: "refused", name: "TypeError" };
  const challenge = toUint8Array(publicKey.challenge);
  if (challenge === undefined) return { status: "refused", name: "TypeError" };
  const rpId = resolveEffectiveRpId(publicKey.rpId, origin, isPublicSuffix);
  if (rpId === undefined) return { status: "refused", name: "SecurityError" };
  const extensions = isRecord(publicKey.extensions) ? publicKey.extensions : undefined;
  const appid = typeof extensions?.appid === "string" ? extensions.appid : undefined;

  return {
    status: "ok",
    input: {
      origin,
      rpId,
      challenge,
      allowCredentials: parseCredentialDescriptors(publicKey.allowCredentials),
      userVerification: parseUserVerification(publicKey.userVerification),
      ...(appid === undefined ? {} : { appid }),
    },
  };
}

export function createFidoPasskeyCeremonies(options: {
  readonly transport: FidoHidTransportFactory;
  readonly openPrompt: FidoPromptOpener;
  readonly platform: NodeJS.Platform;
  /** True on macOS when Octant's Touch ID Keychain group is configured. */
  readonly touchIdFallbackAvailable: boolean;
  readonly isPublicSuffix?: (domain: string) => boolean;
}): FidoPasskeyCeremonies {
  const isPublicSuffix =
    options.isPublicSuffix ?? ((domain: string) => passkeyPublicSuffix(domain, parse));

  async function runWithDevice<T>(
    mode: FidoCeremonyMode,
    rpId: string,
    context: FidoCeremonyContext,
    execute: (
      session: CtapHidSession,
      callbacks: FidoCeremonyCallbacks,
      signal: AbortSignal,
    ) => Promise<FidoCeremonyOutcome<T>>,
    toSuccessAnswer: (credential: T) => BrowserPasskeyAnswer,
  ): Promise<BrowserPasskeyAnswer> {
    const initialState: FidoPromptState = {
      kind: "waiting-for-key",
      mode,
      rpId,
      allowTouchIdFallback: options.touchIdFallbackAvailable,
    };
    const prompt: FidoPromptHandle = options.openPrompt({
      parent: context.parentWindow,
      initialState,
    });

    const ceremonyAbort = new AbortController();
    const onParentAbort = () => ceremonyAbort.abort();
    if (context.signal.aborted) ceremonyAbort.abort();
    else context.signal.addEventListener("abort", onParentAbort, { once: true });

    let transportSession;
    try {
      transportSession = await options.transport();
    } catch {
      prompt.close();
      context.signal.removeEventListener("abort", onParentAbort);
      return refused("NotAllowedError");
    }

    const triedDeviceIds = new Set<string>();
    let lastFailure:
      | "permission-denied"
      | "pin-blocked"
      | "pin-auth-blocked"
      | "not-supported"
      | "no-credentials"
      | undefined;
    let allFailuresNotSupported = true;
    let userAction: "cancel" | "use-touch-id" | undefined;
    let wakeDeviceLoop: (() => void) | undefined;

    const detachOnAttach = transportSession.onDeviceAttached((device) => {
      // A newly plugged or reinserted device can be tried immediately.
      triedDeviceIds.delete(device.deviceId);
      wakeDeviceLoop?.();
    });
    const detachOnRemove = transportSession.onDeviceDetached((deviceId) => {
      triedDeviceIds.delete(deviceId);
    });

    try {
      while (!ceremonyAbort.signal.aborted) {
        const available = transportSession
          .devices()
          .find((device) => !triedDeviceIds.has(device.deviceId));

        if (available === undefined) {
          prompt.update({
            kind: "waiting-for-key",
            mode,
            rpId,
            allowTouchIdFallback: options.touchIdFallbackAvailable,
          });
          const action = await waitForDeviceOrPromptAction(prompt, ceremonyAbort.signal, (wake) => {
            wakeDeviceLoop = wake;
          });
          wakeDeviceLoop = undefined;
          if (action === "device-attached") continue;
          if (action === "use-touch-id") return { status: "fallback-to-browser" };
          return refused(context.signal.aborted ? "AbortError" : "NotAllowedError");
        }

        const outcome = await attemptSingleDevice(
          available,
          mode,
          rpId,
          options.touchIdFallbackAvailable,
          prompt,
          transportSession,
          ceremonyAbort.signal,
          execute,
        );

        if (outcome.kind === "succeeded") {
          return toSuccessAnswer(outcome.credential);
        }
        if (outcome.kind === "use-touch-id") {
          return { status: "fallback-to-browser" };
        }
        if (outcome.kind === "cancelled") {
          return refused(context.signal.aborted ? "AbortError" : "NotAllowedError");
        }
        if (outcome.kind === "error") {
          return refused(outcome.name);
        }

        // Mark this key tried and immediately try any other connected key before
        // pausing on an error screen.
        triedDeviceIds.add(available.deviceId);
        if (outcome.kind !== "not-supported") allFailuresNotSupported = false;
        if (lastFailure === undefined || outcome.kind !== "no-credentials") {
          lastFailure = outcome.kind;
        }
        const hasUntriedDevice = transportSession
          .devices()
          .some((device) => !triedDeviceIds.has(device.deviceId));
        if (hasUntriedDevice) continue;

        const failure = lastFailure ?? outcome.kind;
        const errorMessage =
          failure === "permission-denied"
            ? options.platform === "linux"
              ? "Octant cannot access your security key (/dev/hidraw permission denied). Install FIDO udev rules for your key and reconnect it."
              : "macOS denied access to your security key."
            : failure === "pin-blocked"
              ? "This security key's PIN is blocked. Reset the key or use another security key."
              : failure === "pin-auth-blocked"
                ? "Too many incorrect PIN attempts. Unplug and reinsert your security key to try again."
                : failure === "not-supported"
                  ? "This security key does not support the requested passkey options. Insert another security key or try again."
                  : "No matching passkey was found on this security key. Insert another security key or try again.";

        prompt.update({
          kind: "error",
          rpId,
          message: errorMessage,
          retryable: failure !== "pin-blocked",
          allowTouchIdFallback: options.touchIdFallbackAvailable,
        });

        const next = await waitForDeviceOrPromptAction(prompt, ceremonyAbort.signal, (wake) => {
          wakeDeviceLoop = wake;
        });
        wakeDeviceLoop = undefined;
        if (next === "device-attached") continue;
        if (next === "retry") {
          triedDeviceIds.clear();
          lastFailure = undefined;
          allFailuresNotSupported = true;
          continue;
        }
        if (next === "use-touch-id") {
          userAction = "use-touch-id";
          break;
        }
        userAction = "cancel";
        break;
      }

      if (userAction === "use-touch-id") return { status: "fallback-to-browser" };
      if (context.signal.aborted) return refused("AbortError");
      return refused(
        lastFailure === "not-supported" && allFailuresNotSupported
          ? "NotSupportedError"
          : "NotAllowedError",
      );
    } finally {
      detachOnAttach();
      detachOnRemove();
      context.signal.removeEventListener("abort", onParentAbort);
      prompt.close();
      await transportSession.close();
    }
  }

  return {
    register: async (publicKey, context) => {
      const parsed = parseRegisterOptions(publicKey, context.origin, isPublicSuffix);
      if (parsed.status === "refused") return refused(parsed.name);
      if (parsed.attachment === "platform") {
        return options.touchIdFallbackAvailable
          ? { status: "fallback-to-browser" }
          : refused("NotAllowedError");
      }
      return await runWithDevice(
        "register",
        parsed.input.rpId,
        context,
        (session, cb, signal) => fidoRegister(session, parsed.input, cb, signal),
        (credential) => ({ status: "registered", credential }),
      );
    },
    signIn: async (publicKey, context) => {
      const parsed = parseSignInOptions(publicKey, context.origin, isPublicSuffix);
      if (parsed.status === "refused") return refused(parsed.name);
      const allowedSet = new Set(parsed.input.allowCredentials.map((cred) => toBase64Url(cred.id)));
      return await runWithDevice(
        "sign-in",
        parsed.input.rpId,
        context,
        (session, cb, signal) => fidoSignIn(session, parsed.input, cb, signal),
        (credential) =>
          allowedSet.size > 0 && !allowedSet.has(credential.credentialId)
            ? refused("NotAllowedError")
            : { status: "signed-in", credential },
      );
    },
  };
}

async function waitForDeviceOrPromptAction(
  prompt: FidoPromptHandle,
  signal: AbortSignal,
  registerWake: (wake: () => void) => void,
): Promise<"device-attached" | "retry" | "use-touch-id" | "cancel"> {
  if (signal.aborted) return "cancel";
  const localAbort = new AbortController();
  const onSignal = () => localAbort.abort();
  signal.addEventListener("abort", onSignal, { once: true });

  const deviceAttached = new Promise<"device-attached">((resolve) => {
    registerWake(() => resolve("device-attached"));
  });
  const promptAction = prompt.waitForAction(localAbort.signal).then((action) => {
    if (action.type === "use-touch-id") return "use-touch-id" as const;
    if (action.type === "retry") return "retry" as const;
    return "cancel" as const;
  });

  try {
    return await Promise.race([deviceAttached, promptAction]);
  } finally {
    localAbort.abort();
    signal.removeEventListener("abort", onSignal);
  }
}

type SingleDeviceAttempt<T> =
  | { readonly kind: "succeeded"; readonly credential: T }
  | { readonly kind: "no-credentials" }
  | { readonly kind: "permission-denied" }
  | { readonly kind: "pin-blocked" }
  | { readonly kind: "pin-auth-blocked" }
  | { readonly kind: "not-supported" }
  | { readonly kind: "use-touch-id" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "error"; readonly name: BrowserPasskeyErrorName };

async function attemptSingleDevice<T>(
  device: FidoHidDeviceInfo,
  mode: FidoCeremonyMode,
  rpId: string,
  allowTouchIdFallback: boolean,
  prompt: FidoPromptHandle,
  transportSession: Awaited<ReturnType<FidoHidTransportFactory>>,
  ceremonySignal: AbortSignal,
  execute: (
    session: CtapHidSession,
    callbacks: FidoCeremonyCallbacks,
    signal: AbortSignal,
  ) => Promise<FidoCeremonyOutcome<T>>,
): Promise<SingleDeviceAttempt<T>> {
  if (ceremonySignal.aborted) return { kind: "cancelled" };
  const opened = await transportSession.open(device.deviceId);
  if (ceremonySignal.aborted) {
    if (opened.status === "open") await opened.channel.close();
    return { kind: "cancelled" };
  }
  if (opened.status === "permission-denied") return { kind: "permission-denied" };
  if (opened.status === "unavailable") return { kind: "no-credentials" };

  const deviceAbort = new AbortController();
  const onCeremonyAbort = () => deviceAbort.abort();
  if (ceremonySignal.aborted) deviceAbort.abort();
  else ceremonySignal.addEventListener("abort", onCeremonyAbort, { once: true });

  // While the key is waiting for touch or processing, listen for Cancel or
  // "Use Touch ID" on the prompt so the user can interrupt immediately.
  // Paused synchronously before interactive PIN/account prompts so only one
  // waiter ever reads from `prompt.waitForAction`.
  let cancelledByUser: "cancel" | "use-touch-id" | undefined;
  let watchAbort: AbortController | undefined;
  let watchPromise: Promise<void> = Promise.resolve();

  const stopBackgroundWatch = async (): Promise<void> => {
    watchAbort?.abort();
    watchAbort = undefined;
    await watchPromise;
  };

  const startBackgroundWatch = (): void => {
    if (deviceAbort.signal.aborted) return;
    const local = new AbortController();
    watchAbort = local;
    const onDeviceAbort = () => local.abort();
    deviceAbort.signal.addEventListener("abort", onDeviceAbort, { once: true });
    watchPromise = (async () => {
      try {
        while (!local.signal.aborted && !deviceAbort.signal.aborted) {
          const action = await prompt.waitForAction(local.signal);
          if (local.signal.aborted) return;
          if (action.type === "cancel" || action.type === "use-touch-id") {
            cancelledByUser = action.type;
            deviceAbort.abort();
            return;
          }
        }
      } finally {
        deviceAbort.signal.removeEventListener("abort", onDeviceAbort);
      }
    })();
  };

  let hidSession: CtapHidSession | undefined;
  try {
    prompt.update({
      kind: "waiting-for-key",
      mode,
      rpId,
      deviceName: device.product,
      allowTouchIdFallback,
    });
    startBackgroundWatch();
    hidSession = await CtapHidSession.open(opened.channel, { signal: deviceAbort.signal });

    const callbacks: FidoCeremonyCallbacks = {
      onTouchNeeded: (reason) => {
        prompt.update({
          kind: "touch-key",
          mode,
          rpId,
          deviceName: device.product,
          reason,
        });
      },
      onProcessing: () => {
        // Keep current touch indicator visible while key completes cryptography.
      },
      requestPin: async (details) => {
        await stopBackgroundWatch();
        try {
          if (details.mode === "set") {
            prompt.update({
              kind: "set-pin",
              mode,
              rpId,
              deviceName: device.product,
              minLength: details.minLength,
              ...(details.error === "pin-policy" ? { error: "pin-policy" } : {}),
            });
          } else {
            prompt.update({
              kind: "enter-pin",
              mode,
              rpId,
              deviceName: device.product,
              minLength: details.minLength,
              ...(details.retriesRemaining === undefined
                ? {}
                : { retriesRemaining: details.retriesRemaining }),
              ...(details.error === undefined ? {} : { error: details.error }),
            });
          }
          while (!deviceAbort.signal.aborted) {
            const action = await prompt.waitForAction(deviceAbort.signal);
            if (action.type === "submit-pin") return { status: "submitted", pin: action.pin };
            if (action.type === "use-touch-id") {
              cancelledByUser = "use-touch-id";
              return { status: "cancelled" };
            }
            if (action.type === "cancel") {
              cancelledByUser = "cancel";
              return { status: "cancelled" };
            }
          }
          return { status: "cancelled" };
        } finally {
          startBackgroundWatch();
        }
      },
      selectAccount: async (accounts) => {
        await stopBackgroundWatch();
        try {
          prompt.update({
            kind: "select-account",
            rpId,
            accounts: accounts.map((a) => ({ label: accountLabel(a) })),
          });
          while (!deviceAbort.signal.aborted) {
            const action = await prompt.waitForAction(deviceAbort.signal);
            if (action.type === "select-account") {
              return { status: "selected", index: action.index };
            }
            if (action.type === "cancel") {
              cancelledByUser = "cancel";
              return { status: "cancelled" };
            }
          }
          return { status: "cancelled" };
        } finally {
          startBackgroundWatch();
        }
      },
    };

    const result = await execute(hidSession, callbacks, deviceAbort.signal);
    if (cancelledByUser === "use-touch-id") return { kind: "use-touch-id" };
    if (cancelledByUser === "cancel" || deviceAbort.signal.aborted) return { kind: "cancelled" };
    if (result.status === "ok") return { kind: "succeeded", credential: result.credential };
    if (result.status === "no-credentials") return { kind: "no-credentials" };
    if (result.status === "pin-blocked") return { kind: "pin-blocked" };
    if (result.status === "pin-auth-blocked") return { kind: "pin-auth-blocked" };
    if (result.status === "cancelled") return { kind: "cancelled" };
    if (result.name === "NotSupportedError") return { kind: "not-supported" };
    return { kind: "error", name: result.name };
  } catch {
    if (cancelledByUser === "use-touch-id") return { kind: "use-touch-id" };
    if (cancelledByUser === "cancel" || deviceAbort.signal.aborted) return { kind: "cancelled" };
    return { kind: "no-credentials" };
  } finally {
    deviceAbort.abort();
    await stopBackgroundWatch();
    ceremonySignal.removeEventListener("abort", onCeremonyAbort);
    if (hidSession !== undefined) await hidSession.close();
    else await opened.channel.close();
  }
}
