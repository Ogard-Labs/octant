export type NotificationPermissionStatus = "granted" | "denied" | "undetermined";

/** Why a build cannot receive push, from facts the native module knows. */
export type PushUnavailableReason = "built-without-push" | "simulator" | "no-firebase" | "unknown";

export interface LiveStatusPushTokenEvent {
  readonly hostId: string;
  readonly token: string;
}

export interface MobileNotificationPermissionPort {
  /**
   * Whether this build and device can receive push at all. False on the
   * Simulator, in an iOS build made without the push capability, on an Android
   * build with no push project, and on the web, where the phone offers no
   * enablement.
   */
  readonly available: boolean;
  /** Set only when `available` is false; absent reads as `unknown`. */
  readonly unavailableReason?: PushUnavailableReason;
  /** Whether the device can draw a local Live Activity (iOS) or ongoing status notification (Android). */
  readonly liveStatusSupported?: boolean;
  /**
   * Whether a computer can start this phone's Live Activity by push, so the
   * card appears with Octant closed. An iPhone on iOS 18 or later in a build
   * with push; never Android, whose ongoing notification an ordinary message
   * already posts.
   */
  readonly liveStatusStartSupported?: boolean;
  readonly getStatus: () => Promise<NotificationPermissionStatus>;
  readonly request: () => Promise<NotificationPermissionStatus>;
  /** The platform token, or undefined when the system gave none. */
  readonly getDevicePushToken: () => Promise<string | undefined>;
  /**
   * The public half of the key one computer seals this phone's alerts to, made
   * on first use. Undefined when the phone could not open what is sealed to
   * it: an iPhone on iOS 16, a build without push, or an older module.
   */
  readonly getTextKey?: (hostId: string, deviceId: string) => Promise<string | undefined>;
  /**
   * False where this phone cannot open an alert's encrypted words (iOS 16), so
   * one that came through a notification service says only that there is news.
   */
  readonly opensSealedText?: boolean;
  /**
   * Clears a computer from this phone's forgotten-host list when the person
   * turns notifications on for it again or resumes live status for it.
   */
  readonly allowHost?: (hostId: string) => Promise<void>;
  /**
   * Removes the notifications, Live Activity, and widget rows this phone shows
   * for one computer, lets go of the key it sealed alerts to, and marks it
   * forgotten so late alerts from it are hidden or dropped. Runs when the
   * computer is removed, revoked, signed out of, or notifications are turned
   * off.
   */
  readonly forgetHost: (hostId: string) => Promise<void>;
  /**
   * Tells the module which thread is on screen (null clears it), so a
   * completion or failure about it is listed without a banner or sound. An
   * approval or waiting alert about it still shows a banner.
   */
  readonly setForegroundThread?: (hostId: string | null, threadId: string | null) => Promise<void>;
  /** Starts or updates the per-computer Live Activity (iOS) or ongoing notification (Android). */
  readonly updateLiveStatus?: (hostId: string, payloadJson: string) => Promise<boolean>;
  /** Ends the per-computer Live Activity (iOS) or cancels the ongoing notification (Android). */
  readonly endLiveStatus?: (hostId: string) => Promise<void>;
  /** Writes the Agent Activity snapshot to iOS App Group Library/Caches or the Android app cache. */
  readonly writeWidgetSnapshot?: (snapshotJson: string) => Promise<boolean>;
  /** Removes one computer's rows from the widget snapshot and reloads timelines. */
  readonly removeWidgetHost?: (hostId: string) => Promise<void>;
  /** Subscribes to ActivityKit push token updates on iOS. */
  readonly subscribeLiveStatusPushToken?: (
    listener: (event: LiveStatusPushTokenEvent) => void,
  ) => () => void;
  /** The token a computer starts the Live Activity with, or undefined when the system gave none. */
  readonly getLiveStatusStartToken?: () => Promise<string | undefined>;
  /** Subscribes to changes of the token a computer starts the Live Activity with. */
  readonly subscribeLiveStatusStartToken?: (listener: (token: string) => void) => () => void;
  /** The push token of each Live Activity this phone started itself, by computer. */
  readonly getLiveStatusActivityTokens?: () => Promise<ReadonlyMap<string, string>>;
  /**
   * Tells the system side which computers this phone follows live status for.
   * A card for any other computer is ended, whoever started it, now and each
   * time the app starts. Answers false when the list could not be written.
   */
  readonly setLiveStatusHosts?: (hostIds: ReadonlyArray<string>) => Promise<boolean>;
  /**
   * Keeps the names this phone knows its computers by where the system side
   * draws a live status, for a computer that left its own name out. Replaces
   * the whole list. Answers false when it could not be written.
   */
  readonly setComputerNames?: (names: Readonly<Record<string, string>>) => Promise<boolean>;
  readonly platform: "ios" | "android";
}

/** Test double and the port for every build without the native push module. */
export function createUnavailableNotificationPermissionPort(
  platform: "ios" | "android" = "ios",
): MobileNotificationPermissionPort {
  return {
    available: false,
    liveStatusSupported: false,
    liveStatusStartSupported: false,
    platform,
    async getStatus() {
      return "undetermined";
    },
    async request() {
      return "denied";
    },
    async getDevicePushToken() {
      return undefined;
    },
    async allowHost() {},
    async forgetHost() {},
    async setForegroundThread() {},
    async updateLiveStatus() {
      return false;
    },
    async endLiveStatus() {},
    async writeWidgetSnapshot() {
      return false;
    },
    async removeWidgetHost() {},
    subscribeLiveStatusPushToken() {
      return () => undefined;
    },
  };
}
