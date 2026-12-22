import { useEffect, useState } from "react";
import type { PairedHostRelayChoice } from "@octant/client-runtime";
import type { RelayChoiceStore } from "./relayChoiceStore";

/** The kept choice for one computer, followed as it changes. */
export function useRelayChoice(
  choices: Pick<RelayChoiceStore, "read" | "subscribe">,
  origin: string | undefined,
): PairedHostRelayChoice | undefined {
  const [kept, setKept] = useState<{
    readonly origin: string;
    readonly choice: PairedHostRelayChoice | undefined;
  }>();
  useEffect(() => {
    if (origin === undefined) return;
    let current = true;
    const show = (): void => {
      void choices
        .read(origin)
        .then((choice) => {
          if (current) setKept({ origin, choice });
        })
        .catch(() => undefined);
    };
    show();
    const unsubscribe = choices.subscribe(show);
    return () => {
      current = false;
      unsubscribe();
    };
  }, [choices, origin]);
  return kept?.origin === origin ? kept?.choice : undefined;
}
