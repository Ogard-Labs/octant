import {
  createMobileProductFetch,
  MOBILE_PRODUCT_BASE_URL,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import {
  createHostUpdateClient,
  HostUpdateClientError,
  type HostUpdateClient,
} from "@octant/client-runtime/host-update-client";
import { AggregateId, decodeHostAnswer, RemoteOwnDeviceMetadataV1 } from "@octant/contracts";
import type {
  HostUpdateManagementSnapshot,
  HostUpdatePolicyMode,
  HostUpdateStatus,
} from "@octant/contracts/host-update";
import { useEffect, useMemo, useState } from "react";
import { AppState } from "react-native";
import type { MobileHostHealthKind } from "../session/MobileHostSessionHub";
import { createExpoSecureStringStorage } from "./expoSecureStorage";
import {
  createHostUpdateRequestStore,
  type ActiveHostUpdateRecord,
  type HostUpdateRequestStore,
} from "./hostUpdateRequestStore";
import {
  inProgress,
  managementBlock,
  observeRequest,
  updateBlock,
  updateSummary,
} from "./mobileHostUpdate";

export interface HostUpdateConnection {
  readonly hostId: string;
  readonly hostKeyFingerprint: string;
  readonly connectionState: MobileHostHealthKind;
  readonly transport?: MobileRemoteTransport | undefined;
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
  readonly setMode?: ((mode: HostUpdatePolicyMode) => void) | undefined;
  readonly retry?: (() => void) | undefined;
  readonly retryStart?: boolean;
  readonly prepared?: AggregateId | undefined;
}

const accessDenied = "Full access on this computer is required to manage updates.";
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
  if (!response.ok) throw new HostUpdateClientError("Cannot confirm access.", response.status);
  const device = decodeDevice(await response.json());
  return (
    device.state === "active" &&
    device.actsAsHostPerson === true &&
    (device.accessLevel === undefined || device.accessLevel === "full")
  );
}

function available(snapshot: HostUpdateManagementSnapshot, status: HostUpdateStatus) {
  if (status.state === "up-to-date") return undefined;
  const target = status.state === "update-available" ? status.toVersion : snapshot.availableVersion;
  return target === snapshot.runningVersion ? undefined : target;
}

function offlineMessage(state: MobileHostHealthKind, saved: ActiveHostUpdateRecord | undefined) {
  if (state === "unauthorized") return accessDenied + " Pair again to restore access.";
  if (state === "incompatible")
    return "Cannot verify this connection. Update Octant on this computer directly.";
  return saved
    ? `Reconnect to check the update to ${saved.targetVersion}. No new update will start.`
    : "Connect to this computer to check or manage updates.";
}

