/**
 * The host's side of GitLab: the bundled plugin's registration, the `glab`
 * sign-in it may use, and Settings › GitLab. While the GitLab plugin is
 * switched off nothing here runs `glab` or makes a request, and nothing is
 * deleted: switching it on again finds the person's login where `glab` keeps
 * it.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { GitlabConnectionSnapshot } from "@octant/contracts/gitlab-connection";
import { canonicalGitlabHost, gitlabRemoteLocation } from "@octant/domain/gitlab-remote-identity";
import type { ForgeHost } from "@octant/plugin-api/forge";
import type { IntegrationSourceRegistration } from "@octant/plugin-api/integration";
import { createIntegrationHostPort } from "../integration/integrationHostPort";
import { contributeGitlabForge } from "../plugins/gitlab/gitlabForgeAdapter";
import { resolveCliExecutableFromPath } from "../serverConfig";
import type { ForgeAdapterRegistry } from "./forgeAdapterRegistry";
import type { ForgeCallSignIn } from "./forgeRouter";
import {
  GitlabSignIn,
  GITLAB_VERSION_FLOOR_TEXT,
  type GitlabRemoteRepository,
} from "./gitlabSignIn";
import { GlabLogin, GLAB_MIN_VERSION_TEXT } from "./glabLogin";

/** The bundled GitLab plugin's slot in the forge adapter registry. */
export const GITLAB_FORGE_PLUGIN_ID = "gitlab";

export interface GitlabForgeHost {
  /**
   * The GitLab project a Project's remote names: its canonical host and its
   * path relative to the instance, which every adapter call for that Project
   * names. Undefined while the GitLab plugin is off, on a host another forge
   * claims, or where the remote names no project on that instance.
   */
  readonly repositoryOf: (
    remote: string,
    signal: AbortSignal,
  ) => Promise<{ readonly host: ForgeHost; readonly path: string } | undefined>;
  /**
   * As `repositoryOf`, and also says when an HTTPS remote names a GitLab
   * address (one GitLab's name vouches for) where glab holds no login.
   */
  readonly remoteRepository: (
    remote: string,
    signal: AbortSignal,
  ) => Promise<GitlabRemoteRepository | undefined>;
  /** What the forge router asks the host about GitLab. */
  readonly router: {
    readonly signedIn: (forge: string) => ReadonlySet<ForgeHost>;
    readonly withholdsClaim: (forge: string, host: string) => boolean;
    readonly canonicalHost: (host: string) => string;
    readonly readSignIns: (host: string, path: string, signal: AbortSignal) => Promise<void>;
    readonly signIn: (
      pluginId: string,
      host: ForgeHost,
      path: string,
      signal: AbortSignal,
    ) => Promise<ForgeCallSignIn | undefined>;
  };
  readonly settings: {
    snapshot(signal: AbortSignal): Promise<GitlabConnectionSnapshot>;
    checkAgain(signal: AbortSignal): Promise<GitlabConnectionSnapshot>;
  };
  readonly registration: IntegrationSourceRegistration | undefined;
}

