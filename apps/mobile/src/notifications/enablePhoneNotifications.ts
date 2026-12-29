import {
  clearMobileLiveStatusToken,
  clearMobilePushToken,
  readMobilePushStatus,
  registerMobilePushToken,
  type MobilePushStatusResult,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { RemotePushUnavailableReason } from "@octant/contracts";
import type { MobileHostRegistry } from "../hosts/HostRegistry";
import type { LiveStatusPreferencesStore } from "./liveStatusPreferences";
import type { MobileNotificationPermissionPort } from "./notificationPermissionPort";
import {
  digestPlatformToken,
  type PushRegistrationBook,
  type PushRegistrationRecord,
} from "./pushRegistrationBook";
import { t } from "../language/translate";

export type EnablePhoneNotificationsRefusalReason =
  | "unavailable"
  | "permission-denied"
  | "no-platform-token"
  | "no-device-identity"
  | "update-host"
  | "host-push-off"
  | "host-no-credentials"
  | "host-service-unreachable"
  | "host-missing-ios-credential"
  | "host-missing-android-credential"
  | "host-hub-push-off"
  | "host-rejected"
  | "host-unreachable";

export type EnablePhoneNotificationsResult =
  | { readonly status: "registered" }
  /** Notifications were turned off for this computer while this was under way. */
  | { readonly status: "cancelled" }
  /** Ordinary notifications are not currently registered for this computer. */
  | { readonly status: "not-registered" }
  | {
      readonly status: "refused";
      readonly reason: EnablePhoneNotificationsRefusalReason;
    };

/**
 * Checks whether the paired computer supports direct v2 push, registers this
 * phone's platform token and preferences with it directly, and records a
 * digest of the token so later rotations can re-register automatically.
 */
async function registerWithComputer(input: {
  readonly transport: MobileRemoteTransport;
  readonly deviceId: string;
  readonly permission: MobileNotificationPermissionPort;
  readonly token: string;
  readonly book: PushRegistrationBook;
  /** True once the person has turned notifications off for this computer. */
  readonly isCancelled: () => boolean;
  /** Whether this phone hears that a new device joined or paired with the computer. */
  readonly newDevices: boolean;
  /** Whether thread and project names may appear on the lock screen. Off by default. */
  readonly threadTitles: boolean;
  readonly approvalNeeded: boolean;
  readonly waiting: boolean;
  readonly failure: boolean;
  readonly completion: boolean;
  readonly decisionsOnly: boolean;
  readonly existing?: PushRegistrationRecord;
  /** What the computer just answered, when it was already asked. */
  readonly hostStatus?: MobilePushStatusResult;
  readonly getHostGeneration?: () => number | undefined;
  /** Claims native ownership on an explicit ordinary opt-in before unblocking the host. */
  readonly claimHostOwnership?: () => boolean;
  /** True when an earlier pending native forget was already drained for this opt-in. */
  readonly mustAllowHost?: boolean;
  /** Drains any pending native forget immediately before unblocking the host. */
  readonly resolvePendingNativeForget?: () => Promise<"none" | "resolved" | "cancelled">;
}): Promise<EnablePhoneNotificationsResult> {
  let allowedNativeHost = false;
  const abortIfCancelled = async (): Promise<boolean> => {
    if (!input.isCancelled()) return false;
    if (allowedNativeHost) {
      await executeAndroidLiveStatusHostRollback({
        hostId: input.transport.hostId,
        permission: input.permission,
        book: input.book,
        generation: input.getHostGeneration?.(),
        alreadyInLifecycle: true,
      });
    }
    return true;
  };
  if (input.isCancelled()) return { status: "cancelled" };
  const hostStatus = input.hostStatus ?? (await readMobilePushStatus(input.transport));
  if (input.isCancelled()) return { status: "cancelled" };
  if (hostStatus.status === "update-host") {
    // An older host predates direct v2 push: clear any stale registration on
    // the phone and ask the host to drop any old record too.
    await clearMobilePushToken(input.transport).catch(() => undefined);
    await input.permission.forgetHost(input.transport.hostId).catch(() => undefined);
    await input.book.remove(input.transport.hostId).catch(() => undefined);
    return { status: "refused", reason: "update-host" };
  }
  if (hostStatus.status === "rejected") {
    return { status: "refused", reason: "host-rejected" };
  }
  if (hostStatus.status === "unavailable") {
    return { status: "refused", reason: "host-unreachable" };
  }
  if (hostStatus.push.status === "unavailable") {
    return { status: "refused", reason: unavailableAtHost(hostStatus.push.reason) };
  }
  if (
    hostStatus.push.platforms !== undefined &&
    !hostStatus.push.platforms[input.permission.platform]
  ) {
    return {
      status: "refused",
      reason:
        input.permission.platform === "ios"
          ? "host-missing-ios-credential"
          : "host-missing-android-credential",
    };
  }
  const tokenDigest = await digestPlatformToken(input.token);
  if (input.isCancelled()) return { status: "cancelled" };
  let resolvedPendingNativeForget = input.mustAllowHost === true;
  if (input.resolvePendingNativeForget !== undefined) {
    const pendingOutcome = await input.resolvePendingNativeForget();
    if (pendingOutcome === "cancelled") return { status: "cancelled" };
    if (pendingOutcome === "resolved") resolvedPendingNativeForget = true;
  }
  if (input.isCancelled()) return { status: "cancelled" };
  if (input.existing) {
    // A focus change cannot turn notifications back on after the computer
    // has cleared this registration. A rotated token still needs registering.
    if (hostStatus.push.viewProfiles === null && input.existing.tokenDigest === tokenDigest) {
      return { status: "refused", reason: "host-rejected" };
    }
    if (resolvedPendingNativeForget) {
      if (input.claimHostOwnership !== undefined && !input.claimHostOwnership()) {
        return { status: "cancelled" };
      }
      await input.permission.allowHost?.(input.transport.hostId);
      allowedNativeHost = true;
    }
    if (
      (input.existing.focus === "decisions") !== input.decisionsOnly &&
      input.existing.focus !== "pending"
    ) {
      await input.book.record({ ...input.existing, focus: "pending" });
    }
  } else {
    if (input.claimHostOwnership !== undefined && !input.claimHostOwnership()) {
      return { status: "cancelled" };
    }
    await input.permission.allowHost?.(input.transport.hostId);
    allowedNativeHost = true;
  }
  if (await abortIfCancelled()) return { status: "cancelled" };
  // An older computer refuses a registration with a field it does not know.
  const textKey = hostStatus.push.takesTextKey
    ? await input.permission.getTextKey?.(input.transport.hostId, input.deviceId)
    : undefined;
  if (await abortIfCancelled()) return { status: "cancelled" };
  const receipt = await registerMobilePushToken({
    transport: input.transport,
    platform: input.permission.platform,
    token: input.token,
    textKey,
    preferences: {
      approvalNeeded: input.approvalNeeded,
      waiting: input.waiting,
      failure: !input.decisionsOnly && input.failure,
      completion: !input.decisionsOnly && input.completion,
      threadTitles: input.threadTitles,
      ...(input.newDevices ? {} : { newDevices: false }),
    },
  });
  if (await abortIfCancelled()) return { status: "cancelled" };
  if (receipt.result !== "registered" && receipt.result !== "already-registered") {
    return { status: "refused", reason: "host-rejected" };
  }
  await input.book.record({
    hostId: input.transport.hostId,
    deviceId: input.deviceId,
    tokenDigest,
    ...(textKey === undefined ? {} : { textKey }),
    ...(input.decisionsOnly ? { focus: "decisions" as const } : {}),
    ...(input.newDevices ? {} : { newDevices: false as const }),
    ...(input.threadTitles ? { threadTitles: true as const } : {}),
    ...(input.approvalNeeded ? {} : { approvalNeeded: false as const }),
    ...(input.waiting ? {} : { waiting: false as const }),
    ...(input.failure ? {} : { failure: false as const }),
    ...(input.completion ? {} : { completion: false as const }),
  });
  if (await abortIfCancelled()) return { status: "cancelled" };
  return { status: "registered" };
}

/**
 * Turns notifications on for one paired computer: ask the system, take the
 * platform token, check that the computer can send direct v2 push, and
 * register the platform token with the computer.
 */
export async function enablePhoneNotifications(input: {
  readonly transport: MobileRemoteTransport;
  /** The device id the computer knows this phone by. */
  readonly deviceId: string | undefined;
  readonly permission: MobileNotificationPermissionPort;
  readonly book: PushRegistrationBook;
  /**
   * Whether this phone hears about new devices on this computer. Absent, it
   * keeps the choice it made before, or hears of them (on by default).
   */
  readonly newDevices?: boolean;
  /**
   * Whether thread and project names may appear on the lock screen. Absent,
   * keeps the prior choice, or stays off (off by default).
   */
  readonly threadTitles?: boolean;
  readonly approvalNeeded?: boolean;
  readonly waiting?: boolean;
  readonly failure?: boolean;
  readonly completion?: boolean;
  readonly decisionsOnly?: boolean | undefined;
  /**
   * When true, updates only an already-active ordinary push registration in the
   * book and never creates a new registration after withdrawal or opt-out.
   */
  readonly requireExisting?: boolean;
}): Promise<EnablePhoneNotificationsResult> {
  if (!input.permission.available) return { status: "refused", reason: "unavailable" };
  if (input.deviceId === undefined) return { status: "refused", reason: "no-device-identity" };
  const hostId = input.transport.hostId;
  if (input.book.isHostRemoving?.(hostId) === true) return { status: "cancelled" };
  let activeGeneration = input.book.getHostGeneration?.(hostId);
  const deviceId = input.deviceId;
  return input.book.lifecycle.run<EnablePhoneNotificationsResult>(hostId, async (isCancelled) => {
    const isStopped = () =>
      isCancelled() ||
      input.book.isHostRemoving?.(hostId) === true ||
      (activeGeneration !== undefined &&
        input.book.getHostGeneration !== undefined &&
        input.book.getHostGeneration(hostId) !== activeGeneration);
    if (isStopped()) return { status: "cancelled" };
    const claimHostOwnership = (): boolean => {
      if (isStopped()) return false;
      if (input.book.markHostOptedIn === undefined) return true;
      const nextGeneration = input.book.markHostOptedIn(hostId);
      if (nextGeneration === undefined) return false;
      activeGeneration = nextGeneration;
      return true;
    };
    const resolvePendingNativeForget = async (): Promise<"none" | "resolved" | "cancelled"> => {
      if (input.book.listPendingNativeForgets === undefined) return "none";
      const pendingForgets = await input.book.listPendingNativeForgets();
      if (isStopped()) return "cancelled";
      const pending = pendingForgets.find((entry) => entry.hostId === hostId);
      if (pending === undefined) return "none";
      if (
        input.book.getHostGeneration !== undefined &&
        input.book.getHostGeneration(hostId) !== pending.generation
      ) {
        await input.book.clearPendingNativeForget?.(hostId, pending.generation);
        return isStopped() ? "cancelled" : "none";
      }
      if (input.book.clearPendingNativeForget === undefined) {
        throw new Error("Cannot clear pending native forget before enabling notifications.");
      }
      await input.permission.forgetHost(hostId);
      await input.book.clearPendingNativeForget(hostId, pending.generation);
      return isStopped() ? "cancelled" : "resolved";
    };
    const findEarlier = async () =>
      (await input.book.list()).find(
        (entry) => entry.hostId === hostId && entry.deviceId === deviceId && !entry.forgetPending,
      );
    if (input.requireExisting) {
      if ((await findEarlier()) === undefined) {
        return { status: "not-registered" };
      }
      if (isStopped()) return { status: "cancelled" };
    }
    const initialPending = await resolvePendingNativeForget();
    if (initialPending === "cancelled") return { status: "cancelled" };
    if ((await input.permission.request()) !== "granted") {
      return { status: "refused", reason: "permission-denied" };
    }
    if (isStopped()) return { status: "cancelled" };
    const token = await input.permission.getDevicePushToken();
    if (token === undefined || token.length === 0) {
      return { status: "refused", reason: "no-platform-token" };
    }
    if (isStopped()) return { status: "cancelled" };
    const earlier = await findEarlier();
    if (isStopped()) return { status: "cancelled" };
    if (input.requireExisting && earlier === undefined) {
      return { status: "not-registered" };
    }
    return registerWithComputer({
      ...(input.requireExisting && earlier !== undefined ? { existing: earlier } : {}),
      newDevices: input.newDevices ?? earlier?.newDevices !== false,
      threadTitles: input.threadTitles ?? earlier?.threadTitles === true,
      approvalNeeded: input.approvalNeeded ?? earlier?.approvalNeeded !== false,
      waiting: input.waiting ?? earlier?.waiting !== false,
      failure: input.failure ?? earlier?.failure !== false,
      completion: input.completion ?? earlier?.completion !== false,
      decisionsOnly: input.decisionsOnly ?? earlier?.focus === "decisions",
      transport: input.transport,
      deviceId,
      permission: input.permission,
      token,
      book: input.book,
      isCancelled: isStopped,
      getHostGeneration: () => activeGeneration,
      claimHostOwnership,
      mustAllowHost: initialPending === "resolved",
      resolvePendingNativeForget,
    });
  });
}

export type PhoneNotificationRotationOutcome =
  | "unchanged"
  | "rotated"
  | "not-connected"
  | "permission-withdrawn"
  /** Turned off, cleared for an older host, or its record gone while running. */
  | "forgotten"
  /** The phone could not clear local notification state; the next run tries again. */
  | "cleanup-failed"
  | "failed";

export interface PhoneNotificationRotationReport {
  readonly status: "nothing-registered" | "unavailable" | "no-platform-token" | "checked";
  readonly hosts: ReadonlyArray<{
    readonly hostId: string;
    readonly outcome: PhoneNotificationRotationOutcome;
  }>;
}

/** Connections whose computer said it takes no text key, so each is asked once. */
const takesNoTextKey = new WeakSet<MobileRemoteTransport>();

/**
 * The computer's answer when it takes a key it was not given yet. A phone that
 * registered before it could open sealed alerts, or whose key was made again,
 * hands the key over this way. Nothing is asked of the computer for a
 * registration that already carried the key.
 */
async function answerOwedTextKey(input: {
  readonly record: PushRegistrationRecord;
  readonly permission: MobileNotificationPermissionPort;
  readonly transport: MobileRemoteTransport;
}): Promise<MobilePushStatusResult | undefined> {
  if (takesNoTextKey.has(input.transport)) return undefined;
  const { hostId, deviceId } = input.record;
  const textKey = await input.permission.getTextKey?.(hostId, deviceId);
  if (textKey === undefined || textKey === input.record.textKey) return undefined;
  const answer = await readMobilePushStatus(input.transport);
  if (answer.status !== "ready" || answer.push.status !== "available") return undefined;
  if (answer.push.takesTextKey) return answer;
  takesNoTextKey.add(input.transport);
  return undefined;
}

/**
 * Keeps every registration current. Run when the app opens or returns to the
 * foreground, it compares the platform token the system holds now with the one
 * each computer's registration was made under, and registers the new token
 * with each computer that is connected. A computer that takes a key to seal
 * alerts to, and was not given this phone's, is given it. When the person has
 * switched notifications off for Octant in the system, every registration is
 * cleared.
 */
export async function rotatePhoneNotifications(input: {
  readonly book: PushRegistrationBook;
  readonly permission: MobileNotificationPermissionPort;
  readonly transportForHost: (hostId: string) => MobileRemoteTransport | undefined;
  readonly deviceIdForHost: (hostId: string) => Promise<string | undefined>;
  readonly decisionsOnly: boolean;
}): Promise<PhoneNotificationRotationReport> {
  const nativeForgets = await drainPendingNativeForgets({
    book: input.book,
    permission: input.permission,
  });
  const all = await input.book.list();
  if (all.length === 0) {
    if (nativeForgets.drained.length === 0 && nativeForgets.failed.length === 0) {
      return { status: "nothing-registered", hosts: [] };
    }
    return {
      status: "checked",
      hosts: [
        ...nativeForgets.drained.map((hostId) => ({
          hostId,
          outcome: "forgotten" as const,
        })),
        ...nativeForgets.failed.map((hostId) => ({
          hostId,
          outcome: "cleanup-failed" as const,
        })),
      ],
    };
  }
  const hosts: Array<{ hostId: string; outcome: PhoneNotificationRotationOutcome }> = [];
  const trackedBookHostIds = new Set(all.map((entry) => entry.hostId));
  for (const hostId of nativeForgets.drained) {
    if (!trackedBookHostIds.has(hostId)) hosts.push({ hostId, outcome: "forgotten" });
  }
  for (const hostId of nativeForgets.failed) {
    if (!trackedBookHostIds.has(hostId)) hosts.push({ hostId, outcome: "cleanup-failed" });
  }

  const pairedTransport = async (record: PushRegistrationRecord) => {
    const transport = input.transportForHost(record.hostId);
    return transport &&
      (await input.deviceIdForHost(record.hostId)) === record.deviceId &&
      input.transportForHost(record.hostId) === transport
      ? transport
      : undefined;
  };
  const withdraw = async (snapshot: PushRegistrationRecord) => {
    const { hostId, deviceId } = snapshot;
    // A retry must wait for a newer opt-in, never cancel it or delete its token.
    if (!snapshot.forgetPending) input.book.lifecycle.cancel(hostId);
    const outcome = await input.book.lifecycle.run(
      hostId,
      async (isCancelled): Promise<PhoneNotificationRotationOutcome> => {
        const current = (await input.book.list()).find((entry) => entry.hostId === hostId);
        if (current?.deviceId !== deviceId || current.forgetPending !== snapshot.forgetPending) {
          return "forgotten";
        }
        const transport = input.transportForHost(hostId);
        const samePairing = (await input.deviceIdForHost(hostId)) === deviceId;
        if (isCancelled()) return "forgotten";
        const connected = samePairing && input.transportForHost(hostId) === transport;
        const result = await clearNotifications({
          hostId,
          permission: input.permission,
          book: input.book,
          transport: connected ? transport : undefined,
          retryOnReconnect: samePairing,
        });
        if (!result.localCleared) return "cleanup-failed";
        if (samePairing && !result.clearedOnComputer) {
          return connected && transport ? "failed" : "not-connected";
        }
        return snapshot.forgetPending ? "forgotten" : "permission-withdrawn";
      },
      snapshot.forgetPending ? undefined : IN_FLIGHT_WAIT_MS,
    );
    hosts.push({ hostId, outcome });
  };
  for (const record of all.filter((entry) => entry.forgetPending === true)) {
    await withdraw(record);
  }
  const records = all.filter((entry) => entry.forgetPending !== true);
  if (records.length === 0) return { status: "checked", hosts };
  if (!input.permission.available) return { status: "unavailable", hosts: [] };

  const permission = await input.permission.getStatus();
  if (permission === "undetermined") return { status: "unavailable", hosts };
  if (permission === "denied") {
    for (const record of records) await withdraw(record);
    return { status: "checked", hosts };
  }

  const token = await input.permission.getDevicePushToken();
  if (token === undefined || token.length === 0) return { status: "no-platform-token", hosts: [] };
  const digest = await digestPlatformToken(token);

  const isCurrent = (record: PushRegistrationRecord) =>
    record.tokenDigest === digest &&
    record.focus === (input.decisionsOnly ? "decisions" : undefined);
  for (const snapshot of records) {
    if (isCurrent(snapshot) && input.permission.getTextKey === undefined) {
      hosts.push({ hostId: snapshot.hostId, outcome: "unchanged" });
      continue;
    }
    const outcome = await input.book.lifecycle.run(
      snapshot.hostId,
      async (isCancelled): Promise<PhoneNotificationRotationOutcome> => {
        const record = (await input.book.list()).find((entry) => entry.hostId === snapshot.hostId);
        if (
          record === undefined ||
          record.deviceId !== snapshot.deviceId ||
          record.forgetPending === true ||
          isCancelled()
        ) {
          return "forgotten";
        }
        // The computer holds the token and the choices already. Whatever
        // becomes of handing it the key, that much stays true, and the next
        // run tries again.
        const current = isCurrent(record);
        try {
          const transport = await pairedTransport(record);
          if (transport === undefined) return current ? "unchanged" : "not-connected";
          const hostStatus = current
            ? await answerOwedTextKey({ record, permission: input.permission, transport })
            : undefined;
          if (current && hostStatus === undefined) return "unchanged";
          const result = await registerWithComputer({
            existing: record,
            ...(hostStatus === undefined ? {} : { hostStatus }),
            decisionsOnly: input.decisionsOnly,
            newDevices: record.newDevices !== false,
            threadTitles: record.threadTitles === true,
            approvalNeeded: record.approvalNeeded !== false,
            waiting: record.waiting !== false,
            failure: record.failure !== false,
            completion: record.completion !== false,
            transport,
            deviceId: record.deviceId,
            permission: input.permission,
            token,
            book: input.book,
            isCancelled: () => isCancelled() || input.transportForHost(record.hostId) !== transport,
          });
          if (result.status === "registered") return "rotated";
          if (result.status === "cancelled" && isCancelled()) return "forgotten";
          if (current) return "unchanged";
          if (result.status === "cancelled") return "not-connected";
          if (result.status === "not-registered") return "forgotten";
          if (result.reason === "update-host") return "forgotten";
          return "failed";
        } catch {
          return current ? "unchanged" : "failed";
        }
      },
    );
    hosts.push({ hostId: snapshot.hostId, outcome });
  }
  return { status: "checked", hosts };
}

/** Longest the phone waits for a computer to confirm it dropped a registration. */
const HOST_CLEAR_WAIT_MS = 3_000;
/** Longest forgetting waits for an enable or rotation already under way on the computer. */
const IN_FLIGHT_WAIT_MS = 5_000;

interface ForgetPhoneNotificationsInput {
  readonly hostId: string;
  readonly permission: MobileNotificationPermissionPort;
  readonly book: PushRegistrationBook;
  readonly liveStatusPreferences?: LiveStatusPreferencesStore | undefined;
  /**
   * What becomes of the live status and thread name choices. A computer that
   * is removed has them forgotten. One that stays paired has live status
   * turned off: with no choice it would be on again wherever the computer can
   * send to this phone.
   */
  readonly liveStatusChoice?: "forget" | "off";
  readonly transport?: MobileRemoteTransport | undefined;
  /** An unpaired or obsolete computer cannot acknowledge a future retry. */
  readonly retryOnReconnect?: boolean;
  readonly waitMs?: number;
}

export async function forgetPhoneNotificationsForHost(input: ForgetPhoneNotificationsInput) {
  const removingHost =
    input.liveStatusChoice === "forget" ||
    (input.liveStatusChoice !== "off" && input.liveStatusPreferences !== undefined);
  if (removingHost) {
    // Mark removal before touching preferences, native state, or the book so
    // live-status sync cannot unblock the computer before the host list updates.
    input.book.markHostRemoving?.(input.hostId);
  }
  const hostGeneration = input.book.getHostGeneration?.(input.hostId);
  input.book.lifecycle.cancel(input.hostId);
  return input.book.lifecycle.run(
    input.hostId,
    () => clearNotifications(input, hostGeneration),
    IN_FLIGHT_WAIT_MS,
  );
}

export interface RollbackAndroidLiveStatusHostInput {
  readonly hostId: string;
  readonly permission: Pick<MobileNotificationPermissionPort, "platform" | "forgetHost"> &
    Partial<Pick<MobileNotificationPermissionPort, "getStatus">>;
  readonly book?:
    | Partial<
        Pick<
          PushRegistrationBook,
          "lifecycle" | "list" | "isHostRemoving" | "getHostGeneration" | "markPendingNativeForget"
        >
      >
    | undefined;
  readonly generation?: number | undefined;
  readonly registry?: Pick<MobileHostRegistry, "get"> | undefined;
  readonly expectedKeyId?: string | undefined;
}

async function executeAndroidLiveStatusHostRollback(
  input: RollbackAndroidLiveStatusHostInput & {
    readonly alreadyInLifecycle?: boolean;
  },
): Promise<"rolled-back" | "superseded" | "retry-pending"> {
  if (input.permission.platform !== "android") return "rolled-back";
  const generationSuperseded = (): boolean =>
    input.generation !== undefined &&
    input.book?.getHostGeneration !== undefined &&
    input.book.getHostGeneration(input.hostId) !== input.generation;
  const isRegistrySuperseded = async (): Promise<boolean> => {
    if (generationSuperseded()) return true;
    if (input.registry !== undefined && input.expectedKeyId !== undefined) {
      const current = await input.registry.get(input.hostId).catch(() => undefined);
      if (generationSuperseded()) return true;
      if (current !== undefined && current.keyId !== input.expectedKeyId) return true;
    }
    return generationSuperseded();
  };
  const ownedByActiveOrdinaryRegistration = async (): Promise<boolean> => {
    if (
      input.alreadyInLifecycle === true ||
      input.book?.list === undefined ||
      input.permission.getStatus === undefined ||
      input.book.isHostRemoving?.(input.hostId) === true
    ) {
      return false;
    }
    const entries = await input.book.list().catch(() => undefined);
    if (generationSuperseded()) return true;
    if (
      entries === undefined ||
      !entries.some((entry) => entry.hostId === input.hostId && entry.forgetPending !== true)
    ) {
      return false;
    }
    if (input.book.isHostRemoving?.(input.hostId) === true) return false;
    const status = await input.permission.getStatus().catch(() => "undetermined" as const);
    return status === "granted" && input.book.isHostRemoving?.(input.hostId) !== true;
  };

  // Run the registry lookup outside the per-host lifecycle queue so a slow or
  // suspended lookup cannot block an explicit ordinary opt-in or withdrawal.
  if (await isRegistrySuperseded()) return "superseded";

  const commitRollback = async (): Promise<"rolled-back" | "superseded" | "retry-pending"> => {
    if (generationSuperseded()) return "superseded";
    if (await ownedByActiveOrdinaryRegistration()) return "superseded";
    if (generationSuperseded()) return "superseded";
    try {
      await input.permission.forgetHost(input.hostId);
      return "rolled-back";
    } catch {
      if (await isRegistrySuperseded()) return "superseded";
      if (await ownedByActiveOrdinaryRegistration()) return "superseded";
      if (generationSuperseded()) return "superseded";
      const marked = await input.book
        ?.markPendingNativeForget?.(input.hostId, input.generation)
        .catch(() => undefined);
      return marked === false ? "superseded" : "retry-pending";
    }
  };

  return input.alreadyInLifecycle !== true && input.book?.lifecycle !== undefined
    ? input.book.lifecycle.run(input.hostId, () => commitRollback())
    : commitRollback();
}

/**
 * Rolls back a native Android `allowHost` call by re-applying `forgetHost`,
 * skipping the rollback if a newer pairing or explicit ordinary push opt-in
 * has since taken ownership of the host, and persisting a durable retry marker
 * if `forgetHost` fails so reopen/foreground/sync retries until native
 * blocking is restored.
 */
export async function rollbackAndroidLiveStatusHost(
  input: RollbackAndroidLiveStatusHostInput,
): Promise<"rolled-back" | "superseded" | "retry-pending"> {
  return executeAndroidLiveStatusHostRollback(input);
}

export interface DrainPendingNativeForgetsResult {
  readonly drained: ReadonlyArray<string>;
  readonly failed: ReadonlyArray<string>;
}

/**
 * Retries any failed native `forgetHost` rollbacks recorded in the push book,
 * skipping and clearing entries superseded by a newer genuine pairing.
 */
export async function drainPendingNativeForgets(input: {
  readonly book: Pick<PushRegistrationBook, "lifecycle"> &
    Partial<
      Pick<
        PushRegistrationBook,
        "getHostGeneration" | "listPendingNativeForgets" | "clearPendingNativeForget"
      >
    >;
  readonly permission: Pick<MobileNotificationPermissionPort, "forgetHost">;
}): Promise<DrainPendingNativeForgetsResult> {
  if (input.book.listPendingNativeForgets === undefined) {
    return { drained: [], failed: [] };
  }
  const pending = await input.book.listPendingNativeForgets().catch(() => undefined);
  if (pending === undefined || pending.length === 0) return { drained: [], failed: [] };
  const drained: string[] = [];
  const failed: string[] = [];
  for (const entry of pending) {
    const { hostId } = entry;
    const outcome = await input.book.lifecycle.run(hostId, async () => {
      const currentList = await input.book.listPendingNativeForgets?.().catch(() => undefined);
      if (currentList === undefined) return "failed" as const;
      const current = currentList.find((item) => item.hostId === hostId);
      if (current === undefined) return "already-cleared" as const;
      const generationSuperseded = () =>
        input.book.getHostGeneration !== undefined &&
        input.book.getHostGeneration(hostId) !== current.generation;
      if (generationSuperseded()) {
        await input.book
          .clearPendingNativeForget?.(hostId, current.generation)
          .catch(() => undefined);
        return "superseded" as const;
      }
      try {
        await input.permission.forgetHost(hostId);
      } catch {
        return "failed" as const;
      }
      if (generationSuperseded()) {
        return "superseded" as const;
      }
      try {
        await input.book.clearPendingNativeForget?.(hostId, current.generation);
      } catch {
        return "failed" as const;
      }
      return "drained" as const;
    });
    if (outcome === "drained") drained.push(hostId);
    else if (outcome === "failed") failed.push(hostId);
  }
  return { drained, failed };
}

export type AllowAndroidLiveStatusHostOutcome =
  | "allowed"
  | "ineligible"
  | "pending-withdrawal"
  | "denied"
  | "failed";

/**
 * Clears a still-paired Android computer from the native forgotten-host filter
 * before live status resumes or registers, while waiting behind any in-flight
 * withdrawal, leaving offline pending withdrawals, pending native rollbacks,
 * and removing computers intact, rolling back safely if permission or
 * eligibility is lost while `allowHost` is in flight, and never opting back
 * into ordinary alerts.
 */
export async function allowAndroidLiveStatusHost(input: {
  readonly hostId: string;
  readonly permission: MobileNotificationPermissionPort;
  readonly book?:
    | (Pick<PushRegistrationBook, "lifecycle" | "list"> &
        Partial<
          Pick<
            PushRegistrationBook,
            | "isHostRemoving"
            | "getHostGeneration"
            | "listPendingNativeForgets"
            | "markPendingNativeForget"
          >
        >)
    | undefined;
  readonly registry?: Pick<MobileHostRegistry, "get"> | undefined;
  readonly isEligible?: () => boolean | Promise<boolean>;
  /** Caller-local abort check (e.g., unmounted panel or superseded action). */
  readonly isAborted?: () => boolean;
}): Promise<AllowAndroidLiveStatusHostOutcome> {
  if (input.permission.platform !== "android") return "allowed";
  const generation = input.book?.getHostGeneration?.(input.hostId);
  const checkEligible = async (): Promise<boolean> => {
    if (input.isEligible === undefined) return true;
    try {
      return (await input.isEligible()) !== false;
    } catch {
      return false;
    }
  };
  const run = async (isCancelled: () => boolean): Promise<AllowAndroidLiveStatusHostOutcome> => {
    const generationChanged = () =>
      generation !== undefined &&
      input.book?.getHostGeneration !== undefined &&
      input.book.getHostGeneration(input.hostId) !== generation;
    const removedOrCancelled = () =>
      isCancelled() || generationChanged() || input.book?.isHostRemoving?.(input.hostId) === true;
    if (removedOrCancelled() || input.isAborted?.() === true) return "ineligible";
    if (input.book !== undefined) {
      const entries = await input.book.list().catch(() => undefined);
      if (entries === undefined) return "failed";
      if (entries.some((entry) => entry.hostId === input.hostId && entry.forgetPending === true)) {
        return "pending-withdrawal";
      }
      if (input.book.listPendingNativeForgets !== undefined) {
        const pendingNativeForgets = await input.book
          .listPendingNativeForgets()
          .catch(() => undefined);
        if (pendingNativeForgets === undefined) return "failed";
        if (pendingNativeForgets.some((entry) => entry.hostId === input.hostId)) {
          return "pending-withdrawal";
        }
      }
    }
    if (removedOrCancelled() || input.isAborted?.() === true) return "ineligible";
    let expectedKeyId: string | undefined;
    if (input.registry !== undefined) {
      const pairedBefore = await input.registry.get(input.hostId).catch(() => undefined);
      if (pairedBefore === undefined) return "ineligible";
      expectedKeyId = pairedBefore.keyId;
    }
    if (!(await checkEligible())) return "ineligible";
    if (removedOrCancelled() || input.isAborted?.() === true) return "ineligible";
    if ((await input.permission.getStatus().catch(() => "undetermined" as const)) !== "granted") {
      return "denied";
    }
    if (removedOrCancelled() || input.isAborted?.() === true) return "ineligible";
    if (!(await checkEligible())) return "ineligible";
    if (removedOrCancelled() || input.isAborted?.() === true) return "ineligible";
    try {
      await input.permission.allowHost?.(input.hostId);
    } catch {
      return "failed";
    }
    const rollbackForget = async () => {
      await executeAndroidLiveStatusHostRollback({
        hostId: input.hostId,
        permission: input.permission,
        book: input.book,
        generation,
        registry: input.registry,
        expectedKeyId,
        alreadyInLifecycle: input.book !== undefined,
      });
    };
    if ((await input.permission.getStatus().catch(() => "undetermined" as const)) !== "granted") {
      await rollbackForget();
      return "denied";
    }
    if (removedOrCancelled()) {
      await rollbackForget();
      return "ineligible";
    }
    let hasOrdinaryPush = false;
    if (input.book !== undefined) {
      const entriesAfter = await input.book.list().catch(() => undefined);
      if (entriesAfter === undefined) {
        await rollbackForget();
        return "failed";
      }
      const entryAfter = entriesAfter.find((entry) => entry.hostId === input.hostId);
      if (entryAfter?.forgetPending === true) {
        await rollbackForget();
        return "pending-withdrawal";
      }
      if (input.book.listPendingNativeForgets !== undefined) {
        const pendingAfter = await input.book.listPendingNativeForgets().catch(() => undefined);
        if (pendingAfter === undefined) {
          await rollbackForget();
          return "failed";
        }
        if (pendingAfter.some((entry) => entry.hostId === input.hostId)) {
          await rollbackForget();
          return "pending-withdrawal";
        }
      }
      hasOrdinaryPush = entryAfter !== undefined;
    }
    if (!(await checkEligible())) {
      if (!hasOrdinaryPush) {
        await rollbackForget();
      }
      return "ineligible";
    }
    if ((await input.permission.getStatus().catch(() => "undetermined" as const)) !== "granted") {
      await rollbackForget();
      return "denied";
    }
    if (removedOrCancelled()) {
      await rollbackForget();
      return "ineligible";
    }
    if (input.isAborted?.() === true) {
      return "ineligible";
    }
    return "allowed";
  };
  return input.book !== undefined ? input.book.lifecycle.run(input.hostId, run) : run(() => false);
}

/**
 * Turns live status off along with a computer's notifications, since with no
 * choice it would be on again wherever the computer can send. An off the
 * person chose with the switch stays theirs; any other is marked as going
 * with the notifications, so turning them on again gives back only that.
 */
async function turnLiveStatusOffWithNotifications(
  preferences: LiveStatusPreferencesStore | undefined,
  hostId: string,
): Promise<void> {
  if (preferences === undefined) return;
  const current = await preferences.get(hostId);
  const chosenOff = current.liveStatus === false && current.offWithNotifications !== true;
  await preferences.set(
    hostId,
    chosenOff
      ? { threadTitles: false }
      : { liveStatus: false, offWithNotifications: true, threadTitles: false },
  );
}

// Called only within the per-computer lifecycle, including on reconnect.
async function clearNotifications(
  input: ForgetPhoneNotificationsInput,
  hostGeneration?: number | undefined,
) {
  let clearedOnComputer = false;
  if (input.transport !== undefined) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const [receipt] = await Promise.race([
        Promise.all([
          clearMobilePushToken(input.transport),
          clearMobileLiveStatusToken(input.transport).catch(() => undefined),
        ]),
        new Promise<readonly [undefined, undefined]>((resolve) => {
          timer = setTimeout(
            () => resolve([undefined, undefined]),
            input.waitMs ?? HOST_CLEAR_WAIT_MS,
          );
        }),
      ]);
      clearedOnComputer = receipt?.result === "cleared" || receipt?.result === "already-cleared";
    } catch {
      clearedOnComputer = false;
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
  let localCleared = true;
  try {
    await input.permission.endLiveStatus?.(input.hostId);
    await input.permission.removeWidgetHost?.(input.hostId);
    await input.permission.forgetHost(input.hostId);
  } catch {
    localCleared = false;
  }
  await (
    input.liveStatusChoice === "off"
      ? turnLiveStatusOffWithNotifications(input.liveStatusPreferences, input.hostId)
      : input.liveStatusPreferences?.remove(input.hostId)
  )?.catch(() => undefined);
  if (localCleared) {
    await input.book
      .clearPendingNativeForget?.(input.hostId, hostGeneration)
      .catch(() => undefined);
  }
  if (localCleared && (clearedOnComputer || input.retryOnReconnect === false)) {
    await input.book.remove(input.hostId);
  } else {
    const record = (await input.book.list()).find((entry) => entry.hostId === input.hostId);
    if (record && !record.forgetPending) {
      const { hostId, deviceId, tokenDigest } = record;
      await input.book.record({ hostId, deviceId, tokenDigest, forgetPending: true });
    } else if (!localCleared && record === undefined) {
      await input.book
        .markPendingNativeForget?.(input.hostId, hostGeneration)
        .catch(() => undefined);
    }
  }
  return { clearedOnComputer, localCleared };
}

function unavailableAtHost(
  reason: RemotePushUnavailableReason,
): EnablePhoneNotificationsRefusalReason {
  if (reason === "no-credentials") return "host-no-credentials";
  return reason === "service-unreachable" ? "host-service-unreachable" : "host-push-off";
}

/** Why a computer cannot send to this phone; undefined when it can, or was not asked yet. */
export function hostDeliveryBlock(
  status: MobilePushStatusResult | undefined,
  platform: MobileNotificationPermissionPort["platform"],
): EnablePhoneNotificationsRefusalReason | undefined {
  if (status === undefined) return undefined;
  if (status.status === "rejected") return "host-rejected";
  if (status.status === "unavailable") return "host-unreachable";
  if (status.status === "update-host") return "update-host";
  if (status.push.status === "unavailable") return unavailableAtHost(status.push.reason);
  if (status.push.platforms?.[platform] === false)
    return platform === "ios" ? "host-missing-ios-credential" : "host-missing-android-credential";
  return undefined;
}

export function formatEnableRefusal(
  reason: EnablePhoneNotificationsRefusalReason,
  hostLabel: string,
): string {
  switch (reason) {
    case "update-host":
      return t`Update Octant on ${hostLabel} to use notifications.`;
    case "host-push-off":
      return t`Turn on Phone notifications in Settings › Notifications on ${hostLabel}.`;
    case "host-no-credentials":
      return t`Choose how to send phone notifications in Settings › Notifications on ${hostLabel}.`;
    case "host-service-unreachable":
      return t`The notification service that ${hostLabel} uses did not answer. Try again later.`;
    case "host-missing-ios-credential":
      return t`Add an Apple push key in Settings › Notifications on ${hostLabel} to notify iPhones and iPads.`;
    case "host-missing-android-credential":
      return t`Add a Google service account in Settings › Notifications on ${hostLabel} to notify Android devices.`;
    case "host-hub-push-off":
      return t`Turn on the push sender on ${hostLabel}'s hub, or add push credentials in Settings › Notifications on ${hostLabel}.`;
    case "host-rejected":
      return t`This phone is not allowed to register notifications with ${hostLabel}.`;
    case "host-unreachable":
      return t`Could not reach ${hostLabel}. Try again when it is online.`;
    case "unavailable":
      return t("This phone can't receive notifications from Octant in this build.");
    case "permission-denied":
      return t("Notifications are turned off for Octant in this phone's settings.");
    case "no-platform-token":
      return t("This phone could not get a notification address from the system. Try again later.");
    case "no-device-identity":
      return t("This phone could not find its pairing with this computer. Pair again.");
  }
}
