import type { HostFederationStack } from "../../host/useHostFederationLifecycle";
export function directTransport(stack: HostFederationStack | undefined, id: string) {
  if (
    !stack?.lifecycle
      .list()
      ?.some(
        (entry) =>
          entry.kind === "remote" &&
          entry.hostId === id &&
          entry.through !== "hub" &&
          entry.state === "ready",
      )
  )
    return;
  const remote = stack.transports.remoteTransportFor(id);
  return remote?.hostId === id ? remote : undefined;
}
