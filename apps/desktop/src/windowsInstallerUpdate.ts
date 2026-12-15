import { execFile, spawn } from "node:child_process";
import { createHash, timingSafeEqual } from "node:crypto";
import { realpathSync } from "node:fs";
import { access, chmod, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, win32 } from "node:path";

/**
 * The publisher a Windows release is signed as: the common name of the
 * certificate Octant's Artifact Signing profile issues, which is what Windows
 * shows as the verified publisher.
 *
 * Compared exactly. "Validly signed" alone would admit any publisher's
 * program, so the installer an update runs must name this one. The release
 * workflow asserts the same name on every file it signs, so a certificate
 * whose subject differs fails the release instead of shipping an installer
 * every install refuses.
 */
export const OCTANT_WINDOWS_PUBLISHER = "Henrik Øgård";

/** The arguments an update starts the installer with: silent, then start Octant again. */
export const WINDOWS_UPDATE_INSTALLER_ARGUMENTS: ReadonlyArray<string> = ["/S", "/relaunch"];

/**
 * How long the signature check may take; past this it is unavailable, never
 * passed. The read itself takes about a second, even for a 180 MB installer;
 * the bound leaves room for a slow or busy computer, which is still refused
 * when no answer comes.
 */
const AUTHENTICODE_CHECK_TIMEOUT_MS = 180_000;

export type WindowsInstallLocation =
  | { readonly kind: "installed"; readonly installDirectory: string }
  | { readonly kind: "not-installed" };

/** What Windows reported for one file: its signature status and signer, or nothing usable. */
export type AuthenticodeReport =
  | { readonly kind: "read"; readonly status: string; readonly publisher: string | null }
  | { readonly kind: "unavailable" };

export type AuthenticodeRefusal = "unsigned" | "invalid" | "other-publisher";

export type AuthenticodeVerdict =
  | { readonly kind: "trusted" }
  | { readonly kind: "refused"; readonly reason: AuthenticodeRefusal }
  | { readonly kind: "unavailable" };

export type WindowsInstallerApplyResult =
  | { readonly kind: "launched" }
  | {
      readonly kind: "wait";
      readonly activeAgentCount: number;
      readonly activityUnconfirmed: boolean;
    }
  | { readonly kind: "corrupt" }
  | { readonly kind: "untrusted-publisher"; readonly reason: AuthenticodeRefusal }
  | { readonly kind: "check-unavailable" }
  | { readonly kind: "host-stop-failed" }
  | { readonly kind: "launch-failed" }
  | { readonly kind: "not-installed" };

export type WindowsInstallerBeforeLaunchOutcome =
  | (() => void)
  | {
      readonly kind: "wait";
      readonly activeAgentCount: number;
      readonly activityUnconfirmed: boolean;
    }
  | void;

export interface WindowsInstallerPort {
  locate(): Promise<WindowsInstallLocation>;
  /** Verify the downloaded installer, start it, and quit so it can replace this copy. */
  verifyAndRun(bytes: Uint8Array, expectedSha256: string): Promise<WindowsInstallerApplyResult>;
}

/** The filesystem the installer hand-off talks to, injected so a refusal is testable anywhere. */
export interface WindowsInstallerFiles {
  /** A new directory only this user can reach. */
  makePrivateDirectory(): Promise<string>;
  writeFile(path: string, bytes: Uint8Array): Promise<void>;
  readFile(path: string): Promise<Uint8Array>;
  removeDirectory(path: string): Promise<void>;
}

/** Where the per-user installer puts a product: never the product's data folder. */
export function windowsInstallDirectory(localAppData: string, productName: string): string {
  return win32.join(localAppData, "Programs", productName);
}

export function windowsUninstallerName(productName: string): string {
  return `Uninstall ${productName}.exe`;
}

/**
 * Whether this launch is a copy the installer placed, and so one an installer
 * may replace.
 *
 * Only the installer's own fixed location counts, with its uninstaller beside
 * the program. The unpacked QA archive, a copy moved elsewhere, and the other
 * app's folder are refused before any request: running the installer would
 * write a second copy rather than replace the one running.
 */
export async function readWindowsInstallLocation(input: {
  readonly executablePath: string;
  readonly localAppData: string;
  readonly productName: string;
  readonly exists: (path: string) => Promise<boolean>;
}): Promise<WindowsInstallLocation> {
  if (!/^[A-Za-z]:\\/.test(input.localAppData) || !/^[A-Za-z]:\\/.test(input.executablePath)) {
    return { kind: "not-installed" };
  }
  const installDirectory = windowsInstallDirectory(
    win32.normalize(input.localAppData),
    input.productName,
  );
  const expected = win32.join(installDirectory, `${input.productName}.exe`);
  // The raw path, not a normalized one: a launch through `..` is not the
  // installer's spelling of its own program.
  if (input.executablePath.toLowerCase() !== expected.toLowerCase()) {
    return { kind: "not-installed" };
  }
  const uninstaller = win32.join(installDirectory, windowsUninstallerName(input.productName));
  if (!(await input.exists(uninstaller))) return { kind: "not-installed" };
  return { kind: "installed", installDirectory };
}

