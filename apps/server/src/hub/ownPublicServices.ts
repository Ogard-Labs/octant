// What this computer's public entrance serves: its own webhook addresses, its
// own read-only links and its own paired devices, and nothing of any other
// computer. The receiving half of each feature faces the internet and the
// owning half holds the person's choices; both run here, so what passes between
// them never leaves this process.

import type { HubHostIdentity } from "./hubLink";
import type { HubRelayService, RelayTunnelEnd } from "./hubRelayService";
import { holdsGroup, type HubState, type HubStatePort } from "./hubStateStore";
import type { HubVisitorService } from "./hubVisitorService";
import type { HubWebhookService } from "./hubWebhookService";
import type { SpokeRelayHubPort, SpokeRelayService } from "./spokeRelayService";
import type { SpokeVisitorHubPort, SpokeVisitorService } from "./spokeVisitorService";
import type { SpokeWebhookHubPort, SpokeWebhookService } from "./spokeWebhookService";

/**
 * The computer whose person turned the entrance on, while it is on. An entrance
 * left from an old group never counts: only the person's own switch names a
 * computer, and one that still holds a group it could not end serves nobody.
 */
export function localPublicHost(
  state: HubState,
  identity?: () => HubHostIdentity,
): string | undefined {
  const entrance = state.publicEntrance;
  if (!entrance?.enabled || !entrance.localHostId || holdsGroup(state)) return;
  if (identity && String(identity().hostId) !== entrance.localHostId) return;
  return entrance.localHostId;
}

export function publicServiceAccess(store: HubStatePort, identity: () => HubHostIdentity) {
  const serving = () => localPublicHost(store.load(), identity) !== undefined;
  return {
    serving,
    endpoints: serving,
    visitors: () => serving() && store.load().visitorHub?.enabled === true,
    relay: () => serving() && store.load().relayHub?.enabled === true,
    signer: () => (serving() ? String(identity().hostId) : undefined),
    fingerprint: (id: string) =>
      serving() && id === String(identity().hostId)
        ? identity().signing.hostKeyFingerprint
        : undefined,
  };
}

/** Both halves of each public feature on this computer. */
export interface OwnPublicServices {
  readonly webhooks: Pick<HubWebhookService, "sealingKey" | "receiveEndpoints">;
  readonly visitors: Pick<HubVisitorService, "receiveGrants">;
  readonly spokeWebhooks: Pick<SpokeWebhookService, "receive">;
  readonly spokeVisitors: Pick<SpokeVisitorService, "fetch">;
  readonly relay: Pick<HubRelayService, "receiveDevices">;
  readonly spokeRelay: Pick<SpokeRelayService, "openLocalTunnel">;
}

/** Carries each request between the two halves, and refuses one that names another computer. */
export function connectOwnPublicServices(deps: {
  readonly state: HubStatePort;
  readonly identity: () => HubHostIdentity;
  readonly own: () => OwnPublicServices;
}) {
  const self = () => localPublicHost(deps.state.load(), deps.identity);
  const webhookHub: SpokeWebhookHubPort = {
    targets: () => {
      const memberId = self();
      return memberId === undefined
        ? []
        : [{ memberId, fingerprint: deps.identity().signing.hostKeyFingerprint }];
    },
    sealingKey: async (memberId) =>
      self() === memberId ? deps.own().webhooks.sealingKey() : undefined,
    sendEndpoints: async (memberId, update) => {
      if (self() !== memberId) return false;
      deps.own().webhooks.receiveEndpoints(memberId, update);
      return true;
    },
  };
  const visitorHub: SpokeVisitorHubPort = {
    target: () => {
      const memberId = self();
      return memberId === undefined ? undefined : { memberId };
    },
    sendGrants: async (update) => {
      const memberId = self();
      if (memberId === undefined) return { sent: false };
      const receipt = deps.own().visitors.receiveGrants(memberId, update);
      if (receipt.count !== update.grants.length) return { sent: false };
      return {
        sent: true,
        hub: {
          memberId,
          ...(receipt.publicOrigin ? { publicOrigin: receipt.publicOrigin } : {}),
        },
      };
    },
  };
  const relayHub: SpokeRelayHubPort = {
    sendDevices: async (update) => {
      const memberId = self();
      if (memberId === undefined) return { taken: false };
      const receipt = deps.own().relay.receiveDevices(memberId, update);
      return { taken: true, ...(receipt.relay ? { relay: receipt.relay } : {}) };
    },
  };
  return {
    webhookHub,
    visitorHub,
    relayHub,
    /** Hands one queued webhook delivery to the half that owns the address. */
    deliverWebhook: async (
      memberId: string,
      envelope: Parameters<SpokeWebhookService["receive"]>[0],
    ) => (self() === memberId ? deps.own().spokeWebhooks.receive(envelope) : undefined),
    /** Asks the half that owns a link, on every visitor request. */
    askVisitorLink: async (
      memberId: string,
      request: Parameters<SpokeVisitorService["fetch"]>[0],
    ) => (self() === memberId ? deps.own().spokeVisitors.fetch(request, memberId) : undefined),
    openRelayTunnel: async (
      memberId: string,
      deviceFingerprint: string,
    ): Promise<RelayTunnelEnd | undefined> => {
      if (self() !== memberId) return undefined;
      const opened = deps.own().spokeRelay.openLocalTunnel({ deviceFingerprint });
      return opened.status === "accepted" ? opened.tunnel : undefined;
    },
  };
}
