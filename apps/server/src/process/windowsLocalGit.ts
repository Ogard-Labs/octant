import { isUtf8 } from "node:buffer";
import { execFile } from "node:child_process";
import { lstatSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { win32 } from "node:path";
import { windowsNativePath } from "@octant/domain/windows-confinement-policy";
import { gitLinkedWorktreeMetadataPaths } from "./gitSeatbeltLaunch";
import { sandboxToolPolicy } from "./sandboxRuntimePolicy";
import { ProcessConfinementError } from "./seatbeltProfile";
import {
  buildWindowsConfinedLaunch,
  resolvePackagedWindowsConfineLauncher,
} from "./windowsConfinement";
import { WindowsConfinementLeaseStore } from "./windowsConfinementRecovery";
import { WINDOWS_PROCESS_ENVIRONMENT_NAMES } from "./windowsEnvironment";

interface WindowsGitRuntime {
  readonly launcherPath: string;
  readonly leaseStore: WindowsConfinementLeaseStore;
  readonly recovered: Promise<boolean>;
}

let runtime: WindowsGitRuntime | undefined;

/** The Windows host owns this profile exclusively. Keep Git leases apart from provider leases. */
export function configureWindowsLocalGit(dataDirectory: string): void {
  if (process.platform !== "win32") return;
  const launcherPath = resolvePackagedWindowsConfineLauncher();
  if (launcherPath === undefined) return;
  const leaseStore = new WindowsConfinementLeaseStore({
    leaseDirectory: win32.join(dataDirectory, "windows-git-leases"),
  });
  runtime = {
    launcherPath,
    leaseStore,
    recovered: leaseStore.recoverAll().then(
      () => true,
      () => false,
    ),
  };
}

interface WindowsGitCommand {
  readonly args: ReadonlyArray<string>;
  readonly signal: AbortSignal;
  readonly maxBuffer: number;
  readonly writable?: boolean;
  readonly temporaryDirectory?: string;
  readonly gitExecutable?: string;
  readonly additionalWriteRoots?: ReadonlyArray<string>;
  readonly environment?: Readonly<Record<string, string>>;
  readonly stdin?: string;
  readonly current?: () => boolean;
}

interface WindowsGitResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly utf8Valid: boolean;
  readonly truncated: boolean;
}

function refused(message: string): WindowsGitResult {
  return { exitCode: -1, stdout: "", stderr: message, utf8Valid: true, truncated: false };
}