/** True when these bytes carry the DOS and PE headers of a Windows program. */
export function isPortableExecutable(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 0x40 || bytes[0] !== 0x4d || bytes[1] !== 0x5a) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const offset = view.getUint32(0x3c, true);
  if (offset + 4 > bytes.byteLength) return false;
  return (
    bytes[offset] === 0x50 &&
    bytes[offset + 1] === 0x45 &&
    bytes[offset + 2] === 0 &&
    bytes[offset + 3] === 0
  );
}

/**
 * Trust a file only when Windows accepts its signature and its signer is
 * exactly Octant's publisher. Letter case counts: a certificate is issued to
 * one spelling.
 */
export function judgeAuthenticode(
  report: AuthenticodeReport,
  publisher: string,
): AuthenticodeVerdict {
  if (report.kind === "unavailable") return { kind: "unavailable" };
  if (report.status === "NotSigned") return { kind: "refused", reason: "unsigned" };
  if (report.status !== "Valid") return { kind: "refused", reason: "invalid" };
  if (report.publisher !== publisher) return { kind: "refused", reason: "other-publisher" };
  return { kind: "trusted" };
}

/** Read the checker's one-line report; anything but its exact shape is unavailable. */
export function parseAuthenticodeReport(output: string): AuthenticodeReport {
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    return { kind: "unavailable" };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { kind: "unavailable" };
  }
  const record = value as Readonly<Record<string, unknown>>;
  const keys = Object.keys(record).sort();
  if (keys.length !== 2 || keys[0] !== "publisher" || keys[1] !== "status") {
    return { kind: "unavailable" };
  }
  const { status, publisher } = record;
  if (typeof status !== "string" || (publisher !== null && typeof publisher !== "string")) {
    return { kind: "unavailable" };
  }
  return { kind: "read", status, publisher };
}

/**
 * Verify a downloaded installer and start it.
 *
 * The feed signature already covered `expectedSha256`; this adds the second,
 * independent gate macOS gets from its code-signature check. The bytes are
 * hashed again from disk after writing, so the file checked and started is
 * the file the feed signed, and then Windows must report a valid signature
 * from Octant's publisher. A refusal removes the download and starts nothing.
 */
export async function runVerifiedInstaller(input: {
  readonly bytes: Uint8Array;
  readonly expectedSha256: string;
  readonly publisher: string;
  readonly files: WindowsInstallerFiles;
  readonly readSignature: (path: string) => Promise<AuthenticodeReport>;
  /**
   * Runs only after the digest, PE headers, disk re-hash and Authenticode
   * publisher check have all passed, right before the detached installer is
   * started (for example, stopping the owned host so installed files are not
   * held open). Returning a release callback lets a spawn failure lift any
   * host-start hold.
   */
  readonly beforeLaunch?: () => Promise<WindowsInstallerBeforeLaunchOutcome>;
  readonly launch: (path: string, args: ReadonlyArray<string>) => Promise<void>;
}): Promise<WindowsInstallerApplyResult> {
  if (!hashesMatch(input.bytes, input.expectedSha256) || !isPortableExecutable(input.bytes)) {
    return { kind: "corrupt" };
  }
  const directory = await input.files.makePrivateDirectory();
  const refuse = async (
    result: WindowsInstallerApplyResult,
  ): Promise<WindowsInstallerApplyResult> => {
    await input.files.removeDirectory(directory).catch(() => undefined);
    return result;
  };
  const path = win32.join(directory, "octant-update-setup.exe");
  try {
    await input.files.writeFile(path, input.bytes);
    if (!hashesMatch(await input.files.readFile(path), input.expectedSha256)) {
      return await refuse({ kind: "corrupt" });
    }
  } catch {
    return await refuse({ kind: "corrupt" });
  }
  if (input.publisher.trim() === "") {
    return await refuse({ kind: "untrusted-publisher", reason: "other-publisher" });
  }
  let report: AuthenticodeReport;
  try {
    report = await input.readSignature(path);
  } catch {
    report = { kind: "unavailable" };
  }
  const verdict = judgeAuthenticode(report, input.publisher);
  if (verdict.kind === "unavailable") return await refuse({ kind: "check-unavailable" });
  if (verdict.kind === "refused") {
    return await refuse({ kind: "untrusted-publisher", reason: verdict.reason });
  }
  let releaseHold: (() => void) | undefined;
  try {
    const beforeOutcome = await input.beforeLaunch?.();
    if (
      typeof beforeOutcome === "object" &&
      beforeOutcome !== null &&
      beforeOutcome.kind === "wait"
    ) {
      return await refuse(beforeOutcome);
    }
    releaseHold = typeof beforeOutcome === "function" ? beforeOutcome : undefined;
  } catch {
    return await refuse({ kind: "host-stop-failed" });
  }
  try {
    await input.launch(path, WINDOWS_UPDATE_INSTALLER_ARGUMENTS);
  } catch {
    try {
      releaseHold?.();
    } catch {
      // Launch already failed; preserve the launch-failed refusal.
    }
    return await refuse({ kind: "launch-failed" });
  }
  // The running installer holds its own file; it stays in this user's
  // temporary folder, which Windows cleans.
  return { kind: "launched" };
}

