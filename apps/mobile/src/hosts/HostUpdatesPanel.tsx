import {
  createMobileProductFetch,
  MOBILE_PRODUCT_BASE_URL,
  askRemoteSessionStanding,
  type MobileRemoteTransport,
  type RemoteSessionStanding,
} from "@octant/client-runtime";
import {
  createHostUpdateClient,
  HostUpdateClientError,
  type HostUpdateClient,
} from "@octant/client-runtime/host-update-client";
import type { AggregateId } from "@octant/contracts";
import {
  HOST_UPDATE_POLICY_MODES,
  type HostUpdateManagementSnapshot,
  type HostUpdatePolicyMode,
  type HostUpdateStatus,
} from "@octant/contracts/host-update";
import {
  channelNameForRing,
  classifyAuthenticatedHostUpdate,
  hostUpdateOfferRefusal,
  MANUAL_HOST_UPDATE_MESSAGE,
} from "@octant/domain";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useTheme } from "../../design-system";
import { mobileRadii, mobileSpacing, mobileTypography } from "../theme/tokens";
import type { SessionTransport } from "../session/stableTransports";
import { Text } from "../ui/Text";
import { createExpoSecureStringStorage } from "./expoSecureStorage";
import {
  createHostUpdateRequestStore,
  type HostUpdateRequestStore,
} from "./hostUpdateRequestStore";

const MODE_LABELS: Readonly<Record<HostUpdatePolicyMode, string>> = {
  manual: "Manual",
  notify: "Notify",
  download: "Download",
  "install-when-idle": "When idle",
  scheduled: "Scheduled",
  pinned: "Pinned",
};

const TERMINAL_STATES = new Set<HostUpdateStatus["state"]>([
  "up-to-date",
  "updated",
  "rolled-back",
  "recovery-required",
  "refused",
  "failed",
  "deferred",
]);

async function updateStanding(transport: MobileRemoteTransport) {
  const result = await askRemoteSessionStanding(transport);
  return result.answered && result.statusCode !== 401 ? result.standing : undefined;
}

export interface HostUpdatesPanelProps {
  readonly hostId: string;
  readonly hostLabel: string;
  readonly connectionState:
    | "ready"
    | "incompatible"
    | "stale"
    | "unavailable"
    | "connecting"
    | "idle";
  readonly transport?: SessionTransport;
  readonly clientOverride?: HostUpdateClient;
  readonly requestStore?: HostUpdateRequestStore;
  readonly readStanding?: (transport: MobileRemoteTransport) => Promise<RemoteSessionStanding>;
  readonly generateId?: () => string;
}

