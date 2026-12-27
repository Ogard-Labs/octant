import type { MobileRemoteTransport } from "@octant/client-runtime";
import { useMobileThreadActions } from "../inbox/MobileThreadsContext";
import { useMobileSession } from "../session/MobileSessionContext";

/** A paired computer this phone may add a Project on. */
export interface ProjectComputer {
  readonly hostId: string;
  readonly label: string;
  readonly transport: MobileRemoteTransport;
}

/**
 * The computers that let this phone add a Project: those whose own person
 * paired it with full access, as each computer last said. The computer checks
 * again on every request.
 */
export function useProjectComputers(): ReadonlyArray<ProjectComputer> {
  const { environment, hosts, transports } = useMobileSession();
  const { lastStanding } = useMobileThreadActions();
  const demo = environment.kind === "mock" && environment.offlineDemo;
  return hosts.flatMap((host) => {
    const transport = transports.find((entry) => entry.hostId === host.hostId);
    const standing = lastStanding(host.hostId);
    const allowed =
      demo || (standing?.actsAsHostPerson === true && standing.accessLevel !== "read-only");
    return transport === undefined || !allowed
      ? []
      : [{ hostId: host.hostId, label: host.label, transport }];
  });
}
