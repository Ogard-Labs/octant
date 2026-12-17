import { closeSync, constants, fstatSync, openSync, readSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import {
  AggregateId,
  AggregateVersion,
  MAX_SHIELD_FORGE_CHANGE_BRANCHES,
  MAX_SHIELD_TAGGED_COMMAND_LENGTH,
  SHIELD_FORGE_CHANGE_EVENT_NAMES,
  SHIELD_FORGE_CHANGES_AGGREGATE,
  type ShieldForgeChangeAllowedBy,
  type ShieldForgeChangeOutcome,
  type ShieldForgeHardLine,
  SHIELD_TAG_EVENT_NAMES,
  SHIELD_TAGS_AGGREGATE,
  type ShieldTag,
  CorrelationId,
  EventActor,
  EventId,
  EventName,
  UtcTimestamp,
  type EventActor as EventActorValue,
} from "@octant/contracts";
import {
  decodeMemberInstallRequestedPayload,
  decodeMemberInstallStepRecordedPayload,
  decodeMemberRemovalStepRecordedPayload,
  decodeMemberUpdateRequestedPayload,
  decodeMemberUpdateRequestedPayloadV1,
  decodeMemberUpdateStepRecordedPayload,
  decodeShieldProjectServersClearedPayload,
  decodeShieldProjectServersSetPayload,
  decodeShieldServerRemovedPayload,
  decodeShieldServerSetPayload,
  decodeShieldSshDiscoveryChangedPayload,
  MAX_SHIELD_REMOTE_COMMAND_LENGTH,
  MAX_SHIELD_SERVERS,
  SHIELD_REMOTE_COMMAND_EVENT_NAMES,
  SHIELD_REMOTE_COMMANDS_AGGREGATE,
  SHIELD_SERVERS_AGGREGATE,
  SHIELD_SERVERS_AGGREGATE_ID,
  SHIELD_SERVERS_EVENT_NAMES,
  type MemberComputer,
  type MemberInstallRequestedPayload,
  type MemberInstallStepRecordedPayload,
  type MemberRemovalRequestedPayload,
  type MemberRemovalStepRecordedPayload,
  type MemberUpdateRequestedPayload,
  type MemberUpdateStepRecordedPayload,
  type ShieldRemoteCommandStatus,
  type ShieldServer,
  type ShieldServerFields,
  type ShieldServersRefusalReason,
} from "@octant/contracts/shield-servers";
import {
  type ForgeShellChange,
  forgeShellChangeSummary,
} from "@octant/domain/forge-shell-change-policy";
import {
  MAX_SHIELD_RUNBOOK_CONTEXT_LENGTH,
  parseFileCopyInvocation,
  parseSshInvocation,
  registeredServerFor,
  shieldServerContext,
  type ShieldServerLocalSshContext,
} from "@octant/domain/shield-server-policy";
import type { LocalSshDiscoverySnapshot } from "./sshHostDiscovery";
import { Schema } from "effect";
import type { Journal } from "../persistence/journal";
import { redactSecretShaped } from "@octant/domain/secret-shaped-text-policy";

/**
 * The servers a person registered with Octant Shield, journaled and rebuilt
 * from the journal at startup, the record of every `ssh` command a thread
 * ran, the tags Shield puts on commands it does not judge, and the pushes and
 * pull-request changes a thread's shell commands made. Canonical: docs/design/shield.md § Octant Shield (servers over
 * SSH).
 *
 * Every change is one `shield-servers.server-set@1` (the whole record) or
 * `shield-servers.server-removed@1`, journal first: a server whose event
 * cannot be appended is not registered. A Project may hold its own whole list
 * (`shield-servers.project-servers-set@1`, under the Project's id), which
 * replaces the account list for that Project's threads until
 * `shield-servers.project-override-cleared@1`. Only a person at a local
 * window changes either. Making a server an Octant computer, updating it,
 * and removing Octant from it journal each request and each step's outcome
 * under the server's own id; those records change nothing in the registry,
 * and are read back only to know which servers are Octant computers now.
 */

const decodeActor = Schema.decodeUnknownSync(EventActor);
const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeEventName = Schema.decodeUnknownSync(EventName);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

const REPLAY_BATCH = 500;
/** What the record can name as a host; an address with a port or brackets is left out. */
const ALIAS = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,252}$/;

/**
 * Folders that hold keys and credentials. A runbook there would hand their
 * contents to the agent as context, so the registry refuses it.
 */
const CREDENTIAL_FOLDER =
  /(?:^|\/)(?:\.ssh|\.aws|\.gnupg|\.kube|\.docker|\.config\/gh|Library\/Keychains)(?:\/|$)|\/\.(?:netrc|git-credentials|npmrc|pypirc)$|\.(?:pem|key|p12|pfx)$/i;

