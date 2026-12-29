/**
 * Which paired computers this phone registered direct v2 push notifications
 * with, and the platform token each registration was made under. It lets the
 * phone notice that the system issued a new token (Apple and Google both
 * rotate them, and a restored or reinstalled app gets a different one) and
 * register the new one with every computer that expects notifications.
 *
 * The record holds a digest of the token, never the token itself. It lives in
 * secure storage beside the host list.
 */
export interface PushRegistrationRecord {
  readonly hostId: string;
  /** The device id the computer knows this phone by. */
  readonly deviceId: string;
  /** SHA-256 of the platform token the computer's registration was made under, in hex. */
  readonly tokenDigest: string;
  /**
   * The public key this phone handed the computer to seal alerts to, or absent
   * when it handed over none. Kept rather than a mark that one was sent, so a
   * key the phone has since lost and made again is handed over again.
   */
  readonly textKey?: string;
  /**
   * Set while local cleanup or the paired computer's acknowledgement is
   * pending. The next run retries clearing, never registering, this record.
   */
  readonly forgetPending?: true;
  /**
   * Set when the person turned off hearing about new devices for this
   * computer; absent, the phone hears of them. Kept so a token rotation
   * registers the same choice again.
   */
  readonly newDevices?: false;
  /**
   * Set when the person opted in to showing thread and project names on the
   * lock screen for this computer; absent, names stay hidden.
   */
  readonly threadTitles?: true;
  /** Per-kind opt-outs; each defaults to on when absent so older records stay compatible. */
  readonly approvalNeeded?: false;
  readonly waiting?: false;
  readonly failure?: false;
  readonly completion?: false;
  /** Failure and completion above remain the person's choices while focus quiets them.
   * A lost receipt requires another write even if the person switches back. */
  readonly focus?: "decisions" | "pending";
}

/**
 * Keeps an older operation from undoing a newer one on the same computer. Turning
 * notifications off cancels whatever was started before it and waits for it to
 * stop, so a rotation that began earlier cannot re-register or restore the
 * record once the person has turned them off.
 */
export interface PhoneNotificationLifecycle {
  /** Ends every operation on this computer started before now, at its next checkpoint. */
  readonly cancel: (hostId: string) => void;
  /**
   * Captures the computer's current lifecycle generation and answers true once
   * `cancel` is called for it afterwards, even for async work started before `run`.
   */
  readonly watch?: (hostId: string) => () => boolean;
  /**
   * Runs one operation on a computer after those started before it. Waits at
   * most `maxWaitMs` for them (an operation stuck on the network must not hold
   * up removing a computer); the operation sees `isCancelled` turn true once
   * `cancel` is called for the computer after this call.
   */
  readonly run: <T>(
    hostId: string,
    operation: (isCancelled: () => boolean) => Promise<T>,
    maxWaitMs?: number,
  ) => Promise<T>;
}

export function createPhoneNotificationLifecycle(): PhoneNotificationLifecycle {
  const generations = new Map<string, number>();
  const tails = new Map<string, Promise<unknown>>();
  const generationOf = (hostId: string) => generations.get(hostId) ?? 0;
  return {
    cancel(hostId) {
      generations.set(hostId, generationOf(hostId) + 1);
    },
    watch(hostId) {
      const started = generationOf(hostId);
      return () => generationOf(hostId) !== started;
    },
    run(hostId, operation, maxWaitMs) {
      const started = generationOf(hostId);
      const before = tails.get(hostId) ?? Promise.resolve();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const waited =
        maxWaitMs === undefined
          ? before
          : Promise.race([
              before,
              new Promise<void>((resolve) => {
                timer = setTimeout(resolve, maxWaitMs);
              }),
            ]).finally(() => clearTimeout(timer));
      const result = waited.then(() => operation(() => generationOf(hostId) !== started));
      tails.set(
        hostId,
        result.catch(() => undefined),
      );
      return result;
    },
  };
}

export interface PushRegistrationBookStorage {
  readonly getItem: (key: string) => Promise<string | null>;
  readonly setItem: (key: string, value: string) => Promise<void>;
  readonly deleteItem: (key: string) => Promise<void>;
}

export interface PushRegistrationBookChange {
  readonly kind: "book" | "removing" | "paired" | "pending-native-forget";
  readonly hostId: string;
}

