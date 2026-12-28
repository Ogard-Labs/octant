import { isRecognisedGithubHost } from "@octant/domain/github-remote-identity";
import {
  sameGithubProfile,
  type ProjectGithubAccounts,
  type ProjectGithubLoginFailure,
} from "../github/projectGithubAccounts";
import type { CodeCheckoutId, ThreadId, ProjectId, GithubProfileRef } from "@octant/contracts";
import type {
  ForgeDeliveryTarget,
  ForgePullRequestPort,
  ForgePullRequestSwitchPort,
  ForgePullRequestViewedPort,
} from "../checkout/forgePullRequestPorts";
import { GhPullRequestActionPort } from "../checkout/ghPullRequestActionPort";
import {
  createGhCommandPort,
  GhPullRequestPort,
  type GhCommandPort,
} from "../checkout/ghPullRequestPort";
import { GhPullRequestSwitchPort } from "../checkout/ghPullRequestSwitchPort";
import { GhPullRequestViewedPort } from "../checkout/ghPullRequestViewedPort";

export type DeliveryTargetResolver = (
  threadId: ThreadId,
  checkoutId?: CodeCheckoutId,
) => Promise<ForgeDeliveryTarget | undefined>;

/** The four unchanged `gh` ports behind the GitHub bridge. */
export interface GithubForgeBridgePorts {
  readonly pullRequests: ForgePullRequestPort;
  readonly actions: GhPullRequestActionPort;
  readonly switches: ForgePullRequestSwitchPort;
  readonly viewed: ForgePullRequestViewedPort;
  /** The thread-scoped `gh` calls, reading the delivery target through `resolveTarget`. */
  readonly threadPort: (resolveTarget: DeliveryTargetResolver) => GhPullRequestPort;
}

/**
 * GitHub's entry in the forge router: host-private, because it runs the
 * person's `gh`, which no plugin may run. It holds every capability GitHub has
 * today, the host-only ones included. `ports` is absent when `gh` is missing
 * or refused validation; the router then answers every GitHub call as it
 * always has without `gh`. The entry is never gated by the GitHub plugin
 * switch: the pull-request plumbing stays on when that plugin is off.
 */
export interface GithubForgeBridge {
  /** GitHub's remote rule: a recognised GitHub host or one the person's `gh` admits. */
  readonly claims: (host: string) => boolean;
  /** Settles once the admitted hosts were read at least once. */
  readonly hostsSettled?: () => Promise<void>;
  readonly ports?: GithubForgeBridgePorts;
  readonly threadProject?: (threadId: ThreadId) => ProjectId | undefined;
  readonly withProject?: <T>(
    projectId: ProjectId,
    host: string,
    signal: AbortSignal,
    run: (ports: GithubForgeBridgePorts) => Promise<T>,
    refused: (failure: ProjectGithubLoginFailure) => T,
  ) => Promise<T>;
}

export function createGithubForgeBridge(options: {
  /** The validated `gh` command, or the executable to validate. */
  readonly command?: GhCommandPort;
  readonly projects?: {
    readonly accounts: Pick<ProjectGithubAccounts, "resolve">;
    readonly profile: (projectId: ProjectId) => GithubProfileRef | undefined;
    readonly threadProject: (threadId: ThreadId) => ProjectId | undefined;
  };
  readonly ghExecutable?: string;
  readonly admittedHosts: () => ReadonlySet<string>;
  readonly admittedHostsRead?: () => Promise<void>;
  readonly inheritedEnvironment?: NodeJS.ProcessEnv;
}): GithubForgeBridge {
  // GitHub's remote rule, with the host's name checked first: reading the
  // admitted hosts can start a `gh auth status` run, which a call on a
  // recognised GitHub host never needs.
  const claims = (host: string) =>
    isRecognisedGithubHost(host) || options.admittedHosts().has(host);
  const settled =
    options.admittedHostsRead === undefined ? {} : { hostsSettled: options.admittedHostsRead };
  const command = ((): GhCommandPort | undefined => {
    if (options.command !== undefined) return options.command;
    if (options.ghExecutable === undefined) return undefined;
    try {
      return createGhCommandPort({ ghPath: options.ghExecutable });
    } catch {
      return undefined;
    }
  })();
  if (command === undefined) return { claims, ...settled };
  const environment =
    options.inheritedEnvironment === undefined
      ? {}
      : { inheritedEnvironment: options.inheritedEnvironment };
  const portsFor = (command: GhCommandPort): GithubForgeBridgePorts => ({
    pullRequests: new GhPullRequestPort({
      command,
      resolveTarget: async () => undefined,
      ...environment,
    }),
    actions: new GhPullRequestActionPort({ command, ...environment }),
    switches: new GhPullRequestSwitchPort({ command }),
    viewed: new GhPullRequestViewedPort({ command }),
    threadPort: (resolveTarget) =>
      new GhPullRequestPort({ command, resolveTarget, ...environment }),
  });
  const ports = portsFor(command);
  const projects = options.projects;
  if (!projects) return { claims, ...settled, ports };
  return {
    claims,
    ...settled,
    ports,
    threadProject: projects.threadProject,
    async withProject(projectId, host, signal, run, refused) {
      const profile = projects.profile(projectId);
      const unavailable = () => refused({ status: "unavailable", reason: "disconnected" });
      if ((profile && profile.host !== host) || signal.aborted) return unavailable();
      const current = () =>
        !signal.aborted && sameGithubProfile(profile, projects.profile(projectId));
      const result = profile && (await projects.accounts.resolve(profile, signal));
      const prepared = result?.status === "ready" ? result.prepared : undefined;
      try {
        if (!current()) return unavailable();
        if (result?.status === "unavailable") return refused(result);
        // A read and its following write must use the same Project choice,
        // including the CLI default. Block any retries once that choice changes.
        let stale = false;
        const scoped = portsFor({
          run: async (args, options, activeSignal) => {
            if (stale || !current()) {
              stale = true;
              return { exitCode: 1, stdout: "" };
            }
            return command.run(
              args,
              prepared ? { ...options, environment: prepared.environment } : options,
              activeSignal,
            );
          },
        });
        const response = await run(scoped);
        return stale ? unavailable() : response;
      } finally {
        prepared?.cleanup();
      }
    },
  };
}
