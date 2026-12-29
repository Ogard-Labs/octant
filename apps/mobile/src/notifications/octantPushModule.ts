import type {
  MobileNotificationPermissionPort,
  NotificationPermissionStatus,
  PushUnavailableReason,
} from "./notificationPermissionPort";
import { t } from "../language/translate";

/**
 * The in-tree module (`modules/octant-push`), with an Android and an iOS side.
 * Every answer crosses as `unknown` because a damaged or older module must
 * read as unavailable, never as a token or a granted permission.
 */
export interface OctantPushNativeModule {
  readonly isSupported: () => unknown;
  readonly isLiveStatusSupported?: () => unknown;
  /** Whether a computer can start this phone's Live Activity by push; an older module has no such function. */
  readonly isLiveStatusStartSupported?: () => unknown;
  /** The token a computer starts the Live Activity with, or nothing when the system gave none. */
  readonly liveStatusStartToken?: () => Promise<unknown>;
  /** The push token of each Live Activity the phone started itself, keyed by computer. */
  readonly liveStatusActivityTokens?: () => Promise<unknown>;
  /** Writes the computers whose live status is followed and ends every other card. */
  readonly setLiveStatusHosts?: (hostIds: ReadonlyArray<string>) => Promise<unknown>;
  /** The public key one computer seals alerts to, or nothing; an older module has no such function. */
  readonly textKey?: (hostId: string, deviceId: string) => Promise<unknown>;
  /** Writes the name of each paired computer for a live status that leaves it out. */
  readonly setComputerNames?: (names: Readonly<Record<string, string>>) => Promise<unknown>;
  /** Why `isSupported` is false; an older module has no such function. */
  readonly unavailableReason?: () => unknown;
  /** Answers `granted`, `denied`, or `undetermined`. */
  readonly permissionStatus: () => Promise<unknown>;
  /** Asks the system on iOS; on Android only reads the setting. */
  readonly requestPermission: () => Promise<unknown>;
  /** The platform token as text, or nothing when the system gave none. */
  readonly devicePushToken: () => Promise<unknown>;
  /** Removes a computer from the forgotten-host list when re-enabling push or live status. */
  readonly allowHost?: (hostId: string) => Promise<unknown>;
  /** Answers `true` once delivered notifications, Live Activities, and widget rows are cleared and the host is forgotten. */
  readonly forgetHost: (hostId: string) => Promise<unknown>;
  /** Names the thread on screen so its completions are listed without a banner; empty strings clear it. */
  readonly setForegroundThread?: (hostId: string, threadId: string) => Promise<unknown>;
  readonly updateLiveStatus?: (hostId: string, payloadJson: string) => Promise<unknown>;
  readonly endLiveStatus?: (hostId: string) => Promise<unknown>;
  readonly writeWidgetSnapshot?: (snapshotJson: string) => Promise<unknown>;
  readonly removeWidgetHost?: (hostId: string) => Promise<unknown>;
  readonly takeShortcut?: () => Promise<unknown>;
  readonly addListener?: (
    eventName: string,
    listener: (payload: unknown) => void,
  ) => { readonly remove: () => void };
}

/** The same bound the host puts on a registered token (`RemotePushToken`). */
const PLATFORM_TOKEN_MAX_BYTES = 4_096;

/** A token the module answered, or nothing when the answer is not one the host would take. */
function platformToken(answer: unknown): string | undefined {
  return typeof answer === "string" &&
    answer.trim() === answer &&
    answer.length > 0 &&
    new TextEncoder().encode(answer).byteLength <= PLATFORM_TOKEN_MAX_BYTES
    ? answer
    : undefined;
}

/** A raw X25519 public key as the host takes it (`RemotePushTextKey`). */
const TEXT_KEY = /^[A-Za-z0-9_-]{43}$/u;

function permissionStatus(answer: unknown): NotificationPermissionStatus | undefined {
  return answer === "granted" || answer === "denied" || answer === "undetermined"
    ? answer
    : undefined;
}

/**
 * The notification port over the native module. It fails closed: a module
 * that is missing, reports itself unsupported, throws, or answers in a shape
 * it was not built to answer gives no permission and no token.
 */
