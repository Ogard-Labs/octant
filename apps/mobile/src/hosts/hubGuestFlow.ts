// The phone as a guest of a hub: what it keeps about the hub, how it adds each
// spoke that admitted it as a host the app can open, and how it re-reads the
// hub's roster when the app opens so a removed member disappears. The hub and
// spoke protocol is in @octant/client-runtime (hubGuestClient); this file only
// joins it to the phone's host list and device keys.

import { decodeSignedHubRoster } from "@octant/contracts";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import {
  admitGuestOnSpoke,
  createGuestSigner,
  guestSpokeTargets,
  refreshGuestRoster,
  type GuestHubRecord,
  type GuestJoinFinish,
  type GuestSigner,
  type GuestSpokeAdmission,
  type GuestSpokeTarget,
  type PinnedListenerTransportPort,
  type RemoteDeviceKeyStore,
} from "@octant/client-runtime";
import {
  holdsGuestTarget,
  type MobileHostRegistry,
  type MobileHostRegistryStorage,
} from "./HostRegistry";

/** A spoke that admitted this phone, as the host list holds it. */
export interface GuestSpokeHost {
  readonly memberId: string;
  readonly hostId: string;
  /** The device the spoke made for this phone; a different one on reopening means the spoke let the old one go. */
  readonly deviceId?: string;
  readonly origin?: string;
  readonly hostKeyFingerprint?: string;
  readonly pin?: string;
}

/** A spoke on the roster that refused this phone; it stays listed, with no action. */
export interface GuestSpokeRefusal {
  readonly memberId: string;
  readonly name: string;
}

/** What the phone keeps about the hub it joined. No key material: the device key lives in the key store. */
export interface GuestHubState {
  readonly record: GuestHubRecord;
  readonly deviceLabel: string;
  readonly spokes: ReadonlyArray<GuestSpokeHost>;
  readonly notAccepted: ReadonlyArray<GuestSpokeRefusal>;
  /** Set when the phone joined with an owner code and presented its unlock key. */
  readonly owner?: true;
}

export interface GuestHubStore {
  readonly load: () => Promise<GuestHubState | undefined>;
  readonly save: (state: GuestHubState) => Promise<void>;
  readonly clear: () => Promise<void>;
}

const STORE_KEY = "octant.mobile.guest-hub.v1";

export function createGuestHubStore(storage: MobileHostRegistryStorage): GuestHubStore {
  return {
    async load() {
      const raw = await storage.getItem(STORE_KEY);
      if (raw === null || raw.length === 0) return undefined;
      try {
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed !== "object" || parsed === null) return undefined;
        const state = parsed as GuestHubState;
        decodeSignedHubRoster(state.record.roster);
        return state;
      } catch {
        // A stored hub that cannot be trusted is not used; joining again replaces it.
        return undefined;
      }
    },
    save: (state) => storage.setItem(STORE_KEY, JSON.stringify(state)),
    clear: () => storage.deleteItem(STORE_KEY),
  };
}

export interface GuestSpokeDependencies {
  readonly transport: PinnedListenerTransportPort;
  readonly deviceKeyStore: RemoteDeviceKeyStore;
  readonly registry: Pick<MobileHostRegistry, "list" | "get" | "upsert" | "insertGuest">;
  /** Takes a host off the phone and deletes what the phone holds for it. */
  readonly removeHost: (hostId: string, expectedKeyId: string) => Promise<unknown>;
  /** Waits before asking a spoke again; the phone uses a real timer, tests an instant one. */
  readonly retryDelay?: (milliseconds: number) => Promise<void>;
}

function abortReason(signal: AbortSignal): Error {
  if (signal.reason instanceof Error) return signal.reason;
  const error = new Error("Aborted");
  error.name = "AbortError";
  return error;
}

