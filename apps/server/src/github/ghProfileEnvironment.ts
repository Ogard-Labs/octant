import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HOSTNAME_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const LOGIN_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,126}[A-Za-z0-9])?$/;

/** One server-verified signed-in `gh` profile target for API or clone execution. */
export interface ResolvedGithubProfileTarget {
  readonly host: string;
  readonly login: string;
  readonly active: boolean;
}

export function isValidGithubHost(host: string): boolean {
  return host.length <= 253 && HOSTNAME_PATTERN.test(host) && !/^\d+(?:\.\d+)+$/.test(host);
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
    const environment: NodeJS.ProcessEnv =
      target.host === "github.com" ? baseEnvironment : { ...baseEnvironment, GH_HOST: target.host };
    return {
      environment,
      host: target.host,
      requiresViewerCheck: false,
      cleanup: () => undefined,
    };
  }
  const configDir = mkdtempSync(join(tmpdir(), "octant-gh-profile-"));
  const hostsYaml = [
    `${target.host}:`,
    "    git_protocol: https",
    "    users:",
    `        ${target.login}:`,
    `    user: ${target.login}`,
    "",
  ].join("\n");
  try {
    writeFileSync(join(configDir, "hosts.yml"), hostsYaml, { mode: 0o600 });
  } catch {
    rmSync(configDir, { recursive: true, force: true });
    return undefined;
  }
  let cleaned = false;
  return {
    environment: {
      ...baseEnvironment,
      GH_CONFIG_DIR: configDir,
      GH_HOST: target.host,
    },
    host: target.host,
    requiresViewerCheck: true,
    cleanup: () => {
      if (cleaned) return;
      cleaned = true;
      try {
        rmSync(configDir, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup of a token-free ephemeral hosts.yml directory.
      }
    },
  };
}
