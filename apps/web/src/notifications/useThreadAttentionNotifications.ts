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
  signalKey,
  type ThreadAnnouncement,
  type ThreadAttentionSignal,
  type ThreadStopSignal,
} from "./threadAttention";

export interface ThreadAttentionNotificationsInput {
  readonly hostBridge?: OctantHostBridge;
  readonly signals: ReadonlyArray<ThreadAttentionSignal>;
  readonly stops?: ReadonlyArray<ThreadStopSignal>;
  readonly watchedThreadId?: string;
  /**
   * Whether every mode's thread list has loaded once. Until it has, and in
   * the first evaluation after, what the window finds was already waiting:
   * it gets the banner an unfocused window always got on load, but no sound
   * and no in-app notice. Absent reads as loaded.
   */
  readonly settled?: boolean;
}

/** An event shown inside the window, with Open thread, while it is in front. */
export interface AttentionNotice {
  readonly id: string;
  readonly item: ThreadAnnouncement;
}

export interface ThreadAttentionNotifications {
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
  const lastBadgeCount = useRef<number | undefined>(undefined);
  const noticeSerial = useRef(0);
  const loading = useRef(true);
  const [notices, setNotices] = useState<ReadonlyArray<AttentionNotice>>([]);
  const { hostBridge, signals, watchedThreadId } = input;
  const settled = input.settled !== false;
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
        ...(watchedThreadId === undefined ? {} : { watchedThreadId }),
      },
      raised.current,
    );
    raised.current = outcome.raised;
    const announce = announceStopsOncePerClient(outcome.announce, {
      watched: stops.filter((stop) => windowFocused && stop.threadId === watchedThreadId),
    });
    // Before this, a reload in front showed nothing for what was already
    // waiting (the main process drops a focused window's banners); sound and
    // notices must not turn that standing list into a chime and a stack.
    const standing = loading.current;
    if (settled) loading.current = false;
    const delivery = standing
      ? {
          ...desktopNotificationDelivery(mode, announce, { windowFocused }),
          sounds: [],
          notices: [],
        }
      : desktopNotificationDelivery(mode, announce, { windowFocused, inAppNotices });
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
    if (hostBridge?.setAttentionBadge !== undefined) {
      if (lastBadgeCount.current !== outcome.badgeCount) {
        lastBadgeCount.current = outcome.badgeCount;
        void hostBridge.setAttentionBadge(outcome.badgeCount).catch(() => undefined);
      }
    } else {
      // A browser draws the count on its tab only while the mode is not Off.
      setBrowserTabBadge(mode === "off" ? 0 : outcome.badgeCount);
    }
  }, [hostBridge, inAppNotices, mode, settled, signals, stops, watchedThreadId, windowFocused]);

  // Opening a thread any way at all answers its notices.
  useEffect(() => {
    if (watchedThreadId === undefined) return;
    setNotices((current) =>
      current.some((notice) => notice.item.threadId === watchedThreadId)
        ? current.filter((notice) => notice.item.threadId !== watchedThreadId)
        : current,
    );
  }, [watchedThreadId]);

  // A browser plays sound only after a gesture in the page.
  useEffect(() => {
    if (desktopApp || !modePlaysSound(mode)) return;
    return primeAttentionSound();
  }, [desktopApp, mode]);

  useEffect(
    () => () => {
      lastBadgeCount.current = undefined;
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

  return { notices, dismissNotice };
}
