import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { spawn } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WINDOWS_SANDBOX_OPERATION_REFUSAL } from "@octant/domain/guardrail-policy";
import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it, onTestFailed, vi } from "vitest";
import { persistProcessReceipt } from "../process/nodeOwnedProcessReceipt";
import { ProcessConfinementError } from "../process/seatbeltProfile";
import { WINDOWS_PROCESS_ENVIRONMENT_NAMES } from "../process/windowsEnvironment";
import { windowsSystemProgram } from "../process/windowsProcessTree";
import { TerminalProcessPort } from "./terminalProcessPort";
import { terminalCompletion, terminalShellFor } from "./terminalShell";

const directories: string[] = [];

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

/**
 * The shells and consoles still running when a real Windows check fails, so
 * the job log shows what survived a close.
 */
function logSurvivingShells(): void {
  onTestFailed(() => {
    try {
      const listing = execFileSync(
        join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tasklist.exe"),
        ["/FO", "CSV", "/NH"],
        { encoding: "utf8", windowsHide: true },
      );
      console.log(
        listing
          .split(/\r?\n/)
          .filter((line) => /powershell|pwsh|conhost|openconsole|cmd\.exe/i.test(line))
          .join("\n"),
      );
    } catch (error) {
      console.log(`tasklist failed: ${String(error)}`);
    }
  });
}

const SHELL_IDENTITY = `sha256:${"a".repeat(64)}`;

const POWERSHELL = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";

function fakePty() {
  const exits: Array<(event: { exitCode: number }) => void> = [];
  return {
    pid: 4321,
    write: vi.fn(),
    resize: vi.fn(),
    onData: vi.fn(() => ({ dispose: vi.fn() })),
    onExit: vi.fn((listener: (event: { exitCode: number }) => void) => {
      exits.push(listener);
      return { dispose: vi.fn() };
    }),
    pause: vi.fn(),
    resume: vi.fn(),
    exit: () => {
      for (const listener of exits) listener({ exitCode: 0 });
    },
  };
}

function confinementThatMustNotRun() {
  return {
    prepare: () => {
      throw new Error("A Windows terminal is never prepared through the confinement port.");
    },
  };
}

