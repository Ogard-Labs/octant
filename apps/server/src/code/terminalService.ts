import { ProjectGithubLoginUnavailable } from "../github/projectGithubLaunch";
import type { ProjectId } from "@octant/contracts";
import { githubLaunchEnvironment } from "../github/ghProfileEnvironment";
import { delimiter, win32 } from "node:path";
import {
  activeHostRedactionSecrets,
  longestWithheldPrefix,
  redactHostSecrets,
} from "../process/secretRedaction";
import { WINDOWS_PROCESS_ENVIRONMENT_NAMES } from "../process/windowsEnvironment";
import type { TerminalLaunchInput, TerminalProcessHandle } from "./terminalProcessPort";
import { startServerTerminal, type ServerTerminalLogin } from "../serverProjects/serverTerminal";

export const MAX_TERMINAL_TRANSCRIPT_BYTES = 8 * 1024 * 1024;
export const MAX_TERMINAL_OUTPUT_CHUNK_BYTES = 64 * 1024;
/**
 * How many ended terminals nobody is observing keep their transcript in
 * memory. Each holds up to 8 MiB, and an ended terminal was never released, so
 * a long session of build and test terminals pinned hundreds of megabytes. Its
 * output is already journaled through its observer, and this service has no
 * store to read it back from, so the oldest ended terminal is forgotten the
 * way a host restart forgets it: reading it answers that it does not exist,
 * which every caller already handles.
 */
export const MAX_RETAINED_ENDED_TERMINALS = 16;

const TRUNCATION_MARKER = "[Octant terminal output truncated]\n";
/** The longest program name a window is told; a name is a label, not a command line. */
export const MAX_RUNNING_PROGRAM_NAME_LENGTH = 64;
const MAX_LIVE_TERMINAL_TRANSCRIPT_CHARACTERS = 64 * 1024;
/** Trailing window re-checked so host secrets split across PTY callbacks are redacted. */
const HOST_SECRET_OVERLAP = 256;
/**
 * Shortest host-known secret prefix withheld from live output. Keeping this
 * above 1-3 characters avoids stalling single-keystroke echo in unrelated
 * interactive shells while withholding real partial secrets; shorter splits
 * and pattern-shaped secrets are still corrected by cursor invalidation when
 * redaction rewrites behind a reader.
 */
const MIN_HOST_SECRET_PREFIX_WITHHOLD = 4;
// Every emission the record path (the journal observer) receives is written
// synchronously to the evidence store and the journal, and the store holds at
// most 100,000 entries before it refuses a write and the live shell is closed.
// At 50 ms a flooding terminal reaches that ceiling in about 83 minutes. That
// window belongs to the record path alone: a window reading live output asks
// for its own, shorter one, so latency never moves the write rate.
const OUTPUT_PUBLISH_DELAY_MS = 50;
const INHERITED_ENVIRONMENT_ALLOWLIST = new Set([
  "HOME",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "PATH",
  "TEMP",
  "TERM",
  "TMP",
  "TMPDIR",
  // A Windows shell's own names; see WINDOWS_PROCESS_ENVIRONMENT_NAMES.
  ...WINDOWS_PROCESS_ENVIRONMENT_NAMES,
]);

export interface TerminalCredentialReference {
  readonly environmentName: string;
  readonly reference: string;
}

/**
 * The `octant` command a packaged desktop app ships for a terminal with a
 * Browser grant (`octant mcp` only). A terminal started with it finds the
 * command first on its `PATH`, and its confinement may read what the command
 * needs to start and nothing more.
 */
export interface TerminalLauncher {
  /** Holds the `octant` command and nothing else. */
  readonly directory: string;
  /** Read-only: the directory itself and the runtime the command runs with. */
  readonly readRoots: ReadonlyArray<string>;
}

export interface TerminalLaunchRequest {
  /** Set only by the owning host service, after authorization. */
  readonly projectId?: ProjectId;
  readonly sandboxPolicy?: TerminalLaunchInput["sandboxPolicy"];
  readonly strict?: boolean;
  readonly networkEgress?: TerminalLaunchInput["networkEgress"];
  readonly environment?: Readonly<Record<string, string>>;
  /** Host-owned scope cleanup; never accepted from a terminal command payload. */
  readonly onClosed?: () => Promise<void>;
  readonly command?: string;
  readonly admit?: () => boolean;
  readonly terminalId: string;
  readonly shell: string;
  readonly cwd: string;
  /** Authority this shell's persisted state belongs to; see TerminalLaunchInput. */
  readonly stateScope: string;
  readonly columns: number;
  readonly rows: number;
  readonly credentialReferences: readonly TerminalCredentialReference[];
  /** Only for a terminal started with a Browser grant; see {@link TerminalLauncher}. */
  readonly launcher?: TerminalLauncher;
  readonly executionPolicy?: TerminalLaunchInput["executionPolicy"];
  /** The Project's other folders, bound like `cwd`; see {@link TerminalLaunchInput}. */
  readonly extraFolders?: ReadonlyArray<string>;
  /**
   * A server Project's terminal: a login on its server instead of a shell
   * here. `shell` and `cwd` are then the server's, never opened on this host.
   */
  readonly server?: ServerTerminalLogin;
}

