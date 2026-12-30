import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  clearMobileLiveStatusToken,
  MobileInboxFailure,
  readMobilePushStatus,
  registerMobileLiveStatusToken,
  type MobileInboxRow,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import type { MobileThreadViews, RemoteLiveStatusDelivery } from "@octant/contracts";
import { LIVE_STATUS_LIMITS } from "@octant/domain/push-notification-policy";
import type { MobileHostRegistry } from "../hosts/HostRegistry";
import type { MobileThreadArrangement } from "../inbox/threadArrangement";
import type { MobileHostHealth } from "../session/MobileHostSessionHub";
import {
  allowAndroidLiveStatusHost,
  drainPendingNativeForgets,
  rollbackAndroidLiveStatusHost,
} from "./enablePhoneNotifications";
import type { MobileNotificationPermissionPort } from "./notificationPermissionPort";
import {
  followsLiveStatus,
  hostSendsLiveStatus,
  type HostLiveStatusPreference,
  type LiveStatusPreferencesStore,
} from "./liveStatusPreferences";
import { liveStatusStarts } from "./liveStatusStarts";
import type { PushRegistrationBook } from "./pushRegistrationBook";
import type { ThreadCollection } from "../inbox/threadCollections";
import {
  buildMobileLiveStatusPayload,
  buildMobileWidgetSnapshot,
  liveStatusComputerName,
} from "./liveStatusSync";

/** What the phone last told a computer about its live status. */
interface SyncedRegistration {
  readonly activityToken: string | undefined;
  readonly startToken: string | undefined;
  readonly threadTitles: boolean;
}

/**
 * What each computer last told this phone, for the widget's rows while it is
 * out of reach. Kept for the run of the app: a lock removes every screen, and
 * opening Octant again must not empty the widget until a computer answers.
 */
const lastHeard = new Map<
  string,
  { readonly readAt: number; readonly views: MobileThreadViews | undefined }
>();

/** How long a refused or unanswered request waits before it is made again. */
const RETRY_AFTER_MS = 30_000;

/**
 * The token a computer starts this phone's Live Activity with. Not ready
 * until the system was asked, so the phone draws no card it would then have
 * to replace.
 */
interface StartToken {
  readonly ready: boolean;
  readonly token?: string;
}

/** What the system answered; the same object when that is nothing new. */
function answeredStartToken(current: StartToken, token: string | undefined): StartToken {
  return current.ready && current.token === token
    ? current
    : { ready: true, ...(token === undefined ? {} : { token }) };
}

/** The set without one entry; the same object when it never held it. */
function without(set: ReadonlySet<string>, entry: string): ReadonlySet<string> {
  if (!set.has(entry)) return set;
  const next = new Set(set);
  next.delete(entry);
  return next;
}

/** The map without one key; the same object when it never held it. */
function withoutKey<V>(map: ReadonlyMap<string, V>, key: string): ReadonlyMap<string, V> {
  if (!map.has(key)) return map;
  const next = new Map(map);
  next.delete(key);
  return next;
}

/**
 * Keeps the backup-excluded Agent Activity widget snapshot, per-computer Live Activities (iOS), and ongoing
 * notifications (Android) synchronized with the app's live session and
 * per-computer "Live status" / "Show thread names" choices.
 *
 * Live status requires a saved yes for this computer. Android also needs
 * system notification permission. Ordinary alerts do not grant either choice.
 *
 * An iPhone that a computer can start the Live Activity on hands that computer
 * its start token and then draws no card of its own for it: the computer
 * starts, updates and ends the one card, with Octant open or closed.
 *
 * A computer that sends through a notification service follows no card before
 * the person has turned notifications on for it, so until then the phone draws
 * its own and hands over no token. Turning them on asks the computer again.
 *
 * A card the phone draws itself follows the computer's rule, so the two never
 * disagree: it starts for work that is running or waiting, and goes once
 * nothing has been for 15 minutes. One the computer ended, or the person
 * swiped away, is not drawn again for work that has rested.
 *
 * Revoked, signed-out, or removed computers clear their Live Activity, ongoing
 * notification, live-status token, and widget rows immediately.
 *
 * A computer told to show thread names on a card it starts goes on doing so
 * until it hears otherwise. While one the person has hidden them from cannot
 * be reached, the system side stops following it, which ends its cards.
 */
