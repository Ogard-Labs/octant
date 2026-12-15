import { randomUUID } from "node:crypto";
import { Schema } from "effect";
import type { EventActor, UtcTimestamp } from "@octant/contracts";
import {
  PERSON_MEMORY_SYNC_AGGREGATE,
  PERSON_MEMORY_SYNC_CHANGED,
  PERSON_MEMORY_MAX_ENTRIES,
  PersonMemoryEntryId,
  PersonMemorySyncState,
  type PersonMemoryCommand,
  type PersonMemorySyncComputer,
  type PersonMemorySyncContribution,
  type PersonMemorySyncEntry,
  type PersonMemorySyncPending,
  type PersonMemorySyncRequest,
  type PersonMemorySyncResponse,
  type PersonMemorySyncSnapshot,
  type PersonMemorySyncView,
} from "@octant/contracts/person-memory";
import type { Journal } from "../persistence/journal";
import type { SqliteConnection } from "../persistence/sqlitePort";
import { deleteJournalEvents } from "../persistence/threadPurge";
import { sameMemory } from "@octant/domain/person-memory-policy";
import {
  applyMemoryErasures,
  emptyMemorySnapshot,
  memoryOrigins,
  mergeMemoryContributions,
  retainMemoryOrigins,
  withdrawnMemoryOrigins,
} from "./personMemorySyncPolicy";

const aggregate = {
  aggregateType: PERSON_MEMORY_SYNC_AGGREGATE,
  aggregateId: "00000000-0000-4000-8000-0000000000e2",
};
const decodeState = Schema.decodeUnknownSync(PersonMemorySyncState);
const decodeEntryId = Schema.decodeUnknownSync(PersonMemoryEntryId);
const newId = () => decodeEntryId(randomUUID());
const noPending: PersonMemorySyncPending = { deleted: [] };

type Edit = NonNullable<Extract<PersonMemorySyncRequest, { kind: "push" }>["edit"]>;
type Configure = Extract<PersonMemoryCommand, { kind: "configure-person-memory-sync" }>;

export interface PersonMemorySyncNetwork {
  readonly computers: () => ReadonlyArray<PersonMemorySyncComputer>;
  readonly ownKey: () => string | undefined;
  readonly enrollmentRevoked: (computer: PersonMemorySyncComputer) => boolean;
  readonly request: (
    computer: PersonMemorySyncComputer,
    request: PersonMemorySyncRequest,
    signal: AbortSignal,
  ) => Promise<PersonMemorySyncResponse | "revoked" | undefined>;
}

interface PersonMemorySynchronizationOptions {
  readonly connection: SqliteConnection;
  readonly journal: Pick<Journal, "transaction" | "append" | "replayAggregateType">;
  readonly actor: EventActor;
  readonly now: () => UtcTimestamp;
  readonly contributions: () => ReadonlyArray<PersonMemorySyncContribution>;
  readonly eraseLocal: (ids: ReadonlySet<PersonMemoryEntryId>) => void;
  readonly forgetLocal: () => void;
  readonly reviseLocal: (entries: ReadonlyMap<PersonMemoryEntryId, string>) => void;
  readonly reloadLocal: () => void;
  readonly safeContent: (value: string) => boolean;
}

export function sameMemoryComputer(
  left: PersonMemorySyncComputer,
  right: PersonMemorySyncComputer,
): boolean {
  return (
    left.id === right.id &&
    left.key === right.key &&
    left.pin === right.pin &&
    left.memoryReset === right.memoryReset
  );
}

function hasPendingErasure(pending: PersonMemorySyncPending): boolean {
  return (
    pending.deleted.length > 0 ||
    (pending.withdrawn?.length ?? 0) > 0 ||
    pending.forgetGeneration !== undefined ||
    pending.forgetOnJoin === true
  );
}

