import { decodeHubWindowComputers, decodeHubWindowNoteAnswer } from "@octant/contracts";
import type {
  HubWindowComputersSync,
  HubWindowIntroduction,
} from "@octant/client-runtime/hub-window-computers";
import type { HostFederationStack } from "./useHostFederationLifecycle";
import type { HostFederationLifecycle } from "@octant/client-runtime/host-federation-lifecycle";
import type { ClientHostRegistry } from "@octant/client-runtime/host-federation-registry";
import type { ClientHostRegistryStorage } from "@octant/client-runtime/host-federation-registry";
import type {
  HubAdministrationBridge,
  HubComputersBridge,
  PairedComputersBridge,
} from "../shell/hostBridge";
import { createPairedComputerFetch } from "./pairedComputerFetch";

/** How the window names itself to each member that admits it. */
const WINDOW_DEVICE_LABEL = "Octant desktop window";

/**
 * Refresh the legacy devices this window already holds while the owner pairs
 * each computer directly. New roster entries are hints in the map only.
 */
export async function syncHubComputersInWindow(input: {
  readonly bridge: HubComputersBridge &
    Pick<PairedComputersBridge, "requestPairedComputer"> &
    Partial<Pick<HubAdministrationBridge, "hubAdministrationRequest">>;
  readonly stack: HostFederationStack;
  readonly storage: ClientHostRegistryStorage;
  /**
   * Takes a member the roster dropped off the window. It must not be the
   * person's own Remove, which also records a dismissal.
   */
  readonly removeHost?: HostFederationLifecycle["removeLocal"];
}): Promise<HubWindowComputersSync> {
  const { bridge, stack } = input;
  const existing = new Set(
    (await stack.registry.list())
      .filter((host) => host.through === "hub")
      .map((host) => String(host.hostId)),
  );
  if (!existing.size) return { status: "unavailable" };
  const { createHubWindowDismissalStore, createHubWindowIdentityStore, syncHubWindowComputers } =
    await import("@octant/client-runtime/hub-window-computers");
  const channelFetch = createPairedComputerFetch(bridge);
  const outcome = await syncHubWindowComputers({
    introduce: async (request): Promise<HubWindowIntroduction> => {
      const answer = await bridge.introduceWindowToHub({
        memberId: String(request.memberId),
        devicePublicKey: request.devicePublicKey,
        deviceLabel: request.deviceLabel,
      });
      if (answer.membership === "unavailable") return answer;
      try {
        const group = decodeHubWindowComputers(answer);
        return group.membership === "none"
          ? group
          : {
              ...group,
              members: group.members.filter((member) => existing.has(String(member.memberId))),
            };
      } catch {
        return { membership: "unavailable" };
      }
    },
    // Main decides the pin from its own record; the window names none.
    transport: () => ({ status: "available", fetch: channelFetch }),
    registry: stack.registry,
    deviceKeyStore: stack.deviceKeyStore,
    identity: createHubWindowIdentityStore(input.storage),
    dismissals: createHubWindowDismissalStore(input.storage),
    deviceLabel: WINDOW_DEVICE_LABEL,
    removeHost: input.removeHost ?? stack.lifecycle.removeLocal,
    windowNote: async (request) => windowNoteFrom(bridge, request),
  });
  // A member that issued a new device gets a new session with it.
  if (outcome.status === "synced") {
    for (const hostId of outcome.replaced) await stack.transports.disconnectHost(hostId);
  }
  await stack.lifecycle.sync();
  return outcome;
}

/**
 * A fresh note this computer signs for the window's key, or none: a host that
 * signs none (the hub's own, a standby, an older build) leaves the window
 * asking each member as the guest it is.
 */
async function windowNoteFrom(
  bridge: Partial<Pick<HubAdministrationBridge, "hubAdministrationRequest">>,
  request: { readonly memberId: string; readonly devicePublicKey: string },
): Promise<string | undefined> {
  if (bridge.hubAdministrationRequest === undefined) return undefined;
  const answer = await bridge.hubAdministrationRequest("window-note", request);
  if (answer.status !== 200) return undefined;
  try {
    const decoded = decodeHubWindowNoteAnswer(answer.body);
    return decoded.status === "signed" ? decoded.note : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The person's own Remove and Revoke of a computer the hub introduced: each
 * also records a dismissal, so the next roster refresh does not list it again.
 * Roster cleanup goes through the undecorated lifecycle and records nothing.
 */
export function withHubComputerDismissals(
  lifecycle: HostFederationLifecycle,
  registry: ClientHostRegistry,
  storage: ClientHostRegistryStorage,
): HostFederationLifecycle {
  const dismissIfIntroduced = async (hostId: string): Promise<void> => {
    if ((await registry.get(hostId))?.through !== "hub") return;
    const { createHubWindowDismissalStore } =
      await import("@octant/client-runtime/hub-window-computers");
    await createHubWindowDismissalStore(storage).dismiss(hostId);
  };
  return {
    ...lifecycle,
    removeLocal: async (hostId, introducedKeyId) => {
      if (introducedKeyId === undefined) await dismissIfIntroduced(String(hostId));
      return lifecycle.removeLocal(hostId, introducedKeyId);
    },
    revoke: async (hostId, options) => {
      await dismissIfIntroduced(String(hostId));
      return options === undefined ? lifecycle.revoke(hostId) : lifecycle.revoke(hostId, options);
    },
  };
}