/** Propagates an abort signal into every fetch opened through a pinned listener transport. */
export function withAbortSignal(
  transport: PinnedListenerTransportPort,
  signal: AbortSignal | undefined,
): PinnedListenerTransportPort {
  if (signal === undefined) return transport;
  return (options) => {
    const bound = transport(options);
    if (bound.status === "unavailable") return bound;
    const fetchWithSignal: typeof globalThis.fetch = async (fetchInput, init) => {
      if (signal.aborted) {
        throw abortReason(signal);
      }
      const existing = init?.signal ?? undefined;
      if (existing === undefined) {
        return bound.fetch(fetchInput, { ...init, signal });
      }
      if (existing.aborted) {
        throw abortReason(existing);
      }
      // Combine signals manually rather than calling AbortSignal.any so Hermes works everywhere.
      const combined = new AbortController();
      const onAbort = () => combined.abort();
      existing.addEventListener("abort", onAbort, { once: true });
      signal.addEventListener("abort", onAbort, { once: true });
      try {
        return await bound.fetch(fetchInput, { ...init, signal: combined.signal });
      } finally {
        existing.removeEventListener("abort", onAbort);
        signal.removeEventListener("abort", onAbort);
      }
    };
    return { status: "available", fetch: fetchWithSignal };
  };
}

// The hub publishes a new roster without waiting for the spokes, so the first
// ask can reach a spoke that has not heard of this phone yet.
const ROSTER_RETRY_DELAYS_MS = [500, 1500, 4000] as const;

const wait = (milliseconds: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    signal?.addEventListener("abort", onAbort, { once: true });
  });

async function admitGuestWithRetry(
  input: Parameters<typeof admitGuestOnSpoke>[0],
  retryDelay: (milliseconds: number) => Promise<void>,
  signal?: AbortSignal,
): ReturnType<typeof admitGuestOnSpoke> {
  if (signal?.aborted) return { status: "unreachable" };
  let admission = await admitGuestOnSpoke(input);
  for (const delay of ROSTER_RETRY_DELAYS_MS) {
    if (signal?.aborted) return { status: "unreachable" };
    if (admission.status !== "refused" || admission.kind !== "not-in-roster") break;
    await retryDelay(delay);
    if (signal?.aborted) return { status: "unreachable" };
    admission = await admitGuestOnSpoke(input);
  }
  return admission;
}

interface AdmittedSpokeResult {
  readonly target: GuestSpokeTarget;
  readonly admission: GuestSpokeAdmission;
}

// The same host can later be paired directly. A guest record only owns the
// registration for the device the spoke admitted at the recorded origin.
async function guestKeyId(
  store: RemoteDeviceKeyStore,
  spoke: GuestSpokeHost,
): Promise<string | undefined> {
  if (spoke.origin === undefined || spoke.deviceId === undefined) return undefined;
  const key = await store.findByOrigin(spoke.origin);
  return key !== undefined && String(key.hostId) === spoke.hostId && key.deviceId === spoke.deviceId
    ? key.keyId
    : undefined;
}

async function removeGuestSpoke(
  input: Pick<GuestSpokeDependencies, "deviceKeyStore" | "registry" | "removeHost">,
  spoke: GuestSpokeHost,
): Promise<void> {
  const keyId = await guestKeyId(input.deviceKeyStore, spoke);
  if (keyId !== undefined && (await input.registry.get(spoke.hostId))?.keyId === keyId) {
    await input.removeHost(spoke.hostId, keyId);
  }
}

