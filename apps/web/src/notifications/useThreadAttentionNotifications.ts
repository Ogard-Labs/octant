import { isThreadRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useCallback, useEffect, useRef, useState } from "react";
import type { OctantHostBridge } from "../shell/hostBridge";
import { announceStopsOncePerClient } from "./announcedStops";
import { playAttentionSound, primeAttentionSound } from "./attentionSound";
import { showBrowserAttentionNotification } from "./browserAttentionNotification";
import { setBrowserTabBadge } from "./browserTabBadge";
import {
  desktopNotificationDelivery,
  modePlaysSound,
  useDesktopNotificationMode,
  useInAppNotices,
} from "./desktopNotificationMode";
import {
  EMPTY_THREAD_ATTENTION,
  evaluateThreadAttention,
  inboxThreadKey,
  signalKey,
  type ThreadAnnouncement,
  type ThreadAttentionSignal,
  type ThreadStopSignal,
} from "./threadAttention";

export interface ThreadAttentionNotificationsInput {
  readonly hostBridge?: Pick<OctantHostBridge, "setAttentionBadge" | "notifyAttention">;
  readonly signals: ReadonlyArray<ThreadAttentionSignal>;
  readonly stops?: ReadonlyArray<ThreadStopSignal>;
  readonly watchedThreadKey?: string;
  readonly waitingThreads: { readonly inbox: number; readonly unfocused: number };
  /**
   * The modes whose thread list has loaded. What a mode's first loaded list
   * holds was already waiting: it gets the banner an unfocused window always
   * got on load, but no sound and no in-app notice. Each mode sets its own
   * baseline, so a mode whose first read failed and whose retry loads later
   * does not chime, and a mode that never loads silences nothing else.
   * Absent reads as every mode loaded.
   */
  readonly loadedSources?: ReadonlyArray<ThreadAnnouncement["source"]>;
}

const EVERY_SOURCE: ReadonlyArray<ThreadAnnouncement["source"]> = [
  THREAD_ROUTE.text,
  THREAD_ROUTE.folder,
  THREAD_ROUTE.checkout,
];

/** An event shown inside the window, with Open thread, while it is in front. */
export interface AttentionNotice {
  readonly id: string;
  readonly item: ThreadAnnouncement;
}

export interface ThreadAttentionNotifications {
  readonly badgeCount: number;
  readonly notices: ReadonlyArray<AttentionNotice>;
  readonly dismissNotice: (id: string) => void;
}

const EMPTY_STOPS: ReadonlyArray<ThreadStopSignal> = [];

function useWindowFocus(): boolean {
  const [focused, setFocused] = useState(
    () => typeof document === "undefined" || document.hasFocus(),
  );
  useEffect(() => {
    if (typeof window === "undefined") return;
    const observe = () => setFocused(document.hasFocus() && !document.hidden);
    observe();
    window.addEventListener("focus", observe);
    window.addEventListener("blur", observe);
    document.addEventListener("visibilitychange", observe);
    return () => {
      window.removeEventListener("focus", observe);
      window.removeEventListener("blur", observe);
      document.removeEventListener("visibilitychange", observe);
    };
  }, []);
  return focused;
}

/**
 * Mirrors outstanding thread attention onto the shell: a banner, a sound or an
 * in-app notice per newly raised signal or stop, as this device's Desktop
 * notifications mode says, and a count of the threads still waiting on the
 * dock or, in a browser, the tab's icon. Every surface is best-effort: a
 * rejected bridge call or a refused sound must not break the workspace.
 */
