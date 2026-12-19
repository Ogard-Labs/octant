import { randomUUID } from "node:crypto";
import { rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";
import {
  isWindowsSystemRoot,
  WINDOWS_LOGON_ENTRY_KEY,
  WINDOWS_LOGON_ENTRY_VALUE,
  type HostLogReadOptions,
  type HostLogReadResult,
} from "@octant/host-runtime";
import {
  nodeServiceCommandRunner,
  ServiceManagerError,
  type ServiceCommandRunner,
  type UserServiceManager,
  type UserServiceStatus,
  type WindowsHostOwnerPort,
} from "./serviceManager";

/**
 * Approved Windows headless lifecycle baseline (maintainer decision, 2026-12-18):
 * - Windows 11 x64 first (ARM64 deferred).
 * - Per-user Task Scheduler task running windowless at interactive logon with
 *   `RunLevel=LeastPrivilege` and `LogonType=InteractiveToken` — never elevated
 *   and never `SYSTEM`. Does NOT start before user sign-in after a reboot.
 * - DPAPI `CurrentUser` credential storage (locked/unavailable without an
 *   active user session).
 */
export const WINDOWS_HEADLESS_CAPABILITIES = {
  supportedTargets: ["win32-x64"] as const,
  minimumOs: "Windows 11 (x64)",
  startupBoundary: "at-user-logon",
  startsBeforeLogin: false,
  elevated: false,
  credentialStorage: "Windows DPAPI (CurrentUser) via native credential helper",
  unsupported: [
    "Pre-login startup before interactive sign-in (requires a separate Windows Service model)",
    "Running as SYSTEM or from an elevated Administrator prompt",
    "Windows ARM64 headless builds",
  ] as const,
} as const;

const SAFE_TASK_SEGMENT = /^[A-Za-z0-9._-]{1,64}$/;
const UNSAFE_CHARS = /[\u0000-\u001f\u007f"]/u;

function assertSafeValue(name: string, value: string): void {
  if (value.length === 0 || UNSAFE_CHARS.test(value)) {
    throw new ServiceManagerError(
      "unsafe-descriptor",
      `Windows task field '${name}' contains unsupported control or quote characters.`,
    );
  }
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function quoteArg(arg: string): string {
  assertSafeValue("argument", arg);
  return /\s/.test(arg) ? `"${arg}"` : arg;
}

export function defaultWindowsHeadlessInstallRoot(localAppData: string): string {
  return win32.join(localAppData, "Octant", "headless", "install");
}

export function windowsHeadlessTaskName(username: string): string {
  const sanitized = username.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 64) || "user";
  if (!SAFE_TASK_SEGMENT.test(sanitized)) {
    throw new ServiceManagerError("unsafe-descriptor", "Invalid Windows task username.");
  }
  return `Octant\\OctantHeadless-${sanitized}`;
}

export interface RenderWindowsHeadlessTaskXmlOptions {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly workingDirectory: string;
  /** Current user account (`DOMAIN\\user` or `user`); required by Task Scheduler for non-admin LogonTrigger registration. */
  readonly userId?: string;
  readonly description?: string;
}

/**
 * Generates Task Scheduler 1.2 XML for a windowless, least-privilege per-user
 * logon task that automatically restarts on failure while the user is signed in.
 */
export function renderWindowsHeadlessTaskXml(options: RenderWindowsHeadlessTaskXmlOptions): string {
  assertSafeValue("command", options.command);
  assertSafeValue("workingDirectory", options.workingDirectory);
  if (options.userId !== undefined) assertSafeValue("userId", options.userId);
  if (!win32.isAbsolute(options.command)) {
    throw new ServiceManagerError(
      "unsafe-descriptor",
      "Windows task command must be an absolute path.",
    );
  }
  if (!win32.isAbsolute(options.workingDirectory)) {
    throw new ServiceManagerError(
      "unsafe-descriptor",
      "Windows task workingDirectory must be an absolute path.",
    );
  }
  const argLine = options.args.map(quoteArg).join(" ");
  const description =
    options.description ??
    "Octant Headless per-user background host (starts at sign-in, least privilege).";
  return [
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    "  <RegistrationInfo>",
    `    <Description>${escapeXml(description)}</Description>`,
    "  </RegistrationInfo>",
    "  <Triggers>",
    "    <LogonTrigger>",
    "      <Enabled>true</Enabled>",
    ...(options.userId === undefined
      ? []
      : [`      <UserId>${escapeXml(options.userId)}</UserId>`]),
    "    </LogonTrigger>",
    "  </Triggers>",
    "  <Principals>",
    '    <Principal id="Author">',
    ...(options.userId === undefined
      ? []
      : [`      <UserId>${escapeXml(options.userId)}</UserId>`]),
    "      <LogonType>InteractiveToken</LogonType>",
    "      <RunLevel>LeastPrivilege</RunLevel>",
    "    </Principal>",
    "  </Principals>",
    "  <Settings>",
    "    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>",
    "    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>",
    "    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>",
    "    <AllowHardTerminate>true</AllowHardTerminate>",
    "    <StartWhenAvailable>true</StartWhenAvailable>",
    "    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>",
    "    <AllowStartOnDemand>true</AllowStartOnDemand>",
    "    <Enabled>true</Enabled>",
    "    <Hidden>true</Hidden>",
    "    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>",
    "    <RestartOnFailure>",
    "      <Interval>PT1M</Interval>",
    "      <Count>5</Count>",
    "    </RestartOnFailure>",
    "  </Settings>",
    '  <Actions Context="Author">',
    "    <Exec>",
    `      <Command>${escapeXml(options.command)}</Command>`,
    ...(argLine.length > 0 ? [`      <Arguments>${escapeXml(argLine)}</Arguments>`] : []),
    `      <WorkingDirectory>${escapeXml(options.workingDirectory)}</WorkingDirectory>`,
    "    </Exec>",
    "  </Actions>",
    "</Task>",
    "",
  ].join("\r\n");
}

function resolveSystem32(systemRoot: string): string {
  if (!isWindowsSystemRoot(systemRoot)) {
    throw new ServiceManagerError("unsafe-descriptor", "Invalid Windows SystemRoot path.");
  }
  return win32.join(systemRoot, "System32");
}

/**
 * Checks whether the Windows desktop app already owns the user's HKCU Run
 * logon entry so headless setup refuses to clash with a desktop installation.
 */
export async function windowsDesktopLogonConflict(options: {
  readonly systemRoot: string;
  readonly runner?: ServiceCommandRunner;
}): Promise<boolean> {
  const runner = options.runner ?? nodeServiceCommandRunner;
  const reg = win32.join(resolveSystem32(options.systemRoot), "reg.exe");
  try {
    const out = await runner.run(reg, [
      "query",
      WINDOWS_LOGON_ENTRY_KEY,
      "/v",
      WINDOWS_LOGON_ENTRY_VALUE,
    ]);
    return out.stdout.includes(WINDOWS_LOGON_ENTRY_VALUE);
  } catch {
    return false;
  }
}

export interface CreateWindowsHeadlessTaskManagerOptions {
  readonly systemRoot: string;
  readonly taskName: string;
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly workingDirectory: string;
  readonly userId?: string;
  readonly owner?: WindowsHostOwnerPort;
  readonly logs?: (options?: HostLogReadOptions) => Promise<HostLogReadResult>;
  readonly runner?: ServiceCommandRunner;
  readonly tempDirectory?: string;
}

export function createWindowsHeadlessTaskManager(
  options: CreateWindowsHeadlessTaskManagerOptions,
): UserServiceManager {
  const runner = options.runner ?? nodeServiceCommandRunner;
  const schtasks = win32.join(resolveSystem32(options.systemRoot), "schtasks.exe");
  const tempDir = options.tempDirectory ?? tmpdir();
  const xml = renderWindowsHeadlessTaskXml({
    command: options.command,
    args: options.args,
    workingDirectory: options.workingDirectory,
    ...(options.userId === undefined ? {} : { userId: options.userId }),
  });

  const query = async (): Promise<{
    readonly installed: boolean;
    readonly enabled: boolean;
    readonly running: boolean;
  }> => {
    try {
      const out = await runner.run(schtasks, ["/Query", "/TN", options.taskName, "/FO", "LIST"]);
      const statusLine = /^Status:\s*(.+)$/im.exec(out.stdout)?.[1]?.trim().toLowerCase() ?? "";
      return {
        installed: true,
        enabled: statusLine !== "disabled",
        running: statusLine === "running",
      };
    } catch {
      return { installed: false, enabled: false, running: false };
    }
  };

  return {
    kind: "task-scheduler",
    async install() {
      const xmlPath = join(tempDir, `octant-task-${randomUUID()}.xml`);
      // Task Scheduler expects UTF-16LE with BOM when encoding="UTF-16".
      const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(xml, "utf16le")]);
      await writeFile(xmlPath, utf16);
      try {
        await runner.run(schtasks, ["/Create", "/TN", options.taskName, "/XML", xmlPath, "/F"]);
      } finally {
        await rm(xmlPath, { force: true }).catch(() => undefined);
      }
    },
    async uninstall() {
      await this.stop().catch(() => undefined);
      await runner.run(schtasks, ["/Delete", "/TN", options.taskName, "/F"]).catch(() => undefined);
    },
    async start() {
      await runner.run(schtasks, ["/Run", "/TN", options.taskName]);
    },
    async stop() {
      if (options.owner !== undefined) {
        await options.owner.requestStop().catch(() => undefined);
      }
      await runner.run(schtasks, ["/End", "/TN", options.taskName]).catch(() => undefined);
    },
    async enable() {
      await runner.run(schtasks, ["/Change", "/TN", options.taskName, "/ENABLE"]);
    },
    async disable() {
      await runner.run(schtasks, ["/Change", "/TN", options.taskName, "/DISABLE"]);
    },
    async status(): Promise<UserServiceStatus> {
      const state = await query();
      const observed = options.owner === undefined ? undefined : await options.owner.observe();
      const active = observed !== undefined ? observed.status === "running" : state.running;
      return {
        kind: "task-scheduler",
        installed: state.installed,
        enabled: state.enabled,
        active,
        session: "active",
        // Task Scheduler InteractiveToken starts at logon, not before sign-in.
        lingering: "disabled",
        ...(observed === undefined
          ? {}
          : {
              ownerState:
                observed.status === "running"
                  ? "ready"
                  : observed.status === "absent"
                    ? "none"
                    : "degraded",
            }),
      };
    },
    async logs(readOptions?: HostLogReadOptions): Promise<HostLogReadResult> {
      if (options.logs !== undefined) return await options.logs(readOptions);
      return { entries: [], follow: false };
    },
  };
}