async function admitGuestSpokes(
  input: Pick<GuestSpokeDependencies, "registry" | "deviceKeyStore"> & {
    readonly record: GuestHubRecord;
    readonly signer: GuestSigner;
    readonly deviceLabel: string;
    readonly previous?: GuestHubState;
    readonly transport: PinnedListenerTransportPort;
    readonly retryDelay?: (milliseconds: number) => Promise<void>;
    readonly signal?: AbortSignal;
  },
): Promise<ReadonlyArray<AdmittedSpokeResult> | undefined> {
  if (input.signal?.aborted) return undefined;
  const targets = guestSpokeTargets(input.record).filter(
    (target) => target.role === "spoke" || target.role === "standby-hub",
  );
  const transport = withAbortSignal(input.transport, input.signal);
  const retryDelay =
    input.retryDelay ?? ((milliseconds: number) => wait(milliseconds, input.signal));
  const results: AdmittedSpokeResult[] = [];
  for (const target of targets) {
    if (input.signal?.aborted) return undefined;
    const listed = await input.registry.list();
    if (listed.kind !== "ok") return undefined;
    const existing = listed.hosts.filter((host) =>
      holdsGuestTarget(host, target.memberId, target.origin),
    );
    // An upgrade can check a saved introduction for revocation. A roster
    // alone cannot add, restore or replace a pairing on this phone.
    if (input.previous !== undefined || existing.length > 0) {
      const saved = input.previous?.spokes.find((spoke) => spoke.memberId === target.memberId);
      if (
        saved === undefined ||
        saved.origin !== target.origin ||
        saved.pin !== target.pin ||
        saved.hostKeyFingerprint !==
          input.record.roster.roster.members.find(
            (member) => String(member.memberId) === target.memberId,
          )?.identityKeyFingerprint ||
        existing.length !== 1 ||
        existing[0]?.hostId !== target.memberId ||
        existing[0].keyId !== (await guestKeyId(input.deviceKeyStore, saved))
      )
        continue;
    }
    const admission = await admitGuestWithRetry(
      {
        target,
        signer: input.signer,
        deviceLabel: input.deviceLabel,
        transport,
      },
      retryDelay,
      input.signal,
    );
    if (input.signal?.aborted) return undefined;
    results.push({ target, admission });
  }
  return results;
}

async function persistGuestSpokes(
  input: Pick<GuestSpokeDependencies, "deviceKeyStore" | "registry" | "removeHost"> & {
    readonly record: GuestHubRecord;
    readonly deviceLabel: string;
    readonly previous?: GuestHubState;
    readonly admissions: ReadonlyArray<AdmittedSpokeResult>;
    readonly signal?: AbortSignal;
  },
): Promise<GuestHubState> {
  const onRoster = new Set(input.admissions.map(({ target }) => target.memberId));
  const held = new Map((input.previous?.spokes ?? []).map((spoke) => [spoke.memberId, spoke]));
  const refusedBefore = new Map(
    (input.previous?.notAccepted ?? []).map((spoke) => [spoke.memberId, spoke]),
  );

  for (const [memberId, spoke] of held) {
    if (input.signal?.aborted) break;
    if (onRoster.has(memberId)) continue;
    await removeGuestSpoke(input, spoke);
    held.delete(memberId);
  }

  const notAccepted = new Map<string, GuestSpokeRefusal>();
  for (const { target, admission } of input.admissions) {
    if (input.signal?.aborted) break;
    const saved = held.get(target.memberId);
    if (admission.status === "refused" && admission.kind !== "devices-unavailable") {
      if (saved !== undefined) {
        await removeGuestSpoke(input, saved);
        held.delete(target.memberId);
        if (input.signal?.aborted) break;
      }
      notAccepted.set(target.memberId, { memberId: target.memberId, name: target.name });
      continue;
    }
    // A spoke whose device pairing is not running yet will admit the phone once
    // it is: that is "ask again later", not a refusal.
    if (admission.status === "unreachable" || admission.status === "refused") {
      const before = refusedBefore.get(target.memberId);
      if (before !== undefined && saved === undefined) notAccepted.set(target.memberId, before);
      continue;
    }
    const member = input.record.roster.roster.members.find(
      (entry) => String(entry.memberId) === target.memberId,
    );
    if (member === undefined) continue;
    if (saved !== undefined) {
      if (
        saved.deviceId === admission.deviceId &&
        (saved.origin === undefined || saved.origin === target.origin) &&
        (saved.hostKeyFingerprint === undefined ||
          saved.hostKeyFingerprint === member.identityKeyFingerprint) &&
        (saved.pin === undefined || saved.pin === target.pin)
      ) {
        continue;
      }
      await removeGuestSpoke(input, saved);
      held.delete(target.memberId);
      // A replacement device needs a fresh direct pairing.
      continue;
    }
    // The phone reaches the spoke with the key it paired with at the hub, held
    // to the pin the roster gave: the spoke admitted that key as a paired device.
    // The key is copied inside the store, never read out: the phone's store hands
    // a saved key back non-extractable and could not save it again.
    const hostId = decodeStableHostId(target.memberId);
    let keyId: string | undefined;
    try {
      keyId = await input.deviceKeyStore.copyKey(input.record.deviceKeyId, {
        origin: target.origin,
        hostId,
      });
      if (keyId === undefined) continue;
      if (input.signal?.aborted) {
        await input.deviceKeyStore.remove(keyId).catch(() => undefined);
        break;
      }
      await input.deviceKeyStore.updateMetadata(keyId, {
        deviceId: admission.deviceId,
        credentialGeneration: 1,
        hostKeyFingerprint: member.identityKeyFingerprint,
        listenerTrust: { current: { kind: "pinned", pin: target.pin } },
      });
      if (input.signal?.aborted) {
        await input.deviceKeyStore.remove(keyId).catch(() => undefined);
        break;
      }
      const inserted = await input.registry.insertGuest({
        hostId: target.memberId,
        origin: target.origin,
        label: target.name,
        keyId,
        credentialGeneration: 1,
        hostKeyFingerprint: member.identityKeyFingerprint,
      });
      if (!inserted) {
        await input.deviceKeyStore.remove(keyId).catch(() => undefined);
        continue;
      }
    } catch {
      // One spoke that cannot be saved must not undo the others or the join:
      // it is left out and admitted again the next time the app opens.
      if (keyId !== undefined) await input.deviceKeyStore.remove(keyId).catch(() => undefined);
      continue;
    }
    held.set(target.memberId, {
      memberId: target.memberId,
      hostId: target.memberId,
      deviceId: admission.deviceId,
      origin: target.origin,
      hostKeyFingerprint: member.identityKeyFingerprint,
      pin: target.pin,
    });
  }

  return {
    record: input.record,
    deviceLabel: input.deviceLabel,
    spokes: [...held.values()],
    notAccepted: [...notAccepted.values()],
  };
}

