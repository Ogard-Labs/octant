import { useMemo } from "react";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { useMobileSession } from "../session/MobileSessionContext";
import { useMobileThreadActions } from "./MobileThreadsContext";

/**
 * The computers this phone reaches as their own person, with leave to change
 * things: whose settings it may read and save. A demo's are all the person's.
 * With `asleep`, those that do not answer just now stand among them, for what
 * a screen goes on showing of a computer it cannot reach.
 *
 * A new pairing can have the same host ID but different rights, so this names
 * the transports and not the hosts. The answer stays the same object while
 * only unrelated session data changes, for a polling callback made from it.
 */
export function useOwnComputers(
  options: { readonly asleep?: boolean } = {},
): ReadonlyArray<MobileRemoteTransport> {
  const { transports, health, environment } = useMobileSession();
  const { lastStanding } = useMobileThreadActions();
  const demo = environment.kind === "mock" && environment.offlineDemo;
  const key = transports
    .filter(({ hostId }) => {
      const standing = lastStanding(hostId);
      return (
        demo ||
        (standing?.actsAsHostPerson === true &&
          standing.accessLevel !== "read-only" &&
          (options.asleep === true ||
            health.some((entry) => entry.hostId === hostId && entry.kind === "ready")))
      );
    })
    .map((transport) => transport.hostId)
    .join(",");
  return useMemo(() => {
    const ids = new Set(key.split(","));
    return transports.filter((transport) => ids.has(transport.hostId));
  }, [transports, key]);
}