describe("a Code terminal on a Windows host", () => {
  it("refuses under Strict, or a launch that does not say, naming the missing sandbox, before any shell starts", () => {
    const spawn = vi.fn(() => fakePty());
    const port = new TerminalProcessPort({
      platform: "win32",
      spawn,
      confinement: confinementThatMustNotRun(),
    });
    for (const executionPolicy of ["full-access", "approval-gated", "auto-accept-edits"] as const) {
      for (const strict of [true, undefined]) {
        expect(() =>
          port.start({
            shell: POWERSHELL,
            cwd: "C:\\fixture\\project",
            stateScope: "repository",
            environment: {},
            columns: 80,
            rows: 24,
            executionPolicy,
            ...(strict === undefined ? {} : { strict }),
          }),
        ).toThrow(new ProcessConfinementError("incompatible", WINDOWS_SANDBOX_OPERATION_REFUSAL));
      }
    }
    expect(spawn).not.toHaveBeenCalled();
  });

  it("opens the named shell unconfined below Full access outside Strict", async () => {
    for (const executionPolicy of ["approval-gated", "auto-accept-edits"] as const) {
      const pty = fakePty();
      const spawn = vi.fn(() => pty);
      const port = new TerminalProcessPort({
        platform: "win32",
        spawn,
        stopWindowsTree: async () => "stopped" as const,
        processGroupExists: () => false,
        processIdentity: async () => "fixture",
        confinement: confinementThatMustNotRun(),
      });
      const handle = port.start({
        shell: POWERSHELL,
        cwd: "C:\\fixture\\project",
        stateScope: "repository",
        environment: {},
        columns: 80,
        rows: 24,
        executionPolicy,
        strict: false,
      });
      expect(spawn).toHaveBeenCalledWith(POWERSHELL, ["-NoLogo"], expect.anything());
      pty.exit();
      await handle.close();
    }
  });

  it("opens the named PowerShell at Full access in the folder and ends its whole tree on close", async () => {
    const pty = fakePty();
    const spawn = vi.fn(() => pty);
    let shellRunning = true;
    const stopWindowsTree = vi.fn(async () => {
      shellRunning = false;
      return "stopped" as const;
    });
    const port = new TerminalProcessPort({
      platform: "win32",
      spawn,
      stopWindowsTree,
      processGroupExists: () => shellRunning,
      processIdentity: async () => "fixture",
      confinement: confinementThatMustNotRun(),
    });
    const handle = port.start({
      shell: POWERSHELL,
      command: "npm test",
      cwd: "C:\\fixture\\project",
      stateScope: "repository",
      environment: { SYSTEMROOT: "C:\\Windows", PATH: "C:\\Windows\\System32" },
      columns: 80,
      rows: 24,
      executionPolicy: "full-access",
      strict: false,
    });
    expect(spawn).toHaveBeenCalledWith(
      POWERSHELL,
      ["-NoLogo", "-Command", "npm test"],
      expect.objectContaining({
        cwd: "C:\\fixture\\project",
        env: { SYSTEMROOT: "C:\\Windows", PATH: "C:\\Windows\\System32" },
      }),
    );
    await handle.close();
    expect(stopWindowsTree).toHaveBeenCalledWith(pty.pid);
  });

  it("closes a Windows terminal whose shell already exited without waiting for an exit that already happened", async () => {
    const pty = fakePty();
    const stopWindowsTree = vi.fn(async () => "stopped" as const);
    const port = new TerminalProcessPort({
      platform: "win32",
      spawn: () => pty,
      stopWindowsTree,
      gracefulTimeoutMs: 60_000,
      processIdentity: async () => "fixture",
      confinement: confinementThatMustNotRun(),
    });
    const handle = port.start({
      shell: POWERSHELL,
      command: "exit 3",
      cwd: "C:\\fixture\\project",
      stateScope: "repository",
      environment: {},
      columns: 80,
      rows: 24,
      executionPolicy: "full-access",
      strict: false,
    });
    pty.exit();
    await handle.close();
    expect(stopWindowsTree).not.toHaveBeenCalled();
  });

  it("stops a terminal a crashed host left behind through the tree stop and removes its receipt", async () => {
    const receiptDirectory = mkdtempSync(join(tmpdir(), "octant-terminal-receipts-"));
    directories.push(receiptDirectory);
    // A pid no process holds, so the stop's effect is the identity changing.
    const pid = 2_147_483_000;
    let alive = true;
    const processIdentity = async () => (alive ? SHELL_IDENTITY : undefined);
    const receipt = await persistProcessReceipt(
      { supervisor: "terminal", receiptDirectory, processIdentity },
      "C:\\fixture\\project:1",
      pid,
    );
    await receipt.ready;
    const stopWindowsTree = vi.fn(async () => {
      alive = false;
      return "stopped" as const;
    });
    await new TerminalProcessPort({
      platform: "win32",
      receiptDirectory,
      processIdentity,
      stopWindowsTree,
      confinement: confinementThatMustNotRun(),
    }).reconcile();
    expect(stopWindowsTree).toHaveBeenCalledWith(pid);
    expect(readdirSync(receiptDirectory)).toEqual([]);
  });

  it("keeps the receipt of a terminal it cannot show stopped and lets the host start", async () => {
    const receiptDirectory = mkdtempSync(join(tmpdir(), "octant-terminal-receipts-"));
    directories.push(receiptDirectory);
    const processIdentity = async () => SHELL_IDENTITY;
    const receipt = await persistProcessReceipt(
      { supervisor: "terminal", receiptDirectory, processIdentity },
      "C:\\fixture\\project:2",
      2_147_483_001,
    );
    await receipt.ready;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      await expect(
        new TerminalProcessPort({
          platform: "win32",
          receiptDirectory,
          processIdentity,
          stopWindowsTree: async () => "failed",
          confinement: confinementThatMustNotRun(),
        }).reconcile(),
      ).resolves.toBeUndefined();
    } finally {
      warn.mockRestore();
    }
    expect(readdirSync(receiptDirectory)).toHaveLength(1);
  }, 60_000);

  it.runIf(process.platform === "win32")(
    "stops a live shell from its receipt when the host starts again",
    async () => {
      logSurvivingShells();
      const receiptDirectory = mkdtempSync(join(tmpdir(), "octant-terminal-receipts-"));
      directories.push(receiptDirectory);
      const shell = spawn(
        windowsSystemProgram("WindowsPowerShell\\v1.0\\powershell.exe"),
        ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "Start-Sleep -Seconds 300"],
        { stdio: "ignore", windowsHide: true },
      );
      const pid = shell.pid;
      if (pid === undefined) throw new Error("The fixture shell did not start.");
      try {
        const receipt = await persistProcessReceipt(
          { supervisor: "terminal", receiptDirectory },
          "C:\\fixture\\project:3",
          pid,
        );
        await receipt.ready;
        await new TerminalProcessPort({ receiptDirectory }).reconcile();
        expect(() => process.kill(pid, 0)).toThrow();
        expect(readdirSync(receiptDirectory)).toEqual([]);
      } finally {
        shell.kill();
      }
    },
    90_000,
  );

  it("refuses a shell other than PowerShell or Command Prompt rather than handing it POSIX arguments", () => {
    const port = new TerminalProcessPort({
      platform: "win32",
      spawn: () => fakePty(),
      confinement: confinementThatMustNotRun(),
    });
    expect(() =>
      port.start({
        shell: "C:\\Program Files\\Git\\bin\\bash.exe",
        cwd: "C:\\fixture\\project",
        stateScope: "repository",
        environment: {},
        columns: 80,
        rows: 24,
        executionPolicy: "full-access",
        strict: false,
      }),
    ).toThrow(ProcessConfinementError);
  });

  it.runIf(process.platform === "win32")(
    "runs a PowerShell command below Full access outside Strict that writes a file in the folder and exits",
    async () => {
      logSurvivingShells();
      const directory = mkdtempSync(join(tmpdir(), "octant-windows-terminal-"));
      directories.push(directory);
      const handle = new TerminalProcessPort({
        receiptDirectory: join(directory, "receipts"),
      }).start({
        shell: terminalShellFor({ platform: "win32", windowsShell: undefined }),
        command: "Set-Content -LiteralPath written.txt -Value 'written by the terminal'; exit 3",
        cwd: directory,
        stateScope: "windows-terminal",
        environment: {
          SYSTEMROOT: process.env.SystemRoot ?? "C:\\Windows",
          PATH: process.env.PATH ?? "",
          USERPROFILE: process.env.USERPROFILE ?? directory,
        },
        columns: 80,
        rows: 24,
        executionPolicy: "approval-gated",
        strict: false,
      });
      let exitCode: number | undefined;
      handle.onExit((event) => {
        exitCode = event.exitCode;
      });
      try {
        await handle.receiptReady;
        // ConPTY reports the exit late: 25 to 52 seconds on windows-2025, the
        // file above it having been written at once.
        await vi.waitFor(() => expect(exitCode).toBe(3), { timeout: 120_000 });
        expect(existsSync(join(directory, "written.txt"))).toBe(true);
        expect(readFileSync(join(directory, "written.txt"), "utf8")).toContain(
          "written by the terminal",
        );
      } finally {
        await handle.close();
      }
    },
    180_000,
  );

  it.runIf(process.platform === "win32").each(["powershell", "pwsh"] as const)(
    "reports the final native failure and a clean return from a live %s terminal",
    async (windowsShell) => {
      logSurvivingShells();
      const directory = mkdtempSync(join(tmpdir(), "octant-windows-terminal-"));
      directories.push(directory);
      const shell = terminalShellFor({ platform: "win32", windowsShell });
      const handle = new TerminalProcessPort({
        receiptDirectory: join(directory, "receipts"),
      }).start({
        shell,
        cwd: directory,
        stateScope: "windows-terminal-completion",
        environment: Object.fromEntries(
          Object.entries(process.env).flatMap(([name, value]) =>
            value !== undefined && WINDOWS_PROCESS_ENVIRONMENT_NAMES.has(name.toUpperCase())
              ? [[name.toUpperCase(), value]]
              : [],
          ),
        ),
        columns: 80,
        rows: 24,
        executionPolicy: "full-access",
        strict: false,
      });
      let transcript = "";
      handle.onData((data) => {
        transcript += data;
      });
      try {
        await handle.receiptReady;
        const startup = terminalCompletion(shell, "octant-live-startup");
        handle.write('[Console]::WriteLine("octant=octant-live-startup;exit=$([int]0);end")\r');
        await vi.waitFor(() => expect([...transcript.matchAll(startup.pattern)]).toHaveLength(1), {
          timeout: 15_000,
        });
        const cmd = windowsSystemProgram("cmd.exe").replaceAll("'", "''");
        for (const [marker, command, expected] of [
          [
            "octant-live-native",
            `Get-Item variable:__octant_missing -ErrorAction Continue\n& '${cmd}' /d /c "exit /b 37"`,
            "37",
          ],
          ["octant-live-return", "Write-Output returned; return # Leave the script block", "0"],
        ] as const) {
          const { wrap, pattern } = terminalCompletion(shell, marker);
          handle.write(`${wrap(command)}\r`);
          await vi.waitFor(
            () =>
              expect(
                [...transcript.matchAll(pattern)].map((match) => match[1]),
                transcript,
              ).toEqual([expected]),
            { timeout: 15_000 },
          );
        }
      } finally {
        await handle.close();
      }
    },
    90_000,
  );

  it.runIf(process.platform === "win32")(
    "ends a live interactive PowerShell and reports its exit when the terminal closes",
    async () => {
      logSurvivingShells();
      const directory = mkdtempSync(join(tmpdir(), "octant-windows-terminal-"));
      directories.push(directory);
      const handle = new TerminalProcessPort({
        receiptDirectory: join(directory, "receipts"),
      }).start({
        shell: terminalShellFor({ platform: "win32", windowsShell: undefined }),
        cwd: directory,
        stateScope: "windows-terminal-live",
        environment: {
          SYSTEMROOT: process.env.SystemRoot ?? "C:\\Windows",
          PATH: process.env.PATH ?? "",
        },
        columns: 80,
        rows: 24,
        executionPolicy: "full-access",
        strict: false,
      });
      let exited = false;
      handle.onExit(() => {
        exited = true;
      });
      await handle.receiptReady;
      expect(exited).toBe(false);
      await handle.close();
      // ConPTY reports the exit well after the process is gone (about 25
      // seconds on windows-2025); close itself has already confirmed it by pid.
      await vi.waitFor(() => expect(exited).toBe(true), { timeout: 60_000 });
    },
    90_000,
  );
});
