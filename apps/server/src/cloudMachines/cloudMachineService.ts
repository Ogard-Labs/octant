import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  AggregateId,
  AggregateVersion,
  CorrelationId,
  EventActor,
  EventId,
  EventName,
  UtcTimestamp,
  type EventActor as EventActorValue,
} from "@octant/contracts";
import {
  CLOUD_MACHINES_AGGREGATE,
  CLOUD_MACHINES_EVENT_NAMES,
  CLOUD_MACHINES_EVENT_NAMES_V2,
  CloudMachineCreatedPayload,
  CloudMachineCreationEndedPayload,
  CloudMachineCreationRequestedPayload,
  CloudMachineCreationRequestedPayloadV2,
  CloudMachineDestroyedPayload,
  CloudMachineDestroyedPayloadV2,
  CloudMachineProjectBoundPayload,
  CloudMachineProjectBoundPayloadV2,
  CloudMachineStateChangedPayload,
  CloudMachineStateChangedPayloadV2,
  decodeCloudCredentialReference,
  decodeCloudMachineDescription,
  MAX_CLOUD_MACHINES,
  MAX_SETTLED_CLOUD_MACHINES_SHOWN,
  type CloudCredentialReference,
  type CloudMachine,
  type CloudMachineDescription,
  type CloudMachineRecipe,
  type CloudMachinesRefusalReason,
  type CloudMachinesView,
} from "@octant/contracts/cloud-machines";
import type { ServerProjectCloudMachine } from "@octant/contracts/server-projects";
import type {
  CloudCredentialHandle,
  CloudMachineActResult,
  CloudMachineTarget,
} from "@octant/plugin-host/ports/cloud-machine-target";
import type { OfferedCloudMachineTarget } from "@octant/plugin-host/cloud-machine-targets";
import { Schema } from "effect";
import type { Journal } from "../persistence/journal";
import type { ServerProjectStore } from "../serverProjects/serverProjectStore";
import type { ShieldServerStore } from "../shield/shieldServerStore";
import type { ServerSshKeys } from "../shield/sshKeyBrokerClient";

/**
 * Machines Octant creates in the person's own cloud account, each bound as a
 * server Project. Canonical: docs/design/server-projects.md § Machines in the
 * person's cloud account.
 *
 * Only a local window or the person's own paired device may act. The
 * provisioning switch gates new machines and new credentials. Existing
 * machines must stay manageable while it is off. The cloud credential is
 * a broker reference resolved to a handle for one act at a time and never
 * held. The journal records each act; a creation is journaled before the
 * provider is asked, because a machine the person pays for must never exist
 * without a record of it.
 */

const decodeActor = Schema.decodeUnknownSync(EventActor);
const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeEventName = Schema.decodeUnknownSync(EventName);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);
const decodeRequested = Schema.decodeUnknownSync(CloudMachineCreationRequestedPayload);
const decodeRequestedV2 = Schema.decodeUnknownSync(CloudMachineCreationRequestedPayloadV2);
const decodeCreated = Schema.decodeUnknownSync(CloudMachineCreatedPayload);
const decodeEnded = Schema.decodeUnknownSync(CloudMachineCreationEndedPayload);
const decodeBound = Schema.decodeUnknownSync(CloudMachineProjectBoundPayload);
const decodeBoundV2 = Schema.decodeUnknownSync(CloudMachineProjectBoundPayloadV2);
const decodeStateChanged = Schema.decodeUnknownSync(CloudMachineStateChangedPayload);
const decodeStateChangedV2 = Schema.decodeUnknownSync(CloudMachineStateChangedPayloadV2);
const decodeDestroyed = Schema.decodeUnknownSync(CloudMachineDestroyedPayload);
const decodeDestroyedV2 = Schema.decodeUnknownSync(CloudMachineDestroyedPayloadV2);

const REPLAY_BATCH = 500;
/** States a provider reports while it finishes an act; never a basis for gating the next one. */
const IN_BETWEEN_STATES: ReadonlySet<string> = new Set([
  "provisioning",
  "suspending",
  "resuming",
  "destroying",
  "unknown",
]);
const MAX_DETAIL = 512;
/** Long enough to read the dialog, short enough that a stale one cannot be replayed later. */
const DESTROY_CONFIRMATION_MS = 5 * 60_000;
/**
 * How long after the request a provider that lists no machine is believed. A
 * creation whose answer was lost can still show up at the provider for a while.
 */
const CREATION_SETTLED_MS = 10 * 60_000;
const CONNECTION_PENDING_MESSAGE =
  "The machine exists, but Octant cannot connect to it yet. Wait until it is running, then choose Bind Project again, or destroy it.";

/** The named refusal every call to a suspended machine's server, and every turn there, gets. */
export const CLOUD_MACHINE_SUSPENDED_MESSAGE =
  "This machine is suspended; resume it first in Settings › Computers & devices › Your servers. Nothing ran.";

export type CloudMachinePrincipal =
  | "local-window"
  | { readonly kind: "local-window"; readonly windowId?: string }
  | {
      readonly kind: "person-paired-device";
      readonly deviceId: string;
      readonly sessionId: string;
      readonly credentialGeneration: number;
      readonly actor: EventActorValue;
    }
  | "remote-device"
  | "agent"
  | "routine";
export type CloudMachineAct = "create" | "find" | "describe" | "suspend" | "resume" | "destroy";

type AdmittedCloudMachinePrincipal =
  | {
      readonly version: 1;
      readonly ownerKey: string;
      readonly payloadPrincipal: { readonly kind: "local-window" };
      readonly actor: EventActorValue;
      readonly serverProjectPrincipal: "local-window";
    }
  | {
      readonly version: 2;
      readonly ownerKey: string;
      readonly payloadPrincipal: {
        readonly kind: "person-paired-device";
        readonly credentialGeneration: number;
      };
      readonly actor: EventActorValue;
      readonly serverProjectPrincipal: {
        readonly kind: "person-paired-device";
        readonly credentialGeneration: number;
        readonly actor: EventActorValue;
      };
    };