/**
 * Refresh only the phone's saved introductions. A refused or removed
 * registration expires, an unreachable one stays, and a computer first
 * seen on refresh needs its own pairing.
 */
export async function connectGuestSpokes(
  input: GuestSpokeDependencies & {
    readonly record: GuestHubRecord;
    readonly signer: GuestSigner;
    readonly deviceLabel: string;
    readonly previous?: GuestHubState;
    readonly signal?: AbortSignal;
  },
): Promise<GuestHubState> {
  const admissions = await admitGuestSpokes(input);
  if (admissions === undefined || input.signal?.aborted) {
    return {
      record: input.record,
      deviceLabel: input.deviceLabel,
      spokes: [...(input.previous?.spokes ?? [])],
      notAccepted: [...(input.previous?.notAccepted ?? [])],
    };
  }
  return persistGuestSpokes({
    deviceKeyStore: input.deviceKeyStore,
    registry: input.registry,
    removeHost: input.removeHost,
    record: input.record,
    deviceLabel: input.deviceLabel,
    admissions,
    ...(input.previous === undefined ? {} : { previous: input.previous }),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
}

export type GuestJoinOutcome =
  | { readonly status: "waiting" }
  | { readonly status: "canceled" }
  | { readonly status: "joined"; readonly state: GuestHubState }
  | {
      readonly status: "refused";
      readonly kind: Extract<GuestJoinFinish, { status: "refused" }>["kind"];
    };

/** One check of the hub's answer; once approved, the spokes are added and the hub is remembered. */
export async function finishGuestJoin(
  input: GuestSpokeDependencies & {
    readonly finish: () => Promise<GuestJoinFinish>;
    readonly deviceLabel: string;
    readonly store: GuestHubStore;
    /** The phone presented its unlock key with an owner code. */
    readonly owner?: boolean;
    /** Aborts spoke admission and stops any registry or store writes once the join is canceled. */
    readonly signal?: AbortSignal;
  },
): Promise<GuestJoinOutcome> {
  if (input.signal?.aborted) return { status: "canceled" };
  let finished: GuestJoinFinish;
  try {
    finished = await input.finish();
  } catch (error) {
    if (input.signal?.aborted) return { status: "canceled" };
    throw error;
  }
  if (input.signal?.aborted) return { status: "canceled" };
  if (finished.status === "awaiting-approval") return { status: "waiting" };
  if (finished.status === "refused") return { status: "refused", kind: finished.kind };
  // Admit spokes before writing to the host registry so canceling while spoke
  // network requests are in flight leaves neither the hub nor spokes persisted.
  const admissions = await admitGuestSpokes({
    registry: input.registry,
    deviceKeyStore: input.deviceKeyStore,
    record: finished.record,
    signer: finished.signer,
    deviceLabel: input.deviceLabel,
    transport: input.transport,
    ...(input.retryDelay === undefined ? {} : { retryDelay: input.retryDelay }),
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  if (admissions === undefined || input.signal?.aborted) return { status: "canceled" };
  // The hub is a host in its own right, for the threads it runs. It is reached
  // with the pairing the person just approved, not through spoke admission.
  try {
    await input.registry.upsert({
      hostId: finished.approval.hostId,
      origin: finished.approval.origin,
      label: finished.record.hub.name,
      keyId: finished.approval.deviceKeyId,
      credentialGeneration: finished.approval.credentialGeneration,
      hostKeyFingerprint: finished.approval.hostKeyFingerprint,
    });
  } catch {
    // The join is done at the hub; a full store must not forget the hub or retry it.
  }
  if (input.signal?.aborted) return { status: "canceled" };
  const connected = await persistGuestSpokes({
    deviceKeyStore: input.deviceKeyStore,
    registry: input.registry,
    removeHost: input.removeHost,
    record: finished.record,
    deviceLabel: input.deviceLabel,
    admissions,
    ...(input.signal === undefined ? {} : { signal: input.signal }),
  });
  if (input.signal?.aborted) return { status: "canceled" };
  const state: GuestHubState = input.owner === true ? { ...connected, owner: true } : connected;
  await input.store.save(state);
  if (input.signal?.aborted) return { status: "canceled" };
  return { status: "joined", state };
}

export type GuestReopenOutcome =
  | { readonly status: "none" }
  | { readonly status: "unchanged"; readonly state: GuestHubState }
  | { readonly status: "updated"; readonly state: GuestHubState }
  /** The hub refused the read for a reason that is not membership; nothing changed, ask again later. */
  | { readonly status: "retry-later"; readonly state: GuestHubState }
  | { readonly status: "removed" };

/**
 * Re-reads the hub's roster when the app opens. A roster the hub did not sign,
 * or an older one, changes nothing. When the hub no longer answers this phone
 * as a member, every host added through it is removed.
 */
export async function reopenGuestHub(
  input: GuestSpokeDependencies & { readonly store: GuestHubStore },
): Promise<GuestReopenOutcome> {
  const held = await input.store.load();
  if (held === undefined) return { status: "none" };
  const keyPair = await input.deviceKeyStore.get(held.record.deviceKeyId);
  if (keyPair === undefined) return { status: "unchanged", state: held };
  const signer = await createGuestSigner({ memberId: held.record.selfMemberId, keyPair });
  const refreshed = await refreshGuestRoster({
    record: held.record,
    signer,
    transport: input.transport,
  });
  if (refreshed.status === "hub-refused") {
    // Only the hub saying it does not know this guest ends membership. A stale
    // signed request (clock drift), a replay or a hub that is off is transient.
    if (refreshed.kind !== "unknown-sender") return { status: "retry-later", state: held };
    for (const spoke of held.spokes) await removeGuestSpoke(input, spoke);
    await input.removeHost(held.record.hub.memberId, held.record.deviceKeyId);
    await input.store.clear();
    return { status: "removed" };
  }
  if (refreshed.status !== "accepted" && refreshed.status !== "unchanged") {
    return { status: "unchanged", state: held };
  }
  const connected = await connectGuestSpokes({
    ...input,
    record: refreshed.record,
    signer,
    deviceLabel: held.deviceLabel,
    previous: held,
  });
  const state: GuestHubState = held.owner === true ? { ...connected, owner: true } : connected;
  await input.store.save(state);
  return { status: "updated", state };
}
