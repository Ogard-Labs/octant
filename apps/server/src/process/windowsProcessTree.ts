import { spawn } from "node:child_process";
import { win32 } from "node:path";

export type WindowsProcessTreeStop = "stopped" | "absent" | "failed";

/**
 * Ends a process and every process it started, on Windows. Windows has no
 * process groups: the POSIX stop (a signal to the negated pid) has no Windows
 * form, and `ChildProcess.kill` there ends only the root, so a provider's
 * shell command and the programs it started outlived the provider they
 * belonged to. `taskkill /T` follows the parent links down from the root and
 * `/F` ends each process without asking, the stop the GitHub ports already
 * use. It runs from System32 by absolute path, never a `taskkill` found on
 * PATH, and through no shell.
 *
 * The answer is the tree's state: `absent` when the root had already exited
 * (taskkill's exit code 128), `failed` when taskkill could not run or refused.
 */
export function stopWindowsProcessTree(
  pid: number,
  environment: NodeJS.ProcessEnv = process.env,
  timeoutMs = WINDOWS_TREE_STOP_TIMEOUT_MS,
): Promise<WindowsProcessTreeStop> {
  if (!Number.isSafeInteger(pid) || pid < 1) return Promise.resolve("failed");
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(
        windowsSystemProgram("taskkill.exe", environment),
        ["/PID", String(pid), "/T", "/F"],
        {
          shell: false,
          stdio: "ignore",
          windowsHide: true,
        },
      );
    } catch {
      resolve("failed");
      return;
    }
    // A stop that does not answer is a failed stop, so no caller (a host
    // starting up, a tool call) waits on it without end.
    const timer = setTimeout(() => {
      child.kill();
      resolve("failed");
    }, timeoutMs);
    child.once("error", () => {
      clearTimeout(timer);
      resolve("failed");
    });
    child.once("exit", (code) => {
      clearTimeout(timer);
      resolve(code === 0 ? "stopped" : code === 128 ? "absent" : "failed");
    });
  });
}

/** How long a tree stop may take before it counts as failed. */
export const WINDOWS_TREE_STOP_TIMEOUT_MS = 10_000;

/**
 * A program in the Windows system folder, by absolute path. `SystemRoot` is
 * set for every Windows process; a host without it falls back to the
 * folder every Windows install uses.
 */
export function windowsSystemProgram(
  name: string,
  environment: NodeJS.ProcessEnv = process.env,
): string {
  return win32.join(
    environment.SystemRoot ?? environment.SYSTEMROOT ?? "C:\\Windows",
    "System32",
    name,
  );
}

/**
 * Stops a launch's whole tree and answers whether that is confirmed: the tree
 * stop ran (or found the root already gone) and the root's exit was seen
 * within `waitMs`. Anything else is `uncertain`, and the caller keeps the
 * launch's ownership receipt, so a restarted host still finds and stops a
 * tree a failed stop left running.
 */
export async function stopWindowsTreeConfirmed(
  pid: number,
  exited: Promise<void>,
  stop: (pid: number) => Promise<WindowsProcessTreeStop>,
  waitMs: number,
): Promise<"stopped" | "uncertain"> {
  const stopped = await stop(pid).catch(() => "failed" as const);
  if (stopped === "failed") return "uncertain";
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ended = await Promise.race([
    exited.then(() => true),
    new Promise<boolean>((resolve) => {
      timer = setTimeout(() => resolve(false), waitMs);
      timer.unref?.();
    }),
  ]);
  if (timer !== undefined) clearTimeout(timer);
  return ended ? "stopped" : "uncertain";
}

/** How long reading a shell's newest child may take before the read fails. */
export const WINDOWS_CHILD_READ_TIMEOUT_MS = 2_000;

/**
 * How often a Windows host reads the programs in watched terminals, at most.
 * Each read starts a PowerShell that queries CIM, which takes most of a
 * second and a core's worth of work on a typical machine, where `ps` takes a
 * few milliseconds; reading every second while a person types would keep one
 * running nearly all the time. A tab's name lags a started program by up to
 * this long, and a close still reads the shell once before it asks.
 */
export const WINDOWS_RUNNING_PROGRAM_READ_MS = 5_000;

/**
 * The name of the newest live process each Windows shell started, without
 * `.exe`, by the shell's process id; a shell with none, or a read that failed,
 * names nothing. A Windows console reports its shell whatever runs in it, so
 * a terminal's tab cannot name the running program the way a POSIX terminal's
 * foreground group does; the shell's newest child is the program the person
 * last started there.
 *
 * One query answers every shell. It asks the system's own PowerShell, from
 * System32 by absolute path and through no other shell, for the host's own
 * process list; nothing leaves the computer. A read that does not answer
 * within the timeout, or fails, rejects, so the names last read stand. It
 * settles on `close`, once the output is all read: on `exit` the last line
 * could still be in the pipe.
 */
export function readNewestWindowsChildren(
  pids: ReadonlyArray<number>,
  environment: NodeJS.ProcessEnv = process.env,
  timeoutMs = WINDOWS_CHILD_READ_TIMEOUT_MS,
): Promise<ReadonlyMap<number, string | undefined>> {
  const shells = [...new Set(pids.filter((pid) => Number.isSafeInteger(pid) && pid > 0))];
  if (shells.length === 0) return Promise.resolve(new Map());
  const filter = shells.map((pid) => `ParentProcessId=${String(pid)}`).join(" OR ");
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(
        windowsSystemProgram("WindowsPowerShell\\v1.0\\powershell.exe", environment),
        [
          "-NoLogo",
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `Get-CimInstance -ClassName Win32_Process -Filter '${filter}' | Sort-Object CreationDate | ForEach-Object { [string]$_.ParentProcessId + ' ' + $_.Name }`,
        ],
        { shell: false, stdio: ["ignore", "pipe", "ignore"], windowsHide: true },
      );
    } catch (error) {
      reject(error);
      return;
    }
    let output = "";
    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk: string) => {
      if (output.length < 64 * 1024) output += chunk;
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("The process list did not answer in time."));
    }, timeoutMs);
    child.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(newestChildren(output, shells));
      else reject(new Error("The process list could not be read."));
    });
  });
}

/** The last child listed for each shell, the list being oldest first. */
export function newestChildren(
  output: string,
  shells: ReadonlyArray<number>,
): ReadonlyMap<number, string | undefined> {
  const newest = new Map<number, string | undefined>();
  for (const line of output.split(/\r?\n/u)) {
    const match = /^(\d+) (.+)$/u.exec(line.trim());
    if (match?.[1] === undefined || match[2] === undefined) continue;
    const parent = Number(match[1]);
    if (shells.includes(parent)) newest.set(parent, windowsProgramName(match[2]));
  }
  return newest;
}

/**
 * A process name as a tab shows it: the base name, without `.exe`, bounded,
 * and only from the characters an executable's name is made of.
 */
export function windowsProgramName(raw: string): string | undefined {
  const name = win32.basename(raw.trim()).replace(/\.exe$/i, "");
  return /^[\w.+@-]{1,64}$/u.test(name) ? name : undefined;
}
