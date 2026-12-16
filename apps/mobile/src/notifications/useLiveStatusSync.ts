import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  clearMobileLiveStatusToken,
  registerMobileLiveStatusToken,
  type MobileInboxRow,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { MobileThreadViews } from "@octant/contracts";
import type { MobileThreadArrangement } from "../inbox/threadArrangement";
import type { MobileHostHealth } from "../session/MobileHostSessionHub";
import type { MobileNotificationPermissionPort } from "./notificationPermissionPort";
import type { HostLiveStatusPreference, LiveStatusPreferencesStore } from "./liveStatusPreferences";
import type { ThreadCollection } from "../inbox/threadCollections";
import { buildMobileLiveStatusPayload, buildMobileWidgetSnapshot } from "./liveStatusSync";

/**
 * Keeps the backup-excluded Agent Activity widget snapshot, per-computer Live Activities (iOS), and ongoing
 * notifications (Android) synchronized with the app's live session and
 * per-computer "Live status" / "Show thread names" choices.
 *
 * Revoked, signed-out, or removed computers clear their Live Activity, ongoing
 * notification, live-status token, and widget rows immediately.
 */
export function useLiveStatusSync(input: {
  readonly collections?: ReadonlyArray<ThreadCollection>;
  readonly currentLists: ReadonlyMap<MobileRemoteTransport, number>;
  readonly viewsByHost?: ReadonlyMap<string, MobileThreadViews>;
  readonly enabled: boolean;
  readonly arrangement?: MobileThreadArrangement;
  readonly hosts: ReadonlyArray<{ readonly hostId: string; readonly label: string }>;
  readonly hostsLoaded: boolean;
  readonly health: ReadonlyArray<MobileHostHealth>;
  readonly rows: ReadonlyArray<MobileInboxRow>;
  readonly widgetFocus:
    | {
        readonly restricted: boolean;
        readonly rows: ReadonlyArray<MobileInboxRow>;
      }
    | undefined;
  readonly projectName: (row: MobileInboxRow) => string | undefined;
  readonly transportForHost: (hostId: string) => MobileRemoteTransport | undefined;
  readonly permission: MobileNotificationPermissionPort;
  readonly preferences: LiveStatusPreferencesStore;
}): void {
  const {
    collections,
    currentLists,
    viewsByHost,
    arrangement = "status",
    enabled,
    health,
    hosts,
    hostsLoaded,
    permission,
    preferences,
    projectName,
    rows,
    transportForHost,
  } = input;

  // Focus narrows the phone's widget. Per-computer Live Activities still
  // follow all active turns, just like updates delivered by the host.
  const widgetRows = input.widgetFocus?.rows ?? rows;
  const focusRestricted = input.widgetFocus?.restricted ?? false;
  const [prefList, setPrefList] = useState<ReadonlyArray<HostLiveStatusPreference>>([]);
  const sequenceRef = useRef(0);
  const activeLiveHosts = useRef(new Map<string, { readonly threadTitles: boolean }>());
  const liveTokensByHostRef = useRef(new Map<string, string>());
  const lastSyncedLiveRegRef = useRef(
    new Map<string, { readonly token: string; readonly threadTitles: boolean }>(),
  );
  const lastWidgetJson = useRef<string | undefined>(undefined);
  const transportForHostRef = useRef(transportForHost);
  transportForHostRef.current = transportForHost;
  const prefListRef = useRef(prefList);
  prefListRef.current = prefList;

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    const reload = () => {
      void preferences.list().then((entries) => {
        if (live) setPrefList(entries);
      });
    };
    reload();
    const unsubscribe = preferences.subscribe(reload);
    // Android has no cache until a widget is installed. Republish on
    // return from the launcher even if the thread list hasn't changed.
    const subscription =
      permission.platform === "android"
        ? AppState.addEventListener("change", (state) => {
            if (state === "active") {
              lastWidgetJson.current = undefined;
              reload();
            }
          })
        : undefined;
    return () => {
      live = false;
      subscription?.remove();
      unsubscribe();
    };
  }, [enabled, preferences, permission.platform]);

  // Forward iOS ActivityKit push token updates to the computer over its
  // authenticated session so the host can push live updates directly. Also
  // retain the latest token per computer so changing "Show thread names" on a
  // live-only device immediately re-registers the updated preference.
  useEffect(() => {
    if (!enabled || permission.subscribeLiveStatusPushToken === undefined) return;
    return permission.subscribeLiveStatusPushToken(({ hostId, token }) => {
      liveTokensByHostRef.current.set(hostId, token);
      const transport = transportForHostRef.current(hostId);
      if (transport === undefined) return;
      const pref = prefListRef.current.find((entry) => entry.hostId === hostId);
      if (pref?.liveStatus !== true) return;
      const threadTitles = pref.threadTitles === true;
      lastSyncedLiveRegRef.current.set(hostId, { token, threadTitles });
      void registerMobileLiveStatusToken({
        transport,
        platform: permission.platform,
        activityToken: token,
        threadTitles,
      }).catch(() => {
        lastSyncedLiveRegRef.current.delete(hostId);
      });
    });
  }, [enabled, permission]);

  useEffect(() => {
    if (!enabled || !hostsLoaded) return;
    let cancelled = false;
    const unauthorizedHosts = new Set(
      health.filter((entry) => entry.kind === "unauthorized").map((entry) => entry.hostId),
    );
    const activeHosts = hosts.filter((host) => !unauthorizedHosts.has(host.hostId));
    const activeHostIds = new Set(activeHosts.map((host) => host.hostId));

    // Clear any unauthorized or removed computer from Live Activities and widgets.
    for (const hostId of activeLiveHosts.current.keys()) {
      if (!activeHostIds.has(hostId)) {
        activeLiveHosts.current.delete(hostId);
        liveTokensByHostRef.current.delete(hostId);
        lastSyncedLiveRegRef.current.delete(hostId);
        void permission.endLiveStatus?.(hostId);
        void permission.removeWidgetHost?.(hostId);
      }
    }
    for (const hostId of unauthorizedHosts) {
      liveTokensByHostRef.current.delete(hostId);
      lastSyncedLiveRegRef.current.delete(hostId);
      void permission.endLiveStatus?.(hostId);
      void permission.removeWidgetHost?.(hostId);
      void preferences.remove(hostId);
    }

    const prefByHost = new Map(prefList.map((entry) => [entry.hostId, entry]));
    const nowMs = Date.now();

    // Re-sync live-status host registrations whenever `threadTitles` changes on
    // a live-only device (both iOS ActivityKit tokens and Android FCM tokens).
    for (const host of activeHosts) {
      const pref = prefByHost.get(host.hostId);
      const transport = transportForHost(host.hostId);
      if (pref?.liveStatus !== true || transport === undefined) continue;
      const threadTitles = pref.threadTitles === true;
      const knownToken = liveTokensByHostRef.current.get(host.hostId);
      if (knownToken !== undefined) {
        const last = lastSyncedLiveRegRef.current.get(host.hostId);
        if (last?.token !== knownToken || last.threadTitles !== threadTitles) {
          lastSyncedLiveRegRef.current.set(host.hostId, { token: knownToken, threadTitles });
          void registerMobileLiveStatusToken({
            transport,
            platform: permission.platform,
            activityToken: knownToken,
            threadTitles,
          }).catch(() => {
            lastSyncedLiveRegRef.current.delete(host.hostId);
          });
        }
      } else if (permission.platform === "android" && permission.available) {
        const hostId = host.hostId;
        void permission
          .getDevicePushToken()
          .then((token) => {
            if (cancelled || token === undefined) return;
            liveTokensByHostRef.current.set(hostId, token);
            const last = lastSyncedLiveRegRef.current.get(hostId);
            if (last?.token === token && last.threadTitles === threadTitles) return;
            lastSyncedLiveRegRef.current.set(hostId, { token, threadTitles });
            void registerMobileLiveStatusToken({
              transport,
              platform: "android",
              activityToken: token,
              threadTitles,
            }).catch(() => {
              lastSyncedLiveRegRef.current.delete(hostId);
            });
          })
          .catch(() => undefined);
      }
    }

    // Another computer's refresh or a preference change cannot renew a deadline.
    const currentHosts = activeHosts.flatMap((host) => {
      const source = transportForHost(host.hostId);
      const readAt = source && currentLists.get(source);
      return readAt !== undefined &&
        health.some((entry) => entry.hostId === host.hostId && entry.kind === "ready")
        ? [{ ...host, readAt }]
        : [];
    });
    const snapshot = buildMobileWidgetSnapshot({
      arrangement,
      viewsByHost,
      collections,
      hosts: currentHosts,
      rows: widgetRows,
      projectName,
      threadTitlesForHost: (hostId) => prefByHost.get(hostId)?.threadTitles === true,
      nowMs,
    });
    const comparable = JSON.stringify({
      focusRestricted,
      arrangement,
      hosts: snapshot.hosts,
      collections: snapshot.collections,
      filters: snapshot.filters,
    });
    if (comparable !== lastWidgetJson.current) {
      lastWidgetJson.current = comparable;
      void permission.writeWidgetSnapshot?.(JSON.stringify({ ...snapshot, focusRestricted }));
    }

    // Update or end per-computer Live Activities / Android ongoing notifications.
    for (const host of activeHosts) {
      const pref = prefByHost.get(host.hostId);
      const optedIn = pref?.liveStatus === true;
      if (!optedIn) {
        liveTokensByHostRef.current.delete(host.hostId);
        lastSyncedLiveRegRef.current.delete(host.hostId);
        if (activeLiveHosts.current.has(host.hostId)) {
          activeLiveHosts.current.delete(host.hostId);
          void permission.endLiveStatus?.(host.hostId);
          const transport = transportForHost(host.hostId);
          if (transport !== undefined) {
            void clearMobileLiveStatusToken(transport).catch(() => undefined);
          }
        }
        continue;
      }

      // A cached list or a disconnected computer must never renew the stale deadline.
      const current = currentHosts.find((entry) => entry.hostId === host.hostId);
      if (!current) {
        // If names were just hidden, remove the previous activity even while offline.
        if (!pref.threadTitles && activeLiveHosts.current.get(host.hostId)?.threadTitles) {
          activeLiveHosts.current.delete(host.hostId);
          void permission.endLiveStatus?.(host.hostId);
        }
        continue;
      }
      sequenceRef.current += 1;
      const { payload, hasActiveTurn } = buildMobileLiveStatusPayload({
        hostId: host.hostId,
        computerName: host.label,
        rows,
        projectName,
        threadTitles: pref.threadTitles === true,
        sequence: sequenceRef.current,
        nowMs: current.readAt,
      });

      if (!hasActiveTurn && !activeLiveHosts.current.has(host.hostId)) {
        // Live Activities start when the person has an active turn.
        continue;
      }
      if (!hasActiveTurn && payload.rows.length === 0 && activeLiveHosts.current.has(host.hostId)) {
        activeLiveHosts.current.delete(host.hostId);
        void permission.endLiveStatus?.(host.hostId);
        continue;
      }

      activeLiveHosts.current.set(host.hostId, { threadTitles: pref.threadTitles });
      void permission.updateLiveStatus?.(host.hostId, JSON.stringify(payload));
    }
    return () => {
      cancelled = true;
    };
  }, [
    currentLists,
    arrangement,
    collections,
    viewsByHost,
    enabled,
    health,
    hosts,
    hostsLoaded,
    permission,
    prefList,
    preferences,
    projectName,
    rows,
    widgetRows,
    focusRestricted,
    transportForHost,
  ]);
}