export type CloudMachinesChange =
  | { readonly kind: "changed"; readonly machine?: CloudMachine; readonly message?: string }
  | {
      readonly kind: "credential-stored";
      readonly credentialReference: CloudCredentialReference;
    }
  | {
      readonly kind: "confirm";
      readonly machineId: CloudMachine["id"];
      readonly name: CloudMachine["name"];
      readonly confirmation: string;
      readonly expiresAt: UtcTimestamp;
    }
  | {
      readonly kind: "refused";
      readonly reason: CloudMachinesRefusalReason;
      readonly message?: string;
    };

export interface CloudMachineServiceOptions {
  readonly journal: Pick<Journal, "append" | "replayAggregateType" | "aggregateVersions">;
  readonly personActor: EventActorValue;
  readonly uuid: () => string;
  readonly clock: () => string;
  readonly now: () => number;
  readonly provisioningEnabled: () => boolean;
  /** The targets the plugin host offers now; read on every act. */
  readonly targets: () => ReadonlyArray<OfferedCloudMachineTarget>;
  /** A purpose-scoped handle from the credential broker for one act, or nothing. */
  readonly credentialHandle: (input: {
    readonly reference: string;
    readonly targetId: string;
    readonly act: CloudMachineAct;
  }) => Promise<CloudCredentialHandle | undefined>;
  /** Revokes a purpose-scoped handle as soon as its act returns. */
  readonly releaseCredentialHandle?: (handle: CloudCredentialHandle) => void;
  /** Stores a cloud provider API key in the broker and returns its opaque reference. */
  readonly storeCredential?: (credential: string) => Promise<string | undefined>;
  /** Per-machine SSH sign-in keys kept in the broker (`octant-key`). */
  readonly sshKeys?: Pick<ServerSshKeys, "ensure" | "publicKey" | "delete">;
  readonly servers: Pick<ShieldServerStore, "register" | "servers">;
  readonly projects: Pick<ServerProjectStore, "bind">;
}

export class CloudMachineService {
  readonly #options: CloudMachineServiceOptions;
  readonly #personActor: EventActorValue;
  readonly #machines = new Map<string, CloudMachine>();
  readonly #versions = new Map<string, number>();
  /** Machines with an act in flight; a second act on one is refused, never queued. */
  readonly #busy = new Set<string>();
  /** In-flight wake-on-open acts keyed by machine id so concurrent opens share one provider call. */
  readonly #waking = new Map<string, Promise<CloudMachinesChange>>();
  readonly #confirmations = new Map<
    string,
    { readonly machineId: string; readonly expiresAt: number; readonly ownerKey: string }
  >();

  constructor(options: CloudMachineServiceOptions) {
    this.#options = options;
    this.#personActor = decodeActor(options.personActor);
  }