export interface RestoredTerminalRecord {
  readonly terminalId: string;
  readonly transcript: readonly string[];
  readonly exitCode?: number;
}

export interface TerminalSnapshot {
  readonly terminalId: string;
  readonly status: "running" | "exited" | "interrupted";
  readonly canRerun: boolean;
  readonly exitCode?: number;
  readonly transcript: {
    readonly chunks: readonly string[];
    readonly byteLength: number;
    readonly truncated: boolean;
    /**
     * Absolute offset one past the last character this snapshot carries. A
     * caller that hands the snapshot to a surface resumes that surface's output
     * from here, so nothing printed between taking the snapshot and observing
     * is either lost or sent twice.
     */
    readonly characters: number;
  };
}

export interface TerminalOutputEmission {
  readonly text: string;
  readonly replace: boolean;
  /**
   * Absolute offset one past the last character this emission accounts for. It
   * stops short of a credential prefix still being withheld, so a reader that
   * resumes from it is sent that tail once it can be redacted.
   */
  readonly characters: number;
  readonly snapshot: TerminalSnapshot;
}

/**
 * How one observer wants to follow a terminal.
 *
 * `windowMs` is that observer's own coalescing window; the default is the
 * record path's. `maxDeltaCharacters` bounds one emission for a reader that
 * cannot take an unbounded chunk: past it the observer is sent the live window
 * as a replace, the same answer a reader that fell behind gets.
 */
export interface TerminalObserveOptions {
  readonly afterCharacters?: number;
  readonly windowMs?: number;
  readonly maxDeltaCharacters?: number;
}

/**
 * How a polling reader is caught up. `replayLines` is how many lines of output
 * the reader keeps: when it cannot continue from its offset it is sent that
 * many of the last lines the transcript holds, rather than the 64 KiB tail. The
 * transcript's own 8 MiB bound still caps what any reader is sent.
 */
export interface TerminalReadOptions {
  readonly replayLines?: number;
}

interface TerminalProcessStarter {
  start(input: TerminalLaunchInput): TerminalProcessHandle;
}

interface TerminalCredentialResolver {
  resolve(reference: string): Promise<string>;
}

interface TerminalServiceOptions {
  readonly githubLaunch?: (id: ProjectId) => Promise<
    | {
        readonly github: { readonly host: string; readonly configDirectory: string };
        readonly cleanup: () => void;
        readonly current?: () => boolean;
      }
    | undefined
  >;
  readonly port: TerminalProcessStarter;
  readonly inheritedEnvironment: Readonly<Record<string, string | undefined>>;
  readonly credentials: TerminalCredentialResolver;
  readonly restored?: readonly RestoredTerminalRecord[];
}

interface TerminalRecord {
  protectionCleanup?: () => Promise<void>;
  protectionCleanupInFlight?: Promise<void>;
  readonly terminalId: string;
  /** The shell it was launched with; a restored record has none. */
  readonly shell?: string;
  /**
   * The completion marker of an agent's command still running in it: one a
   * run's wait gave up on, such as a dev server. Kept with the terminal so a
   * later turn's run refuses rather than typing into that command, and a
   * later read reports its exit code. `interrupted` says the agent has since
   * sent it Ctrl-C.
   */
  agentCommand?: { readonly marker: string; interrupted: boolean };
  readonly transcript: TranscriptBuffer;
  readonly process?: TerminalProcessHandle;
  readonly secrets: readonly string[];
  /** The longest credential less one: how far back a split credential can start. */
  readonly secretOverlap: number;
  readonly observers: Set<OutputObserver>;
  /**
   * Where an observer that names no position starts, and the state it is
   * assumed to have already been told: what the launch (or the restore) had
   * already reported.
   */
  readonly baseline: {
    characters: number;
    status: TerminalSnapshot["status"];
    exitCode: number | undefined;
  };
  /**
   * Highest transcript offset handed to any reader (`launch`, `attach`,
   * `readSince`, or `observe`). Used to detect when cross-chunk redaction
   * rewrites text behind an active reader's cursor.
   */
  highestPublished: number;
  status: TerminalSnapshot["status"];
  exitCode?: number;
  pendingResize: { columns: number; rows: number } | undefined;
  resizeScheduled: boolean;
}

/**
 * One reader of a terminal's output, with its own position and window.
 *
 * The journal and a window reading live output follow the same shell at
 * different cadences, so each keeps its own place and its own timer.
 */
interface OutputObserver {
  readonly listener: (emission: TerminalOutputEmission) => void;
  readonly windowMs: number;
  readonly maxDeltaCharacters: number | undefined;
  /**
   * How far into this terminal's output the observer has been caught up, as an
   * absolute character offset in the stream the PTY has produced. A string
   * cursor was compared against the whole retained transcript on every publish,
   * and stopped matching the moment the ceiling began sliding that window — so
   * every line after the ceiling published as a full replace.
   */
  publishedCharacters: number;
  publishedStatus: TerminalSnapshot["status"];
  publishedExitCode: number | undefined;
  timer: ReturnType<typeof setTimeout> | undefined;
  /**
   * When this observer last published, so a quiet terminal can publish the
   * next chunk at once instead of holding it for the coalescing window.
   */
  lastPublishedAt: number;
}