export interface PendingNativeForget {
  readonly hostId: string;
  readonly generation: number;
}

export interface PushRegistrationBook {
  /** Shared by every operation on this book, so they can cancel one another. */
  readonly lifecycle: PhoneNotificationLifecycle;
  readonly list: () => Promise<ReadonlyArray<PushRegistrationRecord>>;
  readonly record: (entry: PushRegistrationRecord) => Promise<void>;
  readonly remove: (hostId: string) => Promise<void>;
  /** Hears of each computer notifications were off for and have just come on for. */
  readonly onTurnedOn: (listener: (hostId: string) => void) => () => void;
  /** Hears when any registration is added, updated, marked pending, removed, or marked removing. */
  readonly subscribe: (listener: (change?: PushRegistrationBookChange) => void) => () => void;
  /**
   * Marks a computer as being removed so live-status sync does not unblock it
   * before the paired-computer list drops it.
   */
  readonly markHostRemoving?: (hostId: string) => void;
  /** Clears the removal guard once the computer left the paired list. */
  readonly clearHostRemoving?: (hostId: string) => void;
  /** True while this computer is in the middle of explicit removal. */
  readonly isHostRemoving?: (hostId: string) => boolean;
  /** Snapshot of computers currently marked as being removed. */
  readonly removingHosts?: () => ReadonlySet<string>;
  /**
   * Monotonic per-host ownership generation incremented when a host is freshly
   * paired or acquires an explicit ordinary push opt-in.
   */
  readonly getHostGeneration?: (hostId: string) => number;
  /**
   * Advances a computer's ownership generation when an explicit ordinary push
   * opt-in acquires native notification eligibility, invalidating any earlier
   * in-flight live-status rollback on the same pairing. Never clears removal
   * guards or removal epochs, and returns undefined while the host is removing.
   */
  readonly markHostOptedIn?: (hostId: string) => number | undefined;
  /**
   * Marks a computer as freshly paired: clears any removal guard, advances its
   * pairing generation, and discards stale pending native forgets from older
   * pairings of the same host id.
   */
  readonly markHostPaired?: (hostId: string) => void;
  /**
   * Persists a failed native `forgetHost` rollback for retry until it succeeds
   * or a newer pairing generation takes ownership of the host.
   */
  readonly markPendingNativeForget?: (hostId: string, generation?: number) => Promise<boolean>;
  /** Clears a persisted pending native forget once `forgetHost` succeeds or is superseded. */
  readonly clearPendingNativeForget?: (hostId: string, generation?: number) => Promise<void>;
  /** Lists hosts with an unresolved failed native `forgetHost` rollback for their current generation. */
  readonly listPendingNativeForgets?: () => Promise<ReadonlyArray<PendingNativeForget>>;
  /**
   * Whether the person said Not now when Octant asked about notifications. It
   * is not asked again, whatever computer comes next, until they turn them on
   * for one themselves.
   */
  readonly declined: () => Promise<boolean>;
  readonly decline: () => Promise<void>;
}

const BOOK_KEY = "octant.mobile.push-registrations.v2";
const DECLINED_KEY = "octant.mobile.notifications-not-now.v1";
const PENDING_NATIVE_FORGET_KEY = "octant.mobile.pending-native-forgets.v1";

function isRecord(value: unknown): value is PushRegistrationRecord {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.hostId === "string" &&
    entry.hostId.length > 0 &&
    typeof entry.deviceId === "string" &&
    entry.deviceId.length > 0 &&
    typeof entry.tokenDigest === "string" &&
    entry.tokenDigest.length > 0 &&
    (entry.textKey === undefined || typeof entry.textKey === "string") &&
    (entry.forgetPending === undefined || entry.forgetPending === true) &&
    (entry.newDevices === undefined || entry.newDevices === false) &&
    (entry.threadTitles === undefined || entry.threadTitles === true) &&
    (entry.approvalNeeded === undefined || entry.approvalNeeded === false) &&
    (entry.waiting === undefined || entry.waiting === false) &&
    (entry.failure === undefined || entry.failure === false) &&
    (entry.completion === undefined || entry.completion === false) &&
    (entry.focus === undefined || entry.focus === "decisions" || entry.focus === "pending")
  );
}