export function createGitlabForgeHost(options: {
  readonly registry: ForgeAdapterRegistry;
  readonly isEffective: () => boolean;
  /** Whether another forge (GitHub, through `gh`) claims a host. */
  readonly otherForgeClaims: (host: string) => boolean;
  /**
   * Settles once the other forge's hosts were read at least once, so a host
   * it signs in to is known before glab is asked about it.
   */
  readonly otherForgeHostsSettled?: () => Promise<void>;
  /** Every Code Project's observed remote URLs. */
  readonly projectRemotes: (signal: AbortSignal) => Promise<ReadonlyArray<string>>;
  readonly dataDirectory: string;
  readonly environment: NodeJS.ProcessEnv;
  readonly platform: NodeJS.Platform;
  readonly login?: GlabLogin;
  readonly fetch?: (input: Request) => Promise<Response>;
}): GitlabForgeHost {
  const workFolder = join(options.dataDirectory, "forges", "glab");
  const packaged =
    options.environment.OCTANT_PACKAGED_RUNTIME === "1" ||
    options.environment.ELECTRON_RUN_AS_NODE === "1";
  const login =
    options.login ??
    new GlabLogin({
      resolveExecutable: () =>
        resolveCliExecutableFromPath("glab", options.environment.PATH, { trustedOnly: packaged }),
      workFolder,
      inherited: options.environment,
      platform: options.platform,
    });
  if (options.login === undefined) mkdirSync(workFolder, { recursive: true, mode: 0o700 });
  const signIn = new GitlabSignIn({
    login,
    otherForgeClaims: options.otherForgeClaims,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  });

  const registration = contributeGitlabForge(
    createIntegrationHostPort({
      registerForgeAdapter: options.registry.registrationFor(GITLAB_FORGE_PLUGIN_ID, () => ({
        installed: true,
        trusted: true,
        enabled: options.isEffective(),
      })),
      // The plugin reaches GitLab only through each forge call's host port.
      fetch: async () => {
        throw new TypeError("GitLab is reached only through a forge call's host port.");
      },
    }),
  );

  const snapshot = async (signal: AbortSignal): Promise<GitlabConnectionSnapshot> => {
    if (!options.isEffective()) {
      return {
        glab: { status: "missing" },
        minimumGlabVersion: GLAB_MIN_VERSION_TEXT,
        gitlabVersionFloor: GITLAB_VERSION_FLOOR_TEXT,
        hosts: [],
      };
    }
    // As the router does before routing a GitLab claim: a GitHub Enterprise
    // host gh signs in to must be known as GitHub's before glab is asked.
    await options.otherForgeHostsSettled?.().catch(() => undefined);
    const remotes: Array<{ readonly host: string; readonly path: string }> = [];
    for (const remote of await options.projectRemotes(signal)) {
      const location = gitlabRemoteLocation(remote);
      // GitHub's hosts are GitHub's rows, a GitLab-like name included: GitLab
      // never claims a host gh signs in to.
      if (location === undefined || options.otherForgeClaims(location.host)) continue;
      remotes.push(location);
    }
    return signIn.snapshot(remotes, signal);
  };

  const remoteRepository = async (
    remote: string,
    signal: AbortSignal,
  ): Promise<GitlabRemoteRepository | undefined> => {
    if (!options.isEffective()) return undefined;
    const location = gitlabRemoteLocation(remote);
    if (location === undefined) return undefined;
    // A GitHub Enterprise host gh signs in to is GitHub's, so it must be
    // known before glab is asked about the host.
    await options.otherForgeHostsSettled?.().catch(() => undefined);
    if (options.otherForgeClaims(location.host)) return undefined;
    return signIn.repositoryOf(location, signal);
  };

  return {
    repositoryOf: async (remote, signal) => {
      const answer = await remoteRepository(remote, signal);
      return answer?.status === "resolved" ? { host: answer.host, path: answer.path } : undefined;
    },
    remoteRepository,
    router: {
      signedIn: (forge) =>
        forge === "gitlab" && options.isEffective() ? signIn.signedInHosts() : new Set(),
      withholdsClaim: (forge, host) => forge === "gitlab" && options.otherForgeClaims(host),
      // An altssh.gitlab.com remote is gitlab.com's, so its calls go to,
      // sign in on and check links against gitlab.com.
      canonicalHost: canonicalGitlabHost,
      readSignIns: async (host, path, signal) => {
        if (options.isEffective()) await signIn.readSignIn(host, path, signal);
      },
      signIn: async (pluginId, host, path, signal) => {
        // The person's glab login is attached only to the bundled GitLab
        // plugin's calls, never to another plugin that names the same forge.
        if (pluginId !== GITLAB_FORGE_PLUGIN_ID) return undefined;
        if (!options.isEffective()) return { status: "refused", reason: "failed" };
        return signIn.callSignIn(String(host), path, signal);
      },
    },
    settings: {
      snapshot,
      checkAgain: (signal) => {
        signIn.clear();
        return snapshot(signal);
      },
    },
    registration,
  };
}
