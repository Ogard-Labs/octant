import type { FolderBoundRoute } from "@octant/contracts/thread-route";
import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { ProjectGithubLoginUnavailable } from "../github/projectGithubLaunch";
import { win32 } from "node:path";
import type { ChildWorktreeSourceService } from "./childWorktreeSourceService";
import { prepareProjectTerminalProtections } from "./projectTerminalProtections";
import type { ProjectTerminalProtection } from "./projectTerminalProtections";
import type { ProviderRuntimeNetworkPort } from "../network/providerRuntimeNetwork";
import {
  ActorId,
  AggregateId,
  AggregateVersion,
  CorrelationId,
  EventActor,
  EventId,
  EventName,
  PROJECT_TERMINAL_EVENT_NAMES,
  UtcTimestamp,
  decodeProjectTerminalEnded,
  decodeProjectTerminalResult,
  decodeProjectTerminalStarted,
  type BindingRevisionId,
  type BoundProject,
  type CodeTerminalId,
  type ProjectAction,
  type ThreadId,
  type CodeCheckoutId,
  type ProviderExecutionPolicy,
  type ProjectActionSuggestion,
  type ProjectRepositorySuggestion,
  type EventActor as EventActorValue,
  type Project,
  type ProjectId,
  type ProjectShellOpenedFrom,
  type ProjectTerminalCommand,
  type ProjectTerminalEndReason,
  type ProjectTerminalPosture,
  type ProjectTerminalRefusalReason,
  type ProjectTerminalResult,
  type WindowId,
} from "@octant/contracts";
import { providerHoldsLevelWithoutSandbox } from "@octant/domain/guardrail-policy";
import { turnHoldsSandboxPolicy } from "../process/sandboxRuntimePolicy";
import type { ProviderTerminalLaunch } from "../providers/providerTerminal";
import { Schema } from "effect";
import { statSync, realpathSync } from "node:fs";
import { projectExtraFolderRoots } from "@octant/domain";
import { WINDOWS_SANDBOX_OPERATION_REFUSAL } from "@octant/domain/guardrail-policy";
import type { Journal } from "../persistence/journal";
import { LINUX_BUBBLEWRAP_MISSING_NOTICE } from "../process/linuxConfinement";
import { ProcessConfinementError } from "../process/seatbeltProfile";
import {
  ServerTerminalRefusalError,
  type ServerTerminalLogin,
  type ServerTerminalRefusal,
} from "../serverProjects/serverTerminal";
import {
  MAX_RETAINED_ENDED_TERMINALS,
  type TerminalService,
  type TerminalSnapshot,
} from "./terminalService";
import { isTerminalReport } from "./terminalReports";
import { RUNNING_PROGRAM_SETTLE_MS } from "./runningProgramWatch";
import { defaultTerminalShell } from "./terminalShell";
import type { WorktreePreparationService } from "./worktreePreparationService";

const decodeActor = Schema.decodeUnknownSync(EventActor);
/**
 * How often the host asks whether each device that opened a shell still acts
 * as the person. A revoke that commits to the journal settles at once; this
 * catches the ways a device stops being the person without a commit here
 * (its registration expiring, an owner list the hub changed).
 */
const DEVICE_STANDING_CHECK_MS = 15_000;
/**
 * How long a terminal that no other window or device can pick up runs with no
 * command from the device that opened it. A paired client reads a shown
 * terminal's output every few seconds, so a minute of nothing is gone.
 */
const DEVICE_QUIET_MS = 60_000;
const decodeActorId = Schema.decodeUnknownSync(ActorId);
const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeEventName = Schema.decodeUnknownSync(EventName);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

export const PROJECT_TERMINAL_AGGREGATE = "project-terminal";

/**
 * Who is asking, as the route judged them: `local-window` is a window on this
 * computer or a device that acts as the host's person, and only they may
 * drive a Project terminal.
 */
export type ProjectTerminalCaller = "local-window" | "remote-device";

interface ActionCheckout {
  readonly workingRoot?: string;
  readonly preparationAccess?: { readonly commands: boolean; readonly network: boolean };
  readonly receiptId?: string;
  readonly preparationThread?: { readonly threadId: string; readonly checkoutId: string };
  readonly root: string;
  readonly executionPolicy: ProviderExecutionPolicy;
  /** A Work task at Full access that kept Octant's sandbox. */
  readonly fullAccessSandbox?: boolean | undefined;
  readonly branch?: string;
  readonly head?: string;
  readonly current: () => boolean;
  readonly active?: () => boolean;
}
type ActionReceipt = NonNullable<
  Extract<ProjectTerminalResult, { kind: "project-terminal" }>["terminal"]["action"]
>;
export interface ServerProjectActionPlacement {
  readonly kind: "placed-on-server";
  readonly projectVersion: AggregateVersion;
  readonly bindingRevisionId: BindingRevisionId;
  readonly action: ProjectAction;
  readonly receipt: ActionReceipt;
  readonly login: ServerTerminalLogin;
  readonly current: () => boolean;
}
export type ProjectActionPlacementRequest = Extract<
  ProjectTerminalCommand,
  { kind: "preview-action" | "start-action" }
>;

/** A person-paired device's session identity, bound to its terminals and saved-action placements. */
export interface ProjectTerminalDeviceBinding {
  readonly deviceId: string;
  readonly sessionId: string;
  readonly credentialGeneration: number;
}

export interface ProjectTerminalServiceOptions {
  readonly network?: ProviderRuntimeNetworkPort;
  /**
   * Whether Strict is on for the terminal: the task's, for a terminal opened
   * for a Work task, else the Project's. Outside Strict the person's own
   * terminal runs unconfined, as their shell does outside Octant; under
   * Strict Octant's sandbox holds it. Absent reads as Strict.
   */
  readonly strict?: (input: {
    readonly projectId: ProjectId;
    readonly folderThreadId?: string | undefined;
  }) => boolean;
  readonly placeServerAction?: (
    windowId: WindowId,
    command: ProjectActionPlacementRequest,
    deviceBinding?: ProjectTerminalDeviceBinding,
  ) => Promise<
    | ServerProjectActionPlacement
    | Extract<ProjectTerminalResult, { kind: "project-terminal-refused" }>
  >;
  readonly suggestServerActions?: (
    projectId: ProjectId,
  ) => Promise<ReadonlyArray<ProjectActionSuggestion> | undefined>;
  readonly worktreePreparation?: WorktreePreparationService;
  readonly childWorktreeSources?: ChildWorktreeSourceService;
  readonly resolveActionFolderThread?: (
    windowId: WindowId,
    projectId: ProjectId,
    threadId: import("@octant/contracts").ThreadId,
  ) => Promise<ActionCheckout | undefined>;
  readonly resolveActionCheckout?: (
    windowId: WindowId,
    projectId: ProjectId,
    thread: {
      readonly threadId: ThreadId;
      readonly checkoutId: CodeCheckoutId;
      readonly head?: string | undefined;
    },
    childRequestId?: string,
  ) => Promise<ActionCheckout | undefined>;

  readonly terminals: Pick<
    TerminalService,
    "launch" | "observe" | "readSince" | "write" | "resize" | "terminate"
  > &
    Partial<Pick<TerminalService, "runningProgram" | "settledRunningProgram">>;
  readonly readProject: (projectId: ProjectId) => Project | undefined;
  /**
   * The window's own Project binding for that Project's mode; see
   * `windowCanAccessCheckoutProject`.
   */
  readonly canAccessProject: (windowId: WindowId, projectId: ProjectId) => boolean;
  /**
   * The Project's bound root as the host verifies it now, or undefined when the
   * folder is gone, moved, or no longer the one the binding names.
   */
  readonly resolveRoot: (project: BoundProject) => Promise<string | undefined>;
  /** What the Project's own files at this root suggest saving as actions. */
  readonly suggestActions: (root: string) => Promise<ReadonlyArray<ProjectActionSuggestion>>;
  /** What the repository's own `.octant/project.json` suggests at this root; read only for a local Project. */
  readonly suggestRepository?: (root: string) => Promise<ProjectRepositorySuggestion | undefined>;
  /** Terminals the journal still records as running, for restart. */
  readonly readRunning: () => ReadonlyArray<{
    readonly projectId: ProjectId;
    readonly terminalId: CodeTerminalId;
  }>;
  readonly journal: Pick<Journal, "append">;
  readonly actor: EventActorValue;
  readonly uuid: () => string;
  readonly clock: () => string;
  /** The shell a local Project terminal opens, read as each one starts. */
  readonly shell?: () => string;
  /** Host platform override for tests; defaults to `process.platform`. */
  readonly platform?: NodeJS.Platform;
  /**
   * The program a Work task's provider terminal opens, resolved from the
   * task's provider as its own launch would be. Absent on a host that opens
   * none: a start that asks for one is then refused and starts nothing.
   */
  readonly providerTerminal?: (input: {
    readonly folderThreadId: ThreadId;
    readonly shell: string;
    readonly strict: boolean;
    /** The program starts under, or a turn of the task holds, a chosen sandbox policy. */
    readonly sandboxPolicySelected: boolean;
  }) => ProviderTerminalLaunch;
  /**
   * A folder or checkout Project on a registered server, which the local catalog never
   * holds. Absent for every local Project.
   */
  readonly serverProject?: (projectId: ProjectId) => ServerProjectTerminalTarget | undefined;
  /**
   * Whether a scope is a device the host's own person paired, read at each
   * question so a revoke applies at once. Absent, no device owns a terminal.
   */
  readonly personPairedDevice?: (scopeId: WindowId) => boolean;
  /**
   * Checks that a device's session and credential generation are still current
   * (not revoked, signed out, or re-paired).
   */
  readonly isPersonPairedDeviceCurrent?: (
    deviceId: string,
    credentialGeneration: number,
    sessionId?: string,
  ) => boolean;
  /**
   * The name the host holds for a paired device, shown beside a shell that
   * device opened. Absent or unknown, the shell reads as a paired device's.
   */
  readonly deviceName?: (deviceId: string) => string | undefined;
}