  /** Rebuilds every machine from the journal, in journal order. A record that no longer decodes changes nothing. */
  load(): void {
    this.#machines.clear();
    this.#versions.clear();
    let after = 0;
    for (;;) {
      const batch = this.#options.journal.replayAggregateType({
        aggregateType: CLOUD_MACHINES_AGGREGATE,
        afterSequence: after,
        limit: REPLAY_BATCH,
      });
      for (const envelope of batch) {
        after = envelope.globalSequence;
        try {
          this.#apply(String(envelope.eventName), envelope.payload);
        } catch {
          // An unreadable record changes nothing; the machine keeps what it had.
        }
      }
      if (batch.length < REPLAY_BATCH) break;
    }
    for (const { aggregateId, aggregateVersion } of this.#options.journal.aggregateVersions(
      CLOUD_MACHINES_AGGREGATE,
    )) {
      this.#versions.set(String(aggregateId), aggregateVersion);
    }
    // No creation survives a restart, so its answer is lost: look for the machine instead.
    for (const [machineId, machine] of this.#machines) {
      if (machine.lifecycle !== "creating") continue;
      this.#machines.set(machineId, {
        ...machine,
        lifecycle: "creation-uncertain",
        detail:
          "Octant stopped before the provider answered. A machine may exist in your cloud account; choose Check again.",
      });
    }
  }

  view(): CloudMachinesView {
    return {
      targets: this.#options
        .targets()
        .map(({ targetId, displayName }) => ({ targetId, displayName })),
      machines: shownMachines([...this.#machines.values()]),
    };
  }

  /** The machine behind a server Project, as the Project shows it. */
  machineForProject(projectId: string): ServerProjectCloudMachine | undefined {
    const live = this.#liveForProject(projectId);
    const chosen =
      live ??
      [...this.#machines.values()].find((machine) => String(machine.projectId) === projectId);
    if (
      chosen === undefined ||
      chosen.state === undefined ||
      chosen.stateObservedAt === undefined
    ) {
      return undefined;
    }
    return {
      machineId: chosen.id,
      targetId: chosen.targetId,
      state: chosen.state,
      stateObservedAt: chosen.stateObservedAt,
    };
  }

  /** The most recently requested live created machine bound to this server Project. */
  #liveForProject(projectId: string): CloudMachine | undefined {
    let found: CloudMachine | undefined;
    for (const machine of this.#machines.values()) {
      if (machine.lifecycle !== "created" || String(machine.projectId) !== projectId) continue;
      if (found === undefined || machine.requestedAt >= found.requestedAt) found = machine;
    }
    return found;
  }

  /**
   * The host keys pinned for a server: those the provider reported when it
   * created the live machine at that address. They are fixed at creation; a
   * later answer never changes them, so a machine whose key changed is
   * refused by the strict host check. A destroyed machine pins nothing, so a
   * reused address is not held to an old machine's key.
   */
  pinnedHostKeys(server: {
    readonly alias: string;
    readonly user: string;
  }): ReadonlyArray<string> | undefined {
    return this.#liveAt(server)?.endpoint?.hostKeys;
  }

  /** Why no call may go to a server now: its machine is suspended. */
  suspendedRefusal(server: { readonly alias: string; readonly user: string }): string | undefined {
    return this.#liveAt(server)?.state === "suspended"
      ? CLOUD_MACHINE_SUSPENDED_MESSAGE
      : undefined;
  }

  /** The most recently requested created machine at this address and login, if one is live. */
  #liveAt(server: { readonly alias: string; readonly user: string }): CloudMachine | undefined {
    let found: CloudMachine | undefined;
    for (const machine of this.#machines.values()) {
      if (machine.lifecycle !== "created" || machine.endpoint === undefined) continue;
      if (machine.endpoint.host !== server.alias || machine.endpoint.user !== server.user) continue;
      if (found === undefined || machine.requestedAt >= found.requestedAt) found = machine;
    }
    return found;
  }

  /**
   * Stores a cloud account credential in the host's isolated credential broker
   * namespace and returns its opaque reference. Never journals or echoes the
   * secret value.
   */
  async storeCredential(input: {
    readonly credential: string;
    readonly principal: CloudMachinePrincipal;
  }): Promise<CloudMachinesChange> {
    const admitted = this.#admit(input.principal);
    if (admitted === undefined) return refused("needs-person");
    if (!this.#options.provisioningEnabled()) return refused("provisioning-disabled");
    const trimmed = input.credential.trim();
    if (trimmed.length === 0 || this.#options.storeCredential === undefined) {
      return refused("credential-unavailable");
    }
    let reference: string | undefined;
    try {
      reference = await this.#options.storeCredential(trimmed);
    } catch {
      return refused("credential-unavailable");
    }
    if (reference === undefined) return refused("credential-unavailable");
    try {
      return {
        kind: "credential-stored",
        credentialReference: decodeCloudCredentialReference(reference),
      };
    } catch {
      return refused("credential-unavailable");
    }
  }

  async create(input: {
    readonly targetId: string;
    readonly name: string;
    readonly recipe: CloudMachineRecipe;
    readonly credentialReference: string;
    readonly folder: string;
    readonly mode?: typeof THREAD_ROUTE.folder | undefined;
    readonly principal: CloudMachinePrincipal;
  }): Promise<CloudMachinesChange> {
    const admitted = this.#admit(input.principal);
    if (admitted === undefined) return refused("needs-person");
    if (!this.#options.provisioningEnabled()) return refused("provisioning-disabled");
    if (this.#liveCount() >= MAX_CLOUD_MACHINES) return refused("too-many-machines");
    const target = this.#target(input.targetId);
    if (target === undefined) return refused("target-not-offered");
    const credential = await this.#options.credentialHandle({
      reference: input.credentialReference,
      targetId: input.targetId,
      act: "create",
    });
    if (credential === undefined) return refused("credential-unavailable");
    let handleReleased = false;
    const releaseHandle = () => {
      if (handleReleased) return;
      handleReleased = true;
      this.#options.releaseCredentialHandle?.(credential);
    };
    try {
      // The person may have turned provisioning off while the broker answered.
      if (!this.#options.provisioningEnabled()) return refused("provisioning-disabled");
      if (this.#liveCount() >= MAX_CLOUD_MACHINES) return refused("too-many-machines");

      const requestedRaw = {
        machine: {
          id: this.#options.uuid(),
          targetId: input.targetId,
          name: input.name.trim(),
          recipe: input.recipe,
          credentialReference: input.credentialReference,
          folder: input.folder,
          ...(input.mode === THREAD_ROUTE.folder ? { mode: THREAD_ROUTE.folder } : {}),
          requestedAt: this.#options.clock(),
        },
        principal: admitted.payloadPrincipal,
      };
      const requested =
        admitted.version === 2 ? decodeRequestedV2(requestedRaw) : decodeRequested(requestedRaw);
      const machineId = String(requested.machine.id);
      const sshPublicKey =
        this.#options.sshKeys === undefined
          ? undefined
          : await this.#options.sshKeys.ensure(machineId);
      if (!this.#options.provisioningEnabled()) {
        if (sshPublicKey !== undefined) void this.#options.sshKeys?.delete(machineId);
        return refused("provisioning-disabled");
      }
      const requestedEvent =
        admitted.version === 2
          ? CLOUD_MACHINES_EVENT_NAMES_V2.creationRequested
          : CLOUD_MACHINES_EVENT_NAMES.creationRequested;
      if (!this.#record(machineId, requestedEvent, requested, admitted.actor)) {
        if (sshPublicKey !== undefined) void this.#options.sshKeys?.delete(machineId);
        return refused("unavailable");
      }

      this.#busy.add(machineId);
      try {
        let answer;
        try {
          answer = await target.create({
            requestId: machineId,
            name: requested.machine.name,
            recipe: requested.machine.recipe,
            credential,
            ...(sshPublicKey === undefined ? {} : { sshPublicKey }),
          });
        } catch {
          return await this.#recoverLostCreation(
            machineId,
            target,
            credential,
            "The provider did not finish answering. A machine may exist in your cloud account; choose Check again before creating another.",
            admitted,
          );
        }
        if (answer.status === "refused") {
          if (sshPublicKey !== undefined) void this.#options.sshKeys?.delete(machineId);
          return this.#creationEnded(machineId, "refused", answer.detail, admitted.actor);
        }
        const described = decodeCloudMachineDescription(answer.machine);
        if (described._tag === "None" || described.value.endpoint === undefined) {
          return await this.#recoverLostCreation(
            machineId,
            target,
            credential,
            "The provider's answer could not be read. A machine may exist in your cloud account; choose Check again.",
            admitted,
          );
        }
        const created = {
          machineId: requested.machine.id,
          machine: described.value,
          observedAt: this.#options.clock(),
        };
        if (!this.#record(machineId, CLOUD_MACHINES_EVENT_NAMES.created, created, admitted.actor)) {
          return refused(
            "unavailable",
            "The machine was created but could not be recorded. Check your cloud account.",
          );
        }
        releaseHandle();
        return await this.#bind(machineId, admitted);
      } finally {
        this.#busy.delete(machineId);
      }
    } finally {
      releaseHandle();
    }
  }

  #liveCount(): number {
    return [...this.#machines.values()].filter((machine) => !isSettled(machine)).length;
  }

  /** Registers and binds a created machine again, after a binding that was refused. */
  async bindProject(input: {
    readonly machineId: string;
    readonly principal: CloudMachinePrincipal;
  }): Promise<CloudMachinesChange> {
    const admitted = this.#admit(input.principal);
    if (admitted === undefined) return refused("needs-person");
    const machine = this.#machines.get(input.machineId);
    if (machine === undefined || machine.lifecycle !== "created")
      return refused("machine-not-found");
    if (machine.projectId !== undefined) return { kind: "changed", machine };
    if (this.#busy.has(input.machineId)) return refused("machine-busy");
    this.#busy.add(input.machineId);
    try {
      if (machine.endpoint === undefined) {
        const recovered = await this.#findAgain(machine, admitted);
        if (recovered.kind === "refused") return recovered;
      }
      return await this.#bind(input.machineId, admitted);
    } finally {
      this.#busy.delete(input.machineId);
    }
  }

  suspend(input: {
    readonly machineId: string;
    readonly principal: CloudMachinePrincipal;
  }): Promise<CloudMachinesChange> {
    return this.#power(input, "suspend");
  }

  resume(input: {
    readonly machineId: string;
    readonly principal: CloudMachinePrincipal;
  }): Promise<CloudMachinesChange> {
    return this.#power(input, "resume");
  }

  /**
   * Wakes a suspended cloud machine when the person opens its server Project.
   * Same authority boundary as an explicit resume (person at a local window or
   * person-paired device; agents, routines and restricted devices are refused
   * `needs-person`), but idempotent when the machine is already running or
   * waking and deduplicated across concurrent opens of the same Project.
   */
  async wakeForProject(input: {
    readonly projectId: string;
    readonly principal: CloudMachinePrincipal;
  }): Promise<CloudMachinesChange> {
    const admitted = this.#admit(input.principal);
    if (admitted === undefined) return refused("needs-person");
    const found = this.#liveForProject(input.projectId);
    if (found === undefined || found.providerMachineId === undefined) {
      return refused("machine-not-found");
    }
    const machineId = String(found.id);
    const inFlight = this.#waking.get(machineId);
    if (inFlight !== undefined) return inFlight;
    if (found.state === "running" && !this.#busy.has(machineId)) {
      return { kind: "changed", machine: found };
    }
    const ready = this.#ready(machineId);
    if (ready.kind === "refused") return ready;
    const { target, providerMachineId } = ready;
    this.#busy.add(machineId);
    let settled = false;
    const wake = (async (): Promise<CloudMachinesChange> => {
      try {
        let machine = ready.machine;
        if (machine.state === undefined || IN_BETWEEN_STATES.has(machine.state)) {
          const observed = await this.#observe(machine, target, providerMachineId, admitted);
          if (observed.kind === "refused") return observed;
          const current = this.#machines.get(machineId);
          if (current?.lifecycle !== "created") return observed;
          machine = current;
        }
        if (
          machine.state === "running" ||
          machine.state === "resuming" ||
          machine.state === "provisioning"
        ) {
          return { kind: "changed", machine };
        }
        if (machine.state !== "suspended") return refused("machine-not-suspended");
        const answer = await this.#ask(machine, target, providerMachineId, "resume");
        if (answer.kind === "refused") return answer;
        return this.#settle(machine, "resume", answer.result, admitted);
      } finally {
        settled = true;
        this.#busy.delete(machineId);
        this.#waking.delete(machineId);
      }
    })();
    if (!settled) this.#waking.set(machineId, wake);
    return wake;
  }

  /**
   * The one question a destroy asks. It changes nothing: it hands the person's
   * window or paired device session a single-use confirmation for exactly this
   * machine, which the destroy must carry back from that same principal before
   * it expires.
   */
  requestDestroy(input: {
    readonly machineId: string;
    readonly principal: CloudMachinePrincipal;
  }): CloudMachinesChange {
    const admitted = this.#admit(input.principal);
    if (admitted === undefined) return refused("needs-person");
    const machine = this.#machines.get(input.machineId);
    if (machine?.lifecycle !== "created" || machine.providerMachineId === undefined)
      return refused("machine-not-found");
    const confirmation = this.#options.uuid();
    const expiresAt = this.#options.now() + DESTROY_CONFIRMATION_MS;
    this.#confirmations.set(confirmation, {
      machineId: input.machineId,
      expiresAt,
      ownerKey: admitted.ownerKey,
    });
    return {
      kind: "confirm",
      machineId: machine.id,
      name: machine.name,
      confirmation,
      expiresAt: decodeTimestamp(new Date(expiresAt).toISOString()),
    };
  }

  async destroy(input: {
    readonly machineId: string;
    readonly confirmation: string;
    readonly principal: CloudMachinePrincipal;
  }): Promise<CloudMachinesChange> {
    const admitted = this.#admit(input.principal);
    if (admitted === undefined) return refused("needs-person");
    const confirmed = this.#confirmations.get(input.confirmation);
    // Spent on first use, matched or not, so a confirmation is never tried twice.
    this.#confirmations.delete(input.confirmation);
    if (
      confirmed === undefined ||
      confirmed.machineId !== input.machineId ||
      confirmed.ownerKey !== admitted.ownerKey ||
      confirmed.expiresAt < this.#options.now()
    ) {
      return refused("confirmation-required");
    }
    const ready = this.#ready(input.machineId);
    if (ready.kind === "refused") return ready;
    const { machine, target, providerMachineId } = ready;
    this.#busy.add(input.machineId);
    try {
      const answer = await this.#ask(machine, target, providerMachineId, "destroy");
      if (answer.kind === "refused") return answer;
      return this.#settle(machine, "destroy", answer.result, admitted);
    } finally {
      this.#busy.delete(input.machineId);
    }
  }

  /**
   * Asks the provider where a machine stands now and journals its answer.
   * This is how a machine left in between states (a suspend, resume or
   * destroy the provider accepted and finishes later) is reconciled; the
   * same read runs before any act on such a machine. A creation whose answer
   * was lost is looked for by its request id, and bound when it is found ready.
   */
  async refresh(input: {
    readonly machineId: string;
    readonly principal: CloudMachinePrincipal;
  }): Promise<CloudMachinesChange> {
    const admitted = this.#admit(input.principal);
    if (admitted === undefined) return refused("needs-person");
    const unanswered = this.#machines.get(input.machineId);
    if (unanswered?.lifecycle === "creating" || unanswered?.lifecycle === "creation-uncertain") {
      if (this.#busy.has(input.machineId)) return refused("machine-busy");
      this.#busy.add(input.machineId);
      try {
        const recovered = await this.#findAgain(unanswered, admitted);
        if (
          recovered.kind === "refused" ||
          this.#machines.get(input.machineId)?.endpoint === undefined
        ) {
          return recovered;
        }
        return await this.#bind(input.machineId, admitted);
      } finally {
        this.#busy.delete(input.machineId);
      }
    }
    const ready = this.#ready(input.machineId);
    if (ready.kind === "refused") return ready;
    this.#busy.add(input.machineId);
    try {
      return await this.#observe(ready.machine, ready.target, ready.providerMachineId, admitted);
    } finally {
      this.#busy.delete(input.machineId);
    }
  }

  async #power(
    input: { readonly machineId: string; readonly principal: CloudMachinePrincipal },
    act: "suspend" | "resume",
  ): Promise<CloudMachinesChange> {
    const admitted = this.#admit(input.principal);
    if (admitted === undefined) return refused("needs-person");
    const ready = this.#ready(input.machineId);
    if (ready.kind === "refused") return ready;
    const { target, providerMachineId } = ready;
    this.#busy.add(input.machineId);
    let settled = false;
    const run = (async (): Promise<CloudMachinesChange> => {
      try {
        let machine = ready.machine;
        // A journaled in-between state is only what the provider said when it
        // accepted the last act. Gating on it would refuse every act forever,
        // so read where the machine stands first.
        if (machine.state === undefined || IN_BETWEEN_STATES.has(machine.state)) {
          const observed = await this.#observe(machine, target, providerMachineId, admitted);
          if (observed.kind === "refused") return observed;
          const current = this.#machines.get(input.machineId);
          if (current?.lifecycle !== "created") return observed;
          machine = current;
        }
        if (act === "suspend" && machine.state !== "running") return refused("machine-not-running");
        if (act === "resume" && machine.state !== "suspended")
          return refused("machine-not-suspended");
        const answer = await this.#ask(machine, target, providerMachineId, act);
        if (answer.kind === "refused") return answer;
        return this.#settle(machine, act, answer.result, admitted);
      } finally {
        settled = true;
        this.#busy.delete(input.machineId);
        if (act === "resume") this.#waking.delete(input.machineId);
      }
    })();
    if (act === "resume" && !settled) this.#waking.set(input.machineId, run);
    return run;
  }

  async #observe(
    machine: CloudMachine,
    target: CloudMachineTarget,
    providerMachineId: string,
    admitted: AdmittedCloudMachinePrincipal,
  ): Promise<CloudMachinesChange> {
    const answer = await this.#ask(machine, target, providerMachineId, "describe");
    if (answer.kind === "refused") return answer;
    return this.#settle(machine, "observe", answer.result, admitted);
  }

  /**
   * Journals what the provider answered. Only a machine the provider no
   * longer has, or reports destroyed, is recorded destroyed; one still
   * `destroying` stays live, counted against the limit and open to refresh,
   * because the person's account may still be paying for it.
   */
  #settle(
    machine: CloudMachine,
    act: "suspend" | "resume" | "destroy" | "observe",
    result:
      | { readonly status: "missing" }
      | { readonly status: "accepted"; readonly machine: CloudMachineDescription },
    admitted: AdmittedCloudMachinePrincipal,
  ): CloudMachinesChange {
    const machineId = String(machine.id);
    const observedAt = this.#options.clock();
    const principal = admitted.payloadPrincipal;
    if (result.status === "missing" || result.machine.state === "destroyed") {
      const payload = { machineId: machine.id, state: "destroyed" as const, observedAt, principal };
      const eventName =
        admitted.version === 2
          ? CLOUD_MACHINES_EVENT_NAMES_V2.destroyed
          : CLOUD_MACHINES_EVENT_NAMES.destroyed;
      if (!this.#record(machineId, eventName, payload, admitted.actor))
        return refused("unavailable", "The machine is gone but that could not be recorded.");
      void this.#options.sshKeys?.delete(machineId);
    } else {
      const payload = {
        machineId: machine.id,
        act,
        state: result.machine.state,
        observedAt,
        ...(result.machine.costPerHour === undefined
          ? {}
          : { costPerHour: result.machine.costPerHour }),
        principal,
      };
      const eventName =
        admitted.version === 2
          ? CLOUD_MACHINES_EVENT_NAMES_V2.stateChanged
          : CLOUD_MACHINES_EVENT_NAMES.stateChanged;
      if (!this.#record(machineId, eventName, payload, admitted.actor))
        return refused("unavailable");
    }
    return { kind: "changed", machine: this.#machines.get(machineId) ?? machine };
  }

  /**
   * Looks for the machine of a creation that got no usable answer, with the
   * handle that creation still holds. Found, it is recorded so the person can
   * destroy it even when it cannot be connected to; otherwise the creation
   * stays uncertain, never refused: the provider may list it a moment later.
   */
  async #recoverLostCreation(
    machineId: string,
    target: CloudMachineTarget,
    credential: CloudCredentialHandle,
    detail: string,
    admitted: AdmittedCloudMachinePrincipal,
  ): Promise<CloudMachinesChange> {
    const machine = this.#machines.get(machineId);
    const result =
      machine === undefined ? undefined : await this.#find(machine, target, credential);
    if (machine === undefined || result?.status !== "accepted") {
      return this.#creationEnded(machineId, "uncertain", detail, admitted.actor);
    }
    const recorded = this.#recordFound(machine, result.machine, admitted);
    if (recorded.kind === "refused" || result.machine.endpoint === undefined) return recorded;
    return this.#bind(machineId, admitted);
  }

  /** The person's own look for a machine whose creation or connection never finished. */
  async #findAgain(
    machine: CloudMachine,
    admitted: AdmittedCloudMachinePrincipal,
  ): Promise<CloudMachinesChange> {
    const target = this.#target(machine.targetId);
    if (target === undefined) return refused("target-not-offered");
    const credential = await this.#options.credentialHandle({
      reference: machine.credentialReference,
      targetId: machine.targetId,
      act: "find",
    });
    if (credential === undefined) return refused("credential-unavailable");
    let result: CloudMachineActResult | undefined;
    try {
      result = await this.#find(machine, target, credential);
    } finally {
      this.#options.releaseCredentialHandle?.(credential);
    }
    if (result === undefined) return refused("provider-failed");
    if (result.status === "refused") return refused("provider-refused", bounded(result.detail));
    if (result.status === "accepted") {
      const recorded = this.#recordFound(machine, result.machine, admitted);
      return machine.lifecycle === "created" && result.machine.endpoint === undefined
        ? refused("provider-failed", CONNECTION_PENDING_MESSAGE)
        : recorded;
    }
    // A machine once recorded is only ever ended by describing it.
    if (machine.lifecycle === "created") {
      return refused(
        "provider-failed",
        "Your provider does not list this machine. Choose Refresh to check whether it still exists.",
      );
    }
    if (this.#options.now() - Date.parse(machine.requestedAt) < CREATION_SETTLED_MS) {
      return refused(
        "provider-failed",
        "Your provider lists no machine for this request yet. Check again in a few minutes.",
      );
    }
    const machineId = String(machine.id);
    void this.#options.sshKeys?.delete(machineId);
    this.#creationEnded(
      machineId,
      "refused",
      "Your provider has no machine for this request.",
      admitted.actor,
    );
    return { kind: "changed", machine: this.#machines.get(machineId) ?? machine };
  }

  /** The provider's answer about a request's machine, or nothing when it gave none that decodes. */
  async #find(
    machine: CloudMachine,
    target: CloudMachineTarget,
    credential: CloudCredentialHandle,
  ): Promise<CloudMachineActResult | undefined> {
    try {
      const sshPublicKey = await this.#options.sshKeys?.publicKey(String(machine.id));
      const result = await target.find({
        requestId: String(machine.id),
        name: machine.name,
        credential,
        ...(sshPublicKey === undefined ? {} : { sshPublicKey }),
      });
      if (result.status !== "accepted") return result;
      const described = decodeCloudMachineDescription(result.machine);
      if (described._tag === "None") return undefined;
      // A recorded machine keeps its identity; another one is never put in its place.
      if (
        machine.providerMachineId !== undefined &&
        machine.providerMachineId !== described.value.providerMachineId
      ) {
        return undefined;
      }
      return { status: "accepted", machine: described.value };
    } catch {
      return undefined;
    }
  }

  #recordFound(
    machine: CloudMachine,
    found: CloudMachineDescription,
    admitted: AdmittedCloudMachinePrincipal,
  ): CloudMachinesChange {
    const machineId = String(machine.id);
    const payload = { machineId: machine.id, machine: found, observedAt: this.#options.clock() };
    if (!this.#record(machineId, CLOUD_MACHINES_EVENT_NAMES.created, payload, admitted.actor)) {
      return refused(
        "unavailable",
        "The machine was found but could not be recorded. Check your cloud account.",
      );
    }
    return { kind: "changed", machine: this.#machines.get(machineId) ?? machine };
  }

  /** A created machine with no act in flight, and the target that created it, offered now. */
  #ready(machineId: string):
    | {
        readonly kind: "ready";
        readonly machine: CloudMachine;
        readonly target: CloudMachineTarget;
        readonly providerMachineId: string;
      }
    | Extract<CloudMachinesChange, { readonly kind: "refused" }> {
    const machine = this.#machines.get(machineId);
    if (machine?.lifecycle !== "created" || machine.providerMachineId === undefined)
      return { kind: "refused", reason: "machine-not-found" };
    if (this.#busy.has(machineId)) return { kind: "refused", reason: "machine-busy" };
    const target = this.#target(machine.targetId);
    if (target === undefined) return { kind: "refused", reason: "target-not-offered" };
    return { kind: "ready", machine, target, providerMachineId: machine.providerMachineId };
  }

  /** Asks the target for one act with a handle resolved for it, and reads the answer strictly. */
  async #ask(
    machine: CloudMachine,
    target: CloudMachineTarget,
    providerMachineId: string,
    act: "describe" | "suspend" | "resume" | "destroy",
  ): Promise<
    | {
        readonly kind: "answered";
        readonly result:
          | { readonly status: "missing" }
          | { readonly status: "accepted"; readonly machine: CloudMachineDescription };
      }
    | Extract<CloudMachinesChange, { readonly kind: "refused" }>
  > {
    const credential = await this.#options.credentialHandle({
      reference: machine.credentialReference,
      targetId: machine.targetId,
      act,
    });
    if (credential === undefined) return { kind: "refused", reason: "credential-unavailable" };
    let result: CloudMachineActResult;
    try {
      const sshPublicKey =
        (act === "resume" || act === "describe") && this.#options.sshKeys !== undefined
          ? await this.#options.sshKeys.publicKey(String(machine.id))
          : undefined;
      result = await target[act]({
        providerMachineId,
        credential,
        ...(sshPublicKey === undefined ? {} : { sshPublicKey }),
      });
    } catch {
      return {
        kind: "refused",
        reason: "provider-failed",
        message: "The provider did not answer. Check the machine in your cloud account.",
      };
    } finally {
      this.#options.releaseCredentialHandle?.(credential);
    }
    if (result.status === "refused") {
      return { kind: "refused", reason: "provider-refused", message: bounded(result.detail) };
    }
    if (result.status === "missing") return { kind: "answered", result };
    const described = decodeCloudMachineDescription(result.machine);
    if (described._tag === "None" || described.value.providerMachineId !== providerMachineId) {
      return {
        kind: "refused",
        reason: "provider-failed",
        message:
          "The provider's answer could not be read. Check the machine in your cloud account.",
      };
    }
    return { kind: "answered", result: { status: "accepted", machine: described.value } };
  }

  /**
   * Registers the machine's endpoint as a server, reusing one the person
   * already registered at the same address and login, and binds the
   * Project there through the catalog's own folder check. A refusal leaves
   * the machine created and on record: it costs money whether bound or not,
   * and the person can bind again or destroy it.
   */
  async #bind(
    machineId: string,
    admitted: AdmittedCloudMachinePrincipal,
  ): Promise<CloudMachinesChange> {
    const machine = this.#machines.get(machineId);
    if (machine?.endpoint === undefined) return refused("machine-not-found");
    const endpoint = machine.endpoint;
    let serverId = this.#options.servers
      .servers()
      .find((server) => server.alias === endpoint.host && server.user === endpoint.user)?.serverId;
    if (serverId === undefined) {
      const hasOctantKey =
        this.#options.sshKeys !== undefined &&
        (await this.#options.sshKeys.publicKey(machineId)) !== undefined;
      const registered = this.#options.servers.register({
        ...(hasOctantKey ? { serverId: machine.id } : {}),
        server: {
          alias: endpoint.host,
          user: endpoint.user,
          profile: "read-only",
          deployCommands: [],
          ...(hasOctantKey ? { signIn: "octant-key" as const } : {}),
        },
        principal: "local-window",
      });
      if (registered.kind === "refused" || registered.server === undefined) {
        return {
          kind: "changed",
          machine,
          message: `The machine was created, but its server could not be registered (${registered.kind === "refused" ? registered.reason : "unavailable"}).`,
        };
      }
      serverId = registered.server.serverId;
    }
    const bound = await this.#options.projects.bind({
      name: machine.name,
      serverId: String(serverId),
      folder: machine.folder,
      mode: machine.mode,
      principal: admitted.serverProjectPrincipal,
    });
    if (bound.kind === "refused" || bound.project === undefined) {
      return {
        kind: "changed",
        machine,
        message: `The machine was created, but its Project could not be bound (${bound.kind === "refused" ? bound.reason : "unavailable"}).`,
      };
    }
    const payload = {
      machineId: machine.id,
      serverId,
      projectId: bound.project.id,
      principal: admitted.payloadPrincipal,
    };
    const eventName =
      admitted.version === 2
        ? CLOUD_MACHINES_EVENT_NAMES_V2.projectBound
        : CLOUD_MACHINES_EVENT_NAMES.projectBound;
    if (!this.#record(machineId, eventName, payload, admitted.actor)) {
      return {
        kind: "changed",
        machine,
        message: "The Project was bound but could not be linked to its machine.",
      };
    }
    return { kind: "changed", machine: this.#machines.get(machineId) ?? machine };
  }

  #creationEnded(
    machineId: string,
    outcome: "refused" | "uncertain",
    detail: string,
    actor: EventActorValue,
  ): CloudMachinesChange {
    const payload = { machineId, outcome, detail: bounded(detail) };
    this.#record(machineId, CLOUD_MACHINES_EVENT_NAMES.creationEnded, payload, actor);
    return refused(outcome === "refused" ? "provider-refused" : "provider-failed", payload.detail);
  }

  #target(targetId: string): CloudMachineTarget | undefined {
    return this.#options.targets().find((offered) => offered.targetId === targetId)?.target;
  }

  #admit(principal: CloudMachinePrincipal): AdmittedCloudMachinePrincipal | undefined {
    if (principal === "local-window") {
      return {
        version: 1,
        ownerKey: "local-window",
        payloadPrincipal: { kind: "local-window" },
        actor: this.#personActor,
        serverProjectPrincipal: "local-window",
      };
    }
    if (typeof principal === "object" && principal.kind === "local-window") {
      return {
        version: 1,
        ownerKey:
          principal.windowId === undefined ? "local-window" : `window:${principal.windowId}`,
        payloadPrincipal: { kind: "local-window" },
        actor: this.#personActor,
        serverProjectPrincipal: "local-window",
      };
    }
    if (typeof principal === "object" && principal.kind === "person-paired-device") {
      const actor = decodeActor(principal.actor);
      return {
        version: 2,
        ownerKey: `device:${principal.deviceId}:${principal.sessionId}:${String(principal.credentialGeneration)}`,
        payloadPrincipal: {
          kind: "person-paired-device",
          credentialGeneration: principal.credentialGeneration,
        },
        actor,
        serverProjectPrincipal: {
          kind: "person-paired-device",
          credentialGeneration: principal.credentialGeneration,
          actor,
        },
      };
    }
    return undefined;
  }

  #apply(eventName: string, payload: unknown): void {
    if (
      eventName === CLOUD_MACHINES_EVENT_NAMES.creationRequested ||
      eventName === CLOUD_MACHINES_EVENT_NAMES_V2.creationRequested
    ) {
      const { machine } =
        eventName === CLOUD_MACHINES_EVENT_NAMES_V2.creationRequested
          ? decodeRequestedV2(payload)
          : decodeRequested(payload);
      this.#machines.set(String(machine.id), { ...machine, lifecycle: "creating" });
      return;
    }
    const machineId = machineIdOf(payload);
    const existing = machineId === undefined ? undefined : this.#machines.get(machineId);
    if (existing === undefined || machineId === undefined) return;
    if (eventName === CLOUD_MACHINES_EVENT_NAMES.created) {
      const created = decodeCreated(payload);
      const { detail: _lost, ...known } = existing;
      this.#machines.set(machineId, {
        ...known,
        lifecycle: "created",
        providerMachineId: created.machine.providerMachineId,
        state: created.machine.state,
        stateObservedAt: created.observedAt,
        ...(created.machine.endpoint === undefined ? {} : { endpoint: created.machine.endpoint }),
        ...(created.machine.costPerHour === undefined
          ? {}
          : { costPerHour: { ...created.machine.costPerHour, observedAt: created.observedAt } }),
      });
    } else if (eventName === CLOUD_MACHINES_EVENT_NAMES.creationEnded) {
      const ended = decodeEnded(payload);
      this.#machines.set(machineId, {
        ...existing,
        lifecycle: ended.outcome === "refused" ? "creation-refused" : "creation-uncertain",
        detail: ended.detail,
      });
    } else if (
      eventName === CLOUD_MACHINES_EVENT_NAMES.projectBound ||
      eventName === CLOUD_MACHINES_EVENT_NAMES_V2.projectBound
    ) {
      const bound =
        eventName === CLOUD_MACHINES_EVENT_NAMES_V2.projectBound
          ? decodeBoundV2(payload)
          : decodeBound(payload);
      this.#machines.set(machineId, {
        ...existing,
        serverId: bound.serverId,
        projectId: bound.projectId,
      });
    } else if (
      eventName === CLOUD_MACHINES_EVENT_NAMES.stateChanged ||
      eventName === CLOUD_MACHINES_EVENT_NAMES_V2.stateChanged
    ) {
      const changed =
        eventName === CLOUD_MACHINES_EVENT_NAMES_V2.stateChanged
          ? decodeStateChangedV2(payload)
          : decodeStateChanged(payload);
      this.#machines.set(machineId, {
        ...existing,
        state: changed.state,
        stateObservedAt: changed.observedAt,
        ...(changed.costPerHour === undefined
          ? {}
          : { costPerHour: { ...changed.costPerHour, observedAt: changed.observedAt } }),
      });
    } else if (
      eventName === CLOUD_MACHINES_EVENT_NAMES.destroyed ||
      eventName === CLOUD_MACHINES_EVENT_NAMES_V2.destroyed
    ) {
      const destroyed =
        eventName === CLOUD_MACHINES_EVENT_NAMES_V2.destroyed
          ? decodeDestroyedV2(payload)
          : decodeDestroyed(payload);
      this.#machines.set(machineId, {
        ...existing,
        lifecycle: "destroyed",
        state: destroyed.state,
        stateObservedAt: destroyed.observedAt,
      });
    }
  }

  /** Journals one event on the machine's own aggregate, then applies it. */
  #record(
    machineId: string,
    eventName: string,
    payload: unknown,
    actor: EventActorValue = this.#personActor,
  ): boolean {
    const version = this.#versions.get(machineId) ?? 0;
    try {
      this.#options.journal.append({
        aggregate: {
          aggregateType: CLOUD_MACHINES_AGGREGATE,
          aggregateId: decodeAggregateId(machineId),
        },
        expectedVersion: decodeAggregateVersion(version),
        events: [
          {
            eventId: decodeEventId(this.#options.uuid()),
            eventName: decodeEventName(eventName),
            eventVersion: 1,
            correlationId: decodeCorrelationId(this.#options.uuid()),
            actor,
            occurredAt: decodeTimestamp(this.#options.clock()),
            payload,
          },
        ],
      });
    } catch {
      return false;
    }
    this.#versions.set(machineId, version + 1);
    this.#apply(eventName, payload);
    return true;
  }
}

