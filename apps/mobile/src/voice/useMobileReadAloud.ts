import { useEffect, useMemo, useRef, useState } from "react";
import { AppState } from "react-native";
import {
  readMobileSpeechReadiness,
  synthesizeMobileReply,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { useOptionalAppearance } from "../appearance/AppearanceContext";
import { useExpoReadAloudPlayer } from "./expoReadAloudPlayer";
import { ReadAloud, type ReadAloudView } from "./readAloud";
import type { ReadAloudContextValue } from "./ReadAloudContext";

/**
 * Read aloud for one thread on one host. The host's readiness is read when the
 * host changes and whenever the app returns to the foreground. Leaving the
 * foreground or the screen, or starting to dictate, stops the reply, and
 * nothing is offered until the thread is in sight and the microphone is off;
 * a page pushed over the thread leaves it mounted, so `onScreen` follows
 * navigation focus. Only a device the host's own person paired at Full is
 * ever told it is ready, so `enabled` is a courtesy that keeps the others from
 * asking.
 */
export function useMobileReadAloud(input: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly enabled: boolean;
  readonly recording: boolean;
  readonly onScreen: boolean;
}): { readonly context: ReadAloudContextValue | undefined; readonly notice: string | undefined } {
  const player = useExpoReadAloudPlayer();
  const [view, setView] = useState<ReadAloudView>({ kind: "hidden" });
  const [notice, setNotice] = useState<string | undefined>();
  const transportRef = useRef(input.transport);
  transportRef.current = input.transport;
  const speed = useRef(1);
  speed.current = useOptionalAppearance()?.preferences.readingSpeed ?? 1;

  const readAloud = useMemo(
    () =>
      new ReadAloud({
        player,
        speed: () => speed.current,
        synthesize: async (text, signal) => {
          const transport = transportRef.current;
          if (transport === undefined) {
            return {
              status: "refused",
              category: "unavailable",
              message: "No computer is connected to read the reply aloud.",
            };
          }
          return synthesizeMobileReply({ transport, text, signal });
        },
        onChange: (next, nextNotice) => {
          setView(next);
          setNotice(nextNotice);
        },
      }),
    [player],
  );

  useEffect(() => {
    const transport = input.transport;
    readAloud.setReady(false);
    if (transport === undefined || !input.enabled) return;
    let current = true;
    const readReadiness = () => {
      void readMobileSpeechReadiness({ transport }).then((readiness) => {
        if (current) readAloud.setReady(readiness.synthesis === "ready");
      });
    };
    readReadiness();
    let previous = AppState.currentState;
    const subscription = AppState.addEventListener("change", (next) => {
      // Background playback would need an audio background mode, so the reply
      // stops with the app's foreground.
      if (next !== "active") void readAloud.stop();
      else if (previous !== "active") readReadiness();
      previous = next;
    });
    return () => {
      current = false;
      subscription.remove();
      readAloud.setReady(false);
    };
  }, [readAloud, input.transport, input.enabled]);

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
            speak: (messageKey, text) => void readAloud.speak(messageKey, text),
            stop: () => void readAloud.stop(),
          },
    [readAloud, view],
  );
  return { context, notice };
}
