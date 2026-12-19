import { readFileSync } from "node:fs";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { RELEASE_PREVIEW_PUBLIC_KEY, RELEASE_STABLE_PUBLIC_KEY } from "@octant/host-runtime";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createWindowsHeadlessTaskManager,
  defaultWindowsHeadlessInstallRoot,
  renderWindowsHeadlessTaskXml,
  WINDOWS_HEADLESS_CAPABILITIES,
  windowsDesktopLogonConflict,
  windowsHeadlessTaskName,
} from "./windowsHeadlessTask";

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) rmSync(dir, { recursive: true, force: true });
  }
});

describe("Windows headless Task Scheduler manager and installer", () => {
  it("renders least-privilege, hidden, logon-triggered Task Scheduler XML and escapes paths", () => {
    const xml = renderWindowsHeadlessTaskXml({
      command:
        "C:\\Users\\Henrik & Co\\AppData\\Local\\Octant\\headless\\install\\current\\lib\\runtime\\bun.exe",
      args: ["C:\\Users\\Henrik & Co\\octant.mjs", "server", "run"],
      workingDirectory:
        "C:\\Users\\Henrik & Co\\AppData\\Local\\Octant\\headless\\install\\current",
      userId: "DEVBOX\\Henrik & Co",
    });
    expect(xml).toContain("<LogonTrigger>");
    expect(xml).toContain("<UserId>DEVBOX\\Henrik &amp; Co</UserId>");
    expect(xml).toContain("<LogonType>InteractiveToken</LogonType>");
    expect(xml).toContain("<RunLevel>LeastPrivilege</RunLevel>");
    expect(xml).toContain("<Hidden>true</Hidden>");
    expect(xml).toContain("<RestartOnFailure>");
    expect(xml).toContain("Henrik &amp; Co");
    expect(xml).not.toContain("HighestAvailable");
    expect(xml).not.toContain("SYSTEM");

    expect(() =>
      renderWindowsHeadlessTaskXml({
        command: "relative\\bun.exe",
        args: [],
        workingDirectory: "C:\\Octant",
      }),
    ).toThrow(/absolute/);
    expect(() =>
      renderWindowsHeadlessTaskXml({
        command: 'C:\\Octant\\"evil".exe',
        args: [],
        workingDirectory: "C:\\Octant",
      }),
    ).toThrow(/unsupported/);
  });

  it("invokes schtasks without elevation or SYSTEM flags and cleans up temp XML", async () => {
    const dir = mkdtempSync(join(tmpdir(), "octant-win-task-"));
    tempDirs.push(dir);
    const calls: Array<{ readonly cmd: string; readonly args: readonly string[] }> = [];
    const runner = {
      run: vi.fn(async (cmd: string, args: readonly string[]) => {
        calls.push({ cmd, args });
        if (args[0] === "/Query") {
          return {
            stdout: "TaskName: \\Octant\\OctantHeadless-henrik\r\nStatus: Ready\r\n",
            stderr: "",
          };
        }
        return { stdout: "", stderr: "" };
      }),
    };
    const requestStop = vi.fn(async () => true);
    const manager = createWindowsHeadlessTaskManager({
      systemRoot: "C:\\Windows",
      taskName: windowsHeadlessTaskName("henrik"),
      command:
        "C:\\Users\\henrik\\AppData\\Local\\Octant\\headless\\install\\current\\lib\\runtime\\bun.exe",
      args: [
        "C:\\Users\\henrik\\AppData\\Local\\Octant\\headless\\install\\current\\bin\\octant.mjs",
        "server",
        "run",
      ],
      workingDirectory: "C:\\Users\\henrik\\AppData\\Local\\Octant\\headless\\install\\current",
      owner: { observe: async () => ({ status: "running", pid: 123 }), requestStop },
      runner,
      tempDirectory: dir,
    });
    expect(manager.kind).toBe("task-scheduler");
    await manager.install();
    await manager.enable();
    await manager.start();
    const status = await manager.status();
    expect(status).toMatchObject({
      kind: "task-scheduler",
      installed: true,
      enabled: true,
      active: true,
      lingering: "disabled",
      ownerState: "ready",
    });
    await manager.uninstall();
    expect(requestStop).toHaveBeenCalledTimes(1);

    for (const call of calls) {
      expect(call.cmd.toLowerCase()).toBe("c:\\windows\\system32\\schtasks.exe");
      expect(call.args.join(" ")).not.toMatch(/\/RL\s+HIGHEST|\/RU\s+SYSTEM/i);
    }
    expect(defaultWindowsHeadlessInstallRoot("C:\\Users\\h\\AppData\\Local")).toBe(
      "C:\\Users\\h\\AppData\\Local\\Octant\\headless\\install",
    );
    expect(WINDOWS_HEADLESS_CAPABILITIES.startsBeforeLogin).toBe(false);
    expect(WINDOWS_HEADLESS_CAPABILITIES.elevated).toBe(false);
  });

  it("detects Windows desktop HKCU Run conflict and keeps install-headless.ps1 keys pinned", async () => {
    expect(
      await windowsDesktopLogonConflict({
        systemRoot: "C:\\Windows",
        runner: {
          run: async () => ({ stdout: "    Octant    REG_SZ    C:\\Octant.exe\r\n", stderr: "" }),
        },
      }),
    ).toBe(true);
    expect(
      await windowsDesktopLogonConflict({
        systemRoot: "C:\\Windows",
        runner: {
          run: async () => {
            throw new Error("not found");
          },
        },
      }),
    ).toBe(false);

    const ps1 = readFileSync(
      resolve(import.meta.dirname, "../../../scripts/install-headless.ps1"),
      "utf8",
    );
    expect(ps1).toContain(RELEASE_STABLE_PUBLIC_KEY);
    expect(ps1).toContain(RELEASE_PREVIEW_PUBLIC_KEY);
    expect(ps1).toContain("OctantEd25519");
    expect(ps1).toContain("WindowsBuiltInRole]::Administrator");
    expect(ps1).toContain("$ProgressPreference = 'SilentlyContinue'");
    expect(ps1).not.toContain("New-Item -ItemType Directory -Path $InstallRoot");
    expect(ps1).not.toContain("--self-built");
    expect(ps1).not.toMatch(/skip-?verify|insecure|no-?verify/i);
  });
});
