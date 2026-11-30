// The phone as an owner device: it builds an owner client for each computer on
// the hub it joined with an owner code. Reading and acting on alerts is shared
// with the browser in @octant/client-runtime (ownerAlerts); confirming a move a
// window holds for the phone is in ownerThreadMove; the protocol is in
// hubOwnerClient, and the unlock key is in ownerUnlockKey.

import type { ThreadMovePhoneConfirmation } from "@octant/contracts";
import {
  confirmThreadMoveOnPhone,
  createGuestSigner,
  createOwnerClient,
  guestSpokeTargets,
  holdUnlockForOneAction,
  type OwnerActionResult,
  type OwnerMergeUnlock,
  type OwnerSpoke,
  type OwnerUnlockSigner,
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

/** The spokes among them: alerts, postures and approvals are a spoke's, never the hub's or a standby's. */
export function ownerSpokesAmong(
  computers: ReadonlyArray<OwnerComputer>,
): ReadonlyArray<OwnerSpoke> {
  return computers
    .filter((computer) => computer.role === "spoke")
    .map(({ memberId, name, client }) => ({ memberId, name, client }));
}

/** An owner client for each spoke on the hub, or none when this phone is not an owner or holds no unlock key. */
export async function ownerSpokesOf(
  input: Parameters<typeof ownerComputersOf>[0],
): Promise<ReadonlyArray<OwnerSpoke>> {
  return ownerSpokesAmong(await ownerComputersOf(input));
}

/** A move a computer holds until this phone confirms it, with the computer that holds it. */
export interface PhoneHeldMove {
  readonly source: { readonly memberId: string; readonly name: string };
  readonly confirmation: ThreadMovePhoneConfirmation;
}

export interface PhoneThreadMoves {
  /** Every move the hub's spokes hold for an owner phone, and the computers that did not answer. */
  readonly read: () => Promise<{
    readonly moves: ReadonlyArray<PhoneHeldMove>;
    readonly unanswered: ReadonlyArray<string>;
  }>;
  /**
   * Confirms one held move: the destination issues the ticket after this
   * phone's own unlock there, then the source is handed the ticket id. The
   * person is asked for Face ID, Touch ID, or the passcode once for both.
   */
  readonly confirm: (move: PhoneHeldMove) => Promise<OwnerActionResult>;
}

/**
 * Moves a window holds for this phone to confirm, or undefined when this phone
 * is not an owner or holds no unlock key. A spoke or a standby computer moves a
 * thread away, never the hub; a destination may be any of them, and each checks
 * this phone against its own owner list.
 */
export async function phoneThreadMovesOf(input: {
  readonly state: GuestHubState;
  readonly deviceKeyStore: RemoteDeviceKeyStore;
  readonly transport: PinnedListenerTransportPort;
  readonly unlockKey: PhoneUnlockKey;
}): Promise<PhoneThreadMoves | undefined> {
  if (input.state.owner !== true) return undefined;
  const unlock = await input.unlockKey.signer();
  const keyPair = await input.deviceKeyStore.get(input.state.record.deviceKeyId);
  if (unlock === undefined || keyPair === undefined) return undefined;
  const identity = await createGuestSigner({
    memberId: input.state.record.selfMemberId,
    keyPair,
  });
  const targets = guestSpokeTargets(input.state.record);
  const clientFor = (target: (typeof targets)[number], signer: OwnerUnlockSigner) =>
    createOwnerClient({ target, identity, unlock: signer, transport: input.transport });
  return {
    read: async () => {
      const answers = await Promise.all(
        targets
          // A standby computer is a spoke too and moves threads away; only the
          // hub itself moves nothing away.
          .filter((target) => target.role !== "hub")
          .map(async (target) => ({
            target,
            answer: await clientFor(target, unlock).moveConfirmations(),
          })),
      );
      return {
        moves: answers.flatMap(({ target, answer }) =>
          answer.status === "read"
            ? answer.confirmations.map((confirmation) => ({
                source: { memberId: target.memberId, name: target.name },
                confirmation,
              }))
            : [],
        ),
        unanswered: answers
          .filter(({ answer }) => answer.status === "unreachable")
          .map(({ target }) => target.name),
      };
    },
    confirm: async (move) => {
      const source = targets.find((target) => target.memberId === move.source.memberId);
      const destination = targets.find(
        (target) => target.memberId === String(move.confirmation.destinationMemberId),
      );
      if (source === undefined || destination === undefined) {
        return { status: "refused", kind: "not-an-owner" };
      }
      const held = holdUnlockForOneAction(unlock);
      try {
        return await confirmThreadMoveOnPhone({
          source: { memberId: source.memberId, ...clientFor(source, held.signer) },
          destination: clientFor(destination, held.signer),
          confirmation: move.confirmation,
        });
      } finally {
        held.release();
      }
    },
  };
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
