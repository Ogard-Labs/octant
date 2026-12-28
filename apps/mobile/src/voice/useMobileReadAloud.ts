import { useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import { synthesizeMobileReply, type MobileRemoteTransport } from "@octant/client-runtime";
import { useOptionalAppearance } from "../appearance/AppearanceContext";
import { t, tShared } from "../language/translate";
import { mobileLiveStatusPreferences } from "../notifications/liveStatusPreferences";
import { createExpoReadAloudPlayer } from "./expoReadAloudPlayer";
import { ReadAloud, type ReadAloudOptions, type ReadAloudView } from "./readAloud";
import type { ReadAloudContextValue } from "./ReadAloudContext";
import { READ_ALOUD_COPY } from "./readAloudCopy";
import { claimReading, endParkedReading, parkReading } from "./readAloudParking";
import type { ReadAloudPlayerPort } from "./readAloudPlayerPort";
import { lockScreenTitle, type ReadAloudThread } from "./readAloudTitle";
import { useVoiceSource } from "./useVoiceSource";

/** The offline demo reads without a computer or a speaker. */
export interface ReadAloudDemo {
  readonly player: ReadAloudPlayerPort;
  readonly synthesize: ReadAloudOptions["synthesize"];
}

/**
 * Read aloud for one thread on one host. The host's readiness is read when the
 * host changes and whenever the app returns to the foreground. A reply goes on
 * behind other apps and with the phone locked, from the audio the phone holds;
 * the app's lock closes this screen meanwhile, and the screen that takes its
 * place takes the reading back. Leaving the thread, a page pushed over it
 * (`onScreen` follows navigation focus) and dictation stop it. Only a device
 * the host's own person paired at Full is ever told it is ready, so `enabled`
 * is a courtesy that keeps the others from asking.
 */
export function useMobileReadAloud(input: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly thread: ReadAloudThread | undefined;
  readonly enabled: boolean;
  readonly recording: boolean;
  readonly onScreen: boolean;
  readonly demo?: ReadAloudDemo | undefined;
}): { readonly context: ReadAloudContextValue | undefined; readonly notice: string | undefined } {
  const [view, setView] = useState<ReadAloudView>({ kind: "hidden" });
  const [notice, setNotice] = useState<string | undefined>();
  const latest = useRef(input);
  latest.current = input;
  const speed = useRef(1);
  speed.current = useOptionalAppearance()?.preferences.readingSpeed ?? 1;

  const options = useMemo<Omit<ReadAloudOptions, "player">>(
    () => ({
      speed: () => speed.current,
      synthesize: async (text, signal) => {
        const { demo, transport } = latest.current;
        if (demo !== undefined) return demo.synthesize(text, signal);
        if (transport === undefined) {
          return {
            status: "refused",
            category: "unavailable",
            message: READ_ALOUD_COPY.noComputer,
          };
        }
        return synthesizeMobileReply({ transport, text, signal });
      },
      title: async () => {
        const { thread, transport } = latest.current;
        return thread === undefined
          ? READ_ALOUD_COPY.lockScreenReply
          : lockScreenTitle({ thread, transport, preferences: mobileLiveStatusPreferences() });
      },
      onChange: (next, nextNotice) => {
        setView(next);
        setNotice(nextNotice);
      },
    }),
    [],
  );
  const { demo, thread } = input;
  const { source, problem } = useVoiceSource(
    input.enabled && !demo ? input.transport : undefined,
    "synthesis",
  );
  const [readAloud, setReadAloud] = useState(
    () => new ReadAloud({ ...options, player: demo?.player ?? createExpoReadAloudPlayer() }),
  );

  // The reading belongs to the thread, not to the screen the lock closes.
  const owner =
    thread === undefined ? undefined : `${thread.hostId}:${thread.mode}:${thread.threadId}`;
  const shown = useRef(readAloud);
  useEffect(() => {
    const claimed = owner === undefined ? undefined : claimReading(owner);
    if (claimed !== undefined) {
      claimed.setAway(false);
      claimed.bind(options);
      shown.current = claimed;
      setReadAloud(claimed);
    }
    return () => {
      const leaving = shown.current;
      if (owner !== undefined && leaving.reading && AppState.currentState === "background") {
        leaving.setAway(true);
        parkReading(owner, leaving, speed.current);
      } else {
        void leaving.stop();
      }
    };
  }, [owner, options]);

  useEffect(() => {
    readAloud.setReady(input.demo ? input.enabled : source !== undefined);
  }, [readAloud, input.demo, input.enabled, source]);
  useEffect(() => {
    if (input.demo || !input.transport || !input.enabled) return;
    const subscription = AppState.addEventListener("change", (next) => {
      readAloud.setAway(next === "background");
    });
    return () => {
      subscription.remove();
      readAloud.setReady(false);
    };
  }, [readAloud, input.transport, input.enabled, input.demo]);

  // The microphone and the speaker share one audio session, and a covered
  // thread shows no Stop.
  const held = input.recording || !input.onScreen;
  useEffect(() => {
    readAloud.setHeld(held);
  }, [readAloud, held]);

  const context = useMemo<ReadAloudContextValue | undefined>(
    () =>
      view.kind === "hidden"
        ? undefined
        : {
            ...(view.kind === "idle" ? {} : { activeKey: view.messageKey }),
            state: view.kind === "idle" ? undefined : view.kind,
            speak: (messageKey, text) =>
              void endParkedReading().then(() => readAloud.speak(messageKey, text)),
            pause: () => readAloud.pause(),
            resume: () => readAloud.resume(),
            stop: () => void readAloud.stop(),
          },
    [readAloud, view],
  );
  const reading = view.kind !== "hidden" && view.kind !== "idle";
  return {
    context,
    notice:
      notice !== undefined
        ? source
          ? `${source} · ${tShared(notice)}`
          : notice
        : demo && reading
          ? READ_ALOUD_COPY.demoSilent
          : source && reading
            ? t`Read aloud · ${source}`
            : problem
              ? t`Read aloud unavailable · ${problem}`
              : undefined,
  };
}