export class TerminalService {
  readonly #options: TerminalServiceOptions;
  readonly #terminals = new Map<string, TerminalRecord>();
  /** Per-id launch queue so concurrent launches for one terminal id never spawn duplicates. */
  readonly #launching = new Map<string, Promise<void>>();
  /** Ended terminals, oldest end first, so the oldest unobserved one is forgotten first. */
  readonly #ended = new Set<string>();

  constructor(options: TerminalServiceOptions) {
    this.#options = options;
    for (const restored of options.restored ?? []) {
      const transcript = new TranscriptBuffer();
      for (const chunk of restored.transcript) transcript.append(chunk);
      this.#terminals.set(restored.terminalId, {
        terminalId: restored.terminalId,
        transcript,
        secrets: [],
        secretOverlap: 0,
        observers: new Set(),
        baseline: { characters: 0, status: "interrupted", exitCode: restored.exitCode },
        highestPublished: 0,
        status: "interrupted",
        ...(restored.exitCode === undefined ? {} : { exitCode: restored.exitCode }),
        pendingResize: undefined,
        resizeScheduled: false,
      });
      this.#ended.add(restored.terminalId);
    }
    this.#forgetOldestEnded();
  }

  async launch(request: TerminalLaunchRequest): Promise<TerminalSnapshot> {
    validateTerminalId(request.terminalId);
    const prior = this.#launching.get(request.terminalId) ?? Promise.resolve();
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const queued = prior.then(() => gate);
    this.#launching.set(request.terminalId, queued);
    await prior;
    try {
      if (request.server || !request.projectId || !this.#options.githubLaunch)
        return await this.#launchSerialized(request);
      if (request.admit?.() === false) throw new Error("Terminal authority changed before launch.");
      const launch = await this.#options.githubLaunch(request.projectId);
      if (!launch) return await this.#launchSerialized(request);
      try {
        return await this.#launchSerialized(
          {
            ...request,
            admit: () => {
              if (request.admit?.() === false) return false;
              if (launch.current?.() === false) throw new ProjectGithubLoginUnavailable();
              return true;
            },
            onClosed: async () => {
              launch.cleanup();
              await request.onClosed?.();
            },
          },
          launch.github,
        );
      } catch (error) {
        launch.cleanup();
        throw error;
      }
    } finally {
      release?.();
      if (this.#launching.get(request.terminalId) === queued) {
        this.#launching.delete(request.terminalId);
      }
    }
  }

  async #launchSerialized(
    request: TerminalLaunchRequest,
    github?: { readonly host: string; readonly configDirectory: string },
  ): Promise<TerminalSnapshot> {
    const previous = this.#terminals.get(request.terminalId);
    if (previous?.status === "running") throw new Error("Terminal identifier is already in use.");
    if (previous?.protectionCleanup !== undefined) await this.#finishProtection(previous);

    const environment = {
      ...sanitizeInheritedEnvironment(this.#options.inheritedEnvironment),
      ...request.environment,
    };
    const secrets: string[] = [];
    for (const credential of request.credentialReferences) {
      validateEnvironmentName(credential.environmentName);
      if (environment[credential.environmentName] !== undefined) {
        throw new Error("Terminal credential environment name is duplicated.");
      }
      const value = await this.#options.credentials.resolve(credential.reference);
      if (value.includes("\0")) throw new Error("Terminal credential is invalid.");
      environment[credential.environmentName] = value;
      if (value.length > 0) secrets.push(value);
    }
    if (request.launcher !== undefined) {
      // First, so a CLI configured with a bare `octant mcp` reaches this one
      // rather than another `octant` on PATH; the person's own rc files run
      // after this and can still put theirs ahead.
      environment.PATH =
        environment.PATH === undefined || environment.PATH === ""
          ? request.launcher.directory
          : `${request.launcher.directory}${delimiter}${environment.PATH}`;
    }

    if (request.server !== undefined && request.credentialReferences.length > 0) {
      throw new Error("A terminal on a server carries no credentials from this host.");
    }
    if (request.admit !== undefined && !request.admit())
      throw new Error("Terminal authority changed before launch.");
    const process =
      request.server !== undefined
        ? await startServerTerminal(request.server, {
            columns: request.columns,
            rows: request.rows,
            admit: request.admit,
          })
        : this.#options.port.start({
            ...(request.sandboxPolicy === undefined
              ? {}
              : { sandboxPolicy: request.sandboxPolicy }),
            ...(request.strict === undefined ? {} : { strict: request.strict }),
            ...(request.networkEgress === undefined
              ? {}
              : { networkEgress: request.networkEgress }),
            shell: request.shell,
            ...(request.command === undefined ? {} : { command: request.command }),
            cwd: request.cwd,
            stateScope: request.stateScope,
            environment: githubLaunchEnvironment(environment, github),
            columns: request.columns,
            rows: request.rows,
            ...(request.launcher === undefined
              ? {}
              : { additionalReadRoots: request.launcher.readRoots }),
            ...(request.executionPolicy === undefined
              ? {}
              : { executionPolicy: request.executionPolicy }),
            ...(request.extraFolders === undefined || request.extraFolders.length === 0
              ? {}
              : { extraFolders: request.extraFolders }),
          });
    const record: TerminalRecord = {
      ...(request.onClosed === undefined ? {} : { protectionCleanup: request.onClosed }),
      terminalId: request.terminalId,
      ...(request.server === undefined ? { shell: request.shell } : {}),
      transcript: new TranscriptBuffer(),
      process,
      secrets,
      secretOverlap: secrets.reduce((widest, secret) => Math.max(widest, secret.length - 1), 0),
      observers: new Set(),
      baseline: { characters: 0, status: "running", exitCode: undefined },
      highestPublished: 0,
      status: "running",
      pendingResize: undefined,
      resizeScheduled: false,
    };
    for (const observer of previous?.observers ?? []) clearObserverTimer(observer);
    this.#terminals.set(request.terminalId, record);
    this.#ended.delete(request.terminalId);
    process.onData((data) => {
      process.pause();
      try {
        const rewrite = record.transcript.append(data, record.secrets, record.secretOverlap);
        if (rewrite !== undefined && record.highestPublished > rewrite.rewrittenFrom) {
          record.transcript.invalidateCursorsUpTo(
            Math.max(rewrite.previousEnd, record.highestPublished),
          );
        }
        this.#scheduleOutput(record);
      } finally {
        process.resume();
      }
    });
    process.onExit(({ exitCode }) => {
      record.status = "exited";
      record.exitCode = exitCode;
      this.#scheduleOutput(record, true);
      this.#markEnded(record);
      void this.#finishProtection(record).catch(() => undefined);
    });
    try {
      await process.receiptReady;
    } catch (error) {
      await process.close();
      await this.#finishProtection(record);
      if (previous === undefined) this.#terminals.delete(request.terminalId);
      else {
        this.#terminals.set(request.terminalId, previous);
        this.#markEnded(previous);
      }
      throw error;
    }
    const snapshot = this.#snapshot(record);
    record.baseline.characters = publishableEnd(record);
    record.baseline.status = record.status;
    record.baseline.exitCode = record.exitCode;
    record.highestPublished = Math.max(record.highestPublished, record.baseline.characters);
    return snapshot;
  }

  /**
   * The shell a terminal started in, an agent's command still running in it,
   * and whether the shell itself is in the foreground: at its prompt, with no
   * program of the command left running.
   */
  agentCommand(terminalId: string): {
    readonly shell?: string;
    readonly pending?: string;
    readonly interrupted?: boolean;
    readonly shellAtPrompt?: boolean;
  } {
    const record = this.#require(terminalId);
    const foreground = record.status === "running" ? record.process?.foreground?.() : undefined;
    return {
      ...(record.shell === undefined ? {} : { shell: record.shell }),
      ...(record.agentCommand === undefined
        ? {}
        : {
            pending: record.agentCommand.marker,
            ...(record.agentCommand.interrupted ? { interrupted: true } : {}),
          }),
      ...(foreground === undefined || record.shell === undefined
        ? {}
        : { shellAtPrompt: foreground === win32.basename(record.shell) }),
    };
  }

  /**
   * The program running in the terminal in place of its shell, by base name,
   * for a window's tab and its question before a stop; undefined at the
   * prompt or where the platform cannot say. The terminal process's last
   * read, taken off the event loop with the host's other terminals after
   * output or input, because on macOS a read starts `ps`. It goes only where
   * the terminal's output goes, and is never journaled.
   */
  runningProgram(terminalId: string): string | undefined {
    const record = this.#terminals.get(terminalId);
    if (record === undefined || record.status !== "running" || record.shell === undefined) {
      return undefined;
    }
    return this.#programOf(record.shell, record.process?.runningProgram?.());
  }

  /**
   * The same name, read once first when no window read the terminal within
   * the watch's active interval, for at most `withinMs`; a read that fails or
   * takes longer leaves the last name. For a window opening a shell it will
   * name, and may close.
   */
  async settledRunningProgram(terminalId: string, withinMs: number): Promise<string | undefined> {
    await this.#terminals
      .get(terminalId)
      ?.process?.settledRunningProgram?.(withinMs)
      .catch(() => undefined);
    return this.runningProgram(terminalId);
  }

  #programOf(shell: string, foreground: string | undefined): string | undefined {
    return foreground === undefined || foreground === win32.basename(shell)
      ? undefined
      : programName(foreground);
  }

  noteAgentCommand(terminalId: string, pending: string | undefined): void {
    const record = this.#require(terminalId);
    if (pending === undefined) delete record.agentCommand;
    else record.agentCommand = { marker: pending, interrupted: false };
  }

  /** The agent sent Ctrl-C to the command still running in the terminal. */
  noteAgentInterrupt(terminalId: string): void {
    const command = this.#require(terminalId).agentCommand;
    if (command !== undefined) command.interrupted = true;
  }

  attach(terminalId: string): TerminalSnapshot {
    const record = this.#require(terminalId);
    const snapshot = this.#snapshot(record);
    record.highestPublished = Math.max(record.highestPublished, snapshot.transcript.characters);
    return snapshot;
  }

  /**
   * What the terminal printed after an absolute offset, for a reader that
   * polls instead of observing. It leaves the observer's position alone, so a
   * terminal can have one of each without either skipping output.
   */
  readSince(
    terminalId: string,
    afterCharacters: number,
    options?: TerminalReadOptions,
  ): {
    readonly text: string;
    readonly replace: boolean;
    readonly characters: number;
    readonly snapshot: TerminalSnapshot;
  } {
    const record = this.#require(terminalId);
    const end = publishableEnd(record);
    const replace = afterCharacters < record.transcript.retainedFrom() || afterCharacters > end;
    // A reader that names the lines it keeps is caught up with that many of
    // the last lines; one that names none, with the 64 KiB tail. Either way a
    // reader further back than that is sent the window as a replace.
    // Counting lines back from the end is a scan, so a poll that is caught up
    // (the 150 ms read of a card while output flows) never makes one.
    const farBehind = replace || end - afterCharacters > MAX_LIVE_TERMINAL_TRANSCRIPT_CHARACTERS;
    const replayFrom =
      options?.replayLines === undefined || !farBehind
        ? undefined
        : record.transcript.startOfLastLines(end, options.replayLines);
    const behind =
      replayFrom === undefined
        ? end - afterCharacters > MAX_LIVE_TERMINAL_TRANSCRIPT_CHARACTERS
        : afterCharacters < replayFrom;
    record.highestPublished = Math.max(record.highestPublished, end);
    return {
      text:
        replace || behind
          ? replayFrom === undefined
            ? liveWindow(record, end)
            : record.transcript.textBetween(replayFrom, end)
          : record.transcript.textBetween(afterCharacters, end),
      replace: replace || behind,
      characters: end,
      snapshot: this.#snapshot(record),
    };
  }

  /**
   * Follow a terminal's output. Each observer keeps its own position and its
   * own coalescing window, so a reader that wants frame-rate output does not
   * change how often the journal's observer is called.
   */
  observe(
    terminalId: string,
    listener: (emission: TerminalOutputEmission) => void,
    options?: TerminalObserveOptions,
  ): () => void {
    const record = this.#require(terminalId);
    const observer: OutputObserver = {
      listener,
      windowMs: options?.windowMs ?? OUTPUT_PUBLISH_DELAY_MS,
      maxDeltaCharacters: options?.maxDeltaCharacters,
      publishedCharacters: options?.afterCharacters ?? record.baseline.characters,
      publishedStatus: record.baseline.status,
      publishedExitCode: record.baseline.exitCode,
      timer: undefined,
      lastPublishedAt: 0,
    };
    record.observers.add(observer);
    this.#publishObserver(record, observer);
    return () => {
      clearObserverTimer(observer);
      record.observers.delete(observer);
      this.#forgetOldestEnded();
    };
  }

  write(terminalId: string, data: string): void {
    this.#requireRunning(terminalId).process!.write(data);
  }

  resize(terminalId: string, columns: number, rows: number): void {
    const record = this.#requireRunning(terminalId);
    record.pendingResize = { columns, rows };
    if (record.resizeScheduled) return;
    record.resizeScheduled = true;
    queueMicrotask(() => {
      record.resizeScheduled = false;
      const resize = record.pendingResize;
      record.pendingResize = undefined;
      if (resize && record.status === "running") {
        try {
          record.process!.resize(resize.columns, resize.rows);
        } catch {
          // The native PTY can exit between the status check and its queued
          // resize. Its exit callback owns the authoritative terminal state.
        }
      }
    });
  }

  async terminate(terminalId: string): Promise<TerminalSnapshot> {
    const record = this.#require(terminalId);
    if (record.status === "running") {
      await record.process!.close();
      if (record.status === "running") record.status = "interrupted";
    }
    await this.#finishProtection(record);
    this.#publishOutput(record);
    const snapshot = this.#snapshot(record);
    this.#markEnded(record);
    return snapshot;
  }

  async closeAll(): Promise<void> {
    const live = [...this.#terminals.values()].filter(
      (record) => record.status === "running" || record.protectionCleanup !== undefined,
    );
    const results = await Promise.allSettled(
      live.map(async (record) => {
        if (record.status === "running") await record.process!.close();
        if (record.status === "running") record.status = "interrupted";
        await this.#finishProtection(record);
        this.#markEnded(record);
      }),
    );
    const failure = results.find(
      (result): result is PromiseRejectedResult => result.status === "rejected",
    );
    if (failure !== undefined) throw failure.reason;
  }

  #markEnded(record: TerminalRecord): void {
    if (record.status === "running" || this.#terminals.get(record.terminalId) !== record) return;
    this.#ended.add(record.terminalId);
    this.#forgetOldestEnded();
  }
  async #finishProtection(record: TerminalRecord): Promise<void> {
    if (record.protectionCleanupInFlight !== undefined) {
      return record.protectionCleanupInFlight;
    }
    const cleanup = record.protectionCleanup;
    if (cleanup === undefined) return;
    let running: Promise<void> | undefined;
    running = (async () => {
      try {
        await cleanup();
        if (record.protectionCleanup === cleanup) delete record.protectionCleanup;
        this.#markEnded(record);
      } finally {
        if (record.protectionCleanupInFlight === running) delete record.protectionCleanupInFlight;
      }
    })();
    record.protectionCleanupInFlight = running;
    return running;
  }

  /** Forgets the oldest ended terminals nobody observes past the retention bound. */
  #forgetOldestEnded(): void {
    let unobserved = 0;
    for (const terminalId of this.#ended) {
      if (this.#terminals.get(terminalId)?.observers.size === 0) unobserved += 1;
    }
    for (const terminalId of this.#ended) {
      if (unobserved <= MAX_RETAINED_ENDED_TERMINALS) return;
      const record = this.#terminals.get(terminalId);
      if (record === undefined) {
        this.#ended.delete(terminalId);
        continue;
      }
      if (record.observers.size > 0 || record.protectionCleanup !== undefined) continue;
      this.#terminals.delete(terminalId);
      this.#ended.delete(terminalId);
      unobserved -= 1;
    }
  }

  #require(terminalId: string): TerminalRecord {
    const record = this.#terminals.get(terminalId);
    if (!record) throw new Error("Terminal does not exist.");
    return record;
  }

  #requireRunning(terminalId: string): TerminalRecord {
    const record = this.#require(terminalId);
    if (record.status !== "running" || !record.process) throw new Error("Terminal is not running.");
    return record;
  }

  #snapshot(record: TerminalRecord): TerminalSnapshot {
    return {
      terminalId: record.terminalId,
      status: record.status,
      canRerun: record.status !== "running",
      ...(record.exitCode === undefined ? {} : { exitCode: record.exitCode }),
      transcript: record.transcript.snapshot(),
    };
  }

  /**
   * Coalescing only pays for itself while a terminal is actually flooding. Held
   * on the trailing edge, every publish waited the full window — including the
   * echo of a single keypress on an idle terminal, which is the one case where
   * the delay is the whole perceived latency of typing. An observer whose
   * terminal has been quiet for a window is told at once, and one still inside
   * its window batches until the window closes.
   *
   * `settled` marks the shell's own exit rather than something it printed.
   * That emission is what tells a listener nothing is journaling this terminal
   * any more, and callers act on it — so it keeps the window it has always had
   * instead of arriving a command earlier than every existing caller expects.
   * Perceived speed is about printed output; the exit costs the reader nothing.
   */
  #scheduleOutput(record: TerminalRecord, settled = false): void {
    for (const observer of Array.from(record.observers)) {
      if (observer.timer !== undefined) continue;
      const sinceLastPublish = Date.now() - observer.lastPublishedAt;
      if (!settled && sinceLastPublish >= observer.windowMs) {
        this.#publishObserver(record, observer);
        continue;
      }
      observer.timer = setTimeout(
        () => {
          observer.timer = undefined;
          this.#publishObserver(record, observer);
        },
        settled ? observer.windowMs : observer.windowMs - sinceLastPublish,
      );
    }
  }

  /** Tell every observer now, as a stop or a terminate must. */
  #publishOutput(record: TerminalRecord): void {
    for (const observer of Array.from(record.observers)) this.#publishObserver(record, observer);
  }

  #publishObserver(record: TerminalRecord, observer: OutputObserver): void {
    clearObserverTimer(observer);
    // An earlier observer's listener may have ended this one.
    if (!record.observers.has(observer)) return;
    const snapshot = this.#snapshot(record);
    const end = publishableEnd(record);
    // A reader is only sent the whole window when its position is no longer in
    // the transcript: either the ceiling discarded it, or redaction rewrote the
    // stream behind it. Otherwise the delta costs what the terminal printed,
    // not what it has ever printed.
    let replace =
      observer.publishedCharacters < record.transcript.retainedFrom() ||
      observer.publishedCharacters > end;
    let text = replace
      ? liveWindow(record, end)
      : record.transcript.textBetween(observer.publishedCharacters, end);
    if (
      !replace &&
      observer.maxDeltaCharacters !== undefined &&
      text.length > observer.maxDeltaCharacters
    ) {
      replace = true;
      text = liveWindow(record, end);
    }
    const stateChanged =
      observer.publishedStatus !== snapshot.status ||
      observer.publishedExitCode !== snapshot.exitCode;
    observer.publishedCharacters = end;
    observer.publishedStatus = snapshot.status;
    observer.publishedExitCode = snapshot.exitCode;
    record.highestPublished = Math.max(record.highestPublished, end);
    if (text.length === 0 && !stateChanged) return;
    // Only a publish that actually sent something opens a coalescing window.
    // Stamped on entry, the empty publish a new observer triggers would make
    // that observer's first real chunk wait the full window.
    observer.lastPublishedAt = Date.now();
    observer.listener({ text, replace, characters: end, snapshot });
  }
}