export function createNativeNotificationPermissionPort(
  native: OctantPushNativeModule | null,
  options: {
    readonly platform: "ios" | "android";
    /** Absent, it can: only an iPhone from before the system had the cipher cannot. */
    readonly opensSealedText?: boolean;
    /**
     * Android 13 and later ask at run time before the setting can be on; the
     * platform's own prompt runs here, then the module reads the setting.
     */
    readonly requestRuntimePermission?: () => Promise<boolean>;
  },
): MobileNotificationPermissionPort {
  const supported = (): boolean => {
    if (native === null) return false;
    try {
      return native.isSupported() === true;
    } catch {
      return false;
    }
  };
  const available = supported();
  const unavailableReason = (): PushUnavailableReason => {
    if (native === null || native.unavailableReason === undefined) return "unknown";
    try {
      const reason = native.unavailableReason();
      return reason === "built-without-push" || reason === "simulator" || reason === "no-firebase"
        ? reason
        : "unknown";
    } catch {
      return "unknown";
    }
  };
  const liveStatusSupported = (() => {
    if (native === null || native.isLiveStatusSupported === undefined) return false;
    try {
      return native.isLiveStatusSupported() === true;
    } catch {
      return false;
    }
  })();
  const liveStatusStartSupported = (() => {
    if (native === null || native.isLiveStatusStartSupported === undefined) return false;
    try {
      return native.isLiveStatusStartSupported() === true;
    } catch {
      return false;
    }
  })();

  return {
    available,
    ...(available ? {} : { unavailableReason: unavailableReason() }),
    liveStatusSupported,
    liveStatusStartSupported,
    opensSealedText: options.opensSealedText !== false,
    platform: options.platform,
    async getStatus() {
      if (native === null || !available) return "undetermined";
      try {
        return permissionStatus(await native.permissionStatus()) ?? "undetermined";
      } catch {
        return "undetermined";
      }
    },
    async request() {
      if (native === null || !available) return "denied";
      try {
        if (options.requestRuntimePermission !== undefined) {
          if (!(await options.requestRuntimePermission())) return "denied";
        }
        const status = permissionStatus(await native.requestPermission());
        return status === "granted" ? "granted" : "denied";
      } catch {
        return "denied";
      }
    },
    async getDevicePushToken() {
      if (native === null || !available) return undefined;
      try {
        const token = platformToken(await native.devicePushToken());
        // The person can block notifications while Firebase is answering.
        if (options.platform === "android" && (await native.permissionStatus()) !== "granted") {
          return undefined;
        }
        return token;
      } catch {
        return undefined;
      }
    },
    async getTextKey(hostId, deviceId) {
      if (native === null || !available || native.textKey === undefined) return undefined;
      try {
        const key = await native.textKey(hostId, deviceId);
        return typeof key === "string" && TEXT_KEY.test(key) ? key : undefined;
      } catch {
        return undefined;
      }
    },
    async allowHost(hostId) {
      if (native === null || native.allowHost === undefined) return;
      try {
        await native.allowHost(hostId);
      } catch {
        // Allowing a host is best-effort; registration itself stays authoritative.
      }
    },
    // Not gated on `available`: a computer removed from a build whose push
    // support went away still clears delivered notifications and marks the
    // host forgotten.
    async forgetHost(hostId) {
      if (native === null) return;
      if ((await native.forgetHost(hostId)) !== true) {
        throw new Error(t("The phone could not clear notifications for this computer."));
      }
    },
    async setForegroundThread(hostId, threadId) {
      if (native === null || native.setForegroundThread === undefined) return;
      try {
        await native.setForegroundThread(hostId ?? "", threadId ?? "");
      } catch {
        // A banner for the open thread is a nuisance, never a failure.
      }
    },
    async updateLiveStatus(hostId, payloadJson) {
      if (native === null || native.updateLiveStatus === undefined) return false;
      try {
        return (await native.updateLiveStatus(hostId, payloadJson)) === true;
      } catch {
        return false;
      }
    },
    async endLiveStatus(hostId) {
      if (native === null || native.endLiveStatus === undefined) return;
      try {
        await native.endLiveStatus(hostId);
      } catch {
        // Best-effort cleanup.
      }
    },
    async writeWidgetSnapshot(snapshotJson) {
      if (native === null || native.writeWidgetSnapshot === undefined) return false;
      try {
        return (await native.writeWidgetSnapshot(snapshotJson)) === true;
      } catch {
        return false;
      }
    },
    async removeWidgetHost(hostId) {
      if (native === null || native.removeWidgetHost === undefined) return;
      try {
        await native.removeWidgetHost(hostId);
      } catch {
        // Best-effort cleanup.
      }
    },
    subscribeLiveStatusPushToken(listener) {
      if (native === null || native.addListener === undefined) return () => undefined;
      try {
        const sub = native.addListener("onLiveStatusPushToken", (payload) => {
          if (typeof payload !== "object" || payload === null) return;
          const record = payload as Record<string, unknown>;
          const hostId = record.hostId;
          const token = platformToken(record.token);
          if (typeof hostId === "string" && hostId.length > 0 && token !== undefined) {
            listener({ hostId, token });
          }
        });
        return () => sub.remove();
      } catch {
        return () => undefined;
      }
    },
    async getLiveStatusStartToken() {
      if (native === null || !liveStatusStartSupported) return undefined;
      if (native.liveStatusStartToken === undefined) return undefined;
      try {
        return platformToken(await native.liveStatusStartToken());
      } catch {
        return undefined;
      }
    },
    subscribeLiveStatusStartToken(listener) {
      if (native === null || !liveStatusStartSupported) return () => undefined;
      if (native.addListener === undefined) return () => undefined;
      try {
        const sub = native.addListener("onLiveStatusStartToken", (payload) => {
          if (typeof payload !== "object" || payload === null) return;
          const token = platformToken((payload as Record<string, unknown>).token);
          if (token !== undefined) listener(token);
        });
        return () => sub.remove();
      } catch {
        return () => undefined;
      }
    },
    async getLiveStatusActivityTokens() {
      const tokens = new Map<string, string>();
      if (native === null || native.liveStatusActivityTokens === undefined) return tokens;
      try {
        const answer = await native.liveStatusActivityTokens();
        if (typeof answer !== "object" || answer === null) return tokens;
        for (const [hostId, value] of Object.entries(answer)) {
          const token = platformToken(value);
          if (hostId.length > 0 && token !== undefined) tokens.set(hostId, token);
        }
      } catch {
        // No answer reads as no activity of the phone's own.
      }
      return tokens;
    },
    async setLiveStatusHosts(hostIds) {
      // A module without the list keeps no cards a computer started.
      if (native === null || native.setLiveStatusHosts === undefined) return true;
      try {
        return (await native.setLiveStatusHosts([...hostIds])) === true;
      } catch {
        return false;
      }
    },
    async setComputerNames(names) {
      // A module without the list draws the name the computer sent.
      if (native === null || native.setComputerNames === undefined) return true;
      try {
        return (await native.setComputerNames({ ...names })) === true;
      } catch {
        return false;
      }
    },
  };
}
