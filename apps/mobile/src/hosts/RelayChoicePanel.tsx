import { useState } from "react";
import { pairedHostAwayRoute, type PairedHostRelayChoice } from "@octant/client-runtime";
import type { ConnectDevice } from "@octant/client-runtime/connect-device";
import type { PairedHostAwayRoute } from "@octant/contracts/desktop-bridge";
import { useConnectStatus } from "../connect/useConnectStatus";
import { ListRow, ListSection } from "../ui/NativeChrome";
import type { RelayChoiceStore } from "./relayChoiceStore";
import { useRelayChoice } from "./useRelayChoice";

const ROUTES: ReadonlyArray<{ readonly id: PairedHostAwayRoute; readonly label: string }> = [
  { id: "direct", label: "Private network only" },
  { id: "entrance", label: "Its public entrance" },
  { id: "connect", label: "Octant Connect" },
];

export interface RelayChoicePanelProps {
  readonly hostLabel: string;
  readonly origin: string;
  readonly choices: Pick<RelayChoiceStore, "read" | "setAwayRoute" | "subscribe">;
  /** This phone's sign-in to Octant Connect; absent where it cannot sign in. */
  readonly connect: Pick<ConnectDevice, "status" | "subscribe"> | undefined;
  /** Leads to where this phone signs in; picking Octant Connect before that goes there. */
  readonly onSignIn: (() => void) | undefined;
  readonly testIdSuffix: string;
}

/**
 * This phone's own choice of how to reach one computer when away. The private
 * network alone until the person picks another way; the phone then uses it
 * only when it cannot reach the computer directly, and the computer's own
 * person still decides whether this phone may come through.
 */
export function RelayChoicePanel(props: RelayChoicePanelProps) {
  const { choices, connect, origin } = props;
  const choice = useRelayChoice(choices, origin);
  const status = useConnectStatus(connect);
  const signedIn = status?.signedIn !== undefined && !status.signedIn.ended;
  const [failed, setFailed] = useState(false);
  const route = pairedHostAwayRoute(choice);
  const pick = (next: PairedHostAwayRoute): void => {
    setFailed(false);
    void choices.setAwayRoute(origin, next).then(
      () => {
        if (next === "connect" && status !== undefined && !signedIn) props.onSignIn?.();
      },
      () => setFailed(true),
    );
  };
  const offered = ROUTES.filter(
    ({ id }) => id !== "connect" || connect !== undefined || route === "connect",
  );
  return (
    <ListSection
      footer={
        failed ? "That choice could not be kept. Try again." : awayWords(route, choice, signedIn)
      }
      testID={`mobile-host-relay-${props.testIdSuffix}`}
      title="When away"
    >
      {offered.map(({ id, label }, index) => (
        <ListRow
          accessibilityLabel={`Reach ${props.hostLabel} when away: ${label}`}
          accessory={route === id ? "check" : "none"}
          key={id}
          label={label}
          last={index === offered.length - 1}
          onPress={() => pick(id)}
          testID={`mobile-host-relay-${id}-${props.testIdSuffix}`}
        />
      ))}
    </ListSection>
  );
}

function awayWords(
  route: PairedHostAwayRoute,
  choice: PairedHostRelayChoice | undefined,
  signedIn: boolean,
): string {
  switch (route) {
    case "direct":
      return "This phone reaches it on the same network or Tailscale only.";
    case "entrance": {
      if (choice?.address === undefined) {
        return "Connect directly once to learn where its public entrance is. Check that this computer allows your phone.";
      }
      const others = choice.fallbacks?.length ?? 0;
      return `When it is out of reach, this phone tries its public entrance. Traffic stays encrypted.${
        others === 0
          ? ""
          : ` ${String(others)} other ${others === 1 ? "address" : "addresses"} saved.`
      }`;
    }
    case "connect":
      return signedIn
        ? "When it is out of reach, this phone tries Octant Connect. Allow this phone on that computer too, in Settings › Octant Connect."
        : "Sign in under Settings › Octant Connect to reach it when away.";
  }
}