/** A machine that holds nothing in the person's account any more. */
function isSettled(machine: CloudMachine): boolean {
  return machine.lifecycle === "destroyed" || machine.lifecycle === "creation-refused";
}

/**
 * Every live machine, which the creation limit bounds, and only the most
 * recent settled ones: refused creations and destroyed machines accumulate
 * without limit in the journal, and the view must stay within its schema.
 */
function shownMachines(machines: ReadonlyArray<CloudMachine>): ReadonlyArray<CloudMachine> {
  const settled = machines.filter(isSettled);
  const shownSettled = new Set(settled.slice(-MAX_SETTLED_CLOUD_MACHINES_SHOWN));
  return machines.filter((machine) => !isSettled(machine) || shownSettled.has(machine));
}

function machineIdOf(payload: unknown): string | undefined {
  if (typeof payload !== "object" || payload === null) return undefined;
  const machineId = (payload as { readonly machineId?: unknown }).machineId;
  return typeof machineId === "string" ? machineId : undefined;
}

function bounded(detail: string): string {
  return detail.length > MAX_DETAIL ? `${detail.slice(0, MAX_DETAIL - 1)}…` : detail;
}

function refused(
  reason: CloudMachinesRefusalReason,
  message?: string,
): Extract<CloudMachinesChange, { readonly kind: "refused" }> {
  return message === undefined ? { kind: "refused", reason } : { kind: "refused", reason, message };
}