/** Commands a person-paired device may issue on a Project terminal or saved action. */
const DEVICE_TERMINAL_COMMANDS: ReadonlySet<ProjectTerminalCommand["kind"]> = new Set([
  "start",
  "attach",
  "read-output",
  "write",
  "resize",
  "stop",
  "suggest-actions",
  "preview-action",
  "start-action",
  "list-running",
]);

/** Where a server Project's terminal logs in. Canonical: docs/design/server-projects.md § Threads. */
export interface ServerProjectTerminalTarget {
  readonly mode: FolderBoundRoute;
  /** The folder Project's Developer tools switch. */
  readonly developerTools?: boolean;
  /**
   * Strict for the folder Project now; absent counts as on. A person's Work
   * shell needs Developer tools only under Strict: outside it the shell is
   * theirs, as a terminal app's is (maintainer decision, 2026-12-08).
   */
  readonly strict?: boolean;
  /** The captured Work binding and registered server still identify the same login. */
  readonly current?: () => boolean;
  /** Derived from the Project, server, and folder, so a rebound Project ends its shells. */
  readonly bindingRevisionId: BindingRevisionId;
  /** The login now, or undefined once its server left the registry. */
  /** Or the host's refusal for the server now, such as a suspended machine. */
  readonly login: () => ServerTerminalLogin | ServerTerminalRefusal | undefined;
}

interface Owner {
  readonly terminalId: CodeTerminalId;
  readonly windowId: WindowId;
  readonly projectId: ProjectId;
  readonly bindingRevisionId: BindingRevisionId;
  readonly posture: ProjectTerminalPosture;
  stopObserving: (() => void) | undefined;
  /** Set once the end is journaled, so an exit racing a stop is recorded once. */
  ended: boolean;
  readonly action?: ActionReceipt;
  readonly authorized?: () => boolean;
  readonly serverWorkShell?: true;
  /** Set for a terminal that runs its Work task's provider program. */
  readonly program?: "provider";
  /** That program's name as the host resolved it at the start, e.g. "Gemini CLI". */
  readonly programName?: string;
  uncertainty?: "server-transport-lost" | "server-stop-unconfirmed";
  /** Who the journal names for this shell's start and end: the device that opened it, if one did. */
  readonly actor?: EventActorValue;
  /** Set for a shell a paired device opened: the session it was opened from, and when it last sent a command. */
  readonly device?: { readonly binding?: ProjectTerminalDeviceBinding; lastSeenMs: number };
  /**
   * A plain shell the person opened in a local Project: any of their windows
   * and devices that can open the Project may pick it up. A saved action's
   * run, a provider program's terminal and a login on a server stay with the
   * window or device that opened them.
   */
  readonly shared: boolean;
  /**
   * The folder a local shell started in, which a path it prints is relative
   * to. Absent for a login on a server, whose folders are the server's.
   */
  readonly startedIn?: string;
  /** The Work task a terminal was opened for, whose Strict value holds for it. */
  readonly folderThreadId?: string;
  /** Whoever typed into the shell last; the shell is their size. */
  typist: string;
  /** The size each window or device showing the shell last asked for. */
  readonly sizes: Map<string, { readonly columns: number; readonly rows: number }>;
}

type Authority =
  | {
      readonly kind: "allowed";
      readonly project: BoundProject;
      readonly bindingRevisionId: BindingRevisionId;
    }
  | {
      readonly kind: "allowed-on-server";
      readonly server: ServerProjectTerminalTarget;
      readonly bindingRevisionId: BindingRevisionId;
    }
  | {
      readonly kind: "refused";
      readonly reason: ProjectTerminalRefusalReason;
      readonly message: string;
    };

/**
 * Terminals a person opens for a folder or checkout Project without a thread.
 *
 * The shell is the same confined terminal a checkout thread gets, started at the
 * Project's bound root. What differs is who may reach it: nothing but the
 * person, at a local window that holds the Project or a device that acts as
 * them. A plain shell they opened from one of those can be picked up from
 * another. No provider, tool, or thread is handed a way to name one, which is
 * why it needs no approval prompt — the person opening their own shell is the
 * approval, exactly as it is for a user-started terminal in an
 * approval-gated checkout thread.
 */
export class ProjectTerminalService {
  readonly #options: ProjectTerminalServiceOptions;
  readonly #actor: EventActorValue;
  readonly #owners = new Map<string, Owner>();
  /** Ended owners retained briefly for final attach/read-output, bounded like TerminalService. */
  readonly #endedOwners = new Set<string>();
  /**
   * Shells the last run of this host left running, by terminal id, so a card
   * still naming one learns that a restart ended it rather than reading a bare
   * "not running". It names only the Project: nothing the old shell held
   * survives to be offered back.
   */
  readonly #endedByRestart = new Map<string, ProjectId>();
  /** Starts that have begun and not yet ended, by Project: counted before any folder is resolved. */
  readonly #launching = new Map<string, number>();
  readonly #startingServerWork = new Map<
    string,
    {
      readonly windowId: WindowId;
      readonly projectId: ProjectId;
      readonly deviceBinding?: ProjectTerminalDeviceBinding;
      readonly current: () => boolean;
      cancelled: boolean;
    }
  >();
  #deviceStandingTimer: ReturnType<typeof setInterval> | undefined;