/** SHA-256 of a platform token, in hex. */
export async function digestPlatformToken(
  token: string,
  subtle: SubtleCrypto = globalThis.crypto.subtle,
): Promise<string> {
  const hash = await subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function createPushRegistrationBook(
  storage: PushRegistrationBookStorage,
): PushRegistrationBook {
  // A record that cannot be read back exactly is no record: the phone then
  // registers again from the screen rather than rotate on a guess.
  const readAll = async (): Promise<ReadonlyArray<PushRegistrationRecord>> => {
    const raw = await storage.getItem(BOOK_KEY);
    if (raw === null || raw === undefined) return [];
    try {
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed) && parsed.every(isRecord) ? parsed : [];
    } catch {
      return [];
    }
  };
  const writeAll = async (entries: ReadonlyArray<PushRegistrationRecord>): Promise<void> => {
    if (entries.length === 0) {
      await storage.deleteItem(BOOK_KEY);
      return;
    }
    await storage.setItem(BOOK_KEY, JSON.stringify(entries));
  };
  const readPendingNativeForgets = async (): Promise<ReadonlyArray<string>> => {
    const raw = await storage.getItem(PENDING_NATIVE_FORGET_KEY);
    if (raw === null || raw === undefined) return [];
    const parsed: unknown = JSON.parse(raw);
    if (
      !Array.isArray(parsed) ||
      !parsed.every((value): value is string => typeof value === "string" && value.length > 0)
    ) {
      throw new Error("Unreadable pending native forget markers.");
    }
    return parsed;
  };
  const writePendingNativeForgets = async (hostIds: ReadonlyArray<string>): Promise<void> => {
    if (hostIds.length === 0) {
      await storage.deleteItem(PENDING_NATIVE_FORGET_KEY);
      return;
    }
    await storage.setItem(PENDING_NATIVE_FORGET_KEY, JSON.stringify(hostIds));
  };
  // Each change reads the whole list and writes it back, so two that overlap
  // would drop each other's. They run one after another.
  let writes: Promise<unknown> = Promise.resolve();
  const serialized = <T>(change: () => Promise<T>): Promise<T> => {
    const run = writes.then(change);
    writes = run.catch(() => undefined);
    return run;
  };

  const listeners = new Set<(hostId: string) => void>();
  const subscribers = new Set<(change?: PushRegistrationBookChange) => void>();
  const removing = new Set<string>();
  const removalEpochs = new Map<string, number>();
  const removalEpochOf = (hostId: string) => removalEpochs.get(hostId) ?? 0;
  const hostGenerations = new Map<string, number>();
  const generationOf = (hostId: string) => hostGenerations.get(hostId) ?? 0;
  const inMemoryPendingNativeForgets = new Set<string>();
  const pendingForgetGenerations = new Map<string, number>();
  const notifySubscribers = (change: PushRegistrationBookChange) => {
    for (const subscriber of subscribers) {
      try {
        subscriber(change);
      } catch {
        // Subscriber failure never breaks persistence.
      }
    }
  };
  return {
    lifecycle: createPhoneNotificationLifecycle(),
    list: () => serialized(readAll),
    record: (entry) => {
      const startedRemovalEpoch = removalEpochOf(entry.hostId);
      const startedGeneration = generationOf(entry.hostId);
      const abortedByRemoval = () =>
        entry.forgetPending !== true &&
        (removing.has(entry.hostId) ||
          removalEpochOf(entry.hostId) !== startedRemovalEpoch ||
          generationOf(entry.hostId) !== startedGeneration);
      return serialized(async () => {
        if (abortedByRemoval()) {
          return;
        }
        const entries = await readAll();
        if (abortedByRemoval()) {
          return;
        }
        const earlier = entries.find((existing) => existing.hostId === entry.hostId);
        await writeAll([...entries.filter((existing) => existing !== earlier), entry]);
        if (abortedByRemoval()) {
          // Removal started while the storage write was in flight: revert the
          // stale write without clearing the removal guard or notifying listeners.
          await writeAll(entries).catch(() => undefined);
          return;
        }
        const wasOn = earlier?.deviceId === entry.deviceId && earlier.forgetPending !== true;
        if (!wasOn && entry.forgetPending !== true) {
          await storage.deleteItem(DECLINED_KEY);
          for (const listener of listeners) listener(entry.hostId);
        }
        notifySubscribers({ kind: "book", hostId: entry.hostId });
      });
    },
    declined: () =>
      serialized(async () => {
        const raw = await storage.getItem(DECLINED_KEY);
        return raw !== null && raw !== undefined;
      }),
    decline: () => serialized(() => storage.setItem(DECLINED_KEY, "yes")),
    onTurnedOn: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    subscribe: (listener) => {
      subscribers.add(listener);
      return () => void subscribers.delete(listener);
    },
    markHostRemoving: (hostId) => {
      removalEpochs.set(hostId, removalEpochOf(hostId) + 1);
      if (removing.has(hostId)) return;
      removing.add(hostId);
      notifySubscribers({ kind: "removing", hostId });
    },
    clearHostRemoving: (hostId) => {
      if (!removing.delete(hostId)) return;
      notifySubscribers({ kind: "removing", hostId });
    },
    isHostRemoving: (hostId) => removing.has(hostId),
    removingHosts: () => new Set(removing),
    getHostGeneration: (hostId) => generationOf(hostId),
    markHostOptedIn: (hostId) => {
      if (removing.has(hostId)) return undefined;
      const nextGeneration = generationOf(hostId) + 1;
      hostGenerations.set(hostId, nextGeneration);
      return nextGeneration;
    },
    markHostPaired: (hostId) => {
      const nextGeneration = generationOf(hostId) + 1;
      hostGenerations.set(hostId, nextGeneration);
      inMemoryPendingNativeForgets.delete(hostId);
      pendingForgetGenerations.delete(hostId);
      removing.delete(hostId);
      notifySubscribers({ kind: "paired", hostId });
      void serialized(async () => {
        const current = await readPendingNativeForgets();
        if (!current.includes(hostId)) return;
        const recordedGen = pendingForgetGenerations.get(hostId);
        if (recordedGen !== undefined && recordedGen >= nextGeneration) return;
        await writePendingNativeForgets(current.filter((id) => id !== hostId));
        notifySubscribers({ kind: "pending-native-forget", hostId });
      }).catch(() => undefined);
    },
    markPendingNativeForget: (hostId, generation) =>
      serialized(async () => {
        const currentGeneration = generationOf(hostId);
        const targetGeneration = generation ?? currentGeneration;
        if (targetGeneration !== currentGeneration) return false;
        inMemoryPendingNativeForgets.add(hostId);
        pendingForgetGenerations.set(hostId, targetGeneration);
        let persisted = false;
        try {
          const current = await readPendingNativeForgets();
          if (!current.includes(hostId)) {
            await writePendingNativeForgets([...current, hostId]);
            persisted = true;
          }
        } catch {
          // Keep the in-memory marker so this session still refuses allowHost and retries.
        }
        if (persisted || inMemoryPendingNativeForgets.has(hostId)) {
          notifySubscribers({ kind: "pending-native-forget", hostId });
        }
        return true;
      }),
    clearPendingNativeForget: (hostId, generation) =>
      serialized(async () => {
        const recordedGen = pendingForgetGenerations.get(hostId) ?? 0;
        if (generation !== undefined && recordedGen !== generation) return;
        const current = await readPendingNativeForgets();
        const next = current.filter((id) => id !== hostId);
        if (next.length !== current.length) {
          await writePendingNativeForgets(next);
        }
        const hadMemory = inMemoryPendingNativeForgets.delete(hostId);
        pendingForgetGenerations.delete(hostId);
        if (next.length !== current.length || hadMemory) {
          notifySubscribers({ kind: "pending-native-forget", hostId });
        }
      }),
    listPendingNativeForgets: () =>
      serialized(async () => {
        const persisted = await readPendingNativeForgets();
        const merged = new Set([...persisted, ...inMemoryPendingNativeForgets]);
        const active: PendingNativeForget[] = [];
        for (const hostId of merged) {
          const entryGeneration = pendingForgetGenerations.get(hostId) ?? 0;
          if (entryGeneration !== generationOf(hostId)) continue;
          active.push({ hostId, generation: entryGeneration });
        }
        return active;
      }),
    remove: (hostId) =>
      serialized(async () => {
        const entries = await readAll();
        const remaining = entries.filter((existing) => existing.hostId !== hostId);
        if (remaining.length !== entries.length) {
          await writeAll(remaining);
          notifySubscribers({ kind: "book", hostId });
        }
      }),
  };
}