/** A program's base name, without `.exe` or a login shell's dash, bounded and printable. */
function programName(raw: string): string | undefined {
  const name = win32
    .basename(raw.trim())
    .replace(/^-/, "")
    .replace(/\.exe$/i, "")
    .replace(/[^\p{L}\p{N}._+@-]/gu, "")
    .slice(0, MAX_RUNNING_PROGRAM_NAME_LENGTH);
  return name.length === 0 ? undefined : name;
}

function clearObserverTimer(observer: OutputObserver): void {
  if (observer.timer === undefined) return;
  clearTimeout(observer.timer);
  observer.timer = undefined;
}

/**
 * The offset up to which this terminal's output may be published.
 *
 * It stops short of a tail that is still a prefix of a credential, so a secret
 * arriving across two PTY callbacks is never published half-written and then
 * rewritten behind a reader's position.
 */
function publishableEnd(record: TerminalRecord): number {
  const end = record.transcript.characters();
  const hostSecrets = activeHostRedactionSecrets();
  if (record.secrets.length === 0 && hostSecrets.length === 0) return end;
  const hostOverlap = hostSecrets.reduce(
    (widest, secret) => Math.max(widest, Math.min(secret.length - 1, HOST_SECRET_OVERLAP)),
    0,
  );
  const longest = Math.max(record.secretOverlap, hostOverlap);
  if (longest === 0) return end;
  const tail = record.transcript.textBetween(
    Math.max(record.transcript.retainedFrom(), end - longest),
    end,
  );
  let withheld = longestWithheldPrefix(tail, record.secrets, 1, 0);
  withheld = longestWithheldPrefix(tail, hostSecrets, MIN_HOST_SECRET_PREFIX_WITHHOLD, withheld);
  return end - withheld;
}

