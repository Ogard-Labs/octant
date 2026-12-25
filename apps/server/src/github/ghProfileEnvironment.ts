import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A Project selection takes precedence over every spelling of an ambient
 * token or target, including case-insensitive Windows environment keys. */
export function githubLaunchEnvironment<T extends NodeJS.ProcessEnv>(
  base: T,
  github: { readonly host: string; readonly configDirectory: string } | undefined,
): T {
  if (!github) return base;
  const environment = { ...base };
  for (const name of Object.keys(environment)) {
    if (
      /^(?:GH_TOKEN|GITHUB_TOKEN|GH_ENTERPRISE_TOKEN|GITHUB_ENTERPRISE_TOKEN|GH_HOST|GH_CONFIG_DIR|GH_REPO)$/i.test(
        name,
      )
    )
      delete environment[name];
  }
  return { ...environment, GH_CONFIG_DIR: github.configDirectory, GH_HOST: github.host };
}

const HOSTNAME_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const LOGIN_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,126}[A-Za-z0-9])?$/;

/** One server-verified signed-in `gh` profile target for API or clone execution. */
export interface ResolvedGithubProfileTarget {
  readonly host: string;
  readonly login: string;
  readonly active: boolean;
}

/**
 * A DNS host name, with the port an Enterprise server on a non-standard port
 * is signed in to (`gh auth login --hostname ghe.example.com:8443`): its
 * repositories' host carries that port, and the profile must match it.
 */
export function isValidGithubHost(host: string): boolean {
  const [name = "", port, ...rest] = host.split(":");
  return (
    rest.length === 0 &&
    name.length <= 253 &&
    HOSTNAME_PATTERN.test(name) &&
    !/^\d+(?:\.\d+)+$/.test(name) &&
    (port === undefined || (/^[1-9]\d{0,4}$/.test(port) && Number(port) < 65_536))
  );
}

export function isValidGithubLogin(login: string): boolean {
  return LOGIN_PATTERN.test(login);
}

export interface PreparedGhProfileEnvironment {
  readonly environment: NodeJS.ProcessEnv;
  readonly host: string;
  /**
   * True when an ephemeral `GH_CONFIG_DIR` selects a non-active `gh` login.
   * Callers verify `gh api --hostname <host> user` matches `login` before
   * trusting results, because `gh` falls back to its legacy keyless keyring
   * entry if a specific user's keyring item disappeared.
   */
  readonly requiresViewerCheck: boolean;
  readonly cleanup: () => void;
}

/**
 * Prepares a sanitized child environment targeting one verified `gh` profile
 * without reading any token or mutating the user's real `gh` configuration.
 *
 * For an active account on `host`, the user's existing `GH_CONFIG_DIR` is used
 * directly (with `GH_HOST` set for Enterprise hosts). For a non-active account
 * on `host`, a short-lived `0700` `GH_CONFIG_DIR` with a `0600` `hosts.yml`
 * selects `user: <login>` so `gh` resolves that login's own credential from
 * the host OS keyring directly.
 */
export function prepareGhProfileEnvironment(
  baseEnvironment: NodeJS.ProcessEnv,
  target: ResolvedGithubProfileTarget | undefined,
): PreparedGhProfileEnvironment | undefined {
  if (target === undefined) {
    return {
      environment: baseEnvironment,
      host: "github.com",
      requiresViewerCheck: false,
      cleanup: () => undefined,
    };
  }
  if (!isValidGithubHost(target.host) || !isValidGithubLogin(target.login)) {
    return undefined;
  }
  if (target.active) {
    return {
      environment: { ...baseEnvironment, GH_HOST: target.host },
      host: target.host,
      requiresViewerCheck: false,
      cleanup: () => undefined,
    };
  }
  let configDir: string | undefined;
  try {
    configDir = mkdtempSync(join(tmpdir(), "octant-gh-profile-"));
    const hostsYaml = [
      `${JSON.stringify(target.host)}:`,
      "    git_protocol: https",
      "    users:",
      `        ${JSON.stringify(target.login)}:`,
      `    user: ${JSON.stringify(target.login)}`,
      "",
    ].join("\n");
    writeFileSync(join(configDir, "hosts.yml"), hostsYaml, { mode: 0o600 });
  } catch {
    if (configDir !== undefined) {
      try {
        rmSync(configDir, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup of the ephemeral temp directory.
      }
    }
    return undefined;
  }
  const ownedDir = configDir;
  let cleaned = false;
  return {
    environment: {
      ...baseEnvironment,
      GH_CONFIG_DIR: ownedDir,
      GH_HOST: target.host,
    },
    host: target.host,
    requiresViewerCheck: true,
    cleanup: () => {
      if (cleaned) return;
      cleaned = true;
      try {
        rmSync(ownedDir, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup of a token-free ephemeral hosts.yml directory.
      }
    },
  };
}