export function useLiveStatusSync(input: {
  readonly collections?: ReadonlyArray<ThreadCollection>;
  readonly currentLists: ReadonlyMap<MobileRemoteTransport, number>;
  /** False while the phone's own kept list is still being read. */
  readonly keptListRead?: boolean;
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
  /** Authoritative paired-computer store, checked before clearing native forgotten-host blocks. */
  readonly registry?: Pick<MobileHostRegistry, "get"> | undefined;
  /** Which computers notifications come on for while Octant is open. */
  readonly registrations?:
    | (Pick<PushRegistrationBook, "onTurnedOn"> &
        Partial<
          Pick<
            PushRegistrationBook,
            | "lifecycle"
            | "list"
            | "subscribe"
            | "isHostRemoving"
            | "clearHostRemoving"
            | "removingHosts"
            | "getHostGeneration"
            | "listPendingNativeForgets"
            | "markPendingNativeForget"
            | "clearPendingNativeForget"
          >
        >)
    | undefined;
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
    registrations,
    registry,
    rows,
    transportForHost,
  } = input;

  // Focus narrows the phone's widget. Per-computer Live Activities still
  // follow all active turns, just like updates delivered by the host.
  const widgetRows = input.widgetFocus?.rows ?? rows;
  const focusRestricted = input.widgetFocus?.restricted ?? false;
  const keptListRead = input.keptListRead ?? true;
  // Undefined until the stored choices are read: a computer whose live status
  // was turned off must not be followed for the moment before that.
  const [prefList, setPrefList] = useState<ReadonlyArray<HostLiveStatusPreference>>();
  // Delivery capability matters only after the person opts in.
  const [sendsByHost, setSendsByHost] = useState<ReadonlyMap<string, boolean>>(new Map());
  // What each computer answered when this phone last registered with it.
  const [deliveryByHost, setDeliveryByHost] = useState<
    ReadonlyMap<string, RemoteLiveStatusDelivery | "unanswered">
  >(new Map());
  const [startToken, setStartToken] = useState<StartToken>({ ready: false });
  // Bumped when the app comes forward, to ask each computer again.
  const [openings, setOpenings] = useState(0);
  // Bumped when notifications come on for a computer, to ask that one again.
  const [turnedOn, setTurnedOn] = useState(0);
  // A pending withdrawal on Android still owes the computer a clear and keeps
  // the computer forgotten locally until it finishes; live status waits for it.
  const [bookChanges, setBookChanges] = useState(0);
  // A saved choice or token can outlive Android's notification permission.
  // Wait for a fresh answer on return from Settings, choice changes, and
  // registration book changes.
  const [androidAccess, setAndroidAccess] = useState<{
    readonly openings: number;
    readonly turnedOn: number;
    readonly bookChanges: number;
    readonly choices: typeof prefList;
    readonly granted: boolean;
  }>();
  const { platform, getStatus } = permission;
  useEffect(() => {
    if (!enabled || platform !== "android" || prefList === undefined) return;
    let current = true;
    void getStatus()
      .catch(() => "undetermined" as const)
      .then((status) => {
        if (current)
          setAndroidAccess({
            openings,
            turnedOn,
            bookChanges,
            choices: prefList,
            granted: status === "granted",
          });
      });
    return () => {
      current = false;
    };
  }, [enabled, platform, getStatus, openings, turnedOn, bookChanges, prefList]);
  const allowed =
    platform !== "android"
      ? true
      : androidAccess?.openings === openings &&
          androidAccess.turnedOn === turnedOn &&
          androidAccess.bookChanges === bookChanges &&
          androidAccess.choices === prefList
        ? androidAccess.granted
        : undefined;
  const [forgetPendingHosts, setForgetPendingHosts] = useState<ReadonlySet<string> | undefined>(
    () => (registrations?.list === undefined ? new Set() : undefined),
  );
  const [pendingNativeForgetHosts, setPendingNativeForgetHosts] = useState<
    ReadonlySet<string> | undefined
  >(() => (registrations?.listPendingNativeForgets === undefined ? new Set() : undefined));
  // Bumped once Android native eligibility is restored for a followed computer.
  const [nativeAllowedTick, setNativeAllowedTick] = useState(0);
  // Bumped when a card's quiet time is up, so it is ended with nothing else happening.
  const [idleChecks, setIdleChecks] = useState(0);
  // Computers told to show thread names on a card they start, until one
  // answers a registration without them. Kept for this run of the app only.
  const [namesTold, setNamesTold] = useState<ReadonlySet<string>>(new Set());

  const mountedRef = useRef(true);
  const eligibleAndroidHostsRef = useRef<ReadonlySet<string>>(new Set());
  const nativeAllowedHostsRef = useRef(new Set<string>());
  const allowingHostsRef = useRef(new Map<string, symbol>());
  const allowFailedRef = useRef(
    new Map<
      string,
      {
        readonly opening: number;
        readonly bookChanges: number;
        readonly turnedOn: number;
        readonly choices: typeof prefList;
        readonly retryAt: number;
      }
    >(),
  );
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      eligibleAndroidHostsRef.current = new Set();
    };
  }, []);
  useEffect(() => {
    if (!enabled) return;
    return registrations?.subscribe?.((change) => {
      if (platform === "android") {
        // A withdrawal, opt-out, or failed native rollback may have added or
        // queued a computer for the native forgotten-host list, so live status
        // must allow it again once clear and still followed.
        if (change === undefined) {
          nativeAllowedHostsRef.current.clear();
        } else if (change.kind === "book" || change.kind === "pending-native-forget") {
          nativeAllowedHostsRef.current.delete(change.hostId);
        } else if (change.kind === "paired") {
          nativeAllowedHostsRef.current.delete(change.hostId);
          allowingHostsRef.current.delete(change.hostId);
          allowFailedRef.current.delete(change.hostId);
        }
      }
      setBookChanges((count) => count + 1);
    });
  }, [enabled, platform, registrations]);
  useEffect(() => {
    if (!enabled || platform !== "android") return;
    if (registrations?.list === undefined) {
      setForgetPendingHosts((current) => (current?.size === 0 ? current : new Set()));
      return;
    }
    let live = true;
    void registrations.list().then(
      (entries) => {
        if (!live) return;
        const pending = new Set(
          entries.filter((entry) => entry.forgetPending === true).map((entry) => entry.hostId),
        );
        setForgetPendingHosts((current) =>
          current !== undefined &&
          current.size === pending.size &&
          [...pending].every((id) => current.has(id))
            ? current
            : pending,
        );
      },
      () => {
        if (!live) return;
        setForgetPendingHosts(undefined);
      },
    );
    return () => {
      live = false;
    };
  }, [enabled, platform, registrations, openings, bookChanges]);
  useEffect(() => {
    if (!enabled || platform !== "android") return;
    if (registrations?.listPendingNativeForgets === undefined) {
      setPendingNativeForgetHosts((current) => (current?.size === 0 ? current : new Set()));
      return;
    }
    let live = true;
    void registrations.listPendingNativeForgets().then(
      (entries) => {
        if (!live) return;
        const pending = new Set(entries.map((entry) => entry.hostId));
        setPendingNativeForgetHosts((current) =>
          current !== undefined &&
          current.size === pending.size &&
          [...pending].every((id) => current.has(id))
            ? current
            : pending,
        );
      },
      () => {
        if (!live) return;
        setPendingNativeForgetHosts(undefined);
      },
    );
    return () => {
      live = false;
    };
  }, [enabled, platform, registrations, openings, bookChanges]);
  useEffect(() => {
    if (!enabled || platform !== "android") return;
    if (
      registrations?.lifecycle === undefined ||
      registrations.listPendingNativeForgets === undefined
    ) {
      return;
    }
    void drainPendingNativeForgets({
      book: {
        lifecycle: registrations.lifecycle,
        ...(registrations.getHostGeneration === undefined
          ? {}
          : { getHostGeneration: registrations.getHostGeneration }),
        listPendingNativeForgets: registrations.listPendingNativeForgets,
        ...(registrations.clearPendingNativeForget === undefined
          ? {}
          : { clearPendingNativeForget: registrations.clearPendingNativeForget }),
      },
      permission,
    });
  }, [enabled, platform, registrations, permission, openings]);

  const sequenceRef = useRef(0);
  const activeLiveHosts = useRef(new Map<string, { readonly threadTitles: boolean }>());
  // Computers whose card from before this opening was looked for.
  const cardSoughtRef = useRef(new Set<string>());
  // When each computer with a card of the phone's own was first seen with
  // nothing working or waiting.
  const idleSinceRef = useRef(new Map<string, number>());
  const liveTokensByHostRef = useRef(new Map<string, string>());
  const lastSyncedLiveRegRef = useRef(new Map<string, SyncedRegistration>());
  const retryAtRef = useRef(new Map<string, number>());
  const askedRef = useRef(
    new Map<string, { readonly transport: MobileRemoteTransport; readonly opening: number }>(),
  );
  const clearedRef = useRef(new Map<string, MobileRemoteTransport>());
  // Computers that refused this phone's registration, and when they were asked.
  const refusedRef = useRef(
    new Map<string, { readonly transport: MobileRemoteTransport; readonly opening: number }>(),
  );
  const lastWidgetJson = useRef<string | undefined>(undefined);
  const lastFollowedJson = useRef<string | undefined>(undefined);
  const writtenHosts = useRef(new Set<string>());
  const writeSequence = useRef(0);
  const pendingWrite = useRef(Promise.resolve());
  const retryWrite = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const clearTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const timers = clearTimers.current;
    return () => {
      clearTimeout(retryWrite.current);
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
    };
  }, []);
  const lastNamesJson = useRef<string | undefined>(undefined);
  const transportForHostRef = useRef(transportForHost);
  transportForHostRef.current = transportForHost;
  const prefListRef = useRef(prefList);
  prefListRef.current = prefList;
  const sendsByHostRef = useRef(sendsByHost);
  sendsByHostRef.current = sendsByHost;
  const startTokenRef = useRef(startToken);
  startTokenRef.current = startToken;
  const openingsRef = useRef(openings);
  openingsRef.current = openings;

  // Registers with one computer and keeps its answer. Stable across renders:
  // everything it reads comes through refs or its arguments.
  const registerRef = useRef(
    (
      hostId: string,
      transport: MobileRemoteTransport,
      registration: SyncedRegistration,
      platform: "ios" | "android",
    ): void => {
      lastSyncedLiveRegRef.current.set(hostId, registration);
      // Counted from the moment it is sent, since an answer that is lost may
      // still have been taken.
      if (registration.startToken !== undefined && registration.threadTitles) {
        setNamesTold((current) => (current.has(hostId) ? current : new Set(current).add(hostId)));
      }
      // An answer to the latest registration says what the computer now
      // shows; one that refuses it says the computer sends nothing at all.
      const heard = (refused: boolean) => {
        if (lastSyncedLiveRegRef.current.get(hostId) !== registration) return;
        if (refused || !registration.threadTitles) {
          setNamesTold((current) => without(current, hostId));
        }
      };
      void registerMobileLiveStatusToken({
        transport,
        platform,
        ...(registration.activityToken === undefined
          ? {}
          : { activityToken: registration.activityToken }),
        ...(registration.startToken === undefined
          ? {}
          : { pushToStartToken: registration.startToken }),
        threadTitles: registration.threadTitles,
      })
        .then((receipt) => {
          heard(false);
          return receipt.delivery ?? ("unanswered" as const);
        })
        .catch((error: unknown) => {
          if (error instanceof MobileInboxFailure && error.category === "rejected") {
            heard(true);
            if (lastSyncedLiveRegRef.current.get(hostId) !== registration)
              return "unanswered" as const;
            // The computer follows no live status for this phone. Asking again
            // every half minute would change nothing: it is asked once per
            // connection and when the app comes forward, as its status is.
            refusedRef.current.set(hostId, { transport, opening: openingsRef.current });
            return "none" as const;
          }
          if (lastSyncedLiveRegRef.current.get(hostId) === registration) {
            lastSyncedLiveRegRef.current.delete(hostId);
            retryAtRef.current.set(hostId, Date.now() + RETRY_AFTER_MS);
          }
          return "unanswered" as const;
        })
        .then((delivery) => {
          if (transportForHostRef.current(hostId) !== transport) {
            // The answer came over a connection this computer no longer has.
            // The one that replaced it registers again: until it answers,
            // nothing says who starts the card.
            if (lastSyncedLiveRegRef.current.get(hostId) === registration) {
              lastSyncedLiveRegRef.current.delete(hostId);
              refusedRef.current.delete(hostId);
              setDeliveryByHost((current) => {
                const next = new Map(current);
                next.delete(hostId);
                return next;
              });
            }
            return;
          }
          if (!followsLiveStatus(prefListRef.current?.find((entry) => entry.hostId === hostId)))
            return;
          liveStatusStarts.set(hostId, delivery === "unanswered" ? undefined : delivery);
          setDeliveryByHost((current) =>
            current.get(hostId) === delivery ? current : new Map(current).set(hostId, delivery),
          );
        });
    },
  );

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    let read = 0;
    const reload = () => {
      const sequence = ++read;
      // A locked vault grants no current permission. Leave the choices
      // intact and read them again when the phone returns to the app.
      void preferences
        .list()
        .catch(() => [])
        .then((entries) => {
          if (live && sequence === read) setPrefList(entries);
        });
    };
    reload();
    const unsubscribe = preferences.subscribe(reload);
    // Android has no cache until a widget is installed. Republish on
    // return from the launcher even if the thread list hasn't changed.
    // React Native's web build answers nothing where there is no document.
    const subscription: { readonly remove: () => void } | undefined = AppState.addEventListener(
      "change",
      (state) => {
        if (state !== "active") return;
        setOpenings((count) => count + 1);
        if (permission.platform === "android") {
          lastWidgetJson.current = undefined;
        }
        reload();
      },
    );
    return () => {
      live = false;
      subscription?.remove();
      unsubscribe();
    };
  }, [enabled, preferences, permission.platform]);

  // What a computer answered before notifications were on may no longer hold:
  // one that sends through a service had to leave this phone's card alone.
  useEffect(() => {
    if (!enabled) return;
    return registrations?.onTurnedOn((hostId) => {
      askedRef.current.delete(hostId);
      refusedRef.current.delete(hostId);
      retryAtRef.current.delete(hostId);
      retryAtRef.current.delete(`status ${hostId}`);
      lastSyncedLiveRegRef.current.delete(hostId);
      setTurnedOn((count) => count + 1);
    });
  }, [enabled, registrations]);

  // The token a computer starts this phone's Live Activity with, where the
  // phone has one, and each later change of it. Read by the port's own
  // functions, so a port handed over as a new object each render asks once.
  const startSupported = permission.liveStatusStartSupported === true;
  const readStartToken = permission.getLiveStatusStartToken;
  const subscribeStartToken = permission.subscribeLiveStatusStartToken;
  useEffect(() => {
    if (!enabled) return;
    if (!startSupported || readStartToken === undefined) {
      setStartToken((current) => answeredStartToken(current, undefined));
      return;
    }
    let live = true;
    void readStartToken()
      .catch(() => undefined)
      .then((token) => {
        if (!live) return;
        // A token the system announced meanwhile is the newer one.
        setStartToken((current) =>
          current.token === undefined ? answeredStartToken(current, token) : current,
        );
      });
    const unsubscribe = subscribeStartToken?.((token) => {
      if (live) setStartToken((current) => answeredStartToken(current, token));
    });
    return () => {
      live = false;
      unsubscribe?.();
    };
  }, [enabled, startSupported, readStartToken, subscribeStartToken]);

  // Forward iOS ActivityKit push token updates to the computer over its
  // authenticated session so the host can push live updates directly. Also
  // retain the latest token per computer so changing "Show thread names" on a
  // live-only device immediately re-registers the updated preference.
  useEffect(() => {
    if (
      !enabled ||
      permission.platform !== "ios" ||
      permission.subscribeLiveStatusPushToken === undefined
    )
      return;
    return permission.subscribeLiveStatusPushToken(({ hostId, token }) => {
      const transport = transportForHostRef.current(hostId);
      if (transport === undefined) return;
      const pref = prefListRef.current?.find((entry) => entry.hostId === hostId);
      const sends = sendsByHostRef.current.get(hostId);
      if (
        !permission.available ||
        !followsLiveStatus(pref) ||
        sends !== true ||
        !writtenHosts.current.has(hostId)
      )
        return;
      liveTokensByHostRef.current.set(hostId, token);
      registerRef.current(
        hostId,
        transport,
        {
          activityToken: token,
          startToken: startTokenRef.current.token,
          threadTitles: pref?.threadTitles === true,
        },
        permission.platform,
      );
    });
  }, [enabled, permission]);

  useEffect(() => {
    if (!enabled || !hostsLoaded) {
      eligibleAndroidHostsRef.current = new Set();
      return;
    }
    let cancelled = false;
    const pairedHostIds = new Set(hosts.map((host) => host.hostId));
    // Once a removed computer has left the paired list, drop its in-memory
    // removal guard so a later fresh pairing of the same computer works cleanly.
    const removingHosts = registrations?.removingHosts?.();
    if (removingHosts !== undefined) {
      for (const hostId of removingHosts) {
        if (!pairedHostIds.has(hostId)) {
          registrations?.clearHostRemoving?.(hostId);
        }
      }
    }
    const unauthorizedHosts = new Set(
      health.filter((entry) => entry.kind === "unauthorized").map((entry) => entry.hostId),
    );
    const activeHosts = hosts.filter(
      (host) =>
        !unauthorizedHosts.has(host.hostId) &&
        registrations?.isHostRemoving?.(host.hostId) !== true,
    );
    const activeHostIds = new Set(activeHosts.map((host) => host.hostId));
    const forgetSession = (hostId: string) => {
      lastHeard.delete(hostId);
      liveTokensByHostRef.current.delete(hostId);
      lastSyncedLiveRegRef.current.delete(hostId);
      nativeAllowedHostsRef.current.delete(hostId);
      allowingHostsRef.current.delete(hostId);
      allowFailedRef.current.delete(hostId);
      retryAtRef.current.delete(hostId);
      retryAtRef.current.delete(`status ${hostId}`);
      clearTimeout(clearTimers.current.get(hostId));
      clearTimers.current.delete(hostId);
      cardSoughtRef.current.delete(hostId);
      askedRef.current.delete(hostId);
      clearedRef.current.delete(hostId);
      refusedRef.current.delete(hostId);
      liveStatusStarts.set(hostId, undefined);
      setNamesTold((current) => without(current, hostId));
      setSendsByHost((current) => withoutKey(current, hostId));
      setDeliveryByHost((current) => withoutKey(current, hostId));
    };

    // Clear any unauthorized or removed computer from Live Activities and
    // widgets, and forget what this phone told it and what it answered,
    // whoever drew its card: a computer paired again is asked afresh and
    // registered with at once, and until it answers the phone draws no card.
    const tracked = new Set([
      ...activeLiveHosts.current.keys(),
      ...lastSyncedLiveRegRef.current.keys(),
      ...liveTokensByHostRef.current.keys(),
      ...askedRef.current.keys(),
      ...clearedRef.current.keys(),
      ...refusedRef.current.keys(),
      ...namesTold,
      ...sendsByHost.keys(),
      ...deliveryByHost.keys(),
    ]);
    for (const hostId of tracked) {
      if (activeHostIds.has(hostId)) continue;
      activeLiveHosts.current.delete(hostId);
      forgetSession(hostId);
      void permission.endLiveStatus?.(hostId);
      void permission.removeWidgetHost?.(hostId);
    }
    for (const hostId of unauthorizedHosts) {
      forgetSession(hostId);
      void permission.endLiveStatus?.(hostId);
      void permission.removeWidgetHost?.(hostId);
      // Signed out, or told so before the computer proved who it is, which
      // can pass. Drop the on choice and name sharing. Keep an explicit off.
      const pref = prefList?.find((entry) => entry.hostId === hostId);
      if (pref !== undefined && (pref.threadTitles || pref.liveStatus === true)) {
        void preferences.set(hostId, {
          threadTitles: false,
          ...(pref.liveStatus === true ? { liveStatus: null } : {}),
        });
      }
    }

    // A computer that sends through a notification service leaves its name out
    // of a card, and the system side draws the one kept here in its place.
    const names = Object.fromEntries(
      activeHosts.flatMap((host) => {
        const name = liveStatusComputerName(host.label);
        return name === undefined ? [] : [[host.hostId, name]];
      }),
    );
    const namesJson = JSON.stringify(names);
    if (namesJson !== lastNamesJson.current && permission.setComputerNames) {
      lastNamesJson.current = namesJson;
      void permission.setComputerNames(names).then((written) => {
        if (!written && lastNamesJson.current === namesJson) lastNamesJson.current = undefined;
      });
    }

    const prefByHost = new Map((prefList ?? []).map((entry) => [entry.hostId, entry]));
    const nowMs = Date.now();
    // Unread preferences are not a decision. Once read, no choice means off
    // even offline. An opted-in phone waits for the delivery capability.
    const follows = (hostId: string): boolean | undefined => {
      if (prefList === undefined) return undefined;
      if (!followsLiveStatus(prefByHost.get(hostId))) return false;
      const localCard = permission.platform === "ios" && permission.liveStatusSupported === true;
      if (!permission.available) return localCard;
      if (allowed !== true) return allowed;
      const sends = sendsByHost.get(hostId);
      if (sends === undefined) return undefined;
      return sends || localCard;
    };
    const drawnHereOnly = (hostId: string): boolean =>
      (!permission.available || sendsByHost.get(hostId) === false) && follows(hostId) === true;

    // Another computer's refresh or a preference change cannot renew a deadline.
    const currentHosts = activeHosts.flatMap((host) => {
      const source = transportForHost(host.hostId);
      const readAt = source && currentLists.get(source);
      return readAt !== undefined &&
        health.some((entry) => entry.hostId === host.hostId && entry.kind === "ready")
        ? [{ ...host, readAt }]
        : [];
    });
    // A computer told to show thread names on a card it starts, which the
    // person has hidden them from since, and which cannot be told now.
    const namesUnheard = (hostId: string) =>
      namesTold.has(hostId) &&
      prefByHost.get(hostId)?.threadTitles !== true &&
      !currentHosts.some((host) => host.hostId === hostId);

    if (prefList !== undefined) {
      // A card a computer starts arrives with Octant closed, so the system side
      // keeps the computers that may have one. A choice to turn live status
      // off, or the computer going, takes a computer out of it. So do names
      // hidden from a computer that cannot be told: the system side then ends
      // its cards, and any it starts, until it answers. The one it kept on
      // its channel does not come back; its next card starts as usual.
      const followed = activeHosts
        .filter(
          (host) => followsLiveStatus(prefByHost.get(host.hostId)) && !namesUnheard(host.hostId),
        )
        .map((host) => host.hostId);
      followed.sort();
      const followedJson = JSON.stringify(followed);
      if (followedJson !== lastFollowedJson.current) {
        lastFollowedJson.current = followedJson;
        const sequence = ++writeSequence.current;
        clearTimeout(retryWrite.current);
        // Never draw a first card or forward a token ahead of native consent.
        const target = new Set(followed);
        if (!permission.setLiveStatusHosts) {
          writtenHosts.current = target;
        } else {
          for (const id of writtenHosts.current)
            if (!target.has(id)) writtenHosts.current.delete(id);
          const write = permission.setLiveStatusHosts;
          pendingWrite.current = pendingWrite.current
            .then(() => sequence === writeSequence.current && write(followed))
            .catch(() => false)
            .then((written) => {
              if (!mountedRef.current || sequence !== writeSequence.current) return;
              if (written) {
                writtenHosts.current = target;
                setNativeAllowedTick((tick) => tick + 1);
              } else {
                lastFollowedJson.current = undefined;
                retryWrite.current = setTimeout(
                  () => setNativeAllowedTick((tick) => tick + 1),
                  RETRY_AFTER_MS,
                );
              }
            });
        }
      }

      // Discover delivery only for opted-in computers. Disabling Live status
      // invalidates even a capability check that is still in flight.
      for (const host of activeHosts) {
        if (!followsLiveStatus(prefByHost.get(host.hostId))) {
          askedRef.current.delete(host.hostId);
          if (sendsByHost.has(host.hostId))
            setSendsByHost((current) => withoutKey(current, host.hostId));
          continue;
        }
        const transport = transportForHost(host.hostId);
        if (!permission.available || transport === undefined) continue;
        const asked = askedRef.current.get(host.hostId);
        if (asked?.transport === transport && asked.opening === openings) continue;
        if ((retryAtRef.current.get(`status ${host.hostId}`) ?? 0) > nowMs) continue;
        const hostId = host.hostId;
        const request = { transport, opening: openings };
        askedRef.current.set(hostId, request);
        void readMobilePushStatus(transport).then((status) => {
          if (
            askedRef.current.get(hostId) !== request ||
            transportForHostRef.current(hostId) !== transport
          )
            return;
          const sends = hostSendsLiveStatus(status, permission.platform);
          if (sends === undefined) {
            // Out of reach says nothing; ask again once it may be back.
            askedRef.current.delete(hostId);
            retryAtRef.current.set(`status ${hostId}`, Date.now() + RETRY_AFTER_MS);
            return;
          }
          setSendsByHost((current) =>
            current.get(hostId) === sends ? current : new Map(current).set(hostId, sends),
          );
        });
      }
    }

    // On Android, revoking notification permission forgets a previously
    // registered computer on the native side. When permission returns and live
    // status is still followed for that still-paired computer, clear its native
    // forgotten-host entry before registering or posting live status, without
    // opting back into ordinary alerts or racing a pending withdrawal.
    const eligibleAndroidHosts = new Set<string>();
    if (
      permission.platform === "android" &&
      forgetPendingHosts !== undefined &&
      pendingNativeForgetHosts !== undefined
    ) {
      for (const host of activeHosts) {
        if (forgetPendingHosts.has(host.hostId) || pendingNativeForgetHosts.has(host.hostId)) {
          nativeAllowedHostsRef.current.delete(host.hostId);
          continue;
        }
        if (follows(host.hostId) === true) {
          eligibleAndroidHosts.add(host.hostId);
        } else if (follows(host.hostId) === false) {
          nativeAllowedHostsRef.current.delete(host.hostId);
        }
      }
    }
    eligibleAndroidHostsRef.current = eligibleAndroidHosts;

    const registrationBook =
      registrations?.lifecycle !== undefined && registrations.list !== undefined
        ? {
            lifecycle: registrations.lifecycle,
            list: registrations.list,
            ...(registrations.isHostRemoving === undefined
              ? {}
              : { isHostRemoving: registrations.isHostRemoving }),
            ...(registrations.getHostGeneration === undefined
              ? {}
              : { getHostGeneration: registrations.getHostGeneration }),
            ...(registrations.listPendingNativeForgets === undefined
              ? {}
              : { listPendingNativeForgets: registrations.listPendingNativeForgets }),
            ...(registrations.markPendingNativeForget === undefined
              ? {}
              : { markPendingNativeForget: registrations.markPendingNativeForget }),
          }
        : undefined;
    for (const hostId of eligibleAndroidHosts) {
      if (nativeAllowedHostsRef.current.has(hostId) || allowingHostsRef.current.has(hostId)) {
        continue;
      }
      const failed = allowFailedRef.current.get(hostId);
      if (
        failed !== undefined &&
        failed.opening === openings &&
        failed.bookChanges === bookChanges &&
        failed.turnedOn === turnedOn &&
        failed.choices === prefList &&
        failed.retryAt > nowMs
      ) {
        continue;
      }
      const attempt = Symbol();
      allowingHostsRef.current.set(hostId, attempt);
      const lifecycleCancelled = registrations?.lifecycle?.watch?.(hostId) ?? (() => false);
      const hostGeneration = registrations?.getHostGeneration?.(hostId);
      const generationChanged = () =>
        hostGeneration !== undefined &&
        registrations?.getHostGeneration !== undefined &&
        registrations.getHostGeneration(hostId) !== hostGeneration;
      const isAborted = () => !mountedRef.current || lifecycleCancelled() || generationChanged();
      const isEligible = async (): Promise<boolean> => {
        if (!mountedRef.current || !eligibleAndroidHostsRef.current.has(hostId)) return false;
        if (generationChanged() || registrations?.isHostRemoving?.(hostId) === true) return false;
        if (registry !== undefined) {
          const paired = await registry.get(hostId).catch(() => undefined);
          if (paired === undefined) return false;
        }
        const livePref = await preferences.get(hostId).catch(() => undefined);
        if (!followsLiveStatus(livePref)) return false;
        return (
          mountedRef.current &&
          eligibleAndroidHostsRef.current.has(hostId) &&
          !generationChanged() &&
          registrations?.isHostRemoving?.(hostId) !== true
        );
      };
      void allowAndroidLiveStatusHost({
        hostId,
        permission,
        book: registrationBook,
        registry,
        isEligible,
        isAborted,
      })
        .then((outcome) => {
          const currentAttempt = allowingHostsRef.current.get(hostId) === attempt;
          if (currentAttempt) allowingHostsRef.current.delete(hostId);
          if (!mountedRef.current || !currentAttempt || generationChanged()) return;
          if (
            outcome === "allowed" &&
            eligibleAndroidHostsRef.current.has(hostId) &&
            registrations?.isHostRemoving?.(hostId) !== true &&
            !lifecycleCancelled()
          ) {
            allowFailedRef.current.delete(hostId);
            nativeAllowedHostsRef.current.add(hostId);
            lastWidgetJson.current = undefined;
            setNativeAllowedTick((count) => count + 1);
          } else if (outcome === "denied") {
            setAndroidAccess((current) =>
              current === undefined || !current.granted ? current : { ...current, granted: false },
            );
          } else if (outcome === "failed") {
            allowFailedRef.current.set(hostId, {
              opening: openings,
              bookChanges,
              turnedOn,
              choices: prefList,
              retryAt: Date.now() + RETRY_AFTER_MS,
            });
          }
        })
        .catch(() => {
          const currentAttempt = allowingHostsRef.current.get(hostId) === attempt;
          if (currentAttempt) allowingHostsRef.current.delete(hostId);
          if (!currentAttempt || generationChanged()) return;
          allowFailedRef.current.set(hostId, {
            opening: openings,
            bookChanges,
            turnedOn,
            choices: prefList,
            retryAt: Date.now() + RETRY_AFTER_MS,
          });
        });
    }

    const nativeLiveStatusReady = (hostId: string): boolean => {
      // A name opt-out can reach an already followed iPhone's computer
      // while its native cards are suspended pending that acknowledgement.
      if (
        !writtenHosts.current.has(hostId) &&
        !(permission.platform === "ios" && namesUnheard(hostId))
      )
        return false;
      if (permission.platform !== "android") return true;
      return (
        forgetPendingHosts !== undefined &&
        !forgetPendingHosts.has(hostId) &&
        pendingNativeForgetHosts !== undefined &&
        !pendingNativeForgetHosts.has(hostId) &&
        nativeAllowedHostsRef.current.has(hostId)
      );
    };

    // Keep each followed computer's registration current: the start token
    // where this phone has one, its own activity's token, and thread names.
    for (const host of activeHosts) {
      const transport = transportForHost(host.hostId);
      if (
        follows(host.hostId) !== true ||
        !nativeLiveStatusReady(host.hostId) ||
        transport === undefined
      ) {
        continue;
      }
      if (drawnHereOnly(host.hostId)) continue;
      if ((retryAtRef.current.get(host.hostId) ?? 0) > nowMs) continue;
      const hostId = host.hostId;
      const threadTitles = prefByHost.get(hostId)?.threadTitles === true;
      const refused = refusedRef.current.get(hostId);
      if (
        refused !== undefined &&
        (refused.transport !== transport || refused.opening !== openings)
      ) {
        refusedRef.current.delete(hostId);
        lastSyncedLiveRegRef.current.delete(hostId);
      }
      const last = lastSyncedLiveRegRef.current.get(hostId);
      if (permission.platform === "ios" && startToken.token !== undefined) {
        if (last?.startToken === startToken.token && last.threadTitles === threadTitles) continue;
        const token = startToken.token;
        // Marked before the system answers, so one change registers once.
        const pending: SyncedRegistration = {
          activityToken: last?.activityToken,
          startToken: token,
          threadTitles,
        };
        lastSyncedLiveRegRef.current.set(hostId, pending);
        // The card the phone itself started, if it still has one, is the one
        // the computer goes on updating; a token kept from earlier may be dead.
        void (permission.getLiveStatusActivityTokens?.() ?? Promise.resolve(undefined))
          .catch(() => undefined)
          .then((tokens) => {
            // Not `cancelled`: a later run sees this one marked and leaves it be.
            if (lastSyncedLiveRegRef.current.get(hostId) !== pending) return;
            if (transportForHostRef.current(hostId) !== transport) {
              lastSyncedLiveRegRef.current.delete(hostId);
              return;
            }
            const activityToken = tokens?.get(hostId);
            if (activityToken === undefined) liveTokensByHostRef.current.delete(hostId);
            else liveTokensByHostRef.current.set(hostId, activityToken);
            registerRef.current(
              hostId,
              transport,
              { activityToken, startToken: token, threadTitles },
              "ios",
            );
          });
        continue;
      }
      if (permission.platform === "ios" && !startToken.ready) continue;
      const knownToken = liveTokensByHostRef.current.get(hostId);
      if (knownToken !== undefined) {
        if (last?.activityToken !== knownToken || last.threadTitles !== threadTitles) {
          registerRef.current(
            hostId,
            transport,
            { activityToken: knownToken, startToken: undefined, threadTitles },
            permission.platform,
          );
        }
      } else if (permission.platform === "android" && permission.available) {
        const lifecycleCancelled = registrations?.lifecycle?.watch?.(hostId) ?? (() => false);
        const hostGeneration = registrations?.getHostGeneration?.(hostId);
        const stillValid = () =>
          !cancelled &&
          mountedRef.current &&
          !lifecycleCancelled() &&
          registrations?.isHostRemoving?.(hostId) !== true &&
          (hostGeneration === undefined ||
            registrations?.getHostGeneration === undefined ||
            registrations.getHostGeneration(hostId) === hostGeneration) &&
          eligibleAndroidHostsRef.current.has(hostId) &&
          nativeAllowedHostsRef.current.has(hostId) &&
          transportForHostRef.current(hostId) === transport;
        const rollbackDenied = async (expectedKeyId?: string) => {
          if (
            hostGeneration !== undefined &&
            registrations?.getHostGeneration !== undefined &&
            registrations.getHostGeneration(hostId) !== hostGeneration
          ) {
            return;
          }
          nativeAllowedHostsRef.current.delete(hostId);
          liveTokensByHostRef.current.delete(hostId);
          if (mountedRef.current) {
            setAndroidAccess((current) =>
              current === undefined || !current.granted ? current : { ...current, granted: false },
            );
          }
          await rollbackAndroidLiveStatusHost({
            hostId,
            permission,
            book: registrationBook,
            generation: hostGeneration,
            registry,
            expectedKeyId,
          });
        };
        void permission
          .getDevicePushToken()
          .then(async (token) => {
            if (token === undefined) {
              if (
                (await permission.getStatus().catch(() => "undetermined" as const)) !== "granted"
              ) {
                await rollbackDenied();
              }
              return;
            }
            if (!stillValid()) return;
            if ((await permission.getStatus().catch(() => "undetermined" as const)) !== "granted") {
              await rollbackDenied();
              return;
            }
            if (!stillValid()) return;
            let expectedKeyId: string | undefined;
            if (registry !== undefined) {
              const paired = await registry.get(hostId).catch(() => undefined);
              if (paired === undefined) {
                if (
                  (await permission.getStatus().catch(() => "undetermined" as const)) !== "granted"
                ) {
                  await rollbackDenied();
                }
                return;
              }
              expectedKeyId = paired.keyId;
            }
            // Recheck Android notification permission after the final async
            // eligibility lookup resolves, immediately before sending the PUT.
            if ((await permission.getStatus().catch(() => "undetermined" as const)) !== "granted") {
              await rollbackDenied(expectedKeyId);
              return;
            }
            if (!stillValid()) return;
            liveTokensByHostRef.current.set(hostId, token);
            const synced = lastSyncedLiveRegRef.current.get(hostId);
            if (synced?.activityToken === token && synced.threadTitles === threadTitles) return;
            registerRef.current(
              hostId,
              transport,
              { activityToken: token, startToken: undefined, threadTitles },
              "android",
            );
          })
          .catch(() => undefined);
      }
    }

    // A computer out of reach keeps its rows in the widget, under the deadline
    // of its last answer. After a restart only the kept list is known, and its
    // last movement stands in for that answer.
    const widgetViews = new Map<string, MobileThreadViews>();
    const widgetHosts = activeHosts.flatMap((host) => {
      const { hostId } = host;
      const current = currentHosts.find((entry) => entry.hostId === hostId);
      const heard = lastHeard.get(hostId);
      const views = viewsByHost?.get(hostId) ?? (current ? undefined : heard?.views);
      if (views !== undefined) widgetViews.set(hostId, views);
      if (current !== undefined) {
        lastHeard.set(hostId, { readAt: current.readAt, views });
        return [current];
      }
      const moved = widgetRows
        .filter((row) => row.hostId === hostId)
        .map((row) => Date.parse(row.freshness))
        .filter(Number.isFinite);
      return moved.length === 0
        ? []
        : [{ ...host, readAt: heard?.readAt ?? Math.min(Math.max(...moved), nowMs) }];
    });
    // Until the choices and the kept list are read, the widget's own copy says
    // more than anything written here would.
    if (prefList !== undefined && keptListRead) {
      const snapshot = buildMobileWidgetSnapshot({
        arrangement,
        viewsByHost: widgetViews,
        collections,
        hosts: widgetHosts,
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
    }

    // Update or end per-computer Live Activities / Android ongoing notifications.
    let nextIdleEndAt: number | undefined;
    for (const host of activeHosts) {
      const followed = follows(host.hostId);
      if (followed === undefined) continue;
      if (
        followed &&
        (!writtenHosts.current.has(host.hostId) || !nativeLiveStatusReady(host.hostId))
      )
        continue;
      const hereOnly = drawnHereOnly(host.hostId);
      if (!followed || hereOnly) {
        if (!followed) nativeAllowedHostsRef.current.delete(host.hostId);
        liveTokensByHostRef.current.delete(host.hostId);
        lastSyncedLiveRegRef.current.delete(host.hostId);
        refusedRef.current.delete(host.hostId);
        liveStatusStarts.set(host.hostId, undefined);
        if (!followed && activeLiveHosts.current.has(host.hostId)) {
          activeLiveHosts.current.delete(host.hostId);
          void permission.endLiveStatus?.(host.hostId);
        }
        // A computer this phone does not follow, or draws the card for
        // alone, is told so once per connection: a registration it kept from
        // earlier would otherwise go on starting cards with Octant closed.
        const transport = transportForHost(host.hostId);
        if (transport !== undefined && clearedRef.current.get(host.hostId) !== transport) {
          const hostId = host.hostId;
          clearTimeout(clearTimers.current.get(hostId));
          clearTimers.current.delete(hostId);
          clearedRef.current.set(hostId, transport);
          void clearMobileLiveStatusToken(transport).catch((error: unknown) => {
            if (error instanceof MobileInboxFailure && error.category === "rejected") return;
            if (!mountedRef.current || clearedRef.current.get(hostId) !== transport) return;
            clearTimers.current.set(
              hostId,
              setTimeout(() => {
                clearedRef.current.delete(hostId);
                clearTimers.current.delete(hostId);
                setNativeAllowedTick((tick) => tick + 1);
              }, RETRY_AFTER_MS),
            );
          });
        }
        if (!followed) continue;
      } else {
        clearedRef.current.delete(host.hostId);
        clearTimeout(clearTimers.current.get(host.hostId));
        clearTimers.current.delete(host.hostId);
      }

      const pref = prefByHost.get(host.hostId);
      const threadTitles = pref?.threadTitles === true;
      const delivery = deliveryByHost.get(host.hostId);
      if (hereOnly) {
        // No other card can show beside the phone's own.
      } else if (permission.platform === "ios" && startToken.token !== undefined) {
        // The computer starts this phone's card, or has yet to say whether it
        // does. Either way the phone draws none: two would show side by side.
        if (delivery === undefined || delivery === "starts") {
          activeLiveHosts.current.delete(host.hostId);
          continue;
        }
      } else if (permission.platform === "ios" && !startToken.ready) {
        continue;
      }

      // A cached list or a disconnected computer must never renew the stale deadline.
      const current = currentHosts.find((entry) => entry.hostId === host.hostId);
      if (!current) {
        // If names were just hidden, remove the previous activity even while offline.
        if (!threadTitles && activeLiveHosts.current.get(host.hostId)?.threadTitles) {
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
        threadTitles,
        sequence: sequenceRef.current,
        nowMs: current.readAt,
      });

      const hostId = host.hostId;
      if (hasActiveTurn) {
        cardSoughtRef.current.add(hostId);
        idleSinceRef.current.delete(hostId);
      } else {
        // A card starts for work that is running or waiting, never for a
        // finished or failed run alone. One the phone drew before it locked or
        // restarted may still show that work, so it is brought up to date
        // once, and its quiet time counts from when the work last moved.
        if (!activeLiveHosts.current.has(hostId)) {
          if (cardSoughtRef.current.has(hostId)) continue;
          const moved = Math.max(...payload.rows.map((row) => Date.parse(row.updatedAt)));
          idleSinceRef.current.set(hostId, Number.isFinite(moved) ? Math.min(moved, nowMs) : nowMs);
        }
        // It goes when nothing is left to show, and once nothing has been
        // working or waiting for as long as the computer allows.
        const idleSince = idleSinceRef.current.get(hostId) ?? nowMs;
        idleSinceRef.current.set(hostId, idleSince);
        const idleEndAt = idleSince + LIVE_STATUS_LIMITS.idleEndAfterMs;
        cardSoughtRef.current.add(hostId);
        if (payload.rows.length === 0 || nowMs >= idleEndAt) {
          activeLiveHosts.current.delete(hostId);
          void permission.endLiveStatus?.(hostId);
          continue;
        }
        nextIdleEndAt = Math.min(nextIdleEndAt ?? idleEndAt, idleEndAt);
      }

      activeLiveHosts.current.set(hostId, { threadTitles });
      void permission.updateLiveStatus?.(hostId, JSON.stringify(payload)).then(
        (drawn) => {
          // The system draws no new card for rested work: the computer ended
          // the one there was, or the person swiped it away.
          if (!drawn && !hasActiveTurn) activeLiveHosts.current.delete(hostId);
        },
        () => undefined,
      );
    }
    for (const hostId of [...idleSinceRef.current.keys()]) {
      if (!activeLiveHosts.current.has(hostId)) idleSinceRef.current.delete(hostId);
    }
    const idleTimer =
      nextIdleEndAt === undefined
        ? undefined
        : setTimeout(
            () => setIdleChecks((count) => count + 1),
            Math.max(1, nextIdleEndAt - Date.now()),
          );
    return () => {
      cancelled = true;
      if (idleTimer !== undefined) clearTimeout(idleTimer);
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
    allowed,
    forgetPendingHosts,
    pendingNativeForgetHosts,
    bookChanges,
    nativeAllowedTick,
    prefList,
    preferences,
    registrations,
    registry,
    projectName,
    rows,
    widgetRows,
    focusRestricted,
    keptListRead,
    transportForHost,
    sendsByHost,
    deliveryByHost,
    startToken,
    openings,
    turnedOn,
    idleChecks,
    namesTold,
  ]);
}
