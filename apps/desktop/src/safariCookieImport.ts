import {
  closeSync,
  copyFileSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { ImportedCookie } from "@octant/contracts";
import { parseSafariBinaryCookies } from "@octant/domain";

const MAX_SAFARI_COOKIE_FILE_BYTES = 64 * 1024 * 1024;

export const MACOS_FULL_DISK_ACCESS_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles";

/**
 * The macOS `.app` bundle holding `execPath` (`<App>.app/Contents/MacOS/<Name>`),
 * or `execPath` itself when running outside an app bundle.
 */
export function macAppBundlePath(execPath: string): string {
  const runtimeDir = dirname(execPath);
  if (basename(runtimeDir) === "MacOS" && basename(dirname(runtimeDir)) === "Contents") {
    const bundleRoot = dirname(dirname(runtimeDir));
    if (basename(bundleRoot).endsWith(".app")) return bundleRoot;
  }
  return execPath;
}

export type SafariCookieAccess = "available" | "full-disk-access-required" | "unavailable";

export type SafariCookieReadOutcome =
  | {
      readonly status: "read";
      readonly cookies: ReadonlyArray<ImportedCookie>;
      readonly skipped: number;
    }
  | {
      readonly status: "refused";
      readonly reason: "full-disk-access-required" | "source-not-found" | "source-unreadable";
    };

export type SafariCookieImportOutcome =
  | { readonly status: "imported"; readonly imported: number; readonly skipped: number }
  | {
      readonly status: "refused";
      readonly reason: "full-disk-access-required" | "source-not-found" | "source-unreadable";
    };

export type SafariPathProbeResult = "readable" | "permission-denied" | "missing" | "error";

export interface SafariCookieSourceOptions {
  readonly home: string;
  readonly platform?: NodeJS.Platform;
  readonly now?: () => number;
  readonly workDirectory?: string;
  /** Opens a path read-only without reading bytes, to detect macOS TCC Full Disk Access. */
  readonly probePath?: (path: string) => SafariPathProbeResult;
}

export interface SafariCookieSource {
  readonly access: () => SafariCookieAccess;
  readonly read: (site?: string) => SafariCookieReadOutcome;
}

function errorCodeOf(error: unknown): string | undefined {
  return typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
    ? error.code
    : undefined;
}

function isPermissionDeniedError(error: unknown): boolean {
  const code = errorCodeOf(error);
  return code === "EPERM" || code === "EACCES";
}

function defaultProbePath(path: string): SafariPathProbeResult {
  try {
    const fd = openSync(path, "r");
    closeSync(fd);
    return "readable";
  } catch (error) {
    const code = errorCodeOf(error);
    if (code === "EPERM" || code === "EACCES") return "permission-denied";
    if (code === "ENOENT" || code === "ENOTDIR") return "missing";
    return "error";
  }
}

export function safariCookieCandidatePaths(home: string): ReadonlyArray<string> {
  return [
    join(
      home,
      "Library",
      "Containers",
      "com.apple.Safari",
      "Data",
      "Library",
      "Cookies",
      "Cookies.binarycookies",
    ),
    join(home, "Library", "Cookies", "Cookies.binarycookies"),
  ];
}

function safariContainerCookiesDirectory(home: string): string {
  return join(home, "Library", "Containers", "com.apple.Safari", "Data", "Library", "Cookies");
}

function locateSafariCookieStore(
  home: string,
  platform: NodeJS.Platform,
  probePath: (path: string) => SafariPathProbeResult,
):
  | { readonly status: "available"; readonly path: string }
  | { readonly status: "full-disk-access-required" }
  | { readonly status: "unavailable" } {
  if (platform !== "darwin") return { status: "unavailable" };
  let denied = false;
  for (const candidate of safariCookieCandidatePaths(home)) {
    const result = probePath(candidate);
    if (result === "readable") return { status: "available", path: candidate };
    if (result === "permission-denied") denied = true;
  }
  if (denied) return { status: "full-disk-access-required" };
  if (probePath(safariContainerCookiesDirectory(home)) === "permission-denied") {
    return { status: "full-disk-access-required" };
  }
  return { status: "unavailable" };
}

/**
 * Probes and reads Safari's `Cookies.binarycookies` inside the desktop app so
 * macOS checks the `.app` bundle's own Full Disk Access grant, even when the
 * host server runs independently in the background.
 */
export function createSafariCookieSource(options: SafariCookieSourceOptions): SafariCookieSource {
  const platform = options.platform ?? process.platform;
  const now = options.now ?? Date.now;
  const probePath = options.probePath ?? defaultProbePath;

  return {
    access() {
      const located = locateSafariCookieStore(options.home, platform, probePath);
      return located.status;
    },
    read(site) {
      const located = locateSafariCookieStore(options.home, platform, probePath);
      if (located.status === "full-disk-access-required") {
        return { status: "refused", reason: "full-disk-access-required" };
      }
      if (located.status === "unavailable") {
        return { status: "refused", reason: "source-not-found" };
      }
      const work = mkdtempSync(
        join(options.workDirectory ?? tmpdir(), "octant-safari-cookie-import-"),
      );
      try {
        const copy = join(work, "Cookies.binarycookies");
        copyFileSync(located.path, copy);
        if (statSync(copy).size > MAX_SAFARI_COOKIE_FILE_BYTES) {
          return { status: "refused", reason: "source-unreadable" };
        }
        const bytes = readFileSync(copy);
        const parsed = parseSafariBinaryCookies(bytes, {
          nowSeconds: Math.floor(now() / 1_000),
          ...(site === undefined ? {} : { site }),
        });
        return parsed.status === "read"
          ? parsed
          : { status: "refused", reason: "source-unreadable" };
      } catch (error) {
        return isPermissionDeniedError(error)
          ? { status: "refused", reason: "full-disk-access-required" }
          : { status: "refused", reason: "source-unreadable" };
      } finally {
        rmSync(work, { recursive: true, force: true });
      }
    },
  };
}