/** The bounded tail sent to a reader whose position the transcript no longer holds. */
function liveWindow(record: TerminalRecord, end: number): string {
  const retainedFrom = record.transcript.retainedFrom();
  const from = Math.max(
    retainedFrom,
    end - (MAX_LIVE_TERMINAL_TRANSCRIPT_CHARACTERS - TRUNCATION_MARKER.length),
  );
  const text = record.transcript.textBetween(from, end);
  return (from > retainedFrom || record.transcript.isTruncated()) &&
    !text.startsWith(TRUNCATION_MARKER)
    ? `${TRUNCATION_MARKER}${text}`
    : text;
}

/**
 * The terminal's output, bounded, addressed by absolute character offset.
 *
 * Readers hold an offset rather than a copy of the text, so catching one up
 * costs what the terminal printed since it last looked. `#retainedFrom` is the
 * offset of the first character still held: it only moves when the ceiling
 * discards output, and it is what tells a reader its position is gone.
 */
class TranscriptBuffer {
  #chunks: string[] = [];
  #byteLength = 0;
  #truncated = false;
  #characters = 0;
  #retainedFrom = 0;

  /**
   * Appends PTY output with every credential in it redacted. Only the new text
   * and the `overlap` characters before it can hold a credential that is not
   * yet redacted (one split across callbacks), so only that window is
   * searched; redacting the whole transcript per callback copied up to 8 MiB
   * on every PTY read. The unredacted text is never stored.
   */
  append(
    value: string,
    secrets: readonly string[] = [],
    overlap = 0,
  ): { readonly rewrittenFrom: number; readonly previousEnd: number } | undefined {
    const windowOverlap = Math.max(overlap, HOST_SECRET_OVERLAP);
    const previousEnd = this.characters();
    let from = Math.max(previousEnd - windowOverlap, this.#firstOutputOffset());
    // Never start the window inside a surrogate pair: re-encoding its lone
    // second half would store a replacement character.
    const first = this.textBetween(from, from + 1).charCodeAt(0);
    if (first >= 0xdc00 && first <= 0xdfff && from > this.#firstOutputOffset()) from -= 1;
    const previous = this.textBetween(from, previousEnd);
    const redacted = redact(previous + value, secrets);
    if (redacted.startsWith(previous)) {
      this.#appendRaw(redacted.slice(previous.length));
      return undefined;
    }
    const rewrittenFrom = from + commonPrefixLength(previous, redacted);
    this.#truncateTo(from);
    this.#appendRaw(redacted);
    return { rewrittenFrom, previousEnd };
  }

  /**
   * Advances the coordinate origin past `offset` without dropping retained
   * text, so every reader (`observe` or `readSince`) whose cursor lay in or
   * past a rewritten redaction window detects `cursor < retainedFrom` and
   * receives a clean full-window replacement instead of a corrupted delta.
   */
  invalidateCursorsUpTo(offset: number): void {
    const nextOrigin = offset + 1;
    if (this.#retainedFrom < nextOrigin) {
      this.#retainedFrom = nextOrigin;
    }
  }

  /** Whether the 8 MiB retention ceiling has discarded earlier output. */
  isTruncated(): boolean {
    return this.#truncated;
  }

  /** The offset of the first character the PTY printed, past a truncation marker. */
  #firstOutputOffset(): number {
    return this.#chunks[0] === TRUNCATION_MARKER
      ? this.#retainedFrom + TRUNCATION_MARKER.length
      : this.#retainedFrom;
  }

  /** Drops everything held from an absolute offset on. */
  #truncateTo(offset: number): void {
    let position = this.characters();
    while (position > offset) {
      const chunk = this.#chunks.pop();
      if (chunk === undefined) break;
      const chunkStart = position - chunk.length;
      this.#byteLength -= Buffer.byteLength(chunk, "utf8");
      this.#characters -= chunk.length;
      if (chunkStart < offset) {
        const kept = chunk.slice(0, offset - chunkStart);
        this.#chunks.push(kept);
        this.#byteLength += Buffer.byteLength(kept, "utf8");
        this.#characters += kept.length;
      }
      position = chunkStart;
    }
  }