export class PersonMemorySynchronization {
  readonly #options: PersonMemorySynchronizationOptions;
  #state: PersonMemorySyncState = {
    configuration: { role: "off" },
    pending: noPending,
    acknowledged: [],
  };
  #network: PersonMemorySyncNetwork | undefined;
  #request: AbortController | undefined;
  #closed = false;
  #online = false;
  #waiting: ReadonlyArray<string> = [];
  #unconfirmed: ReadonlyArray<string> = [];

  constructor(options: PersonMemorySynchronizationOptions) {
    this.#options = options;
    const [last] = options.journal.replayAggregateType({
      aggregateType: PERSON_MEMORY_SYNC_AGGREGATE,
      afterSequence: 0,
      limit: 1,
    });
    if (last !== undefined) this.#state = decodeState(last.payload);
  }

  bind(network: PersonMemorySyncNetwork): void {
    this.#network = network;
    this.sourcesChanged();
  }

  close(): void {
    this.#closed = true;
    this.#request?.abort();
  }

  ownKey(): string | undefined {
    const key = this.#state.localKey;
    return this.enabled && key === this.#network?.ownKey() ? key : undefined;
  }

  get enabled(): boolean {
    return this.#state.configuration.role !== "off";
  }

  #persist(
    state: PersonMemorySyncState,
    erase: () => void = () => undefined,
    actor = this.#options.actor,
  ): void {
    const { connection, journal } = this.#options;
    try {
      journal.transaction(() => {
        erase();
        // A memory aggregate retains only its current payload, like a local entry.
        connection
          .prepare("DELETE FROM aggregate_heads WHERE aggregate_type = ? AND aggregate_id = ?")
          .run(aggregate.aggregateType, aggregate.aggregateId);
        deleteJournalEvents(connection, [aggregate]);
        journal.append({
          aggregate,
          expectedVersion: 0,
          events: [
            {
              eventId: randomUUID(),
              eventName: PERSON_MEMORY_SYNC_CHANGED,
              eventVersion: 1,
              correlationId: randomUUID(),
              actor,
              occurredAt: this.#options.now(),
              payload: state,
            },
          ],
        });
      });
    } catch (error) {
      this.#options.reloadLocal();
      throw error;
    }
    this.#state = state;
  }

  #turnOff(keepPending: boolean, actor?: EventActor): void {
    const { configuration, snapshot, pending, deferred } = this.#state;
    const pendingTarget =
      keepPending && configuration.role === "replica" && hasPendingErasure(pending)
        ? (deferred ?? {
            primary: configuration.primary,
            ...(snapshot === undefined ? {} : { generation: snapshot.generation }),
          })
        : undefined;
    const ids = this.#ownIds(snapshot);
    for (const { id } of this.#options.contributions()) ids.add(id);
    this.#persist(
      {
        configuration: { role: "off" },
        acknowledged: [],
        pending: pendingTarget === undefined ? noPending : pending,
        ...(pendingTarget === undefined ? {} : { deferred: pendingTarget }),
      },
      () => this.#options.eraseLocal(ids),
      actor,
    );
    this.#request?.abort();
    this.#online = false;
    this.#waiting = [];
    this.#unconfirmed = [];
  }

  #clearRevokedEnrollments(actor?: EventActor): void {
    const { deferred, ...state } = this.#state;
    const network = this.#network;
    if (!network) return;
    const configuration = state.configuration;
    if (configuration.role === "replica" && network.enrollmentRevoked(configuration.primary)) {
      this.#turnOff(false, actor);
      return;
    }
    if (configuration.role === "primary") {
      const computers = configuration.computers.filter((peer) => !network.enrollmentRevoked(peer));
      if (computers.length !== configuration.computers.length) {
        this.#persist(
          {
            ...this.#state,
            configuration: { role: "primary", computers },
            acknowledged: state.acknowledged.filter((ack) =>
              computers.some((peer) => peer.key === ack.computer),
            ),
          },
          undefined,
          actor,
        );
      }
      return;
    }
    if (
      state.configuration.role === "off" &&
      deferred !== undefined &&
      network.enrollmentRevoked(deferred.primary)
    ) {
      this.#persist({ ...state, pending: noPending }, undefined, actor);
    }
  }

  configure(command: Configure, actor?: EventActor): boolean {
    const network = this.#network;
    if (network === undefined) return false;
    this.#clearRevokedEnrollments(actor);
    const previous = this.#state;
    const current = previous.configuration;
    if (command.role === "off") {
      if (command.computers.length !== 0) return false;
      if (current.role !== "off") this.#turnOff(true, actor);
      return true;
    }
    if (current.role !== "off" && current.role !== command.role) return false;
    const localKey = network.ownKey();
    if (localKey === undefined || (current.role !== "off" && previous.localKey !== localKey))
      return false;
    const available = network.computers();
    const allowed = current.role === "primary" ? current.computers : [];
    const computers = command.computers.flatMap((id) => {
      const computer =
        allowed.find((candidate) => candidate.id === id) ??
        available.find((candidate) => candidate.id === id);
      return computer === undefined ? [] : [computer];
    });
    if (
      computers.length !== command.computers.length ||
      new Set(computers.map(({ key }) => key)).size !== computers.length
    )
      return false;
    if (command.role === "replica") {
      const [primary] = computers;
      if (
        primary === undefined ||
        computers.length !== 1 ||
        (current.role === "replica" && !sameMemoryComputer(current.primary, primary)) ||
        (previous.deferred !== undefined && !sameMemoryComputer(previous.deferred.primary, primary))
      )
        return false;
      if (current.role === "off") {
        this.#persist(
          { ...previous, localKey, configuration: { role: "replica", primary } },
          undefined,
          actor,
        );
      }
      return true;
    }
    if (previous.deferred !== undefined) return false;
    this.#persist(
      {
        configuration: { role: "primary", computers },
        localKey,
        snapshot: previous.snapshot ?? emptyMemorySnapshot(randomUUID()),
        pending: noPending,
        acknowledged: previous.acknowledged.filter(({ computer }) =>
          computers.some(({ key }) => key === computer),
        ),
      },
      undefined,
      actor,
    );
    this.#refreshPrimary();
    return true;
  }

  #ownIds(snapshot: PersonMemorySyncSnapshot | undefined): Set<PersonMemoryEntryId> {
    const own = this.#state.localKey;
    return new Set(
      snapshot?.entries.flatMap((entry) =>
        entry.sources
          .filter(({ computer }) => computer === own)
          .map(({ localEntry }) => localEntry),
      ),
    );
  }

  #waitingOn(revision: number): ReadonlyArray<string> {
    const { configuration, acknowledged } = this.#state;
    if (configuration.role !== "primary") return [];
    return configuration.computers
      .filter(
        ({ key }) =>
          (acknowledged.find(({ computer }) => computer === key)?.revision ?? -1) < revision,
      )
      .map(({ name }) => name);
  }

  view(): PersonMemorySyncView | undefined {
    if (this.#network === undefined) return undefined;
    const { configuration, snapshot, pending, deferred } = this.#state;
    const peers =
      configuration.role === "primary"
        ? configuration.computers
        : configuration.role === "replica"
          ? [configuration.primary]
          : [];
    const available = this.#network.computers();
    const own = this.ownKey();
    const names = new Map([...available, ...peers].map((peer) => [peer.key, peer.name]));
    const show = ({ id, name }: PersonMemorySyncComputer) => ({ id, name });
    const pendingComputers =
      configuration.role === "primary"
        ? snapshot === undefined || snapshot.erasureRevision === 0
          ? []
          : this.#waitingOn(snapshot.erasureRevision)
        : this.#waiting;
    const unconfirmedComputers =
      configuration.role === "primary"
        ? this.#waitingOn(snapshot?.revision ?? 0)
        : this.#unconfirmed;
    return {
      role: configuration.role,
      availableComputers: available.map(show),
      enrolledComputers: peers.map(show),
      entries: this.entries()
        .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt))
        .map(({ id, kind, content, updatedAt, revision, sources }) => ({
          id,
          kind,
          content,
          updatedAt,
          revision,
          computers: [
            ...new Set(
              sources.map(({ computer }) =>
                computer === own
                  ? "This computer"
                  : (names.get(computer) ?? "An enrolled computer"),
              ),
            ),
          ],
        })),
      revision: snapshot?.revision ?? 0,
      pending: configuration.role === "replica" && !this.#online,
      pendingErasure: hasPendingErasure(pending),
      lastErasureRevision: snapshot?.erasureRevision ?? 0,
      atCapacity:
        snapshot?.entries.length === PERSON_MEMORY_MAX_ENTRIES &&
        snapshot.entries.every(({ edited }) => edited),
      pendingComputers,
      unconfirmedComputers:
        deferred === undefined
          ? unconfirmedComputers
          : [...new Set([...unconfirmedComputers, deferred.primary.name])],
    };
  }

  entries(): ReadonlyArray<PersonMemorySyncEntry> {
    const { configuration, snapshot, pending } = this.#state;
    if (snapshot === undefined) return [];
    const key = this.ownKey();
    if (
      key === undefined ||
      pending.forgetGeneration !== undefined ||
      (configuration.role === "replica" &&
        !this.#network?.computers().some((peer) => sameMemoryComputer(peer, configuration.primary)))
    )
      return [];
    const visible = retainMemoryOrigins(
      snapshot,
      key,
      memoryOrigins(this.#options.contributions()),
      false,
    );
    return visible.entries.filter(({ id }) => !pending.deleted.includes(id));
  }

  #refreshPrimary(edit?: Edit): boolean {
    const { configuration, snapshot } = this.#state;
    const own = this.ownKey();
    if (configuration.role !== "primary" || snapshot === undefined || own === undefined)
      return false;
    const next = mergeMemoryContributions({
      snapshot,
      computer: own,
      contributions: this.#options.contributions(),
      edit,
      now: this.#options.now(),
      newId,
    });
    if (next === undefined) return false;
    if (next !== snapshot) this.#install(next);
    return true;
  }

  localEntriesChanged(erased: boolean): void {
    if (erased) this.sourcesChanged();
    else if (this.#state.configuration.role === "primary") this.#refreshPrimary();
  }

  /** Withdrawn sources are scrubbed locally even on a disconnected replica. */
  sourcesChanged(): void {
    this.#request?.abort();
    const { configuration, snapshot } = this.#state;
    if (snapshot === undefined) return;
    if (configuration.role === "primary") {
      this.#refreshPrimary();
    } else if (configuration.role === "replica") {
      this.#queueWithdrawals();
    }
  }

  #queueWithdrawals(): void {
    const { snapshot, pending } = this.#state;
    const key = this.ownKey();
    if (snapshot === undefined || key === undefined) return;
    const allowed = memoryOrigins(this.#options.contributions());
    const visible = retainMemoryOrigins(snapshot, key, allowed, false);
    if (visible === snapshot) return;
    this.#persist({
      ...this.#state,
      snapshot: visible,
      pending: {
        ...pending,
        withdrawn: withdrawnMemoryOrigins(snapshot, key, allowed, pending.withdrawn ?? []),
      },
    });
  }

  delete(id: PersonMemoryEntryId, actor?: EventActor): boolean {
    const state = this.#state;
    const snapshot = state.snapshot;
    const entry = snapshot?.entries.find((candidate) => candidate.id === id);
    if (snapshot === undefined || entry === undefined || !this.enabled) return false;
    const pending = { ...state.pending, deleted: [...new Set([...state.pending.deleted, id])] };
    this.#request?.abort();
    const primary = state.configuration.role === "primary";
    const next = primary
      ? applyMemoryErasures(snapshot, snapshot.generation, pending, randomUUID)
      : { ...snapshot, entries: snapshot.entries.filter((item) => item.id !== id) };
    if (primary) {
      this.#install(next, state, actor);
    } else {
      const ids = this.#ownIds({ ...snapshot, entries: [entry] });
      for (const candidate of this.#options.contributions()) {
        if (sameMemory(entry.content, candidate.content)) ids.add(candidate.id);
      }
      this.#persist(
        { ...state, snapshot: next, pending },
        () => this.#options.eraseLocal(ids),
        actor,
      );
    }
    return true;
  }

  forget(actor?: EventActor): boolean {
    const state = this.#state;
    const snapshot = state.snapshot;
    if (state.configuration.role === "off") return false;
    this.#request?.abort();
    if (snapshot === undefined) {
      this.#persist(
        { ...state, pending: { deleted: [], forgetOnJoin: true } },
        this.#options.forgetLocal,
        actor,
      );
      return true;
    }
    const pending = { deleted: [], forgetGeneration: snapshot.generation };
    const primary = state.configuration.role === "primary";
    const next = primary
      ? applyMemoryErasures(snapshot, snapshot.generation, pending, randomUUID)
      : { ...snapshot, entries: [] };
    this.#persist(
      { ...state, snapshot: next, pending: primary ? noPending : pending },
      this.#options.forgetLocal,
      actor,
    );
    return true;
  }

  async edit(edit: Edit): Promise<boolean> {
    if (!this.#options.safeContent(edit.content)) return false;
    if (this.#state.configuration.role === "primary") return this.#refreshPrimary(edit);
    return this.#exchange(edit);
  }

  /** Called after authentication on the direct private listener. */
  receive(
    computer: PersonMemorySyncComputer,
    request: PersonMemorySyncRequest,
  ): PersonMemorySyncResponse | undefined {
    if (
      this.#closed ||
      this.ownKey() === undefined ||
      this.#state.configuration.role !== "primary" ||
      !this.#state.configuration.computers.some((enrolled) =>
        sameMemoryComputer(enrolled, computer),
      )
    )
      return undefined;
    this.#refreshPrimary();
    const state = this.#state;
    const snapshot = state.snapshot;
    if (snapshot === undefined) return undefined;
    if (request.kind === "pull") {
      const sameGeneration = request.generation === snapshot.generation;
      const previous =
        state.acknowledged.find(({ computer: key }) => key === computer.key)?.revision ?? -1;
      const cursor =
        sameGeneration && request.revision <= snapshot.revision && request.revision > previous
          ? {
              ...state,
              acknowledged: [
                ...state.acknowledged.filter(({ computer: key }) => key !== computer.key),
                { computer: computer.key, revision: request.revision },
              ],
            }
          : state;
      const erased = applyMemoryErasures(snapshot, request.generation, request.pending, randomUUID);
      const next =
        request.pending.withdrawn === undefined || !sameGeneration
          ? erased
          : retainMemoryOrigins(erased, computer.key, request.pending.withdrawn, true, true);
      this.#install(next, cursor);
      return this.#response(
        sameGeneration && request.revision === next.revision ? undefined : next,
        true,
      );
    }
    const acknowledged =
      state.acknowledged.find(({ computer: key }) => key === computer.key)?.revision ?? 0;
    if (
      request.generation !== snapshot.generation ||
      request.revision !== snapshot.revision ||
      acknowledged < snapshot.erasureRevision ||
      !request.contributions.every(({ content }) => this.#options.safeContent(content)) ||
      (request.edit !== undefined && !this.#options.safeContent(request.edit.content))
    ) {
      return this.#response(snapshot, false);
    }
    const next = mergeMemoryContributions({
      ...request,
      snapshot,
      computer: computer.key,
      now: this.#options.now(),
      newId,
    });
    if (next === undefined) return this.#response(snapshot, false);
    this.#install(next);
    return this.#response(next, true);
  }

  #response(
    snapshot: PersonMemorySyncSnapshot | undefined,
    accepted: boolean,
  ): PersonMemorySyncResponse {
    const current = this.#state.snapshot;
    return {
      ...(snapshot === undefined ? {} : { snapshot }),
      accepted,
      pendingComputers:
        current === undefined || current.erasureRevision === 0
          ? []
          : this.#waitingOn(current.erasureRevision),
      unconfirmedComputers: this.#waitingOn(current?.revision ?? 0),
    };
  }

  #install(next: PersonMemorySyncSnapshot, state = this.#state, actor?: EventActor): void {
    const current = this.#state.snapshot;
    const reset = current !== undefined && current.generation !== next.generation;
    const remainingIds = this.#ownIds(next);
    const prune = new Set([...this.#ownIds(current)].filter((id) => !remainingIds.has(id)));
    if (current !== undefined && next.erasureRevision > current.erasureRevision) {
      const removed = current.entries.filter(
        ({ id }) => !next.entries.some((entry) => entry.id === id),
      );
      for (const { id, content } of this.#options.contributions()) {
        // For an offline replica only sources the owner still knows are proven current.
        if (
          !remainingIds.has(id) &&
          (state.configuration.role === "replica" ||
            removed.some((entry) => sameMemory(entry.content, content)))
        )
          prune.add(id);
      }
    }
    let snapshot = next;
    if (state.configuration.role === "replica") {
      const key = this.ownKey();
      if (key === undefined) return;
      snapshot = retainMemoryOrigins(
        next,
        key,
        reset ? [] : memoryOrigins(this.#options.contributions()),
        false,
      );
      const applied = new Map(current?.entries.map(({ id, createdAt }) => [id, createdAt]));
      const now = this.#options.now();
      snapshot = {
        ...snapshot,
        entries: snapshot.entries.map((entry) => ({
          ...entry,
          createdAt: applied.get(entry.id) ?? now,
        })),
      };
    }
    if (state === this.#state && JSON.stringify(current) === JSON.stringify(snapshot)) return;
    const revised = new Map<PersonMemoryEntryId, string>();
    for (const entry of snapshot.entries) {
      if (!entry.edited) continue;
      for (const { computer, localEntry } of entry.sources) {
        if (computer === state.localKey) revised.set(localEntry, entry.content);
      }
    }
    this.#persist(
      { ...state, snapshot },
      () => {
        if (reset) this.#options.forgetLocal();
        else {
          this.#options.eraseLocal(prune);
          this.#options.reviseLocal(revised);
        }
      },
      actor,
    );
  }

  async tick(): Promise<void> {
    if (this.#closed || this.#network === undefined) return;
    this.#clearRevokedEnrollments();
    if (!this.enabled) return;
    if (this.ownKey() === undefined) {
      this.#turnOff(false);
      return;
    }
    if (this.#state.configuration.role === "primary") this.#refreshPrimary();
    else await this.#exchange();
  }

  #canInstall(
    next: PersonMemorySyncSnapshot,
    current: PersonMemorySyncSnapshot | undefined,
  ): boolean {
    return (
      next.erasureRevision <= next.revision &&
      (current === undefined ||
        (next.revision >= current.revision &&
          next.erasureRevision >= current.erasureRevision &&
          (current.generation === next.generation || next.erasureRevision > current.revision))) &&
      next.entries.every(
        ({ content, revision }) => revision <= next.revision && this.#options.safeContent(content),
      )
    );
  }

  async #exchange(edit?: Edit): Promise<boolean> {
    const network = this.#network;
    if (this.#closed || network === undefined || this.#request !== undefined) return false;
    this.#queueWithdrawals();
    const state = this.#state;
    const own = this.ownKey();
    if (own === undefined || state.configuration.role !== "replica") return false;
    const target = state.configuration.primary;
    const generation = state.snapshot?.generation ?? state.deferred?.generation;
    const controller = new AbortController();
    this.#request = controller;
    try {
      const pulled = await network.request(
        target,
        {
          kind: "pull",
          ...(generation === undefined ? {} : { generation }),
          revision: state.snapshot?.revision ?? 0,
          pending: state.pending,
        },
        controller.signal,
      );
      if (this.#closed || controller.signal.aborted || this.#state !== state) return false;
      this.#online = pulled !== undefined && pulled !== "revoked";
      if (pulled === "revoked") {
        // Waiting for the first approval is distinct from losing an active grant.
        if (state.snapshot !== undefined || state.deferred !== undefined) this.#turnOff(false);
        return false;
      }
      if (pulled === undefined) return false;
      const snapshot = pulled.snapshot ?? state.snapshot;
      if (snapshot === undefined || !this.#canInstall(snapshot, state.snapshot)) {
        if (
          snapshot !== undefined &&
          state.snapshot !== undefined &&
          snapshot.generation !== state.snapshot.generation
        ) {
          this.#turnOff(false);
        }
        this.#online = false;
        return false;
      }
      if (state.pending.forgetOnJoin === true) {
        this.#persist(
          {
            ...state,
            snapshot: { ...snapshot, entries: [] },
            pending: { deleted: [], forgetGeneration: snapshot.generation },
          },
          this.#options.forgetLocal,
        );
        return false;
      }
      this.#waiting = pulled.pendingComputers;
      this.#unconfirmed = pulled.unconfirmedComputers;
      const { deferred: _deferred, ...active } = state;
      this.#install(
        snapshot,
        hasPendingErasure(state.pending) ? { ...active, pending: noPending } : state,
      );
      // The next pull acknowledges the installed erasure before this host can publish.
      if (snapshot.erasureRevision > (state.snapshot?.revision ?? 0)) return false;
      const afterPull = this.#state;
      const contributions = this.#options.contributions();
      const represented = new Set(
        snapshot.entries.flatMap((entry) =>
          entry.sources
            .filter(({ computer }) => computer === own)
            .map(({ localEntry, source }) => `${localEntry}:${source}`),
        ),
      );
      if (
        edit === undefined &&
        represented.size ===
          contributions.reduce((count, candidate) => count + candidate.sources.length, 0) &&
        contributions.every(({ id, sources }) =>
          sources.every(({ source }) => represented.has(`${id}:${source}`)),
        )
      )
        return true;
      const pushed = await network.request(
        target,
        {
          kind: "push",
          generation: snapshot.generation,
          revision: snapshot.revision,
          contributions,
          ...(edit === undefined ? {} : { edit }),
        },
        controller.signal,
      );
      if (this.#closed || controller.signal.aborted || this.#state !== afterPull) return false;
      this.#online = pushed !== undefined && pushed !== "revoked";
      if (pushed === "revoked") {
        this.#turnOff(false);
        return false;
      }
      if (pushed?.snapshot === undefined || !this.#canInstall(pushed.snapshot, snapshot))
        return false;
      this.#waiting = pushed.pendingComputers;
      this.#unconfirmed = pushed.unconfirmedComputers;
      this.#install(pushed.snapshot);
      return pushed.accepted;
    } catch {
      this.#online = false;
      return false;
    } finally {
      this.#request = undefined;
    }
  }
}