/**
 * The PowerShell that asks Windows for one file's signature.
 *
 * The path arrives in an environment variable, never in the script text, so
 * nothing about the file name is parsed as code. The two modules it uses are
 * loaded from Windows' own PowerShell folder and their cmdlets named with
 * them, so no same-named command elsewhere is run.
 *
 * Command auto-loading is off, so no command, not even `Join-Path`, sends
 * PowerShell looking through its modules. That search analyses every module
 * in Windows' own folder unless a module analysis cache already holds them,
 * and these short non-interactive runs never fill one. On hosted
 * `windows-2025` runners on 15 December 2026 each read spent 15 to 35 seconds
 * of CPU on it, whatever the file, and one passed the three-minute bound and
 * refused the installer as unchecked; with auto-loading off the same reads
 * took 0.4 to 1.6 seconds.
 */
const AUTHENTICODE_SCRIPT = [
  "$PSModuleAutoLoadingPreference = 'None'",
  "$ErrorActionPreference = 'Stop'",
  "Import-Module ([System.IO.Path]::Combine($PSHOME, 'Modules', 'Microsoft.PowerShell.Security', 'Microsoft.PowerShell.Security.psd1'))",
  "Import-Module ([System.IO.Path]::Combine($PSHOME, 'Modules', 'Microsoft.PowerShell.Utility', 'Microsoft.PowerShell.Utility.psd1'))",
  "$s = Microsoft.PowerShell.Security\\Get-AuthenticodeSignature -LiteralPath $env:OCTANT_AUTHENTICODE_TARGET",
  "$p = $null",
  "if ($s.SignerCertificate) { $p = $s.SignerCertificate.GetNameInfo([System.Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false) }",
  // Node decodes stdout as UTF-8, including the certificate’s non-ASCII common name.
  "[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)",
  "[Console]::Out.Write((Microsoft.PowerShell.Utility\\ConvertTo-Json -Compress -InputObject ([ordered]@{ status = [string]$s.Status; publisher = $p })))",
].join("\n");

/**
 * Ask Windows (through its own PowerShell, by absolute path and without a
 * shell) for a file's Authenticode status and signer.
 */
export function createAuthenticodeReader(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): (path: string) => Promise<AuthenticodeReport> {
  return (path) => {
    const systemRoot = environment.SystemRoot ?? "";
    if (!/^[A-Za-z]:\\/.test(systemRoot)) return Promise.resolve({ kind: "unavailable" });
    const powershell = win32.join(
      systemRoot,
      "System32",
      "WindowsPowerShell",
      "v1.0",
      "powershell.exe",
    );
    const encoded = Buffer.from(AUTHENTICODE_SCRIPT, "utf16le").toString("base64");
    return new Promise((resolvePromise) => {
      execFile(
        powershell,
        ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
        {
          env: {
            SystemRoot: systemRoot,
            windir: systemRoot,
            // Only Windows' own modules, so start-up does not search the
            // person's module folders.
            PSModulePath: win32.join(
              systemRoot,
              "System32",
              "WindowsPowerShell",
              "v1.0",
              "Modules",
            ),
            // Where PowerShell keeps its caches and temporary files; without
            // them every start rebuilds what it would otherwise reuse.
            ...pick(environment, ["TEMP", "TMP", "LOCALAPPDATA", "APPDATA", "USERPROFILE"]),
            OCTANT_AUTHENTICODE_TARGET: path,
          },
          timeout: AUTHENTICODE_CHECK_TIMEOUT_MS,
          windowsHide: true,
          maxBuffer: 64 * 1024,
        },
        (error, stdout) => {
          resolvePromise(error === null ? parseAuthenticodeReport(stdout.trim()) : unavailable);
        },
      );
    });
  };
}

const unavailable: AuthenticodeReport = { kind: "unavailable" };