export function useThreadAttentionNotifications(
  input: ThreadAttentionNotificationsInput,
): ThreadAttentionNotifications {
  const windowFocused = useWindowFocus();
  const raised = useRef(EMPTY_THREAD_ATTENTION);
  const noticeSerial = useRef(0);
  const baselined = useRef(new Set<ThreadAnnouncement["source"]>());
  const [notices, setNotices] = useState<ReadonlyArray<AttentionNotice>>([]);
  const { hostBridge, signals, watchedThreadKey } = input;
  const loadedKey = [...(input.loadedSources ?? EVERY_SOURCE)].sort().join(",");
  const stops = input.stops ?? EMPTY_STOPS;
  const desktopApp = hostBridge?.notifyAttention !== undefined;
  const mode = useDesktopNotificationMode(desktopApp);
  const inAppNotices = useInAppNotices();

  useEffect(() => {
    const outcome = evaluateThreadAttention(
      {
        signals,
        stops,
        windowFocused,
        ...(watchedThreadKey === undefined ? {} : { watchedThreadKey }),
      },
      raised.current,
    );
    raised.current = outcome.raised;
    const announce = announceStopsOncePerClient(outcome.announce, {
      watched: stops.filter((stop) => windowFocused && inboxThreadKey(stop) === watchedThreadKey),
    });
    // Before this, a reload in front showed nothing for what was already
    // waiting (the main process drops a focused window's banners); sound and
    // notices must not turn that standing list into a chime and a stack. An
    // item is standing until its mode's first loaded list has been seen.
    const fresh = announce.filter((item) => baselined.current.has(item.source));
    const standing = announce.filter((item) => !baselined.current.has(item.source));
    for (const source of loadedKey.split(",")) {
      if (isThreadRoute(source)) {
        baselined.current.add(source);
      }
    }
    const quiet = desktopNotificationDelivery(mode, standing, { windowFocused });
    const live = desktopNotificationDelivery(mode, fresh, { windowFocused, inAppNotices });
    const delivery = {
      banners: [...quiet.banners, ...live.banners],
      notices: live.notices,
      sounds: live.sounds,
    };
    for (const { item, silent } of delivery.banners) {
      if (hostBridge?.notifyAttention !== undefined) {
        void hostBridge
          .notifyAttention({
            reason: item.reason,
            threadTitle: item.title,
            ...(item.detail === undefined ? {} : { detail: item.detail }),
            ...(silent ? { silent: true as const } : {}),
          })
          .catch(() => undefined);
      } else {
        showBrowserAttentionNotification(item, silent);
      }
    }
    for (const kind of delivery.sounds) playAttentionSound(kind);
    const added = delivery.notices.map((item) => {
      noticeSerial.current += 1;
      return { id: `attention-notice-${String(noticeSerial.current)}`, item };
    });
    // A notice whose event is no longer outstanding (an approval answered
    // elsewhere, a finished turn read on another device) has nothing left to open.
    setNotices((current) => {
      const kept = current.filter((notice) => outcome.raised.has(signalKey(notice.item)));
      return kept.length === current.length && added.length === 0 ? current : [...kept, ...added];
    });
  }, [hostBridge, inAppNotices, loadedKey, mode, signals, stops, watchedThreadKey, windowFocused]);

  // An Inbox refresh can change a badge without raising any announcement.
  const badgeCount = windowFocused ? input.waitingThreads.inbox : input.waitingThreads.unfocused;
  useEffect(() => {
    if (hostBridge?.setAttentionBadge !== undefined) {
      void hostBridge.setAttentionBadge(badgeCount).catch(() => undefined);
    } else {
      setBrowserTabBadge(mode === "off" ? 0 : badgeCount);
    }
  }, [badgeCount, hostBridge, mode]);

  // Opening a thread any way at all answers its notices.
  useEffect(() => {
    if (watchedThreadKey === undefined) return;
    setNotices((current) =>
      current.some((notice) => inboxThreadKey(notice.item) === watchedThreadKey)
        ? current.filter((notice) => inboxThreadKey(notice.item) !== watchedThreadKey)
        : current,
    );
  }, [watchedThreadKey]);

  // A browser plays sound only after a gesture in the page.
  useEffect(() => {
    if (desktopApp || !modePlaysSound(mode)) return;
    return primeAttentionSound();
  }, [desktopApp, mode]);

  useEffect(
    () => () => {
      if (hostBridge?.setAttentionBadge !== undefined) {
        void hostBridge.setAttentionBadge(0).catch(() => undefined);
      } else {
        setBrowserTabBadge(0);
      }
    },
    [hostBridge],
  );

  const dismissNotice = useCallback((id: string) => {
    setNotices((current) => current.filter((notice) => notice.id !== id));
  }, []);

  return { badgeCount, notices, dismissNotice };
}