export function HostUpdatesPanel(props: HostUpdatesPanelProps) {
  const { hostId, hostLabel, connectionState, transport, clientOverride } = props;
  const defaultRequestStore = useMemo(
    () =>
      props.requestStore === undefined
        ? createHostUpdateRequestStore(createExpoSecureStringStorage({ persistWeb: true }))
        : undefined,
    [props.requestStore],
  );
  const requestStore: HostUpdateRequestStore | undefined =
    props.requestStore ?? defaultRequestStore;
  const { colors } = useTheme();
  const [snapshot, setSnapshot] = useState<HostUpdateManagementSnapshot>();
  const [status, setStatus] = useState<HostUpdateStatus>();
  const [canRetryInspection, setCanRetryInspection] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  const inFlightTapRef = useRef(false);
  const generation = useRef(0);
  const activeRequestIdRef = useRef<AggregateId | undefined>(undefined);

  const [client, setClient] = useState<HostUpdateClient>();
  const canConnect =
    (connectionState === "ready" || connectionState === "incompatible") &&
    (clientOverride !== undefined || transport !== undefined);

  const showFailure = useCallback((caught: unknown, fallback: string, inspecting = false) => {
    const code = caught instanceof HostUpdateClientError ? caught.statusCode : undefined;
    const unsupported = code === 400 || code === 404 || code === 405 || code === 501;
    if (unsupported || code === 401 || code === 403) {
      setSnapshot(undefined);
      setStatus(undefined);
      setMessage(undefined);
      activeRequestIdRef.current = undefined;
      setCanRetryInspection(code === 401);
    } else if (inspecting) {
      setCanRetryInspection(true);
    }
    if (unsupported) setError(MANUAL_HOST_UPDATE_MESSAGE);
    else if (code === 403) {
      setError("This device does not have permission to manage updates on this computer.");
    } else setError(caught instanceof Error ? caught.message : fallback);
  }, []);

  const inspectHost = useCallback(() => {
    generation.current += 1;
    setCanRetryInspection(false);
    inFlightTapRef.current = false;
    setBusy(false);
    setSnapshot(undefined);
    setStatus(undefined);
    setError(undefined);
    setMessage(undefined);
    activeRequestIdRef.current = undefined;
    setClient(undefined);
    if (!canConnect) return;
    const attempt = generation.current;
    const refresh = async () => {
      let inspectedClient = clientOverride;
      if (transport !== undefined) {
        if (transport.hostId !== hostId) {
          setError("Octant could not verify the paired computer.");
          return;
        }
        const bound = (await transport.forInspection?.()) ?? transport;
        if (attempt !== generation.current) return;
        const read = props.readStanding ?? updateStanding;
        const standing = await read(bound).catch(() => undefined);
        if (attempt !== generation.current) return;
        if (standing === undefined) {
          setCanRetryInspection(true);
          setError("Could not verify access to this computer. Check for updates again.");
          return;
        }
        if (
          !standing.actsAsHostPerson ||
          (standing.accessLevel !== undefined && standing.accessLevel !== "full")
        ) {
          setError("Full access on this computer is required to manage updates.");
          return;
        }
        inspectedClient ??= createHostUpdateClient({
          baseUrl: MOBILE_PRODUCT_BASE_URL,
          fetch: createMobileProductFetch(bound),
          windowCapability: "",
        });
      }
      if (inspectedClient === undefined) return;
      const next = await inspectedClient.inspect();
      if (attempt !== generation.current) return;
      const compatibility = classifyAuthenticatedHostUpdate(
        next.capabilities,
        connectionState === "incompatible",
      );
      if (
        compatibility.kind !== "compatible" &&
        compatibility.kind !== "work-incompatible-management-supported"
      ) {
        setError(compatibility.message);
        return;
      }
      setClient(inspectedClient);
      if (next.status.state === "refused" || next.status.state === "failed") {
        setSnapshot(next);
        setStatus(next.status);
        setError(next.status.message ?? "Could not check for updates.");
        return;
      }
      const saved = await requestStore?.read(hostId).catch(() => undefined);
      if (attempt !== generation.current) return;
      let current = next.status;
      if (saved !== undefined) {
        const requestId = saved.requestId as AggregateId;
        current = await inspectedClient.update({ action: "status", requestId });
        if (attempt !== generation.current) return;
        if (current.state === "idle" || TERMINAL_STATES.has(current.state)) {
          await requestStore?.clear(hostId).catch(() => undefined);
        } else {
          activeRequestIdRef.current = requestId;
        }
      }
      if (attempt !== generation.current) return;
      if (compatibility.kind === "work-incompatible-management-supported")
        setMessage(compatibility.message);
      setSnapshot(next);
      setStatus(current);
    };
    void refresh().catch((caught: unknown) => {
      if (attempt !== generation.current) return;
      showFailure(caught, "Could not load update status.", true);
    });
  }, [
    canConnect,
    clientOverride,
    connectionState,
    hostId,
    props.readStanding,
    requestStore,
    showFailure,
    transport,
  ]);

  useEffect(() => {
    inspectHost();
    return () => {
      generation.current += 1;
    };
  }, [inspectHost]);

  const handleCheck = async () => {
    if (!canConnect || client === undefined || snapshot === undefined || inFlightTapRef.current)
      return;
    const attempt = generation.current;
    inFlightTapRef.current = true;
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    setStatus(undefined);
    const id = (props.generateId?.() ?? crypto.randomUUID()) as AggregateId;
    activeRequestIdRef.current = id;
    try {
      const next = await client.update({
        action: "prepare",
        requestId: id,
        expectedCurrentVersion: snapshot.runningVersion,
        ring: snapshot.policy.ring,
      });
      if (attempt !== generation.current) return;
      setStatus(next);
      if (next.state === "up-to-date") setMessage("Up to date.");
      else if (next.state === "refused" || next.state === "failed") {
        setError(next.message ?? "Could not check for updates.");
      }
    } catch (caught) {
      if (attempt === generation.current) showFailure(caught, "Could not check for updates.");
    } finally {
      if (attempt === generation.current) {
        inFlightTapRef.current = false;
        setBusy(false);
      }
    }
  };

  const handleUpdate = async (targetVersion: string) => {
    if (!canConnect || client === undefined || snapshot === undefined || inFlightTapRef.current)
      return;
    const attempt = generation.current;
    inFlightTapRef.current = true;
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    const reviewedId = activeRequestIdRef.current ?? status?.requestId;
    try {
      const fresh = await client.inspect({ forConfirmation: true });
      if (attempt !== generation.current) return;
      const refusal = hostUpdateOfferRefusal(
        snapshot,
        fresh,
        targetVersion,
        reviewedId,
        connectionState === "incompatible",
      );
      if (refusal !== undefined) {
        setSnapshot(undefined);
        setStatus(undefined);
        activeRequestIdRef.current = undefined;
        setCanRetryInspection(true);
        setError(refusal);
        return;
      }
      const id = reviewedId ?? ((props.generateId?.() ?? crypto.randomUUID()) as AggregateId);
      activeRequestIdRef.current = id;
      await requestStore?.save({
        requestId: String(id),
        hostId,
        targetVersion,
        startedAt: new Date().toISOString(),
      });
      if (attempt !== generation.current) return;
      const next = await client.update({
        action: "start",
        targetVersion,
        requestId: id,
        expectedCurrentVersion: snapshot.runningVersion,
        drain: { kind: "wait", minutes: 10 },
        ring: snapshot.policy.ring,
      });
      if (attempt !== generation.current) return;
      setStatus(next);
      if (TERMINAL_STATES.has(next.state)) {
        await requestStore?.clear(hostId).catch(() => undefined);
      } else {
        setMessage(`Updating to ${targetVersion}. Active work can finish before restart.`);
      }
    } catch (caught) {
      if (attempt === generation.current) showFailure(caught, "Could not start update.");
    } finally {
      if (attempt === generation.current) {
        inFlightTapRef.current = false;
        setBusy(false);
      }
    }
  };

  const handleMode = async (mode: HostUpdatePolicyMode) => {
    if (!canConnect || client === undefined || inFlightTapRef.current) return;
    const attempt = generation.current;
    inFlightTapRef.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const next = await client.setPolicy({ mode });
      if (attempt !== generation.current) return;
      const compatibility = classifyAuthenticatedHostUpdate(
        next.capabilities,
        connectionState === "incompatible",
      );
      if (
        compatibility.kind !== "compatible" &&
        compatibility.kind !== "work-incompatible-management-supported"
      ) {
        setSnapshot(undefined);
        setError(compatibility.message);
        return;
      }
      if (next.status.state === "refused" || next.status.state === "failed") setStatus(next.status);
      setSnapshot(next);
      setMessage(`Automatic updates set to ${MODE_LABELS[mode]}.`);
    } catch (caught) {
      if (attempt === generation.current) showFailure(caught, "Could not update policy.");
    } finally {
      if (attempt === generation.current) {
        inFlightTapRef.current = false;
        setBusy(false);
      }
    }
  };

  const styles = useMemo(
    () =>
      StyleSheet.create({
        card: {
          backgroundColor: colors.surface,
          borderRadius: mobileRadii.md,
          padding: mobileSpacing.md,
          gap: mobileSpacing.sm,
        },
        title: {
          ...mobileTypography.title,
          color: colors.textStrong,
        },
        meta: {
          ...mobileTypography.body,
          color: colors.textSecondary,
        },
        error: {
          ...mobileTypography.body,
          color: colors.danger,
        },
        row: {
          flexDirection: "row",
          flexWrap: "wrap",
          gap: mobileSpacing.xs,
        },
        button: {
          minHeight: 44,
          maxWidth: "100%",
          justifyContent: "center",
          paddingHorizontal: mobileSpacing.md,
          paddingVertical: mobileSpacing.sm,
          borderRadius: mobileRadii.sm,
          backgroundColor: colors.surfaceElevated ?? colors.background,
        },
        buttonDisabled: {
          opacity: 0.5,
        },
        buttonPrimary: {
          backgroundColor: colors.accent,
        },
        buttonText: {
          ...mobileTypography.body,
          color: colors.textPrimary,
          flexShrink: 1,
        },
        buttonPrimaryText: {
          color: colors.accentForeground,
        },
      }),
    [colors],
  );

  const availableVersion =
    status?.state === "update-available"
      ? status.toVersion
      : status?.state === "idle"
        ? snapshot?.availableVersion
        : undefined;
  const checkDisabled =
    !canConnect ||
    busy ||
    (snapshot === undefined ? !canRetryInspection : !snapshot.capabilities.canCheck);
  const checkButton = (
    <Pressable
      accessibilityLabel="Check for updates"
      accessibilityRole="button"
      accessibilityState={{ disabled: checkDisabled }}
      disabled={checkDisabled}
      onPress={snapshot === undefined ? inspectHost : () => void handleCheck()}
      style={[styles.button, checkDisabled ? styles.buttonDisabled : null]}
      testID={`mobile-host-updates-check-${hostId}`}
    >
      <Text style={styles.buttonText}>Check for updates</Text>
    </Pressable>
  );
  const updateDisabled =
    checkDisabled ||
    snapshot === undefined ||
    !snapshot.capabilities.canSelfUpdate ||
    snapshot.policy.mode === "pinned";

  return (
    <View
      accessibilityLabel={`Updates for ${hostLabel}`}
      style={styles.card}
      testID={`mobile-host-updates-${hostId}`}
    >
      <Text accessibilityRole="header" style={styles.title}>
        Updates
      </Text>
      {!canConnect ? (
        <Text style={styles.meta}>Connect to {hostLabel} to check or manage updates.</Text>
      ) : snapshot !== undefined ? (
        <>
          <Text style={styles.meta}>
            Octant {snapshot.runningVersion} · {channelNameForRing(snapshot.policy.ring)} ·{" "}
            {snapshot.capabilities.owner}
            {snapshot.workInFlightCount > 0 ? ` · ${snapshot.workInFlightCount} active` : " · idle"}
          </Text>
          {snapshot.capabilities.skipReason === undefined ? null : (
            <Text style={styles.meta}>{snapshot.capabilities.skipReason}</Text>
          )}
          <View style={styles.row}>
            {checkButton}
            {availableVersion !== undefined &&
            availableVersion !== snapshot.runningVersion &&
            !snapshot.quarantinedVersions.includes(availableVersion) ? (
              <Pressable
                accessibilityLabel={`Update to ${availableVersion}`}
                accessibilityRole="button"
                accessibilityState={{ disabled: updateDisabled }}
                disabled={updateDisabled}
                onPress={() => void handleUpdate(availableVersion)}
                style={[
                  styles.button,
                  styles.buttonPrimary,
                  updateDisabled ? styles.buttonDisabled : null,
                ]}
                testID={`mobile-host-updates-apply-${hostId}`}
              >
                <Text style={[styles.buttonText, styles.buttonPrimaryText]}>
                  Update to {availableVersion}
                </Text>
              </Pressable>
            ) : null}
          </View>
          <View style={styles.row}>
            {HOST_UPDATE_POLICY_MODES.map((mode) => {
              const active = snapshot.policy.mode === mode;
              const disabled = busy || !snapshot.capabilities.canChangePolicy;
              return (
                <Pressable
                  accessibilityLabel={`Automatic updates ${MODE_LABELS[mode]}`}
                  accessibilityRole="button"
                  accessibilityState={{ disabled, selected: active }}
                  disabled={disabled}
                  key={mode}
                  onPress={() => void handleMode(mode)}
                  style={[
                    styles.button,
                    active ? styles.buttonPrimary : null,
                    disabled ? styles.buttonDisabled : null,
                  ]}
                  testID={`mobile-host-updates-mode-${mode}`}
                >
                  <Text style={[styles.buttonText, active ? styles.buttonPrimaryText : null]}>
                    {MODE_LABELS[mode]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </>
      ) : canRetryInspection ? (
        checkButton
      ) : null}
      {message === undefined ? null : (
        <Text accessibilityLiveRegion="polite" style={styles.meta}>
          {message}
        </Text>
      )}
      {error === undefined ? null : (
        <Text accessibilityLiveRegion="polite" accessibilityRole="alert" style={styles.error}>
          {error}
        </Text>
      )}
    </View>
  );
}