  #appendRaw(value: string): void {
    for (const chunk of splitUtf8(value, MAX_TERMINAL_OUTPUT_CHUNK_BYTES)) {
      this.#chunks.push(chunk);
      this.#byteLength += Buffer.byteLength(chunk, "utf8");
      this.#characters += chunk.length;
    }
    this.#enforceLimit();
  }

  snapshot(): TerminalSnapshot["transcript"] {
    return {
      chunks: [...this.#chunks],
      byteLength: this.#byteLength,
      truncated: this.#truncated,
      characters: this.characters(),
    };
  }

  /** Absolute offset one past the last character held. */
  characters(): number {
    return this.#retainedFrom + this.#characters;
  }

  /**
   * The absolute offset where the last `lines` lines before `end` begin, or
   * the first character held when the transcript holds fewer. A line ends at
   * a line feed, so a terminal that stopped mid-line counts that line too.
   * Read from the end backwards, so the work is the size of the answer.
   */
  startOfLastLines(end: number, lines: number): number {
    const last = Math.min(end, this.characters());
    let position = this.characters();
    let feeds = 0;
    for (let index = this.#chunks.length - 1; index >= 0; index--) {
      const chunk = this.#chunks[index];
      if (chunk === undefined) continue;
      const chunkStart = position - chunk.length;
      position = chunkStart;
      if (chunkStart >= last) continue;
      // A line feed as the very last character ends the last line rather than
      // starting one more.
      let from = Math.min(last - chunkStart, chunk.length) - 1;
      if (chunkStart + from === last - 1 && chunk.charCodeAt(from) === 0x0a) from -= 1;
      while (from >= 0) {
        const feed = chunk.lastIndexOf("\n", from);
        if (feed < 0) break;
        feeds += 1;
        if (feeds >= lines) return chunkStart + feed + 1;
        from = feed - 1;
      }
    }
    return this.#retainedFrom;
  }

  /** Absolute offset of the first character still held. */
  retainedFrom(): number {
    return this.#retainedFrom;
  }

  /**
   * The text between two absolute offsets, read from the end of the chunk list
   * backwards so the work is the size of the answer rather than the size of the
   * transcript. Offsets outside what is held are clamped.
   */
  textBetween(from: number, to: number): string {
    const start = Math.max(from, this.#retainedFrom);
    const end = Math.min(to, this.characters());
    if (end <= start) return "";
    const pieces: string[] = [];
    let position = this.characters();
    for (let index = this.#chunks.length - 1; index >= 0 && position > start; index--) {
      const chunk = this.#chunks[index]!;
      const chunkStart = position - chunk.length;
      if (chunkStart < end) {
        pieces.push(
          chunk.slice(Math.max(start - chunkStart, 0), Math.min(end - chunkStart, chunk.length)),
        );
      }
      position = chunkStart;
    }
    return pieces.reverse().join("");
  }

  #enforceLimit(): void {
    if (this.#byteLength <= MAX_TERMINAL_TRANSCRIPT_BYTES) return;
    this.#truncated = true;
    const markerBytes = Buffer.byteLength(TRUNCATION_MARKER, "utf8");
    while (
      this.#chunks.length > 0 &&
      this.#byteLength + markerBytes > MAX_TERMINAL_TRANSCRIPT_BYTES
    ) {
      const dropped = this.#chunks.shift();
      if (dropped === undefined) break;
      this.#byteLength -= Buffer.byteLength(dropped, "utf8");
      this.#characters -= dropped.length;
      this.#retainedFrom += dropped.length;
    }
    if (this.#chunks[0] !== TRUNCATION_MARKER) {
      this.#chunks.unshift(TRUNCATION_MARKER);
      this.#byteLength += markerBytes;
      this.#characters += TRUNCATION_MARKER.length;
      // The marker is not something the PTY printed. Backing the retained
      // offset up by its length keeps every real character at the offset it has
      // always had, so a reader's position stays meaningful across truncation.
      this.#retainedFrom -= TRUNCATION_MARKER.length;
    }
  }
}

function sanitizeInheritedEnvironment(
  source: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const environment: Record<string, string> = {};
  for (const name of INHERITED_ENVIRONMENT_ALLOWLIST) {
    const value = source[name];
    if (value !== undefined && !value.includes("\0")) environment[name] = value;
  }
  return environment;
}

function validateTerminalId(terminalId: string): void {
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(terminalId))
    throw new Error("Terminal identifier is invalid.");
}

function validateEnvironmentName(name: string): void {
  if (!/^[A-Z_][A-Z0-9_]*$/.test(name))
    throw new Error("Terminal credential environment name is invalid.");
}

function commonPrefixLength(left: string, right: string): number {
  const limit = Math.min(left.length, right.length);
  let index = 0;
  while (index < limit && left.charCodeAt(index) === right.charCodeAt(index)) index += 1;
  return index;
}

function redact(value: string, secrets: readonly string[]): string {
  let redacted = value;
  for (const secret of secrets) redacted = redacted.replaceAll(secret, "[REDACTED]");
  return redactHostSecrets(redacted);
}

function splitUtf8(value: string, maximumBytes: number): string[] {
  const bytes = Buffer.from(value, "utf8");
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += maximumBytes) {
    let end = Math.min(offset + maximumBytes, bytes.length);
    while (end > offset && end < bytes.length && ((bytes[end] ?? 0) & 0xc0) === 0x80) end -= 1;
    if (end === offset) end = Math.min(offset + maximumBytes, bytes.length);
    chunks.push(bytes.subarray(offset, end).toString("utf8"));
    offset = end - maximumBytes;
  }
  return chunks;
}