export type ShieldServerPrincipal =
  | "local-window"
  | "remote-device"
  | { readonly kind: "person-paired-device"; readonly actor: EventActorValue };

export type ShieldServersChange =
  | { readonly kind: "changed"; readonly server?: ShieldServer }
  | {
      readonly kind: "refused";
      readonly reason: ShieldServersRefusalReason;
      /** A plain sentence naming what stands in the way, in place of the reason's own. */
      readonly message?: string;
    };

export interface ShieldServerStoreOptions {
  readonly journal: Pick<Journal, "append" | "replayAggregateType" | "aggregateVersions">;
  readonly personActor: EventActorValue;
  /** Who records a remote command: the host, on the thread's behalf. */
  readonly hostActor: EventActorValue;
  readonly uuid: () => string;
  readonly clock: () => string;
  /** Reads a runbook, at most `maxBytes`; undefined when the file cannot be read. */
  readonly readRunbook?: (path: string, maxBytes: number) => string | undefined;
  /** The names of the server Projects bound to a server, whose folders are on that host. */
  readonly projectsBoundTo?: (serverId: string) => ReadonlyArray<string>;
}

export class ShieldServerStore {
  readonly #options: ShieldServerStoreOptions;
  readonly #personActor: EventActorValue;
  readonly #hostActor: EventActorValue;
  readonly #servers = new Map<string, ShieldServer>();
  readonly #projectServers = new Map<string, ReadonlyArray<ShieldServer>>();
  readonly #versions = new Map<string, number>();
  #localSshDiscovery = false;
  /** The servers a confirmed install made Octant computers, by server id. */
  readonly #members = new Map<string, MemberComputer>();
  /** Requests whose last step has not been read yet, by install or update id. */
  readonly #installRequests = new Map<string, MemberInstallRequestedPayload>();
  readonly #updateRequests = new Map<string, MemberUpdateRequestedPayload>();

  constructor(options: ShieldServerStoreOptions) {
    this.#options = options;
    this.#personActor = decodeActor(options.personActor);
    this.#hostActor = decodeActor(options.hostActor);
  }