  constructor(options: ProjectTerminalServiceOptions) {
    this.#options = options;
    const actor = decodeActor(options.actor);
    decodeActorId(actor.actorId);
    this.#actor = actor;
    if (options.personPairedDevice !== undefined) {
      this.#deviceStandingTimer = setInterval(
        () => void this.#endRevokedDeviceTerminals().catch(() => undefined),
        DEVICE_STANDING_CHECK_MS,
      );
      this.#deviceStandingTimer.unref?.();
    }
  }

  close(): void {
    if (this.#deviceStandingTimer !== undefined) {
      clearInterval(this.#deviceStandingTimer);
      this.#deviceStandingTimer = undefined;
    }
  }

  /**
   * Ends each shell whose opening device stopped acting as the person
   * (revoked, signed out, expired), whoever else is showing it. A device that
   * only went quiet keeps its shell: a command started from a phone runs on
   * after the phone locks, and the person picks it up again or stops it from
   * any of their windows and devices (maintainer decision, 2026-11-30).
   *
   * A terminal nobody else can pick up (a saved action's run, a provider
   * program, a login on a server) still ends once its device goes quiet. Only
   * the session that opened it reaches it, and a phone's session does not
   * outlast a long lock, so without this it would run on with nobody able to
   * read it or stop it.
   */
  async #endRevokedDeviceTerminals(): Promise<void> {
    const now = Date.now();
    for (const owner of this.#owners.values()) {
      if (owner.device === undefined || owner.ended) continue;
      if (!this.#deviceOwnerCurrent(owner.windowId, owner.device.binding))
        await this.#end(owner.terminalId, owner, "authority-revoked").catch(() => undefined);
      else if (!owner.shared && now - owner.device.lastSeenMs > DEVICE_QUIET_MS)
        await this.#end(owner.terminalId, owner, "transport-lost").catch(() => undefined);
    }
  }

  #deviceOwnerCurrent(
    scopeId: WindowId,
    binding: ProjectTerminalDeviceBinding | undefined,
  ): boolean {
    if (this.#options.personPairedDevice?.(scopeId) !== true) return false;
    if (binding !== undefined && this.#options.isPersonPairedDeviceCurrent !== undefined) {
      return this.#options.isPersonPairedDeviceCurrent(
        binding.deviceId,
        binding.credentialGeneration,
        binding.sessionId,
      );
    }
    return true;
  }

  /**
   * Whether a device asking for a shell it did not open is one current
   * session of a device that acts as the person. Where the host can check a
   * session, a request that names none proves nothing and is refused.
   */
  #devicePicksUp(scopeId: WindowId, binding: ProjectTerminalDeviceBinding | undefined): boolean {
    if (binding === undefined && this.#options.isPersonPairedDeviceCurrent !== undefined)
      return false;
    return this.#deviceOwnerCurrent(scopeId, binding);
  }

  /**
   * End every terminal the journal still records as running. A host restart
   * does not carry a shell over, so the record says what happened to it rather
   * than leaving it running on paper. Call before serving commands.
   */
  reconcile(): void {
    for (const running of this.#options.readRunning()) {
      if (this.#owners.has(String(running.terminalId))) continue;
      try {
        this.#journalEnded(running.projectId, running.terminalId, "host-restarted", undefined);
        this.#endedByRestart.set(String(running.terminalId), running.projectId);
      } catch {
        // Another start of this host already recorded the end. Replay settles
        // on the same record either way.
      }
    }
  }

  async execute(
    windowId: WindowId,
    caller: ProjectTerminalCaller,
    command: ProjectTerminalCommand,
    /** Who the route resolved the caller as; a paired device's shell is journaled as that device. */
    actor?: EventActorValue,
    deviceBinding?: ProjectTerminalDeviceBinding,
  ): Promise<ProjectTerminalResult> {
    // A remote Code terminal is gated as an agent and waits on an approval the
    // thread holds. A Project terminal has no thread to hold one, so a device
    // session that is not the host's person is refused here rather than given
    // a shell with nothing gating it.
    if (caller !== "local-window") {
      return refused(
        "unauthorized",
        "Project terminals open only from this computer's own window or a device its person paired.",
      );
    }
    // A device the host's own person paired opens its own shell and runs saved
    // actions in any local or server Project it reaches, as that person; local
    // worktree setup recipes stay at a window.
    const device = this.#options.personPairedDevice?.(windowId) === true;
    if (device && !DEVICE_TERMINAL_COMMANDS.has(command.kind)) {
      return refused("unauthorized", "Open this at a window on this computer.");
    }
    const deviceContext = device
      ? {
          actor: actor ?? this.#actor,
          ...(deviceBinding === undefined ? {} : { binding: deviceBinding }),
        }
      : undefined;
    if (command.kind === "start")
      return this.#start(windowId, command, undefined, undefined, deviceContext);
    if (command.kind === "preview-action")
      return this.#previewAction(windowId, command, deviceBinding);
    if (command.kind === "start-action") return this.#startAction(windowId, command, deviceContext);
    if (command.kind === "child-worktree-source") return this.#childSource(windowId, command);
    if (command.kind === "worktree-preparation") return this.#preparation(windowId, command);
    if (command.kind === "suggest-actions")
      return this.#suggest(windowId, command.projectId, device);
    if (command.kind === "list-running")
      return this.#listRunning(windowId, command.projectId, device, deviceBinding);

    const owner = this.#owners.get(String(command.terminalId));
    if (owner === undefined) {
      const starting = this.#startingServerWork.get(String(command.terminalId));
      if (starting !== undefined && command.kind === "stop") {
        if (
          String(starting.windowId) !== String(windowId) ||
          String(starting.projectId) !== String(command.projectId) ||
          !deviceBindingMatches(starting.deviceBinding, deviceBinding)
        )
          return refused("unauthorized", "This terminal belongs to another window or Project.");
        starting.cancelled = true;
        return {
          kind: "project-terminal",
          terminal: {
            projectId: command.projectId,
            terminalId: command.terminalId,
            state: "interrupted",
            posture: "full-access",
            uncertainty: "server-stop-unconfirmed",
          },
        };
      }
      const endedByRestart = this.#endedByRestart.get(String(command.terminalId));
      if (
        endedByRestart !== undefined &&
        String(endedByRestart) === String(command.projectId) &&
        this.#authority(windowId, command.projectId).kind !== "refused"
      ) {
        // Said only to a window that may still use this Project's terminals;
        // starting another is the ordinary start, checked as any start is.
        return refused("host-restarted", "This terminal ended when Octant restarted.");
      }
      return refused("unavailable", "This terminal is not running on this host.");
    }
    const opener =
      String(owner.windowId) === String(windowId) &&
      deviceBindingMatches(owner.device?.binding, deviceBinding);
    if (
      String(owner.projectId) !== String(command.projectId) ||
      (!opener && (!owner.shared || (device && !this.#devicePicksUp(windowId, deviceBinding))))
    ) {
      return refused("unauthorized", "This terminal belongs to another window or Project.");
    }
    if (opener && owner.device !== undefined) owner.device.lastSeenMs = Date.now();
    if (!opener) {
      // Whoever picks a shell up must be able to open its Project themselves,
      // and learns nothing of the shell until then.
      const reach = this.#authority(windowId, command.projectId);
      if (reach.kind === "refused") return refused(reach.reason, reach.message);
    }
    if (owner.authorized?.() === false) {
      await this.#end(command.terminalId, owner, "authority-revoked");
      return refused("authority-revoked", "This terminal's authority changed.");
    }
    const authority = this.#authority(windowId, command.projectId);
    if (authority.kind === "refused") {
      if (authority.reason === "authority-revoked") {
        await this.#end(command.terminalId, owner, "authority-revoked");
      }
      return refused(authority.reason, authority.message);
    }
    if (String(authority.bindingRevisionId) !== String(owner.bindingRevisionId)) {
      await this.#end(command.terminalId, owner, "authority-revoked");
      return refused("authority-revoked", "This Project's folder changed, so its terminal ended.");
    }

    const viewer = viewerKey(windowId, deviceBinding);
    try {
      switch (command.kind) {
        case "attach":
          // An attach names what runs now, read once if no window read the
          // shell lately, as a close it may lead to asks from that name.
          await this.#options.terminals.settledRunningProgram?.(
            String(command.terminalId),
            RUNNING_PROGRAM_SETTLE_MS,
          );
          return this.#view(command.terminalId, owner, 0, command.replayLines);
        case "read-output":
          return this.#view(
            command.terminalId,
            owner,
            command.afterCharacters,
            command.replayLines,
          );
        case "write":
          if (
            owner.action !== undefined &&
            authority.kind === "allowed-on-server" &&
            authority.server.mode === THREAD_ROUTE.folder
          )
            return refused(
              "unavailable",
              "Actions on this server do not accept interactive terminal input.",
            );
          // Every view of a shell answers a program's questions to the
          // terminal by itself. The shell gets the answer of whoever typed
          // last, and an answer is not typing.
          if (owner.typist !== viewer && isTerminalReport(command.data))
            return this.#view(command.terminalId, owner);
          this.#options.terminals.write(String(command.terminalId), command.data);
          // The shell follows whoever typed last, at the size they last
          // asked for (maintainer decision, 2026-11-30).
          if (owner.typist !== viewer) {
            owner.typist = viewer;
            const size = owner.sizes.get(viewer);
            if (size !== undefined)
              this.#options.terminals.resize(String(command.terminalId), size.columns, size.rows);
          }
          return this.#view(command.terminalId, owner);
        case "resize":
          owner.sizes.set(viewer, { columns: command.columns, rows: command.rows });
          // A window or device that is only watching does not resize the shell.
          if (owner.typist === viewer)
            this.#options.terminals.resize(
              String(command.terminalId),
              command.columns,
              command.rows,
            );
          return this.#view(command.terminalId, owner);
        case "stop":
          // The journal names whoever stopped it, which need not be who opened it.
          await this.#end(
            command.terminalId,
            owner,
            "stopped",
            opener ? owner.actor : (deviceContext?.actor ?? this.#actor),
          );
          return this.#view(command.terminalId, owner);
        case "run-action":
          return refused(
            "unavailable",
            "Review the action and start a dedicated run. Saved commands are never typed into an existing shell.",
          );
      }
    } catch {
      if (owner.ended) this.#forgetOwner(command.terminalId);
      return refused("unavailable", "This terminal is no longer running.");
    }
  }

  async #childSource(
    windowId: WindowId,
    command: Extract<ProjectTerminalCommand, { kind: "child-worktree-source" }>,
  ): Promise<ProjectTerminalResult> {
    const authority = this.#authority(windowId, command.projectId);
    if (authority.kind !== "allowed" || authority.project.type !== THREAD_ROUTE.checkout)
      return refused(
        "unauthorized",
        "What agents start from can be reviewed only in this Project's local window.",
      );
    const checkout = await this.#options
      .resolveActionCheckout?.(windowId, command.projectId, command.thread)
      .catch(() => undefined);
    const service = this.#options.childWorktreeSources;
    if (service === undefined || checkout?.head === undefined || !checkout.current())
      return refused("unavailable", "This checkout cannot capture an authorized committed base.");
    try {
      const result = await service.command(
        {
          threadId: String(command.thread.threadId),
          checkoutId: String(command.thread.checkoutId),
          bindingRevisionId: String(authority.bindingRevisionId),
          root: checkout.root,
          head: checkout.head,
          executionPolicy: checkout.executionPolicy,
          current: checkout.current,
        },
        command.action,
        command.snapshotId,
      );
      return result.status === "refused"
        ? refused("unavailable", result.message)
        : decodeProjectTerminalResult({ kind: "child-worktree-source", review: result.review });
    } catch {
      return refused(
        "unavailable",
        "What agents start from could not be saved. Inspect the checkout and review the source again.",
      );
    }
  }

  async #preparation(
    windowId: WindowId,
    command: Extract<ProjectTerminalCommand, { kind: "worktree-preparation" }>,
  ): Promise<ProjectTerminalResult> {
    const authority = this.#authority(windowId, command.projectId);
    if (authority.kind !== "allowed")
      return refused("unauthorized", "Worktree setup requires this Project's local window.");
    const service = this.#options.worktreePreparation;
    const checkout = await this.#options
      .resolveActionCheckout?.(windowId, command.projectId, command.thread, command.childRequestId)
      .catch(() => undefined);
    if (service === undefined || checkout?.receiptId === undefined || !checkout.current())
      return refused("unavailable", "This checkout has no available managed preparation.");
    const context = await service.context({
      commandAccess: checkout.preparationAccess?.commands ?? true,
      networkAllowed: checkout.preparationAccess?.network ?? true,
      receiptId: checkout.receiptId,
      root: checkout.root,
      executionPolicy: checkout.executionPolicy,
      current: checkout.active ?? checkout.current,
      threadId: checkout.preparationThread?.threadId ?? String(command.thread.threadId),
      checkoutId: checkout.preparationThread?.checkoutId ?? String(command.thread.checkoutId),
      projectId: String(command.projectId),
    });
    if (context === undefined)
      return refused("authority-revoked", "Worktree preparation ownership changed.");
    try {
      const result = await service.command(context, command.action, command.attemptId);
      return result.status === "refused"
        ? refused("unavailable", result.message)
        : decodeProjectTerminalResult({ kind: "worktree-preparation", ...result.view });
    } catch {
      return refused(
        "unavailable",
        "Setup cannot perform that action. Cancel a running preparation first; retry needs the reviewed recipe, write access, and confirmed process cleanup.",
      );
    }
  }

  /**
   * Whether this window reaches this Project terminal right now: one it
   * opened, or a shell of a Project it holds that the person may pick up.
   * The Zen card asks before it is written, so a card can only name a shell
   * its window may show.
   */
  reaches(windowId: WindowId, projectId: ProjectId, terminalId: CodeTerminalId): boolean {
    const owner = this.#owners.get(String(terminalId));
    return (
      owner !== undefined &&
      (owner.shared || String(owner.windowId) === String(windowId)) &&
      String(owner.projectId) === String(projectId) &&
      owner.authorized?.() !== false &&
      this.#authority(windowId, projectId).kind !== "refused"
    );
  }

  /**
   * The folder a shell this window can reach started in, so a relative path
   * it printed is read from there. Undefined for a shell the window cannot
   * reach, or a login on a server.
   */
  startedIn(
    windowId: WindowId,
    projectId: ProjectId,
    terminalId: CodeTerminalId,
  ): string | undefined {
    if (!this.reaches(windowId, projectId, terminalId)) return undefined;
    return this.#owners.get(String(terminalId))?.startedIn;
  }

  /**
   * Whether Strict holds for a shell this window can reach, read now: its Work
   * task's value for a terminal opened for one, else the Project's, which is
   * also the answer for a terminal the window does not reach. Strict when
   * nothing says otherwise.
   */
  strictFor(windowId: WindowId, projectId: ProjectId, terminalId: CodeTerminalId): boolean {
    const owner = this.reaches(windowId, projectId, terminalId)
      ? this.#owners.get(String(terminalId))
      : undefined;
    if (owner === undefined) return this.#options.strict?.({ projectId }) ?? true;
    return (
      this.#options.strict?.({
        projectId,
        ...(owner.folderThreadId === undefined ? {} : { folderThreadId: owner.folderThreadId }),
      }) ?? true
    );
  }

  runningCount(projectId: ProjectId): number {
    let count = 0;
    for (const owner of this.#owners.values()) {
      if (!owner.ended && owner.projectId === projectId) count++;
    }
    return count;
  }

  /**
   * Whether any shell of the Project is running or still starting. A terminal
   * records its Project and not a folder, so the host cannot say which of the
   * Project's worktrees it is in; a cleanup of any of them waits for it.
   */
  hasRunning(projectId: ProjectId): boolean {
    return (
      this.#launching.has(String(projectId)) ||
      this.runningCount(projectId) > 0 ||
      [...this.#startingServerWork.values()].some(
        (starting) => !starting.cancelled && String(starting.projectId) === String(projectId),
      )
    );
  }

  /**
   * What a running Project terminal runs, as its start recorded it: its Work
   * task's provider program, or undefined for a shell or a terminal this host
   * does not hold. A Zen card records it, so its restart asks for the same.
   */
  program(terminalId: CodeTerminalId): "provider" | undefined {
    return this.#owners.get(String(terminalId))?.program;
  }

  /**
   * The name of the provider program a running Project terminal runs, as its
   * start resolved it, so its Zen card names the program it really started
   * rather than whatever the window's Work task now uses.
   */
  programName(terminalId: CodeTerminalId): string | undefined {
    return this.#owners.get(String(terminalId))?.programName;
  }

  /**
   * End every running terminal of a Project that is no longer what its shells
   * were opened against: archived, or relinked to another root. Called when
   * the journal commits a Project lifecycle or binding change, so a shell does
   * not keep running in a folder the Project no longer names.
   */
  async settleAuthorities(): Promise<void> {
    for (const starting of this.#startingServerWork.values())
      if (!starting.current()) starting.cancelled = true;
    await Promise.allSettled(
      [...this.#owners.values()]
        .filter((owner) => !owner.ended && owner.authorized?.() === false)
        .map((owner) => this.#end(owner.terminalId, owner, "authority-revoked")),
    );
  }

  async settleProject(projectId: ProjectId): Promise<void> {
    const project = this.#options.readProject(projectId);
    const current =
      (project?.type === THREAD_ROUTE.checkout || project?.type === THREAD_ROUTE.folder) &&
      project.lifecycle === "active"
        ? project.bindingHistory.at(-1)?.revisionId
        : this.#options.serverProject?.(projectId)?.bindingRevisionId;
    const ending: Array<Promise<void>> = [];
    for (const owner of this.#owners.values()) {
      if (owner.ended || String(owner.projectId) !== String(projectId)) continue;
      if (current !== undefined && String(current) === String(owner.bindingRevisionId)) continue;
      ending.push(this.#end(owner.terminalId, owner, "authority-revoked"));
    }
    await Promise.allSettled(ending);
  }

  /**
   * End every running terminal of a Project that is gone, without reading
   * the catalog: a server Project's removal is committed to the journal
   * before its catalog forgets it, so a settle at that moment would still
   * find the Project and keep its shells.
   */
  async revokeProject(projectId: ProjectId): Promise<void> {
    const ending: Array<Promise<void>> = [];
    for (const owner of this.#owners.values()) {
      if (owner.ended || String(owner.projectId) !== String(projectId)) continue;
      ending.push(this.#end(owner.terminalId, owner, "authority-revoked"));
    }
    await Promise.allSettled(ending);
  }

  /**
   * The Project's running shells the asker may pick up, each with where it
   * was opened. Only a window or device that can open the Project is told of
   * any, and a shell whose opening device is no longer the person ends here
   * rather than being offered.
   */
  async #listRunning(
    windowId: WindowId,
    projectId: ProjectId,
    device: boolean,
    deviceBinding: ProjectTerminalDeviceBinding | undefined,
  ): Promise<ProjectTerminalResult> {
    if (device && !this.#devicePicksUp(windowId, deviceBinding))
      return refused("unauthorized", "This device session is no longer current.");
    const authority = this.#authority(windowId, projectId);
    if (authority.kind === "refused") return refused(authority.reason, authority.message);
    const shells: Array<{
      readonly terminalId: CodeTerminalId;
      readonly openedFrom: ProjectShellOpenedFrom;
    }> = [];
    for (const owner of this.#owners.values()) {
      if (owner.ended || !owner.shared || String(owner.projectId) !== String(projectId)) continue;
      if (owner.authorized?.() === false) {
        await this.#end(owner.terminalId, owner, "authority-revoked");
        continue;
      }
      if (String(owner.bindingRevisionId) !== String(authority.bindingRevisionId)) continue;
      shells.push({ terminalId: owner.terminalId, openedFrom: this.#openedFrom(owner, windowId) });
    }
    return decodeProjectTerminalResult({ kind: "project-shells-running", projectId, shells });
  }

  #openedFrom(owner: Owner, asker: WindowId): ProjectShellOpenedFrom {
    if (String(owner.windowId) === String(asker)) return { kind: "here" };
    if (owner.device === undefined) return { kind: "window" };
    const name = this.#options.deviceName?.(String(owner.windowId))?.trim().slice(0, 120).trim();
    return { kind: "device", name: name === undefined || name === "" ? "A paired device" : name };
  }

  async #suggest(
    windowId: WindowId,
    projectId: ProjectId,
    pairedDevice: boolean,
  ): Promise<ProjectTerminalResult> {
    const authority = this.#authority(windowId, projectId);
    if (authority.kind === "refused") return refused(authority.reason, authority.message);
    // A server Project's files are read through its remote boundary, never
    // handed to the local folder resolver.
    if (authority.kind === "allowed-on-server") {
      const suggestions = await this.#options
        .suggestServerActions?.(projectId)
        .catch(() => undefined);
      const latest = this.#authority(windowId, projectId);
      return suggestions === undefined ||
        latest.kind !== "allowed-on-server" ||
        latest.bindingRevisionId !== authority.bindingRevisionId
        ? refused("unavailable", "This server Project could not be read. Nothing was read locally.")
        : decodeProjectTerminalResult({
            kind: "project-action-suggestions",
            projectId,
            suggestions,
          });
    }
    const root = await this.#options.resolveRoot(authority.project);
    if (root === undefined) {
      return refused("unavailable", "This Project's folder is unavailable. Relink the Project.");
    }
    const repository = await this.#options.suggestRepository?.(root).catch(() => undefined);
    return decodeProjectTerminalResult({
      kind: "project-action-suggestions",
      projectId,
      suggestions: await this.#options.suggestActions(root).catch(() => []),
      // Hooks are set only in a local Project window, and a prompt hook starts
      // follow-up turns, so a paired device is never shown any to adopt.
      ...(repository === undefined
        ? {}
        : {
            repository:
              pairedDevice && repository.status === "found" ? withoutHooks(repository) : repository,
          }),
    });
  }

  /**
   * The folder a start or an action names, or undefined when the Project does
   * not list it. Compared as the exact string the Project record holds, so a
   * caller cannot reach a folder by describing it another way.
   */
  #folderRoot(project: BoundProject, mainRoot: string, folder: string | undefined) {
    if (folder === undefined || folder === mainRoot) return mainRoot;
    return projectExtraFolderRoots(project).includes(folder) && isDirectory(folder)
      ? folder
      : undefined;
  }

  async #previewAction(
    windowId: WindowId,
    command: Extract<ProjectTerminalCommand, { kind: "preview-action" }>,
    deviceBinding?: ProjectTerminalDeviceBinding,
  ): Promise<ProjectTerminalResult> {
    const placed = await this.#placeAction(windowId, command, deviceBinding);
    if (placed.kind === "project-terminal-refused") return placed;
    return decodeProjectTerminalResult({
      kind: "project-action-preview",
      projectId: command.projectId,
      projectVersion:
        placed.kind === "placed-on-server" ? placed.projectVersion : placed.project.version,
      action: placed.receipt,
    });
  }

  async #placeAction(
    windowId: WindowId,
    command: Extract<ProjectTerminalCommand, { kind: "preview-action" | "start-action" }>,
    deviceBinding?: ProjectTerminalDeviceBinding,
  ) {
    const { folderThreadId } = command;
    const authority = this.#authority(windowId, command.projectId);
    if (authority.kind === "allowed-on-server")
      return (
        (await this.#options.placeServerAction?.(windowId, command, deviceBinding)) ??
        refused("unavailable", "Saved actions are unavailable for this server Project.")
      );
    if (authority.kind !== "allowed")
      return refused("unauthorized", "Open a local Project to run its action.");
    const action = authority.project.actions?.find(
      (candidate) => String(candidate.id) === String(command.actionId),
    );
    if (action === undefined) return refused("unavailable", "This Project has no such action.");
    if (command.thread !== undefined && folderThreadId !== undefined)
      return refused("unauthorized", "Choose one thread for this action.");
    const checkout =
      folderThreadId !== undefined
        ? await this.#options
            .resolveActionFolderThread?.(windowId, command.projectId, folderThreadId)
            .catch(() => undefined)
        : command.thread === undefined
          ? undefined
          : await (
              this.#options.resolveActionCheckout?.(windowId, command.projectId, command.thread) ??
              Promise.resolve(undefined)
            ).catch(() => undefined);
    if (
      (command.thread !== undefined || folderThreadId !== undefined) &&
      (checkout === undefined ||
        !checkout.current() ||
        (command.kind === "start-action" && checkout.executionPolicy === "plan"))
    )
      return refused(
        "authority-revoked",
        "This checkout changed or cannot run an action. Review it again.",
      );
    const projectRoot = await this.#options.resolveRoot(authority.project);
    if (projectRoot === undefined)
      return refused("unavailable", "This Project's folder is unavailable.");
    const folder =
      command.folder === undefined
        ? (checkout?.workingRoot ?? checkout?.root ?? projectRoot)
        : this.#folderRoot(authority.project, projectRoot, command.folder);
    const settled = this.#authority(windowId, command.projectId);
    if (folder === undefined)
      return refused("unavailable", "That folder is not one of this Project's folders.");
    if (
      settled.kind !== "allowed" ||
      settled.project.version !== authority.project.version ||
      checkout?.current() === false
    )
      return refused("authority-revoked", "This Project changed. Review its action again.");
    const receipt: ActionReceipt = {
      actionId: action.id,
      ...(folderThreadId === undefined ? {} : { folderThreadId }),
      name: action.name,
      folder: action.directory === "." ? folder : `${folder}/${action.directory}`,
      ...(checkout?.branch === undefined || folder !== checkout.root
        ? {}
        : { branch: checkout.branch }),
      ...(command.thread === undefined
        ? {}
        : {
            thread: {
              threadId: command.thread.threadId,
              checkoutId: command.thread.checkoutId,
              ...(checkout?.head === undefined ? {} : { head: checkout.head }),
            },
          }),
    };
    return {
      kind: "placed" as const,
      project: authority.project,
      action,
      checkout,
      folder,
      receipt,
    };
  }

  /**
   * A start is counted from its first line, before it resolves any folder: the
   * folder is resolved across awaits and the shell is registered later, and a
   * cleanup that reads "nothing running" in between must still see it.
   */
  async #startAction(
    windowId: WindowId,
    command: Extract<ProjectTerminalCommand, { kind: "start-action" }>,
    device?: { readonly actor: EventActorValue; readonly binding?: ProjectTerminalDeviceBinding },
  ): Promise<ProjectTerminalResult> {
    const done = this.#beginLaunch(command.projectId);
    try {
      return await this.#startActionNow(windowId, command, device);
    } finally {
      done();
    }
  }

  async #start(
    windowId: WindowId,
    command: Extract<ProjectTerminalCommand, { readonly kind: "start" }>,
    action?: ProjectAction,
    placed?: {
      readonly checkout: ActionCheckout | undefined;
      readonly folder: string;
      readonly receipt: ActionReceipt;
    },
    device?: { readonly actor: EventActorValue; readonly binding?: ProjectTerminalDeviceBinding },
  ): Promise<ProjectTerminalResult> {
    const done = this.#beginLaunch(command.projectId);
    try {
      return await this.#startNow(windowId, command, action, placed, device);
    } finally {
      done();
    }
  }

  #beginLaunch(projectId: ProjectId): () => void {
    const key = String(projectId);
    this.#launching.set(key, (this.#launching.get(key) ?? 0) + 1);
    return () => {
      const left = (this.#launching.get(key) ?? 1) - 1;
      if (left <= 0) this.#launching.delete(key);
      else this.#launching.set(key, left);
    };
  }

  async #startActionNow(
    windowId: WindowId,
    command: Extract<ProjectTerminalCommand, { kind: "start-action" }>,
    device?: { readonly actor: EventActorValue; readonly binding?: ProjectTerminalDeviceBinding },
  ): Promise<ProjectTerminalResult> {
    const placed = await this.#placeAction(windowId, command, device?.binding);
    if (placed.kind === "project-terminal-refused") return placed;
    if (placed.kind === "placed-on-server")
      return this.#startServerAction(windowId, command, placed, device);
    if (
      placed.action.preparesWorktrees === true &&
      placed.checkout?.receiptId !== undefined &&
      command.folder === undefined
    )
      return refused(
        "unavailable",
        "Open Worktrees → Setup to run this recipe through its recorded preparation lifecycle.",
      );
    if (
      command.projectVersion !== undefined &&
      String(command.projectVersion) !== String(placed.project.version)
    )
      return refused("authority-revoked", "This action changed. Review it again.");
    return this.#start(windowId, { ...command, kind: "start" }, placed.action, placed, device);
  }

  async #startNow(
    windowId: WindowId,
    command: Extract<ProjectTerminalCommand, { readonly kind: "start" }>,
    action?: ProjectAction,
    placed?: {
      readonly checkout: ActionCheckout | undefined;
      readonly folder: string;
      readonly receipt: ActionReceipt;
    },
    device?: { readonly actor: EventActorValue; readonly binding?: ProjectTerminalDeviceBinding },
  ): Promise<ProjectTerminalResult> {
    const { folderThreadId } = command;
    const authority = this.#authority(windowId, command.projectId);
    if (authority.kind === "refused") return refused(authority.reason, authority.message);
    if (this.#owners.has(String(command.terminalId))) {
      return refused("unavailable", "This terminal id is already in use.");
    }
    // A provider terminal belongs to a Work task on this computer: a Code
    // thread opens its own from its terminal tab, and a server Project's
    // provider runs on the server, out of this host's reach.
    if (command.program === "provider" && (action !== undefined || folderThreadId === undefined))
      return refused("unavailable", "A provider terminal is available only in a folder thread.");
    if (command.program === "provider" && authority.kind === "allowed-on-server")
      return refused(
        "unavailable",
        "This is not available for a Project on a server yet. Use a terminal on the server.",
      );
    if (authority.kind === "allowed-on-server") {
      return this.#startOnServer(windowId, command, authority, device);
    }
    const root = await this.#options.resolveRoot(authority.project);
    if (root === undefined) {
      return refused("unavailable", "This Project's folder is unavailable. Relink the Project.");
    }
    // The root was resolved across an await. A relink or archive in between
    // must not start a shell in a folder the Project no longer names.
    const settled = this.#authority(windowId, command.projectId);
    if (
      settled.kind !== "allowed" ||
      String(settled.bindingRevisionId) !== String(authority.bindingRevisionId)
    ) {
      return refused("authority-revoked", "This Project changed while its terminal was starting.");
    }
    const folderThread =
      placed?.checkout ??
      (folderThreadId === undefined
        ? undefined
        : await this.#options
            .resolveActionFolderThread?.(windowId, command.projectId, folderThreadId)
            .catch(() => undefined));
    if (folderThreadId !== undefined && (folderThread === undefined || !folderThread.current()))
      return refused(
        "unavailable",
        "This thread's working folder is unavailable. Nothing was redirected.",
      );
    const folder =
      placed?.folder ??
      (command.folder === undefined && folderThread !== undefined
        ? (folderThread.workingRoot ?? folderThread.root)
        : this.#folderRoot(authority.project, root, command.folder));
    if (folder === undefined) {
      return refused("unavailable", "That folder is not one of this Project's folders.");
    }
    // Outside Strict the person's own terminal runs unconfined, a Work
    // Project's included, as their shell does outside Octant (Architecture:
    // "Octant adds no restrictions of its own unless Strict is on"). Under
    // Strict a folder Project's terminal is confined as a checkout Project's is when
    // the Project remembers no Full access; folder Projects remember none.
    const strict =
      this.#options.strict?.({
        projectId: command.projectId,
        ...(folderThreadId === undefined ? {} : { folderThreadId }),
      }) ?? true;
    // Project terminals and Project actions cannot run inside the Windows
    // sandbox yet; refuse before journaling or spawning when Strict is on.
    if ((this.#options.platform ?? process.platform) === "win32" && strict) {
      return refused("unavailable", WINDOWS_SANDBOX_OPERATION_REFUSAL);
    }
    const posture: ProjectTerminalPosture = !strict
      ? "full-access"
      : folderThread !== undefined
        ? folderThread.executionPolicy === "full-access"
          ? "full-access"
          : "approval-gated"
        : authority.project.type === THREAD_ROUTE.checkout &&
            authority.project.codeAccessPersistence === "project-default"
          ? "full-access"
          : "approval-gated";
    // Plan stays read-only whatever Strict says: nothing plans in a terminal,
    // but one opened on a Plan checkout must not write it.
    const launchPolicy =
      folderThread?.executionPolicy === "plan"
        ? "plan"
        : strict
          ? (folderThread?.executionPolicy ?? posture)
          : "full-access";
    const shell = this.#options.shell?.() ?? defaultTerminalShell();
    // A provider terminal runs the Work task's provider's own program in the
    // task's folder, as the person's own terminal; the host names the program
    // and its account environment, the command cannot.
    let providerProgram: Extract<ProviderTerminalLaunch, { status: "resolved" }> | undefined;
    const providerTask = command.program === "provider" ? folderThreadId : undefined;
    if (providerTask !== undefined && folderThread !== undefined) {
      if (folderThread.executionPolicy === "plan")
        return refused("unavailable", "Plan access does not open a provider terminal.");
      const launch = this.#options.providerTerminal?.({
        folderThreadId: providerTask,
        shell,
        strict,
        sandboxPolicySelected: turnHoldsSandboxPolicy(String(providerTask)),
      }) ?? { status: "refused", message: "This host does not open provider terminals." };
      if (launch.status === "refused") return refused("unavailable", launch.message);
      providerProgram = launch;
    }
    // The program holds the task's own level, never the wider one a plain
    // terminal outside Strict takes.
    const terminalPolicy =
      providerProgram !== undefined && folderThread !== undefined
        ? folderThread.executionPolicy
        : launchPolicy;
    // On Windows an action runs in the shell Settings › Editor & terminal names, written in
    // that shell's own words; a shell Octant cannot write it for is refused
    // before anything is journaled.
    const actionCommand =
      action === undefined
        ? undefined
        : process.platform === "win32"
          ? windowsActionCommand(shell, folder, action)
          : actionShellCommand(folder, action);
    if (action !== undefined && actionCommand === undefined)
      return refused(
        "unavailable",
        "This action cannot run in the terminal shell Settings › Editor & terminal names. Choose Windows PowerShell, PowerShell 7 or Command Prompt.",
      );
    if (action !== undefined) {
      if (device !== undefined && !this.#deviceOwnerCurrent(windowId, device.binding)) {
        return refused("authority-revoked", "This device session is no longer current.");
      }
      try {
        this.#append(
          command.terminalId,
          0,
          PROJECT_TERMINAL_EVENT_NAMES.started,
          {
            kind: "project-terminal-started",
            projectId: command.projectId,
            terminalId: command.terminalId,
            windowId,
            bindingRevisionId: authority.bindingRevisionId,
            posture,
            startedAt: this.#options.clock(),
            action: placed?.receipt,
          },
          device?.actor,
        );
      } catch {
        return refused(
          "unavailable",
          "This action request was already recorded or could not be saved. Inspect its run before trying again.",
        );
      }
    }
    let protections:
      | Extract<ProjectTerminalProtection, { readonly status: "admitted" }>
      | undefined;
    try {
      const prepared = await prepareProjectTerminalProtections(
        {
          terminalId: String(command.terminalId),
          projectId: String(command.projectId),
          root: folderThread?.workingRoot ?? folderThread?.root ?? root,
          mode:
            authority.project.type === THREAD_ROUTE.folder
              ? THREAD_ROUTE.folder
              : THREAD_ROUTE.checkout,
          executionPolicy: terminalPolicy,
          ...(folderThreadId === undefined ? {} : { folderThreadId }),
        },
        this.#options.network,
      );
      if (prepared.status === "refused") {
        if (action !== undefined)
          this.#safeJournalEnded(
            command.projectId,
            command.terminalId,
            "stopped",
            undefined,
            device?.actor,
          );
        return refused("unavailable", prepared.message);
      }
      protections = prepared;
      const deviceStillCurrent = () =>
        device === undefined || this.#deviceOwnerCurrent(windowId, device.binding);
      // The policy the terminal starts under is known only now, and under one
      // the program's environment keeps the provider's channels closed.
      if (providerTask !== undefined && prepared.launch.sandboxPolicy !== undefined) {
        const confined = this.#options.providerTerminal?.({
          folderThreadId: providerTask,
          shell,
          strict,
          sandboxPolicySelected: true,
        });
        // Refused now (the provider was just switched off): never start with
        // the environment resolved before the policy was known.
        if (confined?.status !== "resolved") {
          await prepared.end();
          return refused(
            "unavailable",
            confined?.message ?? "This host does not open provider terminals.",
          );
        }
        providerProgram = confined;
      }
      // The program runs the way the task's turns do (maintainer decision,
      // 2026-11-21), by the rule a checkout thread's provider terminal follows:
      // where a turn runs without Octant's sandbox, so does the program, on
      // the provider's own approvals; under Strict, a kept Full-access
      // sandbox or a chosen sandbox policy it stays confined at the task's
      // level, even where a plain terminal outside Strict would not be.
      const providerUnconfined =
        providerTask !== undefined &&
        folderThread !== undefined &&
        providerHoldsLevelWithoutSandbox({
          mode: THREAD_ROUTE.folder,
          executionPolicy: folderThread.executionPolicy,
          strict,
          fullAccessSandbox: folderThread.fullAccessSandbox,
          sandboxPolicySelected:
            prepared.launch.sandboxPolicy !== undefined ||
            turnHoldsSandboxPolicy(String(providerTask)),
          purpose: "session",
        });
      const {
        strict: preparedStrict,
        environment: preparedEnvironment,
        ...preparedLaunch
      } = prepared.launch;
      await this.#options.terminals.launch({
        terminalId: String(command.terminalId),
        ...(action === undefined
          ? folderThread === undefined && device === undefined
            ? {}
            : { admit: () => deviceStillCurrent() && folderThread?.current() !== false }
          : {
              command: actionCommand ?? "",
              admit: () => {
                if (!deviceStillCurrent()) return false;
                const current = this.#authority(windowId, command.projectId);
                return (
                  current.kind === "allowed" &&
                  placed?.checkout?.current() !== false &&
                  String(current.bindingRevisionId) === String(authority.bindingRevisionId) &&
                  current.project.actions?.some(
                    (candidate) =>
                      candidate.id === action.id &&
                      candidate.command === action.command &&
                      candidate.directory === action.directory,
                  ) === true
                );
              },
            }),
        shell,
        cwd: folder,
        // Every folder of the Project is bound like the main one, so the
        // shell can move between them; the pick only chooses where it starts.
        // One missing on disk is left out, as from a runtime's profile.
        extraFolders: [
          ...(folderThreadId !== undefined
            ? [root, ...(folderThread === undefined ? [] : [folderThread.root])]
            : [folderThread?.root ?? root]),
          ...projectExtraFolderRoots(authority.project).filter(isDirectory),
        ].filter((candidate) => {
          if (candidate === folder) return false;
          const selection = prepared.launch.sandboxPolicy;
          if (selection === undefined) return true;
          const canonical = realpathSync(candidate);
          return [
            selection.context.root,
            ...(selection.context.extraRoots ?? []),
            ...selection.policy.filesystem.readWriteRoots,
          ].some((allowed) => canonical === allowed || canonical.startsWith(`${allowed}/`));
        }),
        // Its own shell history and state, apart from every thread's shells in
        // the same repository.
        projectId: command.projectId,
        stateScope: `project:${String(command.projectId)}`,
        columns: command.columns,
        rows: command.rows,
        credentialReferences: [],
        executionPolicy: terminalPolicy,
        ...preparedLaunch,
        ...(providerProgram === undefined
          ? {
              ...(preparedStrict === undefined ? {} : { strict: preparedStrict }),
              ...(preparedEnvironment === undefined ? {} : { environment: preparedEnvironment }),
            }
          : {
              command: providerProgram.command,
              // A proxied egress's variables win over the program's own.
              environment: { ...providerProgram.environment, ...preparedEnvironment },
              ...(providerUnconfined ? { strict: false } : {}),
            }),
        ...(prepared.managed
          ? {
              onClosed: prepared.end,
              admit: () =>
                deviceStillCurrent() &&
                prepared.current() &&
                folderThread?.current() !== false &&
                (() => {
                  const current = this.#authority(windowId, command.projectId);
                  return (
                    current.kind === "allowed" &&
                    placed?.checkout?.current() !== false &&
                    String(current.bindingRevisionId) === String(authority.bindingRevisionId) &&
                    (action === undefined ||
                      current.project.actions?.some(
                        (candidate) =>
                          candidate.id === action.id &&
                          candidate.command === action.command &&
                          candidate.directory === action.directory,
                      ) === true)
                  );
                })(),
            }
          : {}),
      });
    } catch (error) {
      await protections?.end();
      if (action !== undefined)
        this.#safeJournalEnded(
          command.projectId,
          command.terminalId,
          "stopped",
          undefined,
          device?.actor,
        );
      if (error instanceof ProjectGithubLoginUnavailable)
        return refused("unavailable", error.message);
      console.warn(
        `Octant Project terminal could not start: ${error instanceof Error ? error.message : String(error)}`,
      );
      // The person can fix a host without bubblewrap, so they get that reason;
      // any other confinement message may carry paths and stays in the log.
      return refused(
        "unavailable",
        error instanceof ProcessConfinementError && error.policyRefusal !== undefined
          ? `The terminal cannot enforce these protection rules: ${error.policyRefusal.rules.join(", ")}. Review Configure protections before retrying.`
          : error instanceof ProcessConfinementError &&
              error.userFixable === "linux-bubblewrap-missing"
            ? LINUX_BUBBLEWRAP_MISSING_NOTICE
            : "The terminal could not start.",
      );
    }
    return this.#own(
      windowId,
      command,
      authority.bindingRevisionId,
      posture,
      placed?.receipt,
      action !== undefined,
      folderThread?.active,
      false,
      device,
      providerProgram === undefined ? undefined : providerProgram.name,
      action === undefined && providerProgram === undefined,
      folder,
    );
  }

  /**
   * A server Project's shell: a login on its server, in its folder, through
   * the same connection rules as a thread terminal there. It carries nothing
   * of this host's (no credential, Browser grant, or other folder), and no
   * sandbox holds it on the server, which its posture says.
   */
  async #startOnServer(
    windowId: WindowId,
    command: Extract<ProjectTerminalCommand, { readonly kind: "start" }>,
    authority: Extract<Authority, { readonly kind: "allowed-on-server" }>,
    device?: { readonly actor: EventActorValue; readonly binding?: ProjectTerminalDeviceBinding },
  ): Promise<ProjectTerminalResult> {
    const work = authority.server.mode === THREAD_ROUTE.folder;
    if (work && !serverWorkShellAllowed(authority.server))
      return refused(
        "unavailable",
        "Under Strict, turn on Developer tools for this Project to open its terminal.",
      );
    if (command.folder !== undefined || (work && command.folderThreadId !== undefined)) {
      return refused("unavailable", "That folder is not one of this Project's folders.");
    }
    if (this.#startingServerWork.has(String(command.terminalId)))
      return refused("unavailable", "This terminal is already starting.");
    let cancelled = false;
    const deviceStillCurrent = () =>
      device === undefined || this.#deviceOwnerCurrent(windowId, device.binding);
    const current = () => {
      if (!deviceStillCurrent()) return false;
      const fresh = this.#authority(windowId, command.projectId);
      return (
        !cancelled &&
        this.#startingServerWork.get(String(command.terminalId))?.cancelled !== true &&
        fresh.kind === "allowed-on-server" &&
        fresh.server.mode === THREAD_ROUTE.folder &&
        serverWorkShellAllowed(fresh.server) &&
        authority.server.current?.() === true &&
        String(fresh.bindingRevisionId) === String(authority.bindingRevisionId)
      );
    };
    if (!deviceStillCurrent())
      return refused("authority-revoked", "This device session is no longer current.");
    if (work && !current())
      return refused("authority-revoked", "This Project's server or window binding changed.");
    const login = authority.server.login();
    if (login === undefined) {
      return refused(
        "unavailable",
        "This Project's server is not registered. Register it again in Settings › Computers & devices › Your servers.",
      );
    }
    if ("kind" in login) return refused("unavailable", login.message);
    if (work)
      this.#startingServerWork.set(String(command.terminalId), {
        windowId,
        projectId: command.projectId,
        ...(device?.binding === undefined ? {} : { deviceBinding: device.binding }),
        current,
        cancelled: false,
      });
    try {
      await this.#options.terminals.launch({
        terminalId: String(command.terminalId),
        // The server's own shell and folder; neither is opened on this host.
        shell: "/bin/sh",
        cwd: "/",
        stateScope: `project:${String(command.projectId)}`,
        columns: command.columns,
        rows: command.rows,
        credentialReferences: [],
        server: login,
        ...(work ? { admit: current } : device !== undefined ? { admit: deviceStillCurrent } : {}),
      });
      return await this.#own(
        windowId,
        command,
        authority.bindingRevisionId,
        "full-access",
        undefined,
        false,
        work ? current : undefined,
        work,
        device,
      );
    } catch (error) {
      return refused(
        "unavailable",
        error instanceof ServerTerminalRefusalError
          ? error.message
          : "The terminal could not start.",
      );
    } finally {
      cancelled = this.#startingServerWork.get(String(command.terminalId))?.cancelled === true;
      this.#startingServerWork.delete(String(command.terminalId));
    }
  }

  async #startServerAction(
    windowId: WindowId,
    command: Extract<ProjectTerminalCommand, { kind: "start-action" }>,
    placed: ServerProjectActionPlacement,
    device?: { readonly actor: EventActorValue; readonly binding?: ProjectTerminalDeviceBinding },
  ): Promise<ProjectTerminalResult> {
    const server = placed.receipt.server;
    const deviceCurrent = () =>
      device === undefined || this.#deviceOwnerCurrent(windowId, device.binding);
    if (
      server === undefined ||
      command.projectVersion !== placed.projectVersion ||
      command.placementRevision !== server.placementRevision ||
      !deviceCurrent() ||
      !placed.current()
    )
      return refused(
        "authority-revoked",
        "This server action's placement or authority changed. Review it again.",
      );
    if (this.#owners.has(String(command.terminalId)))
      return refused("unavailable", "This terminal id is already in use.");
    const current = () => {
      if (!deviceCurrent()) return false;
      const authority = this.#authority(windowId, command.projectId);
      return (
        placed.current() &&
        authority.kind === "allowed-on-server" &&
        authority.bindingRevisionId === placed.bindingRevisionId
      );
    };
    try {
      this.#append(
        command.terminalId,
        0,
        PROJECT_TERMINAL_EVENT_NAMES.started,
        {
          kind: "project-terminal-started",
          projectId: command.projectId,
          terminalId: command.terminalId,
          windowId,
          bindingRevisionId: placed.bindingRevisionId,
          posture: "full-access",
          startedAt: this.#options.clock(),
          action: placed.receipt,
        },
        device?.actor,
      );
    } catch {
      return refused(
        "unavailable",
        "This action request was already recorded or could not be saved. Inspect its run before trying again.",
      );
    }
    try {
      await this.#options.terminals.launch({
        terminalId: String(command.terminalId),
        shell: "/bin/sh",
        cwd: "/",
        stateScope: `project:${String(command.projectId)}`,
        columns: command.columns,
        rows: command.rows,
        credentialReferences: [],
        server: placed.login,
        admit: current,
      });
    } catch (error) {
      this.#safeJournalEnded(
        command.projectId,
        command.terminalId,
        "start-unconfirmed",
        undefined,
        device?.actor,
      );
      return refused(
        "unavailable",
        error instanceof ServerTerminalRefusalError
          ? error.message
          : "The server action's start could not be confirmed. Inspect this run and the server before preparing another; nothing was retried.",
      );
    }
    return this.#own(
      windowId,
      { ...command, kind: "start" },
      placed.bindingRevisionId,
      "full-access",
      placed.receipt,
      true,
      current,
      false,
      device,
    );
  }

  /** Records a launched shell and follows it until it ends. */
  async #own(
    windowId: WindowId,
    command: Extract<ProjectTerminalCommand, { readonly kind: "start" }>,
    bindingRevisionId: BindingRevisionId,
    posture: ProjectTerminalPosture,
    action?: ActionReceipt,
    recorded = false,
    authorized?: () => boolean,
    serverWorkShell = false,
    device?: { readonly actor: EventActorValue; readonly binding?: ProjectTerminalDeviceBinding },
    /** The provider program's name, for a terminal that runs one. */
    programName?: string,
    /** A plain shell in a local Project, which the person's other windows and devices may pick up. */
    shared = false,
    /** The folder a local shell started in. */
    startedIn?: string,
  ): Promise<ProjectTerminalResult> {
    const personPairedDevice = this.#options.personPairedDevice;
    // A device's shell holds only while that device still acts as the person.
    const held =
      device === undefined || personPairedDevice === undefined
        ? authorized
        : () => this.#deviceOwnerCurrent(windowId, device.binding) && authorized?.() !== false;
    const openedBy = viewerKey(windowId, device?.binding);
    const owner: Owner = {
      terminalId: command.terminalId,
      windowId,
      projectId: command.projectId,
      bindingRevisionId,
      posture,
      stopObserving: undefined,
      ended: false,
      ...(action === undefined ? {} : { action }),
      ...(held === undefined ? {} : { authorized: held }),
      ...(serverWorkShell ? { serverWorkShell: true } : {}),
      ...(programName === undefined ? {} : { program: "provider", programName }),
      ...(device === undefined
        ? {}
        : {
            actor: device.actor,
            device: {
              lastSeenMs: Date.now(),
              ...(device.binding === undefined ? {} : { binding: device.binding }),
            },
          }),
      shared,
      ...(startedIn === undefined ? {} : { startedIn }),
      ...(command.folderThreadId === undefined ? {} : { folderThreadId: command.folderThreadId }),
      typist: openedBy,
      sizes: new Map([[openedBy, { columns: command.columns, rows: command.rows }]]),
    };
    try {
      if (!recorded)
        this.#append(
          command.terminalId,
          0,
          PROJECT_TERMINAL_EVENT_NAMES.started,
          {
            kind: "project-terminal-started",
            projectId: command.projectId,
            terminalId: command.terminalId,
            windowId,
            bindingRevisionId,
            posture,
            startedAt: this.#options.clock(),
            ...(programName === undefined ? {} : { program: "provider" }),
          },
          owner.actor,
        );
    } catch {
      // A shell nobody can find in the journal is a shell nobody can account
      // for, so it does not keep running.
      await this.#options.terminals.terminate(String(command.terminalId)).catch(() => undefined);
      return refused("unavailable", "The terminal could not be recorded, so it was not started.");
    }
    this.#owners.set(String(command.terminalId), owner);
    owner.stopObserving = this.#options.terminals.observe(
      String(command.terminalId),
      (emission) => {
        if (emission.snapshot.status === "running" || owner.ended) return;
        owner.ended = true;
        if (
          (owner.action?.server !== undefined || owner.serverWorkShell) &&
          emission.snapshot.exitCode === 255
        )
          owner.uncertainty = "server-transport-lost";
        this.#disposeObserver(owner);
        this.#safeJournalEnded(
          command.projectId,
          command.terminalId,
          owner.uncertainty === "server-transport-lost" ? "transport-lost" : "exited",
          emission.snapshot.exitCode,
          owner.actor,
        );
        this.#rememberEndedOwner(command.terminalId, owner);
      },
    );
    // A command can exit before its receipt is persisted. Terminal observers
    // start at the launch snapshot, so that already-exited snapshot has no
    // status delta to emit; settle it explicitly before returning the run.
    const snapshot = this.#options.terminals.readSince(String(command.terminalId), 0).snapshot;
    if (snapshot.status !== "running" && !owner.ended) {
      owner.ended = true;
      if (
        (owner.action?.server !== undefined || owner.serverWorkShell) &&
        snapshot.exitCode === 255
      )
        owner.uncertainty = "server-transport-lost";
      this.#safeJournalEnded(
        command.projectId,
        command.terminalId,
        owner.uncertainty === "server-transport-lost" ? "transport-lost" : "exited",
        snapshot.exitCode,
        owner.actor,
      );
      this.#rememberEndedOwner(command.terminalId, owner);
    }
    if (owner.ended) this.#disposeObserver(owner);
    if (owner.authorized?.() === false && !owner.ended) {
      await this.#end(command.terminalId, owner, "authority-revoked");
      return refused(
        "authority-revoked",
        "This terminal's authority changed while it was starting.",
      );
    }
    // The launch awaited the process receipt, and an archive or relink that
    // committed meanwhile settled the Project before this shell had an owner
    // to find. Checked again now that it has one, so that end is not missed.
    const launched = this.#authority(windowId, command.projectId);
    if (
      launched.kind === "refused" ||
      String(launched.bindingRevisionId) !== String(bindingRevisionId)
    ) {
      await this.#end(command.terminalId, owner, "authority-revoked");
      return refused("authority-revoked", "This Project changed while its terminal was starting.");
    }
    return this.#view(command.terminalId, owner, 0);
  }

  #authority(windowId: WindowId, projectId: ProjectId): Authority {
    const project = this.#options.readProject(projectId);
    if (project === undefined) {
      const server = this.#options.serverProject?.(projectId);
      if (server !== undefined) {
        if (!this.#options.canAccessProject(windowId, projectId)) {
          return {
            kind: "refused",
            reason: "unauthorized",
            message: "Open this Project in this window to use its terminal.",
          };
        }
        return {
          kind: "allowed-on-server",
          server,
          bindingRevisionId: server.bindingRevisionId,
        };
      }
    }
    // Work shares Code's shell at the thread's level, so a folder Project has a
    // terminal too; whether a Work window shows it is the Project's Developer
    // tools switch, which is presentation and is not read here.
    if (
      project === undefined ||
      (project.type !== THREAD_ROUTE.checkout && project.type !== THREAD_ROUTE.folder)
    ) {
      return {
        kind: "refused",
        reason: "unavailable",
        message: "A Project needs a folder to open a terminal.",
      };
    }
    if (project.lifecycle !== "active") {
      return {
        kind: "refused",
        reason: "authority-revoked",
        message: "This Project is archived, so its terminal ended.",
      };
    }
    // The window's own checkout Project binding is checked, never a scope the
    // caller names, so a window cannot drive another Project's shell.
    if (!this.#options.canAccessProject(windowId, projectId)) {
      return {
        kind: "refused",
        reason: "unauthorized",
        message: "Open this Project in this window to use its terminal.",
      };
    }
    const revision = project.bindingHistory.at(-1);
    if (revision === undefined) {
      return {
        kind: "refused",
        reason: "unavailable",
        message: "This Project has no folder bound.",
      };
    }
    return { kind: "allowed", project, bindingRevisionId: revision.revisionId };
  }

  async #end(
    terminalId: CodeTerminalId,
    owner: Owner,
    reason: ProjectTerminalEndReason,
    /** Who the journal names for the end; the shell's opener unless another of the person's stopped it. */
    actor: EventActorValue | undefined = owner.actor,
  ) {
    if (owner.ended) return;
    if (owner.action?.server !== undefined || owner.serverWorkShell)
      owner.uncertainty = "server-stop-unconfirmed";
    owner.ended = true;
    this.#disposeObserver(owner);
    let snapshot: TerminalSnapshot | undefined;
    try {
      snapshot = await this.#options.terminals.terminate(String(terminalId));
    } catch {
      snapshot = undefined;
    }
    this.#safeJournalEnded(
      owner.projectId,
      terminalId,
      owner.uncertainty === "server-stop-unconfirmed" ? "server-stop-unconfirmed" : reason,
      snapshot?.exitCode,
      actor,
    );
    this.#rememberEndedOwner(terminalId, owner);
  }

  #forgetOwner(terminalId: CodeTerminalId): void {
    const key = String(terminalId);
    this.#endedOwners.delete(key);
    this.#owners.delete(key);
  }

  #rememberEndedOwner(terminalId: CodeTerminalId, owner: Owner): void {
    const key = String(terminalId);
    // Dispose before clearing so an already-exited command settled before the
    // post-observe check never leaks its observer and blocks TerminalService
    // ended-record eviction.
    this.#disposeObserver(owner);
    this.#endedOwners.delete(key);
    this.#endedOwners.add(key);
    while (this.#endedOwners.size > MAX_RETAINED_ENDED_TERMINALS) {
      const oldest = this.#endedOwners.values().next().value;
      if (oldest === undefined) break;
      this.#endedOwners.delete(oldest);
      const candidate = this.#owners.get(oldest);
      if (candidate?.ended === true) this.#owners.delete(oldest);
    }
  }

  #disposeObserver(owner: Owner): void {
    const stop = owner.stopObserving;
    owner.stopObserving = undefined;
    stop?.();
  }

  #safeJournalEnded(
    projectId: ProjectId,
    terminalId: CodeTerminalId,
    reason: ProjectTerminalEndReason,
    exitCode: number | undefined,
    actor?: EventActorValue,
  ): void {
    try {
      this.#journalEnded(projectId, terminalId, reason, exitCode, actor);
    } catch {
      // The shell has ended either way. A running record left behind is ended
      // as host-restarted on the next start, which is the truth by then.
    }
  }

  #journalEnded(
    projectId: ProjectId,
    terminalId: CodeTerminalId,
    reason: ProjectTerminalEndReason,
    exitCode: number | undefined,
    actor?: EventActorValue,
  ): void {
    this.#append(
      terminalId,
      1,
      PROJECT_TERMINAL_EVENT_NAMES.ended,
      {
        kind: "project-terminal-ended",
        projectId,
        terminalId,
        reason,
        ...(exitCode === undefined ? {} : { exitCode }),
        endedAt: this.#options.clock(),
      },
      actor,
    );
  }

  #append(
    terminalId: CodeTerminalId,
    expectedVersion: number,
    eventName: string,
    payload: unknown,
    /** The device that opened the shell, when one did; otherwise the person here. */
    actor: EventActorValue = this.#actor,
  ): void {
    const decoded =
      eventName === PROJECT_TERMINAL_EVENT_NAMES.started
        ? decodeProjectTerminalStarted(payload)
        : decodeProjectTerminalEnded(payload);
    this.#options.journal.append({
      aggregate: {
        aggregateType: PROJECT_TERMINAL_AGGREGATE,
        aggregateId: decodeAggregateId(String(terminalId)),
      },
      expectedVersion: decodeAggregateVersion(expectedVersion),
      events: [
        {
          eventId: decodeEventId(this.#options.uuid()),
          eventName: decodeEventName(eventName),
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#options.uuid()),
          actor,
          occurredAt: decodeTimestamp(this.#options.clock()),
          payload: decoded,
        },
      ],
    });
  }

  #view(
    terminalId: CodeTerminalId,
    owner: Owner,
    afterCharacters?: number,
    replayLines?: number,
  ): ProjectTerminalResult {
    const read = this.#options.terminals.readSince(
      String(terminalId),
      afterCharacters ?? 0,
      replayLines === undefined ? undefined : { replayLines },
    );
    const snapshot = read.snapshot;
    // Named only to a reader of this terminal's output, which this view already is.
    const runningProgram =
      snapshot.status === "running"
        ? this.#options.terminals.runningProgram?.(String(terminalId))
        : undefined;
    // The exit can be readable before the terminal observer records it, so a
    // dropped SSH connection is classified here too, from the same exit code.
    const uncertainty =
      owner.uncertainty ??
      ((owner.action?.server !== undefined || owner.serverWorkShell) &&
      snapshot.status !== "running" &&
      snapshot.exitCode === 255
        ? "server-transport-lost"
        : undefined);
    return decodeProjectTerminalResult({
      kind: "project-terminal",
      terminal: {
        projectId: owner.projectId,
        terminalId,
        state: uncertainty === undefined ? snapshot.status : "interrupted",
        ...(uncertainty === undefined ? {} : { uncertainty }),
        ...(snapshot.exitCode === undefined ? {} : { exitCode: snapshot.exitCode }),
        posture: owner.posture,
        ...(owner.action === undefined ? {} : { action: owner.action }),
        ...(runningProgram === undefined ? {} : { runningProgram }),
      },
      ...(afterCharacters === undefined
        ? {}
        : {
            output: { text: read.text, replace: read.replace, characters: read.characters },
          }),
    });
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function deviceBindingMatches(
  owner: ProjectTerminalDeviceBinding | undefined,
  incoming: ProjectTerminalDeviceBinding | undefined,
): boolean {
  if (owner === undefined) return true;
  if (incoming === undefined) return false;
  return (
    owner.deviceId === incoming.deviceId &&
    owner.sessionId === incoming.sessionId &&
    owner.credentialGeneration === incoming.credentialGeneration
  );
}