type Action =
  | { readonly kind: "check" }
  | {
      readonly kind: "apply";
      readonly target: string;
      readonly prepared?: AggregateId | undefined;
      readonly retry?: boolean;
    }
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
  const client =
    transport === undefined
      ? undefined
      : createHostUpdateClient({
          baseUrl: MOBILE_PRODUCT_BASE_URL,
          fetch: createMobileProductFetch(transport),
          windowCapability: "",
        });

  const newId = () => decodeId(connection.generateId?.() ?? globalThis.crypto.randomUUID());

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
  ) {
    if (!live) return;
    const observed = saved && observeRequest(saved, status, snapshot);
    const waiting = observed?.kind === "waiting" ? observed : undefined;
    const result = observed?.kind === "confirmed" ? observed.status : status;
    const busy =
      waiting !== undefined ||
      inProgress(result) ||
      (inProgress(snapshot.status) && result.requestId !== snapshot.status.requestId);
    const target =
      saved?.targetVersion === snapshot.runningVersion
        ? undefined
        : (saved?.targetVersion ?? available(snapshot, result));
    const block = updateBlock(snapshot, target);
    const retryStart = waiting?.retry === true && block === undefined;
    const mustCheck = [
      "failed",
      "refused",
      "rolled-back",
      "deferred",
      "recovery-required",
    ].includes(result.state);
    const summary = waiting?.message ?? updateSummary(result, snapshot.runningVersion);
    const current = ++revision;
    const run = (action: Action) => {
      if (!live || revision !== current) return;
      revision++;
      clearTimeout(timer);
      render({ snapshot, target, message: "Confirming access…" });
      void refresh({ action, snapshot });
    };
    const prepared = !busy && result.state === "update-available" ? result.requestId : undefined;
    render({
      snapshot,
      target,
      retryStart,
      prepared,
      message: [summary, block].filter(Boolean).join(" ") || undefined,
      check: !busy && snapshot.capabilities.canCheck ? () => run({ kind: "check" }) : undefined,
      apply:
        target && !block && ((!busy && !mustCheck) || retryStart)
          ? () => run({ kind: "apply", target, prepared, retry: retryStart })
          : undefined,
      setMode:
        !busy && snapshot.capabilities.canChangePolicy
          ? (mode) => run({ kind: "policy", mode })
          : undefined,
    });
    if (busy) schedule(waiting ? retryMs : pollingMs);
  }

  async function start(
    client: HostUpdateClient,
    snapshot: HostUpdateManagementSnapshot,
    action: Extract<Action, { readonly kind: "apply" }>,
    saved: ActiveHostUpdateRecord | undefined,
  ) {
    if (action.prepared) {
      const offer =
        snapshot.status.requestId === action.prepared
          ? snapshot.status
          : await client.update({ action: "status", requestId: action.prepared });
      if (!live) return;
      if (
        offer.state !== "update-available" ||
        offer.requestId !== action.prepared ||
        offer.toVersion !== action.target ||
        offer.fromVersion !== snapshot.runningVersion ||
        offer.hostKind !== snapshot.capabilities.hostKind ||
        (offer.ring && offer.ring !== snapshot.policy.ring)
      ) {
        render({
          error: "The offer changed. Check this computer again before updating.",
          retry: retryStatus(),
        });
        return;
      }
    }
    const requestId = saved ? decodeId(saved.requestId) : (action.prepared ?? newId());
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
            error: "The phone could not save this request. The update did not start.",
            retry: retryStatus(),
          });
        return;
      }
    }
    if (!live) return;
    pending = true;
    const next = await client.update({
      action: "start",
      requestId,
      targetVersion: action.target,
      expectedCurrentVersion: snapshot.runningVersion,
      drain: { kind: "wait", minutes: 10 },
      ring: snapshot.policy.ring,
    });
    if (!live) return;
    if (inProgress(next)) {
      show(snapshot, next, record);
      return;
    }
    const current =
      next.state === "updated" || next.state === "rolled-back" ? await client.inspect() : snapshot;
    if (!live) return;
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
        client === undefined ||
        (connectionState !== "ready" && connectionState !== "incompatible")
      ) {
        render({ message: offlineMessage(connectionState, saved) });
        return;
      }
      if (
        transport.hostId !== hostId ||
        (saved?.hostKeyFingerprint !== undefined && saved.hostKeyFingerprint !== hostKeyFingerprint)
      ) {
        render({
          error: "The computer’s identity changed. Verify the pairing before checking this update.",
        });
        return;
      }
      const allowed = await checkAccess(transport);
      if (!live) return;
      if (!allowed) {
        render({ error: accessDenied });
        return;
      }
      const snapshot = await client.inspect();
      if (!live) return;
      const blocked = managementBlock(snapshot);
      if (blocked) {
        render({ error: blocked });
        return;
      }
      let status = snapshot.status;
      if (saved) {
        status = await client.update({ action: "status", requestId: decodeId(saved.requestId) });
        if (!live) return;
        const result = observeRequest(saved, status, snapshot);
        if (result.kind === "confirmed" && !inProgress(result.status)) {
          await store.clear(hostId, saved.requestId);
          pending = false;
          show(snapshot, result.status);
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
        status = await client.update({ action: "status", requestId: checking });
        if (!live) return;
        if (status.requestId !== checking) status = snapshot.status;
        if (status.state !== "preparing") checking = undefined;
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
        action.kind === "policy" &&
        snapshot.capabilities.canChangePolicy &&
        (action.mode !== "scheduled" ||
          (snapshot.capabilities.canSchedule && snapshot.policy.maintenanceWindow))
      ) {
        const next = await client.setPolicy({
          mode: action.mode,
          pinnedVersion: action.mode === "pinned" ? snapshot.runningVersion : null,
        });
        show(next, next.status);
        return;
      }
      if (action.kind === "check" && snapshot.capabilities.canCheck) {
        checking = newId();
        const next = await client.update({
          action: "prepare",
          requestId: checking,
          expectedCurrentVersion: snapshot.runningVersion,
          ring: snapshot.policy.ring,
        });
        if (!live) return;
        if (next.requestId !== checking) {
          checking = undefined;
          render({ error: "The computer returned a different check. Refresh before updating." });
          return;
        }
        if (next.state !== "preparing") checking = undefined;
        show(snapshot, next);
        return;
      }
      if (
        action.kind !== "apply" ||
        updateBlock(snapshot, action.target) ||
        snapshot.status.state === "recovery-required" ||
        (action.retry && saved?.targetVersion !== action.target) ||
        (!action.retry &&
          action.prepared === undefined &&
          available(snapshot, status) !== action.target)
      ) {
        show(snapshot, status, saved);
        return;
      }
      await start(client, snapshot, action, saved);
    } catch (error) {
      if (!live) return;
      const code = error instanceof HostUpdateClientError ? error.statusCode : undefined;
      if (code === 401 || code === 403) {
        render({ error: accessDenied });
      } else if (code === 400 || code === 404 || code === 501) {
        render({
          error:
            "This computer does not support remote updates. Run octant update directly on it once.",
        });
      } else {
        render({
          error: pending
            ? "Waiting for the computer to confirm this update. Checking again automatically."
            : "Could not confirm update status. Check your connection and try again.",
          retry: retryStatus(),
        });
        if (pending || checking) schedule(retryMs);
      }
    }
  }
  render({ message: "Checking update status…" });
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
      transport,
      refreshKey,
      ...(requestStore && { requestStore }),
      ...(generateId && { generateId }),
    }),
    [hostId, hostKeyFingerprint, connectionState, transport, refreshKey, requestStore, generateId],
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