  /** Rebuilds the registry from the journal, in journal order. A record that no longer decodes changes nothing. */
  load(): void {
    this.#servers.clear();
    this.#projectServers.clear();
    this.#members.clear();
    this.#installRequests.clear();
    this.#updateRequests.clear();
    this.#localSshDiscovery = false;
    let after = 0;
    for (;;) {
      const batch = this.#options.journal.replayAggregateType({
        aggregateType: SHIELD_SERVERS_AGGREGATE,
        afterSequence: after,
        limit: REPLAY_BATCH,
      });
      for (const envelope of batch) {
        after = envelope.globalSequence;
        try {
          this.#apply(envelope.eventName, envelope.payload);
        } catch {
          // An unreadable record registers nothing; the registry keeps what it had.
        }
      }
      if (batch.length < REPLAY_BATCH) break;
    }
    for (const aggregateType of [
      SHIELD_SERVERS_AGGREGATE,
      SHIELD_REMOTE_COMMANDS_AGGREGATE,
      SHIELD_TAGS_AGGREGATE,
      SHIELD_FORGE_CHANGES_AGGREGATE,
    ]) {
      for (const { aggregateId, aggregateVersion } of this.#options.journal.aggregateVersions(
        aggregateType,
      )) {
        this.#versions.set(`${aggregateType}/${aggregateId}`, aggregateVersion);
      }
    }
  }

  servers(): ReadonlyArray<ShieldServer> {
    return [...this.#servers.values()];
  }

  /** Whether unregistered `~/.ssh/config` aliases and local SSH readiness are shared with agents outside Strict. */
  localSshDiscovery(): boolean {
    return this.#localSshDiscovery;
  }

  /** Turns sharing local `~/.ssh/config` aliases and SSH readiness with agents on or off, journal first. */
  setLocalSshDiscovery(input: {
    readonly enabled: boolean;
    readonly principal: ShieldServerPrincipal;
  }): ShieldServersChange {
    const person = this.#person(input.principal);
    if (person === undefined) return refused("needs-local-window");
    const payload = { enabled: input.enabled, principal: person.principal };
    if (
      !this.#appendRegistry(SHIELD_SERVERS_EVENT_NAMES.sshDiscoveryChanged, payload, person.actor)
    ) {
      return refused("unavailable");
    }
    this.#apply(SHIELD_SERVERS_EVENT_NAMES.sshDiscoveryChanged, payload);
    return { kind: "changed" };
  }

  /** The servers a thread in this Project reaches: its own list, else the account list. */
  serversFor(projectId: string | undefined): ReadonlyArray<ShieldServer> {
    return (
      (projectId === undefined ? undefined : this.#projectServers.get(projectId)) ?? this.servers()
    );
  }

  /**
   * A server in the account list or in any Project's own list, by its id,
   * preferring one that signs in with a key Octant keeps: a Project's copy of
   * an account server shares its id, and the key is the server's either way.
   */
  serverById(serverId: string): ShieldServer | undefined {
    const named = [...this.#servers.values(), ...[...this.#projectServers.values()].flat()].filter(
      (server) => String(server.serverId) === serverId,
    );
    return named.find((server) => server.signIn === "octant-key") ?? named[0];
  }

  /** A Project's own list, or undefined while it follows the account list. */
  projectOverride(projectId: string): ReadonlyArray<ShieldServer> | undefined {
    return this.#projectServers.get(projectId);
  }

  /** Gives a Project its own whole list, journal first. */
  setProjectServers(input: {
    readonly projectId: string;
    readonly servers: ReadonlyArray<ShieldServerFields>;
    readonly principal: ShieldServerPrincipal;
  }): ShieldServersChange {
    const person = this.#person(input.principal);
    if (person === undefined) return refused("needs-local-window");
    if (input.servers.length > MAX_SHIELD_SERVERS) return refused("too-many-servers");
    // A server keeps its id across a save: the one this list already gave
    // its alias, else the account server's it was copied from. The key
    // Octant keeps for a server is filed under that id, so a save never
    // orphans one the person already installed on the server.
    const previous = this.#projectServers.get(input.projectId) ?? [];
    const idFor = (alias: string): AggregateId => {
      const wanted = alias.toLowerCase();
      const same = (server: ShieldServer) => server.alias.toLowerCase() === wanted;
      return (
        previous.find(same)?.serverId ??
        [...this.#servers.values()].find(same)?.serverId ??
        decodeAggregateId(this.#options.uuid())
      );
    };
    const servers: ShieldServer[] = [];
    for (const fields of input.servers) {
      const checked = canonicalServer({ serverId: idFor(fields.alias), ...fields }, servers);
      if (checked.kind === "refused") return checked;
      servers.push(checked.server);
    }
    let projectId: AggregateId;
    try {
      projectId = decodeAggregateId(input.projectId);
    } catch {
      return refused("project-not-found");
    }
    const payload = { projectId, servers, principal: person.principal };
    if (
      !this.#append(
        SHIELD_SERVERS_AGGREGATE,
        String(projectId),
        SHIELD_SERVERS_EVENT_NAMES.projectServersSet,
        payload,
        person.actor,
      )
    ) {
      return refused("unavailable");
    }
    this.#apply(SHIELD_SERVERS_EVENT_NAMES.projectServersSet, payload);
    return { kind: "changed" };
  }

  /** Returns a Project to the account list. */
  clearProject(input: {
    readonly projectId: string;
    readonly principal: ShieldServerPrincipal;
  }): ShieldServersChange {
    const person = this.#person(input.principal);
    if (person === undefined) return refused("needs-local-window");
    if (!this.#projectServers.has(input.projectId)) return { kind: "changed" };
    const payload = {
      projectId: decodeAggregateId(input.projectId),
      principal: person.principal,
    };
    if (
      !this.#append(
        SHIELD_SERVERS_AGGREGATE,
        input.projectId,
        SHIELD_SERVERS_EVENT_NAMES.projectOverrideCleared,
        payload,
        person.actor,
      )
    ) {
      return refused("unavailable");
    }
    this.#apply(SHIELD_SERVERS_EVENT_NAMES.projectOverrideCleared, payload);
    return { kind: "changed" };
  }

  register(input: {
    readonly serverId?: AggregateId;
    readonly server: ShieldServerFields;
    readonly principal: ShieldServerPrincipal;
  }): ShieldServersChange {
    const person = this.#person(input.principal);
    if (person === undefined) return refused("needs-local-window");
    if (this.#servers.size >= MAX_SHIELD_SERVERS) return refused("too-many-servers");
    const serverId =
      input.serverId === undefined ? decodeAggregateId(this.#options.uuid()) : input.serverId;
    if (this.#servers.has(String(serverId))) return refused("unavailable");
    return this.#set({ serverId, ...input.server }, person);
  }

  change(input: {
    readonly serverId: string;
    readonly server: ShieldServerFields;
    readonly principal: ShieldServerPrincipal;
  }): ShieldServersChange {
    const person = this.#person(input.principal);
    if (person === undefined) return refused("needs-local-window");
    const existing = this.#servers.get(input.serverId);
    if (existing === undefined) return refused("server-not-found");
    // A Project's folder was checked on the host this names. Editing the name
    // would send its next turn, Git command, or terminal to a different host,
    // at the same path, with nothing checking the folder there.
    if (existing.alias !== input.server.alias || existing.user !== input.server.user) {
      const bound = this.#options.projectsBoundTo?.(input.serverId) ?? [];
      if (bound.length > 0) {
        return {
          kind: "refused",
          reason: "server-has-projects",
          message: `${bound.join(", ")} ${bound.length === 1 ? "is" : "are"} bound to ${existing.alias} as ${existing.user}, so its alias and user cannot change. Remove ${bound.length === 1 ? "that Project" : "those Projects"} first, or register the new address as another server.`,
        };
      }
    }
    return this.#set({ ...input.server, serverId: existing.serverId }, person);
  }

  remove(input: {
    readonly serverId: string;
    readonly principal: ShieldServerPrincipal;
  }): ShieldServersChange {
    const person = this.#person(input.principal);
    if (person === undefined) return refused("needs-local-window");
    const existing = this.#servers.get(input.serverId);
    if (existing === undefined) return refused("server-not-found");
    const payload = { serverId: existing.serverId, principal: person.principal };
    if (!this.#appendRegistry(SHIELD_SERVERS_EVENT_NAMES.serverRemoved, payload, person.actor)) {
      return refused("unavailable");
    }
    this.#apply(SHIELD_SERVERS_EVENT_NAMES.serverRemoved, payload);
    return { kind: "changed" };
  }

  /** The servers this computer made Octant computers and has not removed Octant from since. */
  memberComputers(): ReadonlyArray<MemberComputer> {
    return [...this.#members.values()].filter((member) =>
      this.#servers.has(String(member.serverId)),
    );
  }

  memberComputer(serverId: string): MemberComputer | undefined {
    return this.#servers.has(serverId) ? this.#members.get(serverId) : undefined;
  }

  /**
   * Journals a request to make a registered server an Octant computer, or how
   * one of its steps ended, on that server's own stream of the registry so a
   * server's installs read in order. The actor is the person or the device
   * they paired that confirmed it.
   */
  recordMemberInstall(
    record:
      | { readonly event: "requested"; readonly payload: MemberInstallRequestedPayload }
      | { readonly event: "step"; readonly payload: MemberInstallStepRecordedPayload },
    actor: EventActorValue,
  ): boolean {
    return this.#recordMember(
      record.payload.serverId,
      record.event === "requested"
        ? SHIELD_SERVERS_EVENT_NAMES.memberInstallRequested
        : SHIELD_SERVERS_EVENT_NAMES.memberInstallStepRecorded,
      record.payload,
      actor,
    );
  }

  /** Journals a request to update a member, or how one of its steps ended, as installs are. */
  recordMemberUpdate(
    record:
      | { readonly event: "requested"; readonly payload: MemberUpdateRequestedPayload }
      | { readonly event: "step"; readonly payload: MemberUpdateStepRecordedPayload },
    actor: EventActorValue,
  ): boolean {
    return this.#recordMember(
      record.payload.serverId,
      record.event === "requested"
        ? SHIELD_SERVERS_EVENT_NAMES.memberUpdateRequested
        : SHIELD_SERVERS_EVENT_NAMES.memberUpdateStepRecorded,
      record.payload,
      actor,
    );
  }

  /** Journals a request to remove Octant from a member, or how one of its steps ended. */
  recordMemberRemoval(
    record:
      | { readonly event: "requested"; readonly payload: MemberRemovalRequestedPayload }
      | { readonly event: "step"; readonly payload: MemberRemovalStepRecordedPayload },
    actor: EventActorValue,
  ): boolean {
    return this.#recordMember(
      record.payload.serverId,
      record.event === "requested"
        ? SHIELD_SERVERS_EVENT_NAMES.memberRemovalRequested
        : SHIELD_SERVERS_EVENT_NAMES.memberRemovalStepRecorded,
      record.payload,
      actor,
    );
  }

  #recordMember(
    serverId: AggregateId,
    eventName: string,
    payload: unknown,
    actor: EventActorValue,
  ): boolean {
    if (!this.#append(SHIELD_SERVERS_AGGREGATE, String(serverId), eventName, payload, actor)) {
      return false;
    }
    this.#apply(eventName, payload);
    return true;
  }

  /**
   * Journals one `ssh` command a thread ran, with the host it named, the
   * registered server when it is one, and how it ended. A command with `ssh`
   * in command position is recorded even when its host cannot be read; one
   * without is not a remote command. The command is redacted and cut; its
   * output is not kept here.
   */
  recordRemoteCommand(input: {
    readonly threadId: string;
    /** The thread's Project, whose own list names the server when it has one. */
    readonly projectId?: string | undefined;
    readonly command: string;
    readonly status: ShieldRemoteCommandStatus;
    readonly exitCode?: number | undefined;
  }): "recorded" | "not-remote" | "unavailable" {
    const ssh = parseSshInvocation(input.command);
    let named: string | undefined;
    if (ssh.kind === "not-ssh") {
      const copy = parseFileCopyInvocation(input.command);
      if (copy.kind === "not-copy") return "not-remote";
      named = copy.kind === "copy" ? copy.remotes[0]?.host : undefined;
    } else {
      named = ssh.host;
    }
    const host = named !== undefined && ALIAS.test(named) ? named : undefined;
    const server =
      host === undefined ? undefined : registeredServerFor(this.serversFor(input.projectId), host);
    const redacted = redactSecretShaped(input.command.trim());
    let threadId: AggregateId;
    try {
      threadId = decodeAggregateId(input.threadId);
    } catch {
      return "unavailable";
    }
    const payload = {
      threadId,
      ...(host === undefined ? {} : { host }),
      ...(server === undefined ? {} : { serverId: server.serverId }),
      command:
        redacted.length > MAX_SHIELD_REMOTE_COMMAND_LENGTH
          ? `${redacted.slice(0, MAX_SHIELD_REMOTE_COMMAND_LENGTH - 1)}…`
          : redacted,
      status: input.status,
      ...(input.exitCode === undefined ? {} : { exitCode: input.exitCode }),
      ranAt: this.#options.clock(),
    };
    return this.#append(
      SHIELD_REMOTE_COMMANDS_AGGREGATE,
      String(threadId),
      SHIELD_REMOTE_COMMAND_EVENT_NAMES.ran,
      payload,
      this.#hostActor,
    )
      ? "recorded"
      : "unavailable";
  }

  /**
   * Journals one command a server Project's thread ran on its server, which
   * the command itself does not name: the thread's hands are on that server.
   */
  recordServerCommand(input: {
    readonly threadId: string;
    readonly serverId: string;
    readonly alias: string;
    readonly command: string;
    readonly status: ShieldRemoteCommandStatus;
    readonly exitCode?: number | undefined;
  }): "recorded" | "unavailable" {
    const redacted = redactSecretShaped(input.command.trim());
    let threadId: AggregateId;
    let serverId: AggregateId;
    try {
      threadId = decodeAggregateId(input.threadId);
      serverId = decodeAggregateId(input.serverId);
    } catch {
      return "unavailable";
    }
    const payload = {
      threadId,
      ...(ALIAS.test(input.alias) ? { host: input.alias } : {}),
      serverId,
      command:
        redacted.length > MAX_SHIELD_REMOTE_COMMAND_LENGTH
          ? `${redacted.slice(0, MAX_SHIELD_REMOTE_COMMAND_LENGTH - 1)}…`
          : redacted,
      status: input.status,
      ...(input.exitCode === undefined ? {} : { exitCode: input.exitCode }),
      ranAt: this.#options.clock(),
    };
    return this.#append(
      SHIELD_REMOTE_COMMANDS_AGGREGATE,
      String(threadId),
      SHIELD_REMOTE_COMMAND_EVENT_NAMES.ran,
      payload,
      this.#hostActor,
    )
      ? "recorded"
      : "unavailable";
  }

  /**
   * Journals a tag Shield put on a command it did not judge (Full access),
   * under the thread, with the command redacted and cut. The tag changes
   * nothing about the command; `unavailable` means it could not be kept.
   */
  recordTag(input: {
    readonly threadId: string;
    readonly tag: ShieldTag;
    readonly command: string;
  }): "recorded" | "unavailable" {
    let threadId: AggregateId;
    try {
      threadId = decodeAggregateId(input.threadId);
    } catch {
      return "unavailable";
    }
    const redacted = redactSecretShaped(input.command.trim());
    const payload = {
      threadId,
      tag: input.tag,
      command:
        redacted.length > MAX_SHIELD_TAGGED_COMMAND_LENGTH
          ? `${redacted.slice(0, MAX_SHIELD_TAGGED_COMMAND_LENGTH - 1)}…`
          : redacted,
      recordedAt: this.#options.clock(),
    };
    return this.#append(
      SHIELD_TAGS_AGGREGATE,
      String(threadId),
      SHIELD_TAG_EVENT_NAMES.recorded,
      payload,
      this.#hostActor,
    )
      ? "recorded"
      : "unavailable";
  }

  /**
   * Journals a push or pull-request change a thread's shell command made,
   * with who ran it, what Octant did, and the command redacted and cut.
   * A record with a merge, auto-merge or force-push is written as `@2`, on
   * either forge, so it also says which forge and who allowed it; any other
   * keeps `@1`. A command that makes none is not recorded; `unavailable`
   * means the record could not be kept.
   */
  recordForgeChange(input: {
    readonly threadId: string;
    readonly via: "octant-harness" | "provider-runtime";
    readonly changes: ReadonlyArray<ForgeShellChange>;
    readonly outcome: ShieldForgeChangeOutcome;
    readonly hardLine?: ShieldForgeHardLine | undefined;
    /** Who let a change that ran through; dropped for a refusal or a crossed line. */
    readonly allowedBy?: ShieldForgeChangeAllowedBy | undefined;
    /** The runtime's tool call, kept with `runtime-ask` alone. */
    readonly toolCallId?: string | undefined;
    readonly command: string;
    readonly exitCode?: number | undefined;
  }): "recorded" | "no-change" | "unavailable" {
    const summary = forgeShellChangeSummary(input.changes);
    if (summary.kinds.length === 0) return "no-change";
    let threadId: AggregateId;
    try {
      threadId = decodeAggregateId(input.threadId);
    } catch {
      return "unavailable";
    }
    const redacted = redactSecretShaped(input.command.trim());
    const branches = summary.branches
      .map((branch) => branch.trim())
      .filter((branch) => branch.length > 0 && branch.length <= 255)
      .slice(0, MAX_SHIELD_FORGE_CHANGE_BRANCHES);
    const payload = {
      threadId,
      via: input.via,
      changes: summary.kinds,
      ...(branches.length === 0 ? {} : { branches }),
      unreadable: summary.unreadable,
      outcome: input.outcome,
      ...(input.hardLine === undefined ? {} : { hardLine: input.hardLine }),
      command:
        redacted.length > MAX_SHIELD_TAGGED_COMMAND_LENGTH
          ? `${redacted.slice(0, MAX_SHIELD_TAGGED_COMMAND_LENGTH - 1)}…`
          : redacted,
      ...(input.exitCode === undefined ? {} : { exitCode: input.exitCode }),
      recordedAt: this.#options.clock(),
    };
    const secondVersion = summary.kinds.some(
      (kind) => kind === "merge" || kind === "auto-merge" || kind === "force-push",
    );
    const allowed = input.outcome !== "refused" && input.hardLine === undefined;
    const toolCallId = input.toolCallId?.trim() ?? "";
    const allowedBy =
      !allowed ||
      (input.allowedBy === "runtime-ask" && (toolCallId === "" || toolCallId.length > 255))
        ? undefined
        : input.allowedBy;
    return this.#append(
      SHIELD_FORGE_CHANGES_AGGREGATE,
      String(threadId),
      secondVersion
        ? SHIELD_FORGE_CHANGE_EVENT_NAMES.observedV2
        : SHIELD_FORGE_CHANGE_EVENT_NAMES.observed,
      secondVersion
        ? {
            ...payload,
            forge: summary.forge,
            ...(allowedBy === undefined ? {} : { allowedBy }),
            ...(allowedBy === "runtime-ask" ? { toolCallId } : {}),
          }
        : payload,
      this.#hostActor,
    )
      ? "recorded"
      : "unavailable";
  }

  /**
   * What a thread's agent reads about the registered servers, with each
   * runbook's notes framed as context that grants nothing. When the person
   * enabled local SSH discovery and the thread is not Strict, unregistered
   * `~/.ssh/config` aliases and local SSH readiness are also included.
   */
  context(
    projectId?: string,
    options?: {
      readonly strict?: boolean;
      readonly discovery?: LocalSshDiscoverySnapshot;
    },
  ): string | undefined {
    const servers = this.serversFor(projectId);
    const shareUnregistered = this.#localSshDiscovery && options?.strict !== true;
    if (servers.length === 0 && !shareUnregistered) return undefined;
    const runbooks = new Map<string, string>();
    for (const server of servers) {
      if (server.runbookPath === undefined) continue;
      const text = this.#options.readRunbook?.(
        server.runbookPath,
        MAX_SHIELD_RUNBOOK_CONTEXT_LENGTH + 1,
      );
      if (text !== undefined) runbooks.set(String(server.serverId), text);
    }
    const localSsh: ShieldServerLocalSshContext | undefined =
      !shareUnregistered || options?.discovery === undefined
        ? undefined
        : {
            sshAgent: options.discovery.sshAgent,
            localKeys: options.discovery.localKeys,
            discoveredHosts: options.discovery.hosts,
          };
    return shieldServerContext(
      servers.map((server) => ({ ...server, serverId: String(server.serverId) })),
      runbooks,
      localSsh,
    );
  }

  #person(principal: ShieldServerPrincipal):
    | {
        readonly principal: { readonly kind: "local-window" | "person-paired-device" };
        readonly actor: EventActorValue;
      }
    | undefined {
    if (principal === "local-window") {
      return { principal: { kind: "local-window" }, actor: this.#personActor };
    }
    if (typeof principal === "object" && principal.kind === "person-paired-device") {
      return { principal: { kind: "person-paired-device" }, actor: principal.actor };
    }
    return undefined;
  }

  #set(
    server: ShieldServer,
    person: {
      readonly principal: { readonly kind: "local-window" | "person-paired-device" };
      readonly actor: EventActorValue;
    },
  ): ShieldServersChange {
    const checked = canonicalServer(server, [...this.#servers.values()]);
    if (checked.kind === "refused") return checked;
    const canonical = checked.server;
    const payload = { server: canonical, principal: person.principal };
    if (!this.#appendRegistry(SHIELD_SERVERS_EVENT_NAMES.serverSet, payload, person.actor)) {
      return refused("unavailable");
    }
    this.#apply(SHIELD_SERVERS_EVENT_NAMES.serverSet, payload);
    return { kind: "changed", server: canonical };
  }

  #apply(eventName: string, payload: unknown): void {
    if (eventName === SHIELD_SERVERS_EVENT_NAMES.serverSet) {
      const { server } = decodeShieldServerSetPayload(payload);
      // The install record names the login Octant was installed for. An edit
      // to the alias or user may point at another install on that machine,
      // and Update or Remove Octant would then act on it, so the server stops
      // being an Octant computer here until it is made one again.
      const before = this.#servers.get(String(server.serverId));
      if (before !== undefined && (before.alias !== server.alias || before.user !== server.user)) {
        this.#members.delete(String(server.serverId));
      }
      this.#servers.set(String(server.serverId), server);
      return;
    }
    if (eventName === SHIELD_SERVERS_EVENT_NAMES.serverRemoved) {
      this.#servers.delete(String(decodeShieldServerRemovedPayload(payload).serverId));
      return;
    }
    if (eventName === SHIELD_SERVERS_EVENT_NAMES.projectServersSet) {
      const set = decodeShieldProjectServersSetPayload(payload);
      this.#projectServers.set(String(set.projectId), set.servers);
      return;
    }
    if (eventName === SHIELD_SERVERS_EVENT_NAMES.projectOverrideCleared) {
      this.#projectServers.delete(
        String(decodeShieldProjectServersClearedPayload(payload).projectId),
      );
      return;
    }
    if (eventName === SHIELD_SERVERS_EVENT_NAMES.sshDiscoveryChanged) {
      this.#localSshDiscovery = decodeShieldSshDiscoveryChangedPayload(payload).enabled;
      return;
    }
    this.#applyMember(eventName, payload);
  }

  /**
   * A server is an Octant computer from the install whose join succeeded; an
   * update whose confirmation succeeded moves its version on, and a removal
   * whose delete succeeded ends it. Anything else leaves it as it was.
   */
  #applyMember(eventName: string, payload: unknown): void {
    if (eventName === SHIELD_SERVERS_EVENT_NAMES.memberInstallRequested) {
      const requested = decodeMemberInstallRequestedPayload(payload);
      this.#installRequests.set(String(requested.installId), requested);
      return;
    }
    if (eventName === SHIELD_SERVERS_EVENT_NAMES.memberInstallStepRecorded) {
      const step = decodeMemberInstallStepRecordedPayload(payload);
      const requested = this.#installRequests.get(String(step.installId));
      if (!requested || requested.serverId !== step.serverId || step.outcome !== "succeeded")
        return;
      if (
        requested.joins === "direct"
          ? step.step !== "identify" || !step.direct || step.memberId !== undefined
          : step.step !== "join" || step.direct !== undefined
      )
        return;
      this.#installRequests.delete(String(step.installId));
      this.#members.set(String(requested.serverId), {
        serverId: requested.serverId,
        target: requested.target,
        artifactVersion: requested.artifactVersion,
        listenAddress: requested.listenAddress,
        listenPort: requested.listenPort,
        ...(step.memberId === undefined ? {} : { memberId: step.memberId }),
        ...(step.direct ? { direct: step.direct } : {}),
      });
      return;
    }
    if (eventName === SHIELD_SERVERS_EVENT_NAMES.memberUpdateRequested) {
      const requested = decodeMemberUpdateRequestedPayload(payload);
      this.#updateRequests.set(String(requested.updateId), requested);
      return;
    }
    if (eventName === SHIELD_SERVERS_EVENT_NAMES.memberUpdateRequestedV1) {
      const requested = decodeMemberUpdateRequestedPayloadV1(payload);
      this.#updateRequests.set(String(requested.updateId), {
        ...requested,
        drain: { kind: "stop-now" },
      });
      return;
    }
    if (eventName === SHIELD_SERVERS_EVENT_NAMES.memberUpdateStepRecorded) {
      const step = decodeMemberUpdateStepRecordedPayload(payload);
      const requested = this.#updateRequests.get(String(step.updateId));
      const member = this.#members.get(String(step.serverId));
      if (requested === undefined || step.step !== "confirm" || step.outcome !== "succeeded")
        return;
      this.#updateRequests.delete(String(step.updateId));
      if (member !== undefined) {
        this.#members.set(String(step.serverId), {
          ...member,
          artifactVersion: requested.toVersion,
        });
      }
      return;
    }
    if (eventName === SHIELD_SERVERS_EVENT_NAMES.memberRemovalStepRecorded) {
      const step = decodeMemberRemovalStepRecordedPayload(payload);
      if (step.step === "delete" && step.outcome === "succeeded") {
        this.#members.delete(String(step.serverId));
      }
    }
  }

  #appendRegistry(eventName: string, payload: unknown, actor: EventActorValue): boolean {
    return this.#append(
      SHIELD_SERVERS_AGGREGATE,
      SHIELD_SERVERS_AGGREGATE_ID,
      eventName,
      payload,
      actor,
    );
  }

  #append(
    aggregateType: string,
    aggregateId: string,
    eventName: string,
    payload: unknown,
    actor: EventActorValue,
  ): boolean {
    const key = `${aggregateType}/${aggregateId}`;
    const version = this.#versions.get(key) ?? 0;
    try {
      this.#options.journal.append({
        aggregate: { aggregateType, aggregateId: decodeAggregateId(aggregateId) },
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
    this.#versions.set(key, version + 1);
    return true;
  }
}