/**
 * One window, or one session of one device, showing a shell: what the size
 * rule tells apart.
 */
function viewerKey(scopeId: WindowId, binding: ProjectTerminalDeviceBinding | undefined): string {
  return binding === undefined ? String(scopeId) : `${String(scopeId)}\n${binding.sessionId}`;
}

/** A person's server Work shell needs the Developer tools switch only under Strict. */
function serverWorkShellAllowed(server: ServerProjectTerminalTarget): boolean {
  return server.strict === false || server.developerTools === true;
}

function refused(
  reason: ProjectTerminalRefusalReason,
  message: string,
): Extract<ProjectTerminalResult, { kind: "project-terminal-refused" }> {
  return { kind: "project-terminal-refused", reason, message };
}

/**
 * A Project action in a Windows shell's own words: it changes to the action's
 * folder and stops there if that fails, then runs the action as written. A
 * shell other than the three Settings offers gets none.
 */
export function windowsActionCommand(
  shell: string,
  folder: string,
  action: ProjectAction,
): string | undefined {
  const directory = action.directory === "." ? folder : win32.join(folder, action.directory);
  switch (win32.basename(shell).toLowerCase()) {
    case "powershell.exe":
    case "pwsh.exe":
      return `Set-Location -LiteralPath '${directory.replaceAll("'", "''")}' -ErrorAction Stop\n${action.command}`;
    case "cmd.exe":
      return `cd /d "${directory}" && ${action.command}`;
    default:
      return undefined;
  }
}

function actionShellCommand(folder: string, action: ProjectAction): string {
  const directory = action.directory === "." ? folder : `${folder}/${action.directory}`;
  return `cd '${directory.replaceAll("'", "'\\''")}' && { ${action.command}\n}`;
}

function withoutHooks(
  repository: Extract<ProjectRepositorySuggestion, { readonly status: "found" }>,
): ProjectRepositorySuggestion {
  const { hooks: _hooks, ...rest } = repository;
  return rest;
}
