import {
  createMobileProductFetch,
  MOBILE_PRODUCT_BASE_URL,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import {
  createHostUpdateClient,
  HostUpdateClientError,
  HostUpdateProtocolError,
  type HostUpdateClient,
} from "@octant/client-runtime/host-update-client";
import { AggregateId, decodeHostAnswer, RemoteOwnDeviceMetadataV1 } from "@octant/contracts";
import type {
  HostUpdateManagementSnapshot,
  HostUpdatePolicyMode,
  HostUpdateRing,
  HostUpdateStatus,
} from "@octant/contracts/host-update";
import {
  classifyAuthenticatedHostUpdate,
  MANUAL_HOST_UPDATE_MESSAGE,
  UNKNOWN_HOST_PROTOCOL_MESSAGE,
} from "@octant/domain";
import { useEffect, useMemo, useState } from "react";
import { AccessibilityInfo, AppState, Platform } from "react-native";
import { mobileId } from "../runtime/mobileId";
import type { MobileHostHealthKind } from "../session/MobileHostSessionHub";
import type { SessionTransport } from "../session/stableTransports";
import { createExpoSecureStringStorage } from "./expoSecureStorage";
import {
  createHostUpdateRequestStore,
  type ActiveHostUpdateRecord,
  type HostUpdateRequestStore,
} from "./hostUpdateRequestStore";
import { inProgress, observeRequest, updateBlock, updateSummary } from "./mobileHostUpdate";
import { t } from "../language/translate";

export interface HostUpdateConnection {
  readonly hostId: string;
  readonly hostKeyFingerprint: string;
  readonly connectionState: MobileHostHealthKind;
  readonly incompatibleMessage?: string | undefined;
  readonly transport?: SessionTransport | undefined;
  readonly refreshKey?: string | undefined;
  readonly requestStore?: HostUpdateRequestStore;
  readonly generateId?: () => string;
}

export interface UpdateView {
  readonly snapshot?: HostUpdateManagementSnapshot;
  readonly target?: string | undefined;
  readonly message?: string | undefined;
  readonly error?: string | undefined;
  readonly check?: (() => void) | undefined;
  readonly apply?: (() => void) | undefined;
  readonly setChannel?: ((ring: HostUpdateRing) => void) | undefined;
  readonly setMode?: ((mode: HostUpdatePolicyMode) => void) | undefined;
  readonly retry?: (() => void) | undefined;
  readonly retryStart?: boolean;
  readonly stopTracking?: (() => void) | undefined;
  readonly prepared?: AggregateId | undefined;
}

const accessDenied = t("Full access on this computer is required to manage updates.");
const pollingMs = 3000;
const retryMs = 5000;
const decodeDevice = decodeHostAnswer(RemoteOwnDeviceMetadataV1);
const decodeId = decodeHostAnswer(AggregateId);
let defaultStore: HostUpdateRequestStore | undefined;
function sharedStore() {
  return (defaultStore ??= createHostUpdateRequestStore(
    createExpoSecureStringStorage({ persistWeb: true }),
  ));
}

async function checkAccess(transport: MobileRemoteTransport) {
  const response = await transport.authenticatedFetch({
    method: "GET",
    path: "/api/remote/auth/device",
  });
  if (!response.ok) throw new HostUpdateClientError(t("Cannot confirm access."), response.status);
  const device = decodeDevice(await response.json());
  return (
    device.state === "active" &&
    device.actsAsHostPerson === true &&
    (device.accessLevel === undefined || device.accessLevel === "full")
  );
}

function unsupported(code: number | undefined) {
  return code === 400 || code === 404 || code === 405 || code === 501;
}

function rejected(status: HostUpdateStatus) {
  return status.state === "refused" || status.state === "failed";
}

function available(snapshot: HostUpdateManagementSnapshot, status: HostUpdateStatus) {
  if (status.state === "up-to-date") return undefined;
  const target = status.state === "update-available" ? status.toVersion : snapshot.availableVersion;
  return target === snapshot.runningVersion ? undefined : target;
}

function offlineMessage(
  { connectionState: state, incompatibleMessage }: HostUpdateConnection,
  saved: ActiveHostUpdateRecord | undefined,
) {
  if (state === "unauthorized") return accessDenied + t(" Pair again to restore access.");
  if (state === "incompatible") return incompatibleMessage || UNKNOWN_HOST_PROTOCOL_MESSAGE;
  return saved
    ? t`Reconnect to check the update to ${saved.targetVersion}. No new update will start.`
    : t("Connect to this computer to check or manage updates.");
}

type Action =
  | { readonly kind: "check" }
  | { readonly kind: "stop"; readonly requestId: string }
  | {
      readonly kind: "apply";
      readonly target: string;
      readonly prepared: AggregateId;
      readonly retry?: boolean;
    }
  | { readonly kind: "channel"; readonly ring: HostUpdateRing }
  | { readonly kind: "policy"; readonly mode: HostUpdatePolicyMode };

// Each foreground visit owns one observer. A button belongs to the snapshot
// that produced it and expires on the first tap, disconnect or background.
function observe(connection: HostUpdateConnection, render: (view: UpdateView) => void) {
  const {
    hostId,
    hostKeyFingerprint,
    transport,
    connectionState,
    requestStore: store = sharedStore(),
  } = connection;
  let live = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let revision = 0;
  let pending = false;
  let checking: AggregateId | undefined;
  let bound: MobileRemoteTransport | undefined;

  const compatibilityOf = (snapshot: HostUpdateManagementSnapshot) =>
    classifyAuthenticatedHostUpdate(snapshot.capabilities, connectionState === "incompatible");

  function canManage(snapshot: HostUpdateManagementSnapshot) {
    const result = compatibilityOf(snapshot);
    if (result.kind === "compatible" || result.kind === "work-incompatible-management-supported")
      return true;
    render({ error: result.message });
    return false;
  }

  const newId = () => decodeId(connection.generateId?.() ?? mobileId());

  function schedule(delay = pollingMs) {
    timer = setTimeout(() => void refresh(), delay);
  }

  function retryStatus() {
    const current = ++revision;
    return () => {
      if (current === revision) void refresh();
    };
  }

  function show(
    snapshot: HostUpdateManagementSnapshot,
    status: HostUpdateStatus,
    saved?: ActiveHostUpdateRecord,
    checked?: AggregateId,
  ) {
    if (!live) return;
    const observed = saved && observeRequest(saved, status, snapshot);
    const waiting = observed?.kind === "waiting" ? observed : undefined;
    const result = observed?.kind === "confirmed" ? observed.status : status;
    const busy =
      waiting !== undefined ||
      inProgress(result) ||
      (inProgress(snapshot.status) && result.requestId !== snapshot.status.requestId);
    const refused =
      rejected(result) && (!saved || !result.requestId || result.requestId === saved.requestId);
    const target =
      saved?.targetVersion === snapshot.runningVersion || refused
        ? undefined
        : (saved?.targetVersion ?? available(snapshot, result));
    const block = updateBlock(snapshot, waiting || inProgress(result) ? undefined : target);
    const retryStart = waiting?.retry === true && !updateBlock(snapshot, target);
    const canStop =
      waiting &&
      saved &&
      !inProgress(snapshot.status) &&
      !inProgress(status) &&
      Date.now() - Date.parse(saved.startedAt) >= 30_000;
    const compatibility = compatibilityOf(snapshot);
    const recovery =
      compatibility.kind === "work-incompatible-management-supported"
        ? compatibility.message
        : undefined;
    const summary =
      (refused ? undefined : waiting?.message) ??
      (recovery && (result.state === "updated" || result.state === "up-to-date")
        ? t("This computer is still incompatible. Check both versions and reconnect.")
        : updateSummary(result, snapshot.runningVersion));
    const prepared =
      !busy &&
      result.state === "update-available" &&
      result.requestId === checked &&
      result.fromVersion === snapshot.runningVersion &&
      result.ring === snapshot.policy.ring &&
      result.hostKind === "headless"
        ? checked
        : undefined;
    const canEdit =
      !busy &&
      snapshot.capabilities.canChangePolicy &&
      snapshot.capabilities.hostKind === "headless";
    const offer = retryStart && saved ? decodeId(saved.requestId) : prepared;
    const needsCheck = !busy && !offer && !summary && !block && target !== undefined;
    const current = ++revision;
    const run = (action: Action) => {
      if (!live || revision !== current) return;
      revision++;
      clearTimeout(timer);
      render({ snapshot, target, message: t("Confirming access…") });
      void refresh({ action, snapshot });
    };
    render({
      snapshot,
      target: target && snapshot.quarantinedVersions.includes(target) ? undefined : target,
      retryStart,
      prepared,
      message:
        [
          summary ?? (block ? undefined : recovery),
          block,
          needsCheck ? t("Check for updates to verify this release.") : undefined,
        ]
          .filter(Boolean)
          .join(" ") || undefined,
      stopTracking: canStop ? () => run({ kind: "stop", requestId: saved.requestId }) : undefined,
      check:
        !busy && snapshot.capabilities.canCheck && snapshot.capabilities.hostKind === "headless"
          ? () => run({ kind: "check" })
          : undefined,
      apply:
        target && !block && offer
          ? () => run({ kind: "apply", target, prepared: offer, retry: retryStart })
          : undefined,
      setChannel: canEdit ? (ring) => run({ kind: "channel", ring }) : undefined,
      setMode: canEdit ? (mode) => run({ kind: "policy", mode }) : undefined,
    });
    if (busy) schedule(waiting ? retryMs : pollingMs);
  }

  async function start(
    client: HostUpdateClient,
    snapshot: HostUpdateManagementSnapshot,
    action: Extract<Action, { readonly kind: "apply" }>,
    saved: ActiveHostUpdateRecord | undefined,
  ) {
    // Only the latest prepared offer can be confirmed. A scheduler's
    // availableVersion is a hint and can outlive the build on disk.
    const offer = snapshot.status;
    const requestId = action.prepared;
    if (
      offer.state !== "update-available" ||
      offer.requestId !== requestId ||
      offer.toVersion !== action.target ||
      offer.fromVersion !== snapshot.runningVersion ||
      offer.hostKind !== "headless" ||
      offer.ring !== snapshot.policy.ring ||
      (saved && saved.requestId !== requestId)
    ) {
      render({
        error: t("The offer changed. Check this computer again before updating."),
        retry: retryStatus(),
      });
      return;
    }
    const record = saved ?? {
      requestId,
      hostId,
      hostKeyFingerprint,
      targetVersion: action.target,
      startedAt: new Date().toISOString(),
      fromVersion: snapshot.runningVersion,
      ring: snapshot.policy.ring,
    };
    if (!saved) {
      try {
        if (!(await store.save(record))) {
          if (live) schedule(0);
          return;
        }
      } catch {
        if (live)
          render({
            error: t("The phone could not save this request. The update did not start."),
            retry: retryStatus(),
          });
        return;
      }
    }
    if (!live) {
      if (!saved) await store.clear(hostId, requestId);
      return;
    }
    pending = true;
    let next: HostUpdateStatus;
    try {
      next = await client.update({
        action: "start",
        requestId,
        targetVersion: action.target,
        expectedCurrentVersion: snapshot.runningVersion,
        drain: { kind: "wait", minutes: 10 },
        ring: snapshot.policy.ring,
      });
    } catch (error) {
      // Only an uncertain delivery needs a reminder. In particular a 401
      // can mean the session rotated while the phone was saving the request.
      const code = error instanceof HostUpdateClientError ? error.statusCode : undefined;
      if (code === 401 || code === 403 || unsupported(code)) {
        await store.clear(hostId, requestId);
        pending = false;
      }
      throw error;
    }
    if (rejected(next) && (next.requestId === undefined || next.requestId === requestId)) {
      await store.clear(hostId, requestId);
      pending = false;
      show(snapshot, next);
      return;
    }
    if (!live) return;
    if (inProgress(next)) {
      show(snapshot, next, record);
      return;
    }
    const current =
      next.state === "updated" || next.state === "rolled-back" ? await client.inspect() : snapshot;
    if (!live || !canManage(current)) return;
    const result = observeRequest(record, next, current);
    if (result.kind === "confirmed") await store.clear(hostId, record.requestId);
    show(current, next, record);
  }

  async function refresh(intent?: {
    readonly action: Action;
    readonly snapshot: HostUpdateManagementSnapshot;
  }) {
    if (!live) return;
    revision++;
    clearTimeout(timer);
    try {
      const saved = await store.read(hostId);
      if (!live) return;
      pending = saved !== undefined;
      if (
        transport === undefined ||
        (connectionState !== "ready" && connectionState !== "incompatible")
      ) {
        render({ message: offlineMessage(connection, saved) });
        return;
      }
      if (
        transport.hostId !== hostId ||
        (saved?.hostKeyFingerprint !== undefined && saved.hostKeyFingerprint !== hostKeyFingerprint)
      ) {
        render({
          error: t(
            "The computer’s identity changed. Verify the pairing before checking this update.",
          ),
        });
        return;
      }
      // A new status read may follow a renewal. A tap or pending preparation
      // must still use the session that produced the reviewed offer.
      if (!intent && !checking) bound = (await transport.forInspection?.()) ?? transport;
      if (!live || !bound) return;
      const allowed = await checkAccess(bound);
      if (!live) return;
      if (!allowed) {
        render({ error: accessDenied });
        return;
      }
      const client = createHostUpdateClient({
        baseUrl: MOBILE_PRODUCT_BASE_URL,
        fetch: createMobileProductFetch(bound),
        windowCapability: "",
      });
      const snapshot = await client.inspect(intent ? { forConfirmation: true } : undefined);
      if (!live || !canManage(snapshot)) return;
      let status = snapshot.status;
      if (saved) {
        // An uncorrelated refusal cannot settle a saved request. Keep
        // observing real progress without reviving a cached offer.
        if (!rejected(status) || status.requestId !== saved.requestId) {
          const answer = await client.update({
            action: "status",
            requestId: decodeId(saved.requestId),
          });
          if (!rejected(status) || (answer.state !== "idle" && answer.state !== "update-available"))
            status = answer;
        }
        if (!live) return;
        const result = observeRequest(saved, status, snapshot);
        if (result.kind === "confirmed" && !inProgress(result.status)) {
          await store.clear(hostId, saved.requestId);
          pending = false;
          show(snapshot, result.status);
          return;
        }
        if (
          intent?.action.kind === "stop" &&
          intent.action.requestId === saved.requestId &&
          result.kind === "waiting" &&
          !inProgress(snapshot.status) &&
          !inProgress(status)
        ) {
          await store.clear(hostId, saved.requestId);
          pending = false;
          show(snapshot, snapshot.status);
          return;
        }
        if (
          intent?.action.kind !== "apply" ||
          !intent.action.retry ||
          result.kind !== "waiting" ||
          !result.retry
        ) {
          show(snapshot, status, saved);
          return;
        }
      } else if (checking) {
        if (rejected(status)) {
          checking = undefined;
          show(snapshot, status);
          return;
        }
        status = await client.update({ action: "status", requestId: checking });
        if (!live) return;
        const checked = checking;
        if (!rejected(status) && status.requestId !== checking) status = snapshot.status;
        if (status.state !== "preparing") checking = undefined;
        show(snapshot, status, undefined, checked);
        return;
      }
      if (
        intent === undefined ||
        inProgress(snapshot.status) ||
        snapshot.runningVersion !== intent.snapshot.runningVersion ||
        snapshot.policy.ring !== intent.snapshot.policy.ring ||
        snapshot.policy.mode !== intent.snapshot.policy.mode ||
        snapshot.policy.pinnedVersion !== intent.snapshot.policy.pinnedVersion ||
        snapshot.capabilities.hostKind !== intent.snapshot.capabilities.hostKind ||
        snapshot.workInFlightCount !== intent.snapshot.workInFlightCount ||
        snapshot.pendingApprovalCount !== intent.snapshot.pendingApprovalCount
      ) {
        show(snapshot, status, saved);
        return;
      }
      const { action } = intent;

      if (
        action.kind === "channel" &&
        snapshot.capabilities.canChangePolicy &&
        snapshot.capabilities.supportedChannels.includes(action.ring)
      ) {
        const next = await client.setPolicy({ ring: action.ring });
        if (live && canManage(next)) show(next, next.status);
        return;
      }
      if (
        action.kind === "policy" &&
        snapshot.capabilities.canChangePolicy &&
        (action.mode !== "scheduled" ||
          (snapshot.capabilities.canSchedule && snapshot.policy.maintenanceWindow))
      ) {
        const next = await client.setPolicy({
          mode: action.mode,
          pinnedVersion: action.mode === "pinned" ? snapshot.runningVersion : null,
        });
        if (live && canManage(next)) show(next, next.status);
        return;
      }
      if (
        action.kind === "check" &&
        snapshot.capabilities.canCheck &&
        snapshot.capabilities.hostKind === "headless"
      ) {
        checking = newId();
        const next = await client.update({
          action: "prepare",
          requestId: checking,
          expectedCurrentVersion: snapshot.runningVersion,
          ring: snapshot.policy.ring,
        });
        if (!live) return;
        if (!rejected(next) && next.requestId !== checking) {
          checking = undefined;
          render({ error: t("The computer returned a different check. Refresh before updating.") });
          return;
        }
        const checked = checking;
        if (next.state !== "preparing") checking = undefined;
        show(snapshot, next, undefined, checked);
        return;
      }
      if (
        action.kind !== "apply" ||
        updateBlock(snapshot, action.target) ||
        snapshot.status.state === "recovery-required" ||
        (action.retry && saved?.targetVersion !== action.target)
      ) {
        show(snapshot, status, saved);
        return;
      }
      await start(client, snapshot, action, saved);
    } catch (error) {
      if (!live) return;
      const code = error instanceof HostUpdateClientError ? error.statusCode : undefined;
      if (code === 401) {
        checking = undefined;
        render({
          error: t("The paired session changed. Check update status again."),
          retry: retryStatus(),
        });
      } else if (code === 403) {
        render({ error: accessDenied });
      } else if (error instanceof HostUpdateProtocolError) {
        render({ error: error.message });
      } else if (unsupported(code)) {
        render({ error: MANUAL_HOST_UPDATE_MESSAGE });
      } else {
        render({
          error: pending
            ? t("Waiting for the computer to confirm this update. Checking again automatically.")
            : t("Could not confirm update status. Check your connection and try again."),
          retry: retryStatus(),
        });
        if (pending || checking) schedule(retryMs);
      }
    }
  }
  render({ message: t("Checking update status…") });
  void refresh();
  return () => {
    live = false;
    clearTimeout(timer);
  };
}

const empty: UpdateView = {};

export function useHostUpdates(props: HostUpdateConnection): UpdateView {
  const {
    hostId,
    hostKeyFingerprint,
    connectionState,
    incompatibleMessage,
    transport,
    refreshKey,
    requestStore,
    generateId,
  } = props;
  const connection = useMemo(
    () => ({
      hostId,
      hostKeyFingerprint,
      connectionState,
      incompatibleMessage,
      transport,
      refreshKey,
      ...(requestStore && { requestStore }),
      ...(generateId && { generateId }),
    }),
    [
      hostId,
      hostKeyFingerprint,
      connectionState,
      incompatibleMessage,
      transport,
      refreshKey,
      requestStore,
      generateId,
    ],
  );
  const [current, setCurrent] = useState<{
    readonly connection: HostUpdateConnection;
    readonly view: UpdateView;
  }>();
  useEffect(() => {
    let stop: (() => void) | undefined;
    const resume = () => (stop ??= observe(connection, (view) => setCurrent({ connection, view })));
    if (AppState.currentState == null || AppState.currentState === "active") resume();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") resume();
      else {
        stop?.();
        stop = undefined;
        setCurrent(undefined);
      }
    });
    return () => {
      subscription.remove();
      stop?.();
    };
  }, [connection]);
  return current?.connection === connection ? current.view : empty;
}

export function useUpdateAnnouncement(hostLabel: string, message: string | undefined) {
  useEffect(() => {
    if (
      Platform.OS === "ios" &&
      message &&
      message !== t("Checking access…") &&
      message !== t("Checking update status…") &&
      message !== t("Confirming access…")
    ) {
      AccessibilityInfo.announceForAccessibilityWithOptions(`${hostLabel}. ${message}`, {
        queue: true,
      });
    }
  }, [message, hostLabel]);
}
