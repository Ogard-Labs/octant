import { registerSandboxCleanup, sandboxToolPolicy } from "../process/sandboxRuntimePolicy";
import { execFile, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { constants as osConstants, homedir, tmpdir } from "node:os";
import { dirname, join, posix, resolve, win32 } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { ProviderExecutionPolicy } from "@octant/contracts";
import * as nodePty from "node-pty";
import {
  darwinProcessIdentity,
  persistProcessReceipt,
  readProcessIdentity,
  reconcileProcessReceipts,
  reconcileWindowsProcessReceipts,
  type OwnedProcessReceiptHandle,
} from "../process/nodeOwnedProcessReceipt";
import {
  makeProcessConfinementLive,
  ProcessConfinementError,
  type ProcessConfinementPort,
} from "../process/seatbeltProfile";
import { gitShimExtraRules } from "../process/gitSeatbeltLaunch";
import type { OsNetworkEgress } from "../process/threadEgressPolicy";
import { nothingLeftToSignal } from "../process/processGroupRunningMember";
import type { SandboxPolicySelection } from "@octant/contracts/sandbox-policy";
import {
  createRunningProgramWatch,
  type ReadRunningPrograms,
  type RunningProgramWatch,
} from "./runningProgramWatch";
import {
  readNewestWindowsChildren,
  stopWindowsProcessTree,
  WINDOWS_RUNNING_PROGRAM_READ_MS,
  type WindowsProcessTreeStop,
} from "../process/windowsProcessTree";
import { WINDOWS_SANDBOX_OPERATION_REFUSAL } from "@octant/domain/guardrail-policy";
import { windowsShellArguments } from "./terminalShell";

export const MAX_TERMINAL_INPUT_BYTES = 64 * 1024;
/** Maximum bytes buffered in a Bun PTY before a listener attaches or resumes. */
export const MAX_PENDING_PTY_OUTPUT_BYTES = 1024 * 1024;
const execFileAsync = promisify(execFile);

/**
 * Points the shell's own bookkeeping at the Octant-owned state directory so
 * an interactive zsh (and common prompts such as starship) never try to write
 * inside the real home the profile keeps read-only. Caller-supplied
 * environment wins over these defaults.
 */
export function shellStateEnvironment(directory: string): Record<string, string> {
  return {
    // Shell-framework update prompts can consume the first byte a user sends
    // while the PTY is still starting. Octant terminals update nothing on the
    // user's behalf, so both current and legacy Oh My Zsh switches stay off.
    DISABLE_AUTO_UPDATE: "true",
    DISABLE_UPDATE_PROMPT: "true",
    // zsh draws an inverse "%" before the first prompt of a fresh pty, where
    // no partial line preceded it; in the dock it read as a rendering fault.
    PROMPT_EOL_MARK: "",
    HISTFILE: join(directory, "zsh_history"),
    // Completion dumps and the framework's cache default to the home, which
    // the shell can now read but still never writes; left there, the first
    // prompt opened under "rm: ~/.zcompdump-…: Operation not permitted".
    ZSH_COMPDUMP: join(directory, "zcompdump"),
    ZSH_CACHE_DIR: join(directory, "cache", "zsh"),
    XDG_CACHE_HOME: join(directory, "cache"),
    XDG_STATE_HOME: join(directory, "state"),
    STARSHIP_CACHE: join(directory, "cache", "starship"),
  };
}
export const MAX_TERMINAL_COLUMNS = 500;
export const MAX_TERMINAL_ROWS = 500;

export interface PtyProcess {
  readonly pid: number;
  /** The name of the terminal's foreground process, where the platform reports it. */
  readonly process?: string | undefined;
  write(data: string): void;
  resize(columns: number, rows: number): void;
  onData(listener: (data: string) => void): { dispose(): void };
  onExit(listener: (event: { exitCode: number; signal?: number }) => void): { dispose(): void };
  pause(): void;
  resume(): void;
}

export interface PtyForkOptions {
  readonly name: string;
  readonly cwd: string;
  readonly env: Readonly<Record<string, string>>;
  readonly cols: number;
  readonly rows: number;
}

export interface TerminalProcessHandle {
  write(data: string): void;
  resize(columns: number, rows: number): void;
  onData(listener: (data: string) => void): () => void;
  onExit(listener: (event: { exitCode: number; signal?: number }) => void): () => void;
  pause(): void;
  resume(): void;
  close(): Promise<void>;
  readonly receiptReady?: Promise<void>;
  /**
   * The name of the process in the terminal's foreground, read as it is asked,
   * or undefined where the platform cannot say: a Windows console reports its
   * shell whatever runs in it.
   */
  foreground?(): string | undefined;
  /**
   * The program a window's tab names: the foreground process on macOS and
   * Linux, and on Windows the shell's newest child. The last read's answer,
   * read off the event loop with the host's other terminals after the shell
   * printed or was typed into; undefined while the first read is out or after
   * a read failed.
   */
  runningProgram?(): string | undefined;
  /**
   * The same name, read once first when no window read the shell within the
   * watch's active interval, for at most `withinMs`; on a failed or late read
   * the last name stands.
   */
  settledRunningProgram?(withinMs: number): Promise<string | undefined>;
}

export interface TerminalLaunchInput {
  readonly sandboxPolicy?: SandboxPolicySelection;
  readonly strict?: boolean;
  readonly networkEgress?: OsNetworkEgress;
  readonly command?: string;
  readonly shell: string;
  readonly cwd: string;
  /**
   * The authority this shell's state belongs to, normally the bound
   * repository identity. A filesystem path is reusable — a repository can be
   * removed and an unrelated one created at the same place — so the path alone
   * is not a durable identity for history and prompt caches.
   */
  readonly stateScope: string;
  readonly environment: Readonly<Record<string, string>>;
  readonly columns: number;
  readonly rows: number;
  readonly executionPolicy?: ProviderExecutionPolicy;
  /**
   * Read-only grants beyond the shell's own: the terminal launcher a Browser
   * grant puts on `PATH`, and the runtime it starts with.
   */
  readonly additionalReadRoots?: ReadonlyArray<string>;
  /**
   * The Project's other folders. The shell reads and writes each as it does
   * `cwd`, so a person can move between a Project's folders in one terminal.
   */
  readonly extraFolders?: ReadonlyArray<string>;
}

type TerminalProcessTable = (args: ReadonlyArray<string>) => Promise<string>;

interface TerminalProcessDependencies {
  readonly spawn?: (shell: string, args: readonly string[], options: PtyForkOptions) => PtyProcess;
  readonly killProcessGroup?: (pid: number, signal: NodeJS.Signals) => void;
  /** Ends a Windows shell and every program it started. */
  readonly stopWindowsTree?: (pid: number) => Promise<WindowsProcessTreeStop>;
  /**
   * What runs in each of several shells, by process id, in one query: the
   * foreground program on macOS and Linux, the newest child on Windows.
   */
  readonly readRunningPrograms?: ReadRunningPrograms;
  readonly waitForExit?: (process: PtyProcess, timeoutMs: number) => Promise<boolean>;
  readonly processGroupExists?: (pid: number) => boolean;
  readonly gracefulTimeoutMs?: number;
  readonly receiptDirectory?: string;
  readonly processIdentity?: (pid: number) => Promise<string | undefined>;
  readonly readTerminalProcessTable?: TerminalProcessTable;
  readonly ensurePtyHelperExecutable?: () => void;
  readonly confinement?: ProcessConfinementPort;
  readonly platform?: NodeJS.Platform;
  readonly sandboxPath?: string;
  readonly temporaryDirectory?: string;
  /**
   * Base of the Octant-owned directories the confined shells keep their own
   * state in (history, prompt caches). The profile denies writes to the real
   * home, so without this an interactive zsh spends its first seconds printing
   * permission errors for `~/.zsh_history` and `~/.cache`. Each launch gets a
   * subdirectory of its own bound root; the base is never itself exposed.
   */
  readonly shellStateDirectory?: string;
  readonly networkEgress?: OsNetworkEgress;
  readonly seatbeltHomeDirectory?: string;
  readonly seatbeltUsersDirectory?: string;
}

export interface NodePtySpawnHelperLocation {
  readonly packageRoot?: string;
  readonly platform?: NodeJS.Platform;
  readonly architecture?: string;
}

export function ensureNodePtySpawnHelperExecutable(
  location: NodePtySpawnHelperLocation = {},
): void {
  const platform = location.platform ?? process.platform;
  if (platform !== "darwin") return;
  const architecture = location.architecture ?? process.arch;
  const packageRoot = location.packageRoot ?? resolveNodePtyPackageRoot();
  const nativeDirectories = [
    join(packageRoot, "build", "Release"),
    join(packageRoot, "build", "Debug"),
    join(packageRoot, "prebuilds", `${platform}-${architecture}`),
  ];
  const nativeDirectory = nativeDirectories.find((candidate) =>
    existsSync(join(candidate, "pty.node")),
  );
  if (nativeDirectory === undefined) {
    throw new Error("The node-pty native runtime is unavailable on this computer.");
  }
  const helperPath = join(nativeDirectory, "spawn-helper");
  if (!existsSync(helperPath) || !statSync(helperPath).isFile()) {
    throw new Error("The node-pty spawn helper is unavailable on this computer.");
  }
  const mode = statSync(helperPath).mode;
  if ((mode & 0o111) === 0o111) return;
  try {
    chmodSync(helperPath, mode | 0o111);
  } catch (error) {
    throw new Error("The node-pty spawn helper could not be made executable.", { cause: error });
  }
}

/**
 * What an interactive shell reads to become the person's own: its rc and
 * login files, the framework and prompt they source, and the tool homes its
 * PATH points into. Every entry is read-only and included only when it
 * exists, so the rest of the home stays enumerated as denied: a path a rc
 * sources that is not here fails at the prompt where it can be seen, instead
 * of the grant quietly widening.
 *
 * A file is named wherever a file is enough. A directory is granted only as
 * a framework or tool home that is read as a tree: a framework sources files
 * throughout it, and a version manager's shims resolve to toolchains installed
 * under it (`mise --version` through a shim needs `~/.local/share/mise/installs`
 * as well as `shims`). None of these is where a tool keeps credentials. A home that
 * shares its directory with a credential (`~/.cargo/credentials.toml`) is
 * granted by its executable subdirectory instead, and credential homes such
 * as `~/.ssh`, `~/.aws`, and `~/.config/gh` are never listed. Homebrew and
 * other prefixes outside the home are already readable.
 */
const SHELL_CONFIGURATION_HOME_PATHS: ReadonlyArray<string> = [
  // Shell rc and login files.
  ".zshenv",
  ".zprofile",
  ".zshrc",
  ".zlogin",
  ".zlogout",
  ".p10k.zsh",
  ".zimrc",
  ".zsh_plugins.txt",
  ".bashrc",
  ".bash_profile",
  ".bash_login",
  ".bash_aliases",
  ".profile",
  ".inputrc",
  ".config/starship.toml",
  ".fzf.zsh",
  ".iterm2_shell_integration.zsh",
  ".orbstack/shell",
  // Shell framework and plugin trees a rc sources from.
  ".zsh",
  ".oh-my-zsh",
  ".zim",
  ".antidote",
  ".config/zsh",
  ".config/fish",
  ".fzf",
  // Version managers and toolchain homes: executables, shims, and the
  // toolchains they resolve to.
  ".nvm",
  ".bun",
  ".cargo/env",
  ".cargo/bin",
  ".rustup",
  ".local/bin",
  ".local/share/mise",
  ".config/mise/config.toml",
  ".tool-versions",
  ".asdf",
  ".asdfrc",
  ".pyenv",
  ".rbenv",
  ".volta",
];

export function shellConfigurationReadRoots(
  homeDirectory: string,
  exists: (path: string) => boolean = existsSync,
): ReadonlyArray<string> {
  return SHELL_CONFIGURATION_HOME_PATHS.map((entry) => join(homeDirectory, entry)).filter(exists);
}

/** The variables that name a shell's character set, in the order it reads them. */
const TEXT_LOCALE_VARIABLES = ["LC_ALL", "LC_CTYPE", "LANG"] as const;

/**
 * The environment with a UTF-8 locale where it names none. An app opened from
 * the Dock or at login on macOS inherits no locale, and a shell started from it
 * reads each byte of "ø" as a character of its own. Terminal apps there set one
 * for the shell they open. `LANG` ranks below the other two, so whatever the
 * person's own shell files set still wins.
 */
function withTextLocale(
  environment: Readonly<Record<string, string>>,
  platform: NodeJS.Platform,
): Readonly<Record<string, string>> {
  if (platform !== "darwin") return environment;
  if (TEXT_LOCALE_VARIABLES.some((name) => (environment[name] ?? "") !== "")) return environment;
  return { ...environment, LANG: "en_US.UTF-8" };
}

export class TerminalProcessPort {
  readonly #ownedRoots = new Map<number, Promise<string | undefined>>();

  /** A reused PID or an exited shell cannot authorize a listener stop. */
  async ownedProcessRoots(): Promise<ReadonlySet<number>> {
    const owned = new Set<number>();
    const readIdentity = this.#dependencies.processIdentity ?? readProcessIdentity;
    for (const [pid, original] of this.#ownedRoots) {
      try {
        const expected = await original;
        if (
          expected !== undefined &&
          (await readIdentity(pid)) === expected &&
          this.#ownedRoots.get(pid) === original
        )
          owned.add(pid);
      } catch {
        // An unreadable identity is not ownership evidence.
      }
    }
    return owned;
  }

  readonly #programs: RunningProgramWatch;
  readonly #dependencies: {
    readonly spawn: NonNullable<TerminalProcessDependencies["spawn"]>;
    readonly killProcessGroup: NonNullable<TerminalProcessDependencies["killProcessGroup"]>;
    readonly stopWindowsTree: NonNullable<TerminalProcessDependencies["stopWindowsTree"]>;
    readonly readRunningPrograms: ReadRunningPrograms;
    readonly waitForExit: NonNullable<TerminalProcessDependencies["waitForExit"]>;
    readonly processGroupExists: NonNullable<TerminalProcessDependencies["processGroupExists"]>;
    readonly gracefulTimeoutMs: number;
    readonly receiptDirectory: string | undefined;
    readonly processIdentity: ((pid: number) => Promise<string | undefined>) | undefined;
    readonly ensurePtyHelperExecutable: () => void;
    readonly confinement: ProcessConfinementPort;
    readonly platform: NodeJS.Platform;
    readonly endsSessionMembers: boolean;
    readonly readTerminalProcessTable: TerminalProcessTable;
    readonly temporaryDirectory: string;
    readonly shellStateDirectory: string;
    readonly networkEgress: OsNetworkEgress;
    readonly homeDirectory: string;
  };

  constructor(dependencies: TerminalProcessDependencies = {}) {
    const platform = dependencies.platform ?? process.platform;
    // Bun's terminal is a POSIX pseudo-terminal; a Windows shell opens through
    // node-pty's ConPTY instead.
    const nativeBunPtyAvailable =
      dependencies.spawn === undefined &&
      platform !== "win32" &&
      typeof globalThis.Bun !== "undefined" &&
      typeof globalThis.Bun.Terminal === "function";
    const readTerminalProcessTable = dependencies.readTerminalProcessTable ?? readProcessTable;
    this.#dependencies = {
      spawn:
        dependencies.spawn ??
        (nativeBunPtyAvailable
          ? spawnBunPty
          : (shell, args, options) => nodePty.spawn(shell, [...args], options)),
      killProcessGroup:
        dependencies.killProcessGroup ?? ((pid, signal) => process.kill(pid, signal)),
      stopWindowsTree: dependencies.stopWindowsTree ?? stopWindowsProcessTree,
      readRunningPrograms:
        dependencies.readRunningPrograms ??
        (platform === "win32"
          ? (pids) => readNewestWindowsChildren(pids)
          : (pids) => readForegroundProgramsAsync(pids, platform)),
      waitForExit: dependencies.waitForExit ?? waitForPtyExit,
      processGroupExists: dependencies.processGroupExists ?? defaultProcessGroupExists,
      gracefulTimeoutMs: dependencies.gracefulTimeoutMs ?? 1_000,
      receiptDirectory: dependencies.receiptDirectory,
      processIdentity: dependencies.processIdentity,
      platform,
      // Only a shell this port spawned has a real terminal whose members are
      // provably its own; a supplied spawn's pid may name any process.
      endsSessionMembers: dependencies.spawn === undefined && platform === "darwin",
      readTerminalProcessTable: async (args) => {
        try {
          return await readTerminalProcessTable(args);
        } catch (error) {
          // A busy host can time out a snapshot while the terminal is still live.
          if (!(error instanceof Error && "killed" in error && error.killed === true)) throw error;
          return await readTerminalProcessTable(args);
        }
      },
      ensurePtyHelperExecutable:
        dependencies.ensurePtyHelperExecutable ??
        (dependencies.spawn !== undefined || nativeBunPtyAvailable
          ? () => undefined
          : ensureNodePtySpawnHelperExecutable),
      temporaryDirectory:
        dependencies.temporaryDirectory ??
        process.env.TMPDIR ??
        process.env.TMP ??
        process.env.TEMP ??
        tmpdir(),
      networkEgress: dependencies.networkEgress ?? "allow",
      homeDirectory: dependencies.seatbeltHomeDirectory ?? homedir(),
      shellStateDirectory:
        dependencies.shellStateDirectory ??
        join(
          dependencies.temporaryDirectory ??
            process.env.TMPDIR ??
            process.env.TMP ??
            process.env.TEMP ??
            tmpdir(),
          "octant-terminal-shell",
        ),
      confinement:
        dependencies.confinement ??
        makeProcessConfinementLive({
          platform,
          ...(dependencies.sandboxPath === undefined
            ? {}
            : { sandboxPath: dependencies.sandboxPath }),
          ...(dependencies.seatbeltHomeDirectory === undefined
            ? {}
            : { homeDirectory: dependencies.seatbeltHomeDirectory }),
          ...(dependencies.seatbeltUsersDirectory === undefined
            ? {}
            : { usersDirectory: dependencies.seatbeltUsersDirectory }),
        }),
    };
    this.#programs = createRunningProgramWatch({
      read: this.#dependencies.readRunningPrograms,
      ...(this.#dependencies.platform === "win32"
        ? { activeReadMs: WINDOWS_RUNNING_PROGRAM_READ_MS }
        : {}),
    });
  }

  start(launch: TerminalLaunchInput): TerminalProcessHandle {
    const input = {
      ...launch,
      environment: withTextLocale(launch.environment, this.#dependencies.platform),
    };
    const selection = input.sandboxPolicy ?? sandboxToolPolicy();
    const effective = selection === undefined ? input : { ...input, sandboxPolicy: selection };
    validateLaunch(input, this.#dependencies.platform);
    if (input.executionPolicy === "plan") {
      throw new ProcessConfinementError(
        "invalid-configuration",
        "Plan access cannot start a terminal.",
      );
    }
    this.#dependencies.ensurePtyHelperExecutable();
    // Windows has no Octant sandbox: a terminal there opens unconfined outside
    // Strict and is refused under Strict or a protection policy, which only
    // the sandbox could hold it to. A launch that does not say is Strict.
    if (
      this.#dependencies.platform === "win32" &&
      (selection !== undefined || input.strict !== false)
    )
      throw new ProcessConfinementError("incompatible", WINDOWS_SANDBOX_OPERATION_REFUSAL);
    const pty =
      this.#dependencies.platform === "win32"
        ? this.#spawnWindowsShell(input)
        : input.strict === false && selection === undefined
          ? this.#dependencies.spawn(
              input.shell,
              input.command === undefined ? ["-l"] : ["-lc", input.command],
              {
                name: "xterm-256color",
                cwd: input.cwd,
                env: { ...input.environment },
                cols: input.columns,
                rows: input.rows,
              },
            )
          : this.#spawnConfinedShell(effective);
    const rootIdentity = (this.#dependencies.processIdentity ?? readProcessIdentity)(pty.pid).catch(
      () => undefined,
    );
    this.#ownedRoots.set(pty.pid, rootIdentity);
    const releaseOwnership = () => {
      if (this.#ownedRoots.get(pty.pid) === rootIdentity) this.#ownedRoots.delete(pty.pid);
    };
    let receipt: OwnedProcessReceiptHandle = {
      ready: Promise.resolve(),
      remove: async () => undefined,
    };
    const receiptReady = persistProcessReceipt(
      {
        supervisor: "terminal",
        ...(this.#dependencies.receiptDirectory === undefined
          ? {}
          : { receiptDirectory: this.#dependencies.receiptDirectory }),
        processIdentity: () => rootIdentity,
      },
      `${input.cwd}:${pty.pid}`,
      pty.pid,
    )
      .then((value) => {
        receipt = value;
        return value.ready;
      })
      .catch((error) => {
        if (this.#dependencies.receiptDirectory !== undefined) {
          // A Windows shell has no process group; its tree stop ends it.
          if (this.#dependencies.platform === "win32")
            void this.#dependencies.stopWindowsTree(pty.pid);
          else
            try {
              this.#dependencies.killProcessGroup(-Math.abs(pty.pid), "SIGKILL");
            } catch {
              // The failed receipt remains a fail-closed launch failure.
            }
        }
        throw error;
      });
    // The shell's own exit, remembered: a close that comes after it must not
    // wait for an exit event that already fired, which the Windows close
    // otherwise did for a PowerShell that had run its command and exited.
    let shellExited = false;
    // Stirred from the consumer's own output listener, not one of its own: a
    // first listener on the pseudo-terminal would be handed the output held
    // back for the consumer.
    const program = this.#programs.follow(pty.pid);
    pty.onExit(() => {
      program.stop();
      shellExited = true;
      releaseOwnership();
      void this.#removeReceiptWhenReleased(pty, receiptReady, () => receipt);
    });
    let closeOperation: Promise<void> | undefined;
    const closeOwnedProcess = () =>
      (closeOperation ??= this.#close(pty, () => shellExited, rootIdentity));
    const removeSandboxOwner = registerSandboxCleanup(selection, closeOwnedProcess);
    pty.onExit(removeSandboxOwner);
    return {
      write: (data) => {
        if (Buffer.byteLength(data, "utf8") > MAX_TERMINAL_INPUT_BYTES) {
          throw new Error("Terminal input is too large.");
        }
        pty.write(data);
        program.stirred();
      },
      resize: (columns, rows) => {
        validateGeometry(columns, rows);
        pty.resize(columns, rows);
      },
      onData: (listener) => {
        const disposable = pty.onData((data) => {
          program.stirred();
          listener(data);
        });
        return () => disposable.dispose();
      },
      onExit: (listener) => {
        const disposable = pty.onExit(listener);
        return () => disposable.dispose();
      },
      pause: () => pty.pause(),
      resume: () => pty.resume(),
      foreground: () => (this.#dependencies.platform === "win32" ? undefined : pty.process),
      // Read off the event loop by the port's shared watch, which reads it
      // only after output or input and with every other terminal's.
      runningProgram: program.current,
      settledRunningProgram: program.settled,
      close: () => {
        releaseOwnership();
        return closeOwnedProcess().then(async () => {
          await receiptReady.catch(() => undefined);
          await receipt.remove();
        });
      },
      receiptReady,
    };
  }

  /**
   * A Windows terminal runs unconfined, outside Strict, at every level but
   * Plan: Windows has no sandbox Octant can use yet, and a person's own
   * terminal runs unconfined in other agent workspaces there. It opens the
   * shell Settings › Editor & terminal names with its own arguments (never POSIX `-l`), in
   * the folder, with the inherited environment the terminal service allowed.
   */
  #spawnWindowsShell(input: TerminalLaunchInput): PtyProcess {
    const args = windowsShellArguments(input.shell, input.command);
    if (args === undefined)
      throw new ProcessConfinementError(
        "invalid-configuration",
        "A Windows terminal opens Windows PowerShell, PowerShell 7 or Command Prompt.",
      );
    return this.#dependencies.spawn(input.shell, args, {
      name: "xterm-256color",
      cwd: input.cwd,
      env: { ...input.environment },
      cols: input.columns,
      rows: input.rows,
    });
  }

  #spawnConfinedShell(input: TerminalLaunchInput): PtyProcess {
    const shellState = shellStateDirectoryForRoot(
      this.#dependencies.shellStateDirectory,
      input.cwd,
      input.stateScope,
    );
    mkdirSync(shellState, { recursive: true, mode: 0o700 });
    // A fresh HOME with no .zshrc triggers zsh's first-run configuration wizard
    // on Ubuntu, which consumes keystrokes and can make the terminal appear to
    // swallow commands. Provide a minimal rc so the shell starts predictably.
    const shellRc = join(shellState, ".zshrc");
    if (!existsSync(shellRc)) {
      writeFileSync(shellRc, "# Octant-managed minimal zsh rc\nPS1='%# '\n", {
        mode: 0o600,
      });
    }
    let launch: {
      readonly command: string;
      readonly args: readonly string[];
      readonly environment?: Readonly<Record<string, string>>;
    };
    try {
      const shellDirectory = dirname(input.shell);
      launch = this.#dependencies.confinement.prepare({
        ...(input.sandboxPolicy === undefined ? {} : { sandboxPolicy: input.sandboxPolicy }),
        executable: input.shell,
        // A login shell, as the platform's own terminal opens one: the login
        // files are where PATH is assembled, and without them the tools a
        // person installed were missing from a shell that looked like theirs.
        args: input.command === undefined ? ["-l"] : ["-lc", input.command],
        boundRoot: input.cwd,
        ...(input.extraFolders === undefined || input.extraFolders.length === 0
          ? {}
          : { extraBoundRoots: input.extraFolders }),
        temporaryDirectory: this.#dependencies.temporaryDirectory,
        additionalWriteRoots: [shellState],
        networkEgress: input.networkEgress ?? this.#dependencies.networkEgress,
        allowFileReadStar: true,
        terminal: { shellStateDirectory: shellState },
        // Deny the whole shared base, not the siblings that happen to exist
        // now: another repository's state directory may be created after this
        // profile is generated, and this shell must never gain it. The allow
        // rules below re-grant only this launch's own subdirectory.
        additionalDenyReadPaths: [this.#dependencies.shellStateDirectory],
        // The base can sit under the temporary directory, whose write grant
        // would otherwise reach every sibling through that ancestor. Deny the
        // base for writes too; the own-directory grant below re-allows it.
        additionalDenyWritePaths: [this.#dependencies.shellStateDirectory],
        // Without these two links `/usr/bin/git`, `make` and `cc` cannot find
        // the developer tools a person chose, and say none are installed.
        extraRules: gitShimExtraRules(this.#dependencies.platform),
        // shellDirectory alone (e.g. /bin, /usr/local/bin) is enough for the
        // shell's own read needs; `allowFileReadStar` already grants the rest.
        // A second level up used to be included too, but for shells installed
        // directly under a top-level directory (/bin/zsh, /bin/sh) that
        // resolves to "/", which Seatbelt's confinement builder now refuses
        // as a launch root because it is an ancestor of every sensitive deny
        // path (see seatbeltProfile.ts).
        readRoots: [
          input.cwd,
          ...(input.extraFolders ?? []),
          this.#dependencies.temporaryDirectory,
          shellState,
          shellDirectory,
          // Only macOS runs the person's own shell configuration. On Linux the
          // shell's HOME is its state directory, so binding these homes would
          // widen its reads for nothing it uses.
          ...(this.#dependencies.platform === "darwin"
            ? shellConfigurationReadRoots(this.#dependencies.homeDirectory)
            : []),
          ...(input.additionalReadRoots ?? []),
        ],
      });
    } catch (error) {
      if (error instanceof ProcessConfinementError) throw error;
      throw new ProcessConfinementError(
        "incompatible",
        "Terminal Seatbelt confinement could not be prepared.",
      );
    }
    const baseEnv = shellStateEnvironment(shellState);
    return this.#dependencies.spawn(launch.command, launch.args, {
      name: "xterm-256color",
      cwd: input.cwd,
      env: {
        ...baseEnv,
        ...input.environment,
        ...launch.environment,
        ...(this.#dependencies.platform === "darwin" ? {} : { HOME: shellState }),
      },
      cols: input.columns,
      rows: input.rows,
    });
  }

  async reconcile(): Promise<void> {
    // A Windows terminal left by a crashed host is stopped with its tree, and
    // one that cannot be shown stopped keeps its receipt rather than holding
    // up the start: the negated-pid signal below reaches nothing there.
    if (this.#dependencies.platform === "win32")
      return await reconcileWindowsProcessReceipts({
        supervisor: "terminal",
        ...(this.#dependencies.receiptDirectory === undefined
          ? {}
          : { receiptDirectory: this.#dependencies.receiptDirectory }),
        ...(this.#dependencies.processIdentity === undefined
          ? {}
          : { processIdentity: this.#dependencies.processIdentity }),
        stopTree: this.#dependencies.stopWindowsTree,
      });
    await reconcileProcessReceipts({
      supervisor: "terminal",
      ...(this.#dependencies.receiptDirectory === undefined
        ? {}
        : { receiptDirectory: this.#dependencies.receiptDirectory }),
      ...(this.#dependencies.processIdentity === undefined
        ? {}
        : { processIdentity: this.#dependencies.processIdentity }),
      processGroupExists: this.#dependencies.processGroupExists,
      ...(this.#dependencies.killProcessGroup === undefined
        ? {}
        : {
            killProcessGroup: (pid, signal) =>
              this.#dependencies.killProcessGroup(-Math.abs(pid), signal),
          }),
      shutdownTimeoutMs: this.#dependencies.gracefulTimeoutMs,
    });
  }

  async #close(
    pty: PtyProcess,
    shellExited: () => boolean,
    rootIdentity: Promise<string | undefined>,
  ): Promise<void> {
    if (this.#dependencies.platform === "win32")
      return await this.#closeWindowsTree(pty, shellExited);
    // The shell gives every job a process group of its own, so ending the
    // shell's group left a job that had outlived its parent running: measured
    // on macOS 27, a command's orphaned child survived the close. Every
    // process whose controlling terminal is this shell's belongs to its
    // session, and nothing else can hold that terminal, so they are read
    // while the shell still runs and ended once its group is gone. Linux needs
    // none of this: the capsule's PID namespace ends with the shell.
    const read = this.#dependencies.readTerminalProcessTable;
    let members: ReadonlyArray<TerminalSessionMember> | undefined = [];
    try {
      if (this.#dependencies.endsSessionMembers && !shellExited())
        members = await readTerminalSessionMembers(pty.pid, await rootIdentity, read);
    } catch (error) {
      await this.#closeProcessGroup(pty, shellExited);
      throw error;
    }
    if (members === undefined)
      throw new Error("Terminal ownership could not be verified before ending its jobs.");
    try {
      await this.#closeProcessGroup(pty, shellExited);
    } finally {
      const failures: unknown[] = [];
      for (const member of members) {
        try {
          await endTerminalSessionMember(member, read);
        } catch (error) {
          failures.push(error);
        }
      }
      if (failures.length > 0) throw new AggregateError(failures, "Terminal session did not stop.");
    }
  }

  /**
   * Windows has no process groups, so the stop ends the shell and every
   * program it started through the tree stop, where a signal to the negated
   * pid reached nothing.
   */
  async #closeWindowsTree(pty: PtyProcess, shellExited: () => boolean): Promise<void> {
    // A shell that already exited has no tree left to reach: taskkill finds
    // children through their parent, which is gone.
    if (shellExited()) return;
    const stopped = await this.#dependencies.stopWindowsTree(pty.pid);
    if (stopped === "failed") throw new Error("Terminal process tree did not stop.");
    // Judged by the shell's pid, not ConPTY's exit event: measured on
    // windows-2025, the event for a PowerShell that had already ended came
    // about 25 seconds later, while the process itself was gone at once.
    if (!(await this.#waitForProcessGroupExit(pty.pid)))
      throw new Error("Terminal process tree did not exit.");
  }

  async #closeProcessGroup(pty: PtyProcess, shellExited: () => boolean): Promise<void> {
    const groupId = -Math.abs(pty.pid);
    if (!signalProcessGroupIfPresent(this.#dependencies.killProcessGroup, groupId, "SIGTERM"))
      return;
    // Remember when the shell itself has already exited so escalating to
    // SIGKILL for a lingering process-group child does not call waitForExit a
    // second time on a PTY whose exit event already fired.
    let ptyExited =
      shellExited() ||
      (await this.#dependencies.waitForExit(pty, this.#dependencies.gracefulTimeoutMs));
    if (ptyExited && (await this.#waitForProcessGroupExit(pty.pid))) return;
    if (!signalProcessGroupIfPresent(this.#dependencies.killProcessGroup, groupId, "SIGKILL"))
      return;
    if (!ptyExited) {
      ptyExited =
        shellExited() ||
        (await this.#dependencies.waitForExit(pty, this.#dependencies.gracefulTimeoutMs));
    }
    if (!ptyExited || !(await this.#waitForProcessGroupExit(pty.pid))) {
      throw new Error("Terminal process group did not exit.");
    }
  }

  async #removeReceiptWhenReleased(
    pty: PtyProcess,
    receiptReady: Promise<void>,
    getReceipt: () => OwnedProcessReceiptHandle,
  ): Promise<void> {
    try {
      await receiptReady;
      if (await this.#waitForProcessGroupExit(pty.pid)) await getReceipt().remove();
    } catch {
      // Receipt creation failed closed; there is no durable handle to remove.
    }
  }

  async #waitForProcessGroupExit(pid: number): Promise<boolean> {
    const deadline = Date.now() + this.#dependencies.gracefulTimeoutMs;
    while (this.#dependencies.processGroupExists(pid)) {
      if (Date.now() >= deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return true;
  }
}

/**
 * Derives the shell-state directory of one bound root. Shell history and prompt
 * caches carry the command lines typed against that root, so they belong to the
 * authority scope that produced them: a shell confined to one repository must
 * not read or write the state of a shell confined to another. Only this
 * subdirectory is granted to the launch; the shared base never is.
 *
 * The key combines the caller's authority scope with the resolved path. The
 * path alone is reusable — remove a repository and create an unrelated one in
 * its place and the new shell would inherit the old one's history — so the
 * scope is what makes the identity durable.
 */
function shellStateDirectoryForRoot(base: string, cwd: string, scope: string): string {
  const resolved = resolve(cwd);
  let identity = resolved;
  try {
    identity = realpathSync(resolved);
  } catch {
    // A root the Seatbelt profile will reject anyway still gets its own scope.
  }
  return join(
    base,
    createHash("sha256").update(scope).update("\u0000").update(identity).digest("hex").slice(0, 16),
  );
}

function spawnBunPty(shell: string, args: readonly string[], options: PtyForkOptions): PtyProcess {
  const dataListeners = new Set<(data: string) => void>();
  const exitListeners = new Set<(event: { exitCode: number; signal?: number }) => void>();
  const decoder = new TextDecoder();
  const pendingOutput: string[] = [];
  let pendingBytes = 0;
  let paused = false;
  let exitEvent: { exitCode: number; signal?: number } | undefined;
  let terminal: Bun.Terminal | undefined;

  const enqueuePending = (data: string): void => {
    const bytes = Buffer.byteLength(data, "utf8");
    if (bytes >= MAX_PENDING_PTY_OUTPUT_BYTES) {
      pendingOutput.length = 0;
      const tail = tailUtf8Bytes(data, MAX_PENDING_PTY_OUTPUT_BYTES);
      pendingOutput.push(tail);
      pendingBytes = Buffer.byteLength(tail, "utf8");
      return;
    }
    pendingOutput.push(data);
    pendingBytes += bytes;
    while (pendingBytes > MAX_PENDING_PTY_OUTPUT_BYTES && pendingOutput.length > 1) {
      const dropped = pendingOutput.shift();
      if (dropped === undefined) break;
      pendingBytes -= Buffer.byteLength(dropped, "utf8");
    }
  };
  const publishData = (data: string): void => {
    if (data.length === 0) return;
    if (paused || dataListeners.size === 0) {
      enqueuePending(data);
      return;
    }
    for (const listener of dataListeners) listener(data);
  };
  const flushOutput = (): void => {
    if (paused || dataListeners.size === 0 || pendingOutput.length === 0) return;
    const data = pendingOutput.splice(0).join("");
    pendingBytes = 0;
    for (const listener of dataListeners) listener(data);
  };
  const subprocess = Bun.spawn([shell, ...args], {
    cwd: options.cwd,
    detached: true,
    env: { ...options.env, TERM: options.name },
    terminal: {
      cols: options.cols,
      rows: options.rows,
      name: options.name,
      data: (_terminal, data) => publishData(decoder.decode(data, { stream: true })),
    },
    onExit: (_subprocess, exitCode, signalCode) => {
      const trailing = decoder.decode();
      if (trailing.length > 0) publishData(trailing);
      // Bun reports the terminating signal by name; the port keeps node-pty's
      // numeric form so both runtimes publish the same exit event.
      const signal = typeof signalCode === "string" ? osConstants.signals[signalCode] : signalCode;
      exitEvent = {
        exitCode: exitCode ?? 1,
        ...(signal === null || signal === undefined ? {} : { signal }),
      };
      for (const listener of exitListeners) listener(exitEvent);
      terminal?.close();
    },
  });
  terminal = subprocess.terminal;
  if (terminal === undefined) {
    subprocess.kill("SIGKILL");
    throw new Error("The Bun terminal runtime is unavailable.");
  }

  return {
    pid: subprocess.pid,
    get process(): string | undefined {
      return exitEvent === undefined ? readForegroundProcessName(subprocess.pid) : undefined;
    },
    write: (data) => {
      terminal!.write(data);
    },
    resize: (columns, rows) => terminal!.resize(columns, rows),
    onData: (listener) => {
      dataListeners.add(listener);
      flushOutput();
      return { dispose: () => dataListeners.delete(listener) };
    },
    onExit: (listener) => {
      exitListeners.add(listener);
      if (exitEvent !== undefined) queueMicrotask(() => listener(exitEvent!));
      return { dispose: () => exitListeners.delete(listener) };
    },
    pause: () => {
      paused = true;
    },
    resume: () => {
      paused = false;
      flushOutput();
    },
  };
}

function tailUtf8Bytes(value: string, maxBytes: number): string {
  const bytes = Buffer.from(value, "utf8");
  if (bytes.length <= maxBytes) return value;
  let start = bytes.length - maxBytes;
  while (start < bytes.length && ((bytes[start] ?? 0) & 0xc0) === 0x80) start += 1;
  return bytes.subarray(start).toString("utf8");
}

function normalizeForegroundProcessName(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return undefined;
  const name = posix.basename(trimmed).replace(/^-/, "");
  return name.length > 0 ? name : undefined;
}

/**
 * The program in the foreground of each of several POSIX terminals, by the
 * shell's process id, read without blocking: on Linux from `/proc`, on macOS
 * with at most two `ps` runs for all of them, never one per terminal. A `ps`
 * that fails or times out rejects the read, so the names last read stand.
 */
export async function readForegroundProgramsAsync(
  pids: ReadonlyArray<number>,
  platform: NodeJS.Platform,
): Promise<ReadonlyMap<number, string | undefined>> {
  const answers = new Map<number, string | undefined>();
  const valid = pids.filter((pid) => Number.isSafeInteger(pid) && pid > 0);
  if (platform === "linux") {
    await Promise.all(
      valid.map(async (pid) => {
        try {
          const stat = await readFile(`/proc/${pid}/stat`, "utf8");
          const closeParen = stat.lastIndexOf(")");
          if (closeParen === -1) return;
          const fields = stat
            .slice(closeParen + 1)
            .trim()
            .split(/\s+/);
          const tpgid = Number(fields[5]);
          if (!Number.isSafeInteger(tpgid) || tpgid < 1) return;
          answers.set(
            pid,
            normalizeForegroundProcessName(await readFile(`/proc/${tpgid}/comm`, "utf8")),
          );
        } catch {
          // An unreadable shell names nothing.
        }
      }),
    );
    return answers;
  }
  if (platform !== "darwin" || valid.length === 0) return answers;
  const ps = async (args: ReadonlyArray<string>) => {
    const { stdout } = await execFileAsync("/bin/ps", [...args], {
      encoding: "utf8",
      timeout: 1_000,
      maxBuffer: 256 * 1024,
    });
    return stdout;
  };
  const shells = await ps(["-o", "pid=,tpgid=,tty=,comm=", "-p", valid.join(",")]);
  const waiting: Array<{ readonly pid: number; readonly tpgid: number; readonly tty: string }> = [];
  for (const line of shells.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
    if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) continue;
    const pid = Number(match[1]);
    const tpgid = Number(match[2]);
    if (!valid.includes(pid) || !Number.isSafeInteger(tpgid) || tpgid < 1) continue;
    if (tpgid === pid) answers.set(pid, normalizeForegroundProcessName(match[4] ?? ""));
    else if (/^ttys\d+$/.test(match[3])) waiting.push({ pid, tpgid, tty: match[3] });
  }
  if (waiting.length === 0) return answers;
  // Every process on those terminals at once: the foreground group's leader,
  // or a member when the leader already exited.
  const members = await ps([
    "-t",
    [...new Set(waiting.map((shell) => shell.tty))].join(","),
    "-o",
    "pid=,pgid=,comm=",
  ]);
  const rows: Array<{ readonly pid: number; readonly pgid: number; readonly comm: string }> = [];
  for (const line of members.split("\n")) {
    const member = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(line);
    if (member?.[1] === undefined || member[2] === undefined || member[3] === undefined) continue;
    rows.push({ pid: Number(member[1]), pgid: Number(member[2]), comm: member[3] });
  }
  for (const shell of waiting) {
    const leader =
      rows.find((row) => row.pid === shell.tpgid) ?? rows.find((row) => row.pgid === shell.tpgid);
    if (leader !== undefined) answers.set(shell.pid, normalizeForegroundProcessName(leader.comm));
  }
  return answers;
}

/**
 * Reads the foreground process name of a POSIX PTY session leader so Bun PTYs
 * report `.process` the same way node-pty does and `octant_terminal` can detect
 * when a shell returns to its prompt after Ctrl-C.
 */
function readForegroundProcessName(
  pid: number,
  platform: NodeJS.Platform = process.platform,
): string | undefined {
  if (!Number.isSafeInteger(pid) || pid < 1) return undefined;
  if (platform === "linux") {
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
      const closeParen = stat.lastIndexOf(")");
      if (closeParen === -1) return undefined;
      const fields = stat
        .slice(closeParen + 1)
        .trim()
        .split(/\s+/);
      const tpgid = Number(fields[5]);
      if (!Number.isSafeInteger(tpgid) || tpgid < 1) return undefined;
      return normalizeForegroundProcessName(readFileSync(`/proc/${tpgid}/comm`, "utf8"));
    } catch {
      return undefined;
    }
  }
  if (platform !== "darwin") return undefined;
  try {
    const shell = spawnSync("/bin/ps", ["-o", "tpgid=,tty=,comm=", "-p", String(pid)], {
      encoding: "utf8",
      timeout: 1_000,
      maxBuffer: 64 * 1024,
    });
    if (shell.status !== 0) return undefined;
    const match = /^\s*(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(shell.stdout.trim());
    if (match?.[1] === undefined || match[2] === undefined || match[3] === undefined) {
      return undefined;
    }
    const tpgid = Number(match[1]);
    if (!Number.isSafeInteger(tpgid) || tpgid < 1) return undefined;
    if (tpgid === pid) return normalizeForegroundProcessName(match[3]);
    const foreground = spawnSync("/bin/ps", ["-o", "comm=", "-p", String(tpgid)], {
      encoding: "utf8",
      timeout: 1_000,
      maxBuffer: 64 * 1024,
    });
    if (foreground.status === 0) {
      const direct = normalizeForegroundProcessName(foreground.stdout);
      if (direct !== undefined) return direct;
    }
    const tty = match[2];
    if (!/^ttys\d+$/.test(tty)) return undefined;
    const members = spawnSync("/bin/ps", ["-t", tty, "-o", "pgid=,comm="], {
      encoding: "utf8",
      timeout: 1_000,
      maxBuffer: 64 * 1024,
    });
    if (members.status !== 0) return undefined;
    for (const line of members.stdout.split("\n")) {
      const member = /^\s*(\d+)\s+(.+?)\s*$/.exec(line);
      if (member?.[1] !== undefined && member[2] !== undefined && Number(member[1]) === tpgid) {
        return normalizeForegroundProcessName(member[2]);
      }
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * A host-owned pseudo-terminal for a short program Octant drives itself, such
 * as a provider's own sign-in command that refuses to run without a terminal.
 * It is not a person's shell and carries no confinement, so it is never handed
 * a model's input.
 */
export function spawnHostPty(
  command: string,
  args: readonly string[],
  options: PtyForkOptions,
): PtyProcess {
  if (typeof globalThis.Bun !== "undefined" && typeof globalThis.Bun.Terminal === "function") {
    return spawnBunPty(command, args, options);
  }
  ensureNodePtySpawnHelperExecutable();
  return nodePty.spawn(command, [...args], options);
}

function resolveNodePtyPackageRoot(): string {
  const entry = fileURLToPath(import.meta.resolve("node-pty"));
  return resolve(dirname(entry), "..");
}

function validateLaunch(input: TerminalLaunchInput, platform: NodeJS.Platform): void {
  const paths = platform === "win32" ? win32 : posix;
  if (
    input.command !== undefined &&
    (input.command.includes("\0") ||
      Buffer.byteLength(input.command, "utf8") > MAX_TERMINAL_INPUT_BYTES)
  )
    throw new Error("Terminal command is invalid.");
  if (!paths.isAbsolute(input.shell) || !paths.isAbsolute(input.cwd))
    throw new Error("Terminal launch is invalid.");
  validateGeometry(input.columns, input.rows);
  // Lowercase names are allowed: outside Strict a provider terminal takes the
  // person's own environment, and `http_proxy` or `no_proxy` there kept the
  // terminal from starting at all. A credential's own name stays uppercase,
  // which TerminalService checks before it reaches this boundary.
  for (const [name, value] of Object.entries(input.environment)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name) || value.includes("\0"))
      throw new Error("Terminal environment is invalid.");
  }
}

function validateGeometry(columns: number, rows: number): void {
  if (
    !Number.isSafeInteger(columns) ||
    columns < 1 ||
    columns > MAX_TERMINAL_COLUMNS ||
    !Number.isSafeInteger(rows) ||
    rows < 1 ||
    rows > MAX_TERMINAL_ROWS
  ) {
    throw new Error("Terminal geometry is invalid.");
  }
}

async function waitForPtyExit(pty: PtyProcess, timeoutMs: number): Promise<boolean> {
  return await new Promise<boolean>((resolve) => {
    let settled = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let disposable: { dispose(): void } | undefined;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);
      disposable?.dispose();
      resolve(value);
    };
    disposable = pty.onExit(() => finish(true));
    if (settled) disposable.dispose();
    else timeout = setTimeout(() => finish(false), timeoutMs);
  });
}

interface TerminalSessionMember {
  readonly pid: number;
  readonly processIdentity: string;
}

async function readTerminalSessionMembers(
  shellPid: number,
  shellIdentity: string | undefined,
  read: TerminalProcessTable,
): Promise<ReadonlyArray<TerminalSessionMember> | undefined> {
  const members: Array<TerminalSessionMember & { readonly terminal: string }> = [];
  // Take the shell and jobs in one snapshot, while the shell still owns the tty.
  for (const line of (await read(["-ax", "-o", "pid=,pgid=,tty=,lstart="])).split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(ttys\d+)\s+(\S.*?)\s*$/.exec(line);
    if (
      match?.[1] !== undefined &&
      match[2] !== undefined &&
      match[3] !== undefined &&
      match[4] !== undefined
    )
      members.push({
        pid: Number(match[1]),
        terminal: match[3],
        processIdentity: darwinProcessIdentity(match[1], match[2], match[4]),
      });
  }
  const shell = members.find((member) => member.pid === shellPid);
  if (shell === undefined) return [];
  if (shell.processIdentity !== shellIdentity) return undefined;
  return members.filter((member) => member.pid !== shellPid && member.terminal === shell.terminal);
}

/** Ends a member only while its pid still names the process that was read. */
async function endTerminalSessionMember(
  member: TerminalSessionMember,
  read: TerminalProcessTable,
): Promise<void> {
  let observation: string;
  try {
    observation = await read(["-o", "pid=,pgid=,lstart=", "-p", String(member.pid)]);
  } catch (error) {
    try {
      process.kill(member.pid, 0);
    } catch (signalError) {
      if ((signalError as NodeJS.ErrnoException).code === "ESRCH") return;
    }
    throw error;
  }
  const match = /^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/.exec(observation);
  if (match?.[1] !== String(member.pid) || match[2] === undefined || match[3] === undefined)
    throw new Error("Terminal job identity could not be observed.");
  if (darwinProcessIdentity(match[1], match[2], match[3]) !== member.processIdentity) return;
  try {
    process.kill(member.pid, "SIGKILL");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
  }
}

async function readProcessTable(args: ReadonlyArray<string>): Promise<string> {
  const { stdout } = await execFileAsync("/bin/ps", [...args], {
    timeout: 2_000,
    maxBuffer: 256 * 1024,
  });
  return stdout;
}

function defaultProcessGroupExists(pid: number): boolean {
  try {
    process.kill(process.platform === "win32" ? pid : -pid, 0);
    return true;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ESRCH") return false;
    if (code === "EPERM") return true;
    throw error;
  }
}

function signalProcessGroupIfPresent(
  killProcessGroup: (pid: number, signal: NodeJS.Signals) => void,
  pid: number,
  signal: NodeJS.Signals,
): boolean {
  try {
    killProcessGroup(pid, signal);
    return true;
  } catch (error) {
    if (nothingLeftToSignal(error, pid)) return false;
    throw error;
  }
}