function refused(reason: ShieldServersRefusalReason): ShieldServersChange & { kind: "refused" } {
  return { kind: "refused", reason };
}

/**
 * A server as a list keeps it, checked against the others in that list: an
 * alias unique without regard to case, no runbook among keys, and each
 * deploy command on one trimmed line.
 */
function canonicalServer(
  server: ShieldServer,
  others: ReadonlyArray<ShieldServer>,
):
  | { readonly kind: "ok"; readonly server: ShieldServer }
  | { readonly kind: "refused"; readonly reason: ShieldServersRefusalReason } {
  const duplicate = others.some(
    (other) =>
      String(other.serverId) !== String(server.serverId) &&
      other.alias.toLowerCase() === server.alias.toLowerCase(),
  );
  if (duplicate) return refused("duplicate-alias");
  if (server.runbookPath !== undefined && CREDENTIAL_FOLDER.test(server.runbookPath)) {
    return refused("invalid-runbook-path");
  }
  const deployCommands = server.deployCommands
    .map((command) => command.trim())
    .filter((command) => command.length > 0);
  if (deployCommands.some((command) => command.includes("\u0000") || /[\r\n]/.test(command))) {
    return refused("invalid-deploy-command");
  }
  return { kind: "ok", server: { ...server, deployCommands } };
}

/**
 * Reads the start of a runbook the person pointed to: a regular file, at most
 * `maxBytes`, as UTF-8. Anything else (a folder, a device, a missing file)
 * reads as nothing.
 */
export function readRunbookFile(path: string, maxBytes: number): string | undefined {
  let descriptor: number | undefined;
  try {
    // Non-blocking, so a named pipe at the path cannot stall a turn's start.
    descriptor = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
    if (!fstatSync(descriptor).isFile()) return undefined;
    const buffer = Buffer.alloc(maxBytes);
    const read = readSync(descriptor, buffer, 0, maxBytes, 0);
    return buffer.subarray(0, read).toString("utf8");
  } catch {
    return undefined;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

/**
 * The person's SSH agent socket, when the host process was given one and it
 * is a socket: what an SSH session signs in through. Read each time, so an
 * agent started after the host is picked up.
 */
export function personSshAgentSocket(
  value: string | undefined,
  isSocket: (path: string) => boolean = (path) => {
    try {
      return statSync(path).isSocket();
    } catch {
      return false;
    }
  },
): string | undefined {
  if (value === undefined || !isAbsolute(value) || value.includes("\0")) return undefined;
  return isSocket(value) ? value : undefined;
}