function pick(
  environment: Readonly<Record<string, string | undefined>>,
  names: ReadonlyArray<string>,
): Record<string, string> {
  const picked: Record<string, string> = {};
  for (const name of names) {
    const value = environment[name];
    if (value !== undefined && value !== "") picked[name] = value;
  }
  return picked;
}

export function createNodeWindowsInstallerFiles(): WindowsInstallerFiles {
  const resolveNative = (path: string): string => {
    try {
      return realpathSync.native(path);
    } catch {
      return path;
    }
  };
  return {
    makePrivateDirectory: async () => {
      const base =
        process.platform === "win32"
          ? resolveNative(tmpdir())
          : await realpath(tmpdir()).catch(() => tmpdir());
      const directory = await mkdtemp(join(base, "octant-update-"));
      if (process.platform !== "win32") await chmod(directory, 0o700);
      return process.platform === "win32" ? resolveNative(directory) : directory;
    },
    writeFile: (path, bytes) => writeFile(path, bytes, { flag: "wx", mode: 0o600 }),
    readFile: async (path) => new Uint8Array(await readFile(path)),
    removeDirectory: (path) => rm(path, { recursive: true, force: true }),
  };
}

/** Start the installer detached, so it outlives this process and can replace it. */
export function launchDetachedInstaller(path: string, args: ReadonlyArray<string>): Promise<void> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(path, [...args], { detached: true, stdio: "ignore", windowsHide: false });
    child.once("error", (error) => reject(error));
    child.once("spawn", () => {
      child.unref();
      resolvePromise();
    });
  });
}

export interface WindowsInstallerPortOptions {
  readonly quit: () => void;
  readonly productName: string;
  readonly executablePath?: string;
  readonly environment?: Readonly<Record<string, string | undefined>>;
  readonly publisher?: string;
  readonly beforeLaunch?: () => Promise<WindowsInstallerBeforeLaunchOutcome>;
  readonly files?: WindowsInstallerFiles;
  readonly readSignature?: (path: string) => Promise<AuthenticodeReport>;
  readonly launch?: (path: string, args: ReadonlyArray<string>) => Promise<void>;
  readonly exists?: (path: string) => Promise<boolean>;
}

/**
 * The installer hand-off for a packaged Windows copy.
 *
 * Offers updates only to a copy at the per-user installer's fixed location with
 * its uninstaller beside it, verifies the SHA-256 digest and Authenticode
 * publisher before stopping the owned host and launching the installer, and
 * fails closed for unpackaged, unpacked QA archive, or unsigned builds.
 */
export function createWindowsInstallerPort(
  options: WindowsInstallerPortOptions,
): WindowsInstallerPort {
  const environment = options.environment ?? process.env;
  const executablePath = options.executablePath ?? process.execPath;
  const files = options.files ?? createNodeWindowsInstallerFiles();
  const readSignature = options.readSignature ?? createAuthenticodeReader(environment);
  const launch = options.launch ?? launchDetachedInstaller;
  const publisher = options.publisher ?? OCTANT_WINDOWS_PUBLISHER;
  const exists =
    options.exists ??
    (async (path: string) => {
      try {
        await access(path);
        return true;
      } catch {
        return false;
      }
    });
  const locate = () =>
    readWindowsInstallLocation({
      executablePath,
      localAppData: environment.LOCALAPPDATA ?? "",
      productName: options.productName,
      exists,
    });
  return {
    locate,
    verifyAndRun: async (bytes, expectedSha256) => {
      if ((await locate()).kind !== "installed") return { kind: "not-installed" };
      const result = await runVerifiedInstaller({
        bytes,
        expectedSha256,
        publisher,
        files,
        readSignature,
        ...(options.beforeLaunch === undefined ? {} : { beforeLaunch: options.beforeLaunch }),
        launch,
      });
      if (result.kind === "launched") options.quit();
      return result;
    },
  };
}

/**
 * Construct the Windows installer hand-off only for packaged Windows builds.
 *
 * macOS (Squirrel), Linux (AppImage), and unpackaged Windows dev builds receive
 * `undefined` so their update paths stay untouched and unpackaged Windows
 * builds fail closed without starting an installer.
 */
export function createPackagedWindowsInstallerPort(
  options: WindowsInstallerPortOptions & {
    readonly platform: string;
    readonly packaged: boolean;
  },
): WindowsInstallerPort | undefined {
  if (options.platform !== "win32" || !options.packaged) return undefined;
  return createWindowsInstallerPort(options);
}

function hashesMatch(bytes: Uint8Array, expectedHex: string): boolean {
  if (!/^[0-9a-f]{64}$/.test(expectedHex)) return false;
  const actual = createHash("sha256").update(bytes).digest();
  return timingSafeEqual(actual, Buffer.from(expectedHex, "hex"));
}
