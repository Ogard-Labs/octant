import {
  createMobileProductFetch,
  MOBILE_PRODUCT_BASE_URL,
  readRemoteSessionStanding,
  type MobileRemoteTransport,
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
import { channelNameForRing, classifyHostCompatibility } from "@octant/domain";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useTheme } from "../../design-system";
import { mobileRadii, mobileSpacing, mobileTypography } from "../theme/tokens";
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
  readonly transport?: MobileRemoteTransport;
  readonly clientOverride?: HostUpdateClient;
  readonly requestStore?: HostUpdateRequestStore;
  readonly readStanding?: (
    transport: MobileRemoteTransport,
  ) => Promise<{ readonly actsAsHostPerson: boolean }>;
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
  const [authorized, setAuthorized] = useState<boolean>();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const [error, setError] = useState<string>();
  const inFlightTapRef = useRef(false);
  const activeRequestIdRef = useRef<AggregateId | undefined>(undefined);

  const client = useMemo(() => {
    if (clientOverride !== undefined) return clientOverride;
    if (transport === undefined) return undefined;
    return createHostUpdateClient({
      baseUrl: MOBILE_PRODUCT_BASE_URL,
      fetch: createMobileProductFetch(transport),
      windowCapability: "",
    });
  }, [clientOverride, transport]);

  const canConnect =
    (connectionState === "ready" || connectionState === "incompatible") && client !== undefined;

  const refresh = useCallback(async () => {
    if (!canConnect || client === undefined) return;
    setError(undefined);
    try {
      if (transport !== undefined && clientOverride === undefined) {
        const read = props.readStanding ?? (async (t) => await readRemoteSessionStanding(t));
        const standing = await read(transport).catch(() => ({ actsAsHostPerson: false }));
        setAuthorized(standing.actsAsHostPerson);
        if (!standing.actsAsHostPerson) {
          setMessage("Full access on this computer is required to manage updates.");
          return;
        }
      } else {
        setAuthorized(true);
      }

      const saved = await requestStore?.read(hostId).catch(() => undefined);
      if (saved !== undefined) {
        activeRequestIdRef.current = saved.requestId as AggregateId;
        const resumed = await client
          .update({ action: "status", requestId: saved.requestId as AggregateId })
          .catch(() => undefined);
        if (resumed !== undefined) {
          setStatus(resumed);
          if (TERMINAL_STATES.has(resumed.state)) {
            await requestStore?.clear(hostId).catch(() => undefined);
          }
        }
      }

      const next = await client.inspect();
      const compat = classifyHostCompatibility({
        identityVerified: true,
        revoked: false,
        authorizedForUpdate: true,
        clientWireVersion: 1,
        clientManagementApiVersion: 1,
        hostCapabilities: next.capabilities,
        hasVerifiedSshRoute: false,
      });
      if (compat.kind === "host-too-old-manual" || compat.kind === "client-too-old") {
        setError(compat.message);
        return;
      }
      setSnapshot(next);
      if (saved === undefined) setStatus(next.status);
    } catch (caught) {
      if (
        caught instanceof HostUpdateClientError &&
        (caught.statusCode === 401 || caught.statusCode === 403)
      ) {
        setAuthorized(false);
        setError("This device does not have permission to manage updates on this computer.");
      } else if (
        caught instanceof HostUpdateClientError &&
        (caught.statusCode === 400 || caught.statusCode === 404 || caught.statusCode === 501)
      ) {
        setError(
          "This computer is running an older version. Run `octant update` directly on it once.",
        );
      } else {
        setError(caught instanceof Error ? caught.message : "Could not load update status.");
      }
    }
  }, [canConnect, client, clientOverride, hostId, props.readStanding, requestStore, transport]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleCheck = async () => {
    if (!canConnect || client === undefined || snapshot === undefined || inFlightTapRef.current)
      return;
    inFlightTapRef.current = true;
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    const id = (props.generateId?.() ?? crypto.randomUUID()) as AggregateId;
    activeRequestIdRef.current = id;
    try {
      const next = await client.update({
        action: "prepare",
        requestId: id,
        expectedCurrentVersion: snapshot.runningVersion,
        ring: snapshot.policy.ring,
      });
      setStatus(next);
      if (next.state === "up-to-date") setMessage("Up to date.");
      else if (next.state === "refused" || next.state === "failed") {
        setError(next.message ?? "Could not check for updates.");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not check for updates.");
    } finally {
      inFlightTapRef.current = false;
      setBusy(false);
    }
  };

  const handleUpdate = async (targetVersion: string) => {
    if (!canConnect || client === undefined || snapshot === undefined || inFlightTapRef.current)
      return;
    inFlightTapRef.current = true;
    setBusy(true);
    setError(undefined);
    setMessage(undefined);
    const id =
      activeRequestIdRef.current ?? ((props.generateId?.() ?? crypto.randomUUID()) as AggregateId);
    activeRequestIdRef.current = id;
    try {
      await requestStore?.save({
        requestId: String(id),
        hostId,
        targetVersion,
        startedAt: new Date().toISOString(),
      });
      const next = await client.update({
        action: "start",
        requestId: id,
        expectedCurrentVersion: snapshot.runningVersion,
        drain: { kind: "wait", minutes: 10 },
        ring: snapshot.policy.ring,
      });
      setStatus(next);
      if (TERMINAL_STATES.has(next.state)) {
        await requestStore?.clear(hostId).catch(() => undefined);
      } else {
        setMessage(`Updating to ${targetVersion}. Active work can finish before restart.`);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not start update.");
    } finally {
      inFlightTapRef.current = false;
      setBusy(false);
    }
  };

  const handleMode = async (mode: HostUpdatePolicyMode) => {
    if (!canConnect || client === undefined || inFlightTapRef.current) return;
    inFlightTapRef.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const next = await client.setPolicy({ mode });
      setSnapshot(next);
      setMessage(`Automatic updates set to ${MODE_LABELS[mode]}.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update policy.");
    } finally {
      inFlightTapRef.current = false;
      setBusy(false);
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
    status?.state === "update-available" ? status.toVersion : snapshot?.availableVersion;
  const checkDisabled =
    !canConnect ||
    authorized === false ||
    busy ||
    snapshot === undefined ||
    !snapshot.capabilities.canCheck;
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
            <Pressable
              accessibilityLabel="Check for updates"
              accessibilityRole="button"
              accessibilityState={{ disabled: checkDisabled }}
              disabled={checkDisabled}
              onPress={() => void handleCheck()}
              style={[styles.button, checkDisabled ? styles.buttonDisabled : null]}
              testID={`mobile-host-updates-check-${hostId}`}
            >
              <Text style={styles.buttonText}>Check for updates</Text>
            </Pressable>
            {availableVersion !== undefined && availableVersion !== snapshot.runningVersion ? (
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
