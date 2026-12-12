// The phone as an owner device: it builds an owner client for each computer on
// the hub it joined with an owner code. Reading and acting on alerts is shared
// with the browser in @octant/client-runtime (ownerAlerts); the protocol is in
// hubOwnerClient, and the unlock key is in ownerUnlockKey.

import {
  createGuestSigner,
  createOwnerClient,
  guestSpokeTargets,
  type OwnerMergeUnlock,
  type OwnerSpoke,
  type PinnedListenerTransportPort,
  type RemoteDeviceKeyStore,
} from "@octant/client-runtime";
import type { GuestHubState, GuestHubStore } from "./hubGuestFlow";
import type { PhoneUnlockKey } from "./ownerUnlockKey";

/** A computer on the hub with the owner client that reaches it, and the role its roster entry gives it. */
export interface OwnerComputer {
  readonly memberId: string;
  readonly name: string;
  readonly role: ReturnType<typeof guestSpokeTargets>[number]["role"];
  readonly client: ReturnType<typeof createOwnerClient>;
}

/**
 * An owner client for every computer on the hub, the hub's own computer and
 * its standbys included, or none when this phone is not an owner or holds no
 * unlock key. Each computer keeps its own owner list, so each is asked itself.
 */
export async function ownerComputersOf(input: {
  readonly state: GuestHubState;
  readonly deviceKeyStore: RemoteDeviceKeyStore;
  readonly transport: PinnedListenerTransportPort;
  readonly unlockKey: PhoneUnlockKey;
}): Promise<ReadonlyArray<OwnerComputer>> {
  if (input.state.owner !== true) return [];
  const unlock = await input.unlockKey.signer();
  if (unlock === undefined) return [];
  const keyPair = await input.deviceKeyStore.get(input.state.record.deviceKeyId);
  if (keyPair === undefined) return [];
  const identity = await createGuestSigner({
    memberId: input.state.record.selfMemberId,
    keyPair,
  });
  return guestSpokeTargets(input.state.record).map((target) => ({
    memberId: target.memberId,
    name: target.name,
    role: target.role,
    client: createOwnerClient({ target, identity, unlock, transport: input.transport }),
  }));
}

/** Every computer on the hub that can raise new-member alerts (hub, standbys, and spokes). */
export function ownerAlertComputersAmong(
  computers: ReadonlyArray<OwnerComputer>,
): ReadonlyArray<OwnerSpoke> {
  return computers
    .filter(
      (computer): computer is OwnerComputer & { readonly role: "hub" | "spoke" | "standby-hub" } =>
        computer.role === "hub" || computer.role === "spoke" || computer.role === "standby-hub",
    )
    .map(({ memberId, name, role, client }) => ({
      memberId,
      name,
      role,
      client,
    }));
}

/** The spokes among them: postures and spoke approvals live on spokes and standbys, never the hub. */
export function ownerSpokesAmong(
  computers: ReadonlyArray<OwnerComputer>,
): ReadonlyArray<OwnerSpoke> {
  return computers
    .filter(
      (computer): computer is OwnerComputer & { readonly role: "spoke" | "standby-hub" } =>
        computer.role === "spoke" || computer.role === "standby-hub",
    )
    .map(({ memberId, name, role, client }) => ({ memberId, name, role, client }));
}

/** An owner client for each spoke on the hub, or none when this phone is not an owner or holds no unlock key. */
export async function ownerSpokesOf(
  input: Parameters<typeof ownerComputersOf>[0],
): Promise<ReadonlyArray<OwnerSpoke>> {
  return ownerSpokesAmong(await ownerComputersOf(input));
}

/**
 * The unlock a paired host may ask this phone's merge for. The host names
 * itself by its hub member id; the phone answers only if it joined the hub as
 * an owner and that computer, the hub or a spoke, is on its roster. The person
 * is asked for Face ID, Touch ID, or the passcode once, for that merge alone.
 */
export function phoneOwnerMergeUnlock(input: {
  readonly guestHubStore: Pick<GuestHubStore, "load">;
  readonly deviceKeyStore: RemoteDeviceKeyStore;
  readonly transport: PinnedListenerTransportPort;
  readonly unlockKey: PhoneUnlockKey;
}): OwnerMergeUnlock {
  return async ({ hostMemberId, path, body }) => {
    const state = await input.guestHubStore.load();
    if (state?.owner !== true) return { status: "no-owner-device" };
    const target = guestSpokeTargets(state.record).find(
      (candidate) => candidate.memberId === hostMemberId,
    );
    const unlock = await input.unlockKey.signer();
    const keyPair = await input.deviceKeyStore.get(state.record.deviceKeyId);
    if (target === undefined || unlock === undefined || keyPair === undefined) {
      return { status: "no-owner-device" };
    }
    const identity = await createGuestSigner({ memberId: state.record.selfMemberId, keyPair });
    return createOwnerClient({ target, identity, unlock, transport: input.transport }).unlockMerge(
      path,
      body,
    );
  };
}