/** Windows cannot grant the POSIX read-everywhere profile to a Git process. */
export async function runWindowsLocalGit(input: WindowsGitCommand): Promise<WindowsGitResult> {
  const host = runtime;
  if (host === undefined) return refused("Octant's packaged Windows Git launcher is unavailable.");
  if (sandboxToolPolicy() !== undefined)
    return refused("This operation cannot run inside the Windows Strict sandbox.");
  if (!(await host.recovered)) return refused("Windows Git sandbox recovery is unavailable.");
  if (input.signal.aborted || input.current?.() === false) return refused("Git was cancelled.");
  const checkout = input.args[0] === "-C" ? input.args[1] : undefined;
  const requestedRoot = checkout === undefined ? undefined : windowsNativePath(checkout);
  if (requestedRoot === undefined)
    return refused("A Windows Git operation needs an authorized checkout.");
  const executable = resolveWindowsGit(input.gitExecutable);
  if (executable === undefined) return refused("Git for Windows is unavailable.");

  let scratch: string | undefined;
  let keepScratch = false;
  try {
    const root = windowsNativePath(realpathSync.native(requestedRoot));
    if (root === undefined || root.toLowerCase() !== requestedRoot.toLowerCase())
      return refused("This Windows Git operation needs a repository in the selected folder.");
    const marker = lstatSync(win32.join(root, ".git"));
    const writable = input.writable === true;
    const linked = marker.isFile()
      ? gitLinkedWorktreeMetadataPaths(root, { windowsLauncherPath: host.launcherPath, writable })
      : undefined;
    if (!marker.isDirectory() && (linked?.readPaths.length ?? 0) === 0)
      return refused("This Windows Git operation cannot verify the selected checkout's metadata.");
    const temporary = realpathSync.native(input.temporaryDirectory ?? tmpdir());
    scratch = mkdtempSync(win32.join(temporary, "octant-git-"));
    const globalConfig = win32.join(scratch, "gitconfig");
    writeFileSync(globalConfig, "", { flag: "wx" });
    const additionalWriteRoots = [
      ...(input.additionalWriteRoots ?? []),
      ...(linked?.writePaths ?? []),
    ];
    const launch = buildWindowsConfinedLaunch(
      {
        executable,
        args: [
          "-c",
          `safe.directory=${root.replaceAll("\\", "/")}`,
          "-c",
          "core.fsmonitor=false",
          "-C",
          root,
          ...input.args.slice(2),
        ],
        boundRoot: root,
        writeBoundRoot: writable,
        temporaryDirectory: scratch,
        networkEgress: "none",
        allowProcessExec: writable,
        allowProcessFork: writable,
        ownAccountAccess: "none",
        ...(linked === undefined ? {} : { readRoots: linked.readPaths }),
        ...(additionalWriteRoots.length === 0 ? {} : { additionalWriteRoots }),
      },
      host,
    );
    try {
      if (input.signal.aborted || input.current?.() === false) return refused("Git was cancelled.");
      const system = Object.fromEntries(
        Object.entries(process.env).flatMap(([name, value]) =>
          value !== undefined && WINDOWS_PROCESS_ENVIRONMENT_NAMES.has(name.toUpperCase())
            ? [[name.toUpperCase(), value]]
            : [],
        ),
      );
      const environment: NodeJS.ProcessEnv = {
        ...system,
        ...input.environment,
        PATH: win32.dirname(executable),
        HOME: scratch,
        TEMP: scratch,
        TMP: scratch,
        GIT_CONFIG_GLOBAL: globalConfig,
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_OPTIONAL_LOCKS: "0",
        GIT_TERMINAL_PROMPT: "0",
        GIT_NO_LAZY_FETCH: "1",
      };
      const { stdin } = input;
      return await new Promise<WindowsGitResult>((resolve) => {
        let result: WindowsGitResult | undefined;
        let closed = false;
        const child = execFile(
          launch.command,
          [...launch.args],
          {
            encoding: "buffer",
            env: environment,
            shell: false,
            windowsHide: true,
            maxBuffer: input.maxBuffer,
            signal: input.signal,
          },
          (error, stdout, stderr) => {
            result = {
              exitCode: error === null ? 0 : typeof error.code === "number" ? error.code : -1,
              stdout: stdout.toString("utf8"),
              stderr: stderr.toString("utf8"),
              utf8Valid: isUtf8(stdout),
              truncated: error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER",
            };
            // Abort may call back before the process has actually closed.
            if (closed) resolve(result);
          },
        );
        child.once("close", () => {
          closed = true;
          if (result !== undefined) resolve(result);
        });
        if (child.pid !== undefined) launch.onSpawned?.(child.pid);
        child.stdin?.on("error", () => {});
        child.stdin?.end(stdin);
      });
    } finally {
      keepScratch = true;
      await launch.verifyCleanup?.();
      keepScratch = false;
    }
  } catch (error) {
    return refused(
      error instanceof ProcessConfinementError
        ? error.message
        : "The Windows Git operation could not complete.",
    );
  } finally {
    if (scratch !== undefined && !keepScratch) {
      try {
        rmSync(scratch, { recursive: true, force: true });
      } catch {
        // The lease is already clean. A locked temporary file must not turn
        // a successful Git write into an apparent failure the caller retries.
      }
    }
  }
}

const WINDOWS_GIT_TOOLCHAINS = ["ucrt64", "mingw64", "mingw32"];

/** Git's cmd and bin shims need to start another process. Use the installed runtime binary. */
function resolveWindowsGit(explicit: string | undefined): string | undefined {
  const roots = (process.env.Path ?? process.env.PATH ?? "")
    .split(";")
    .map((path) => path.replace(/^"(.*)"$/u, "$1"))
    .filter((path) => windowsNativePath(path) !== undefined);
  for (const folder of [process.env.ProgramFiles, process.env["ProgramFiles(x86)"]]) {
    if (folder !== undefined) roots.push(win32.join(folder, "Git", "cmd"));
  }
  const candidates =
    explicit === undefined
      ? roots.flatMap((directory) => {
          const install = win32.dirname(directory);
          return [
            ...(["cmd", "bin"].includes(win32.basename(directory).toLowerCase())
              ? WINDOWS_GIT_TOOLCHAINS.map((arch) => win32.join(install, arch, "bin", "git.exe"))
              : []),
            win32.join(directory, "git.exe"),
          ];
        })
      : [explicit];
  for (const candidate of candidates) {
    if (windowsNativePath(candidate) === undefined) continue;
    try {
      const path = windowsNativePath(realpathSync.native(candidate));
      if (path === undefined || !lstatSync(path).isFile()) continue;
      const directory = win32.dirname(path);
      const binaryFolder = win32.basename(directory).toLowerCase();
      const toolchain = win32.basename(win32.dirname(directory)).toLowerCase();
      if (
        binaryFolder === "cmd" ||
        (binaryFolder === "bin" && !WINDOWS_GIT_TOOLCHAINS.includes(toolchain))
      )
        continue;
      return path;
    } catch {
      // Git is absent at this installation's location.
    }
  }
  return undefined;
}
