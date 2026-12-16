import { isRecognisedGithubHost } from "@octant/domain/github-remote-identity";
import type { CodeCheckoutId, CodeThreadId } from "@octant/contracts";
import type {
  ForgeDeliveryTarget,
  ForgePullRequestPort,
  ForgePullRequestSwitchPort,
  ForgePullRequestViewedPort,
} from "../code/forgePullRequestPorts";
import { GhPullRequestActionPort } from "../code/ghPullRequestActionPort";
import {
  createGhCommandPort,
  GhPullRequestPort,
  type GhCommandPort,
} from "../code/ghPullRequestPort";
import { GhPullRequestSwitchPort } from "../code/ghPullRequestSwitchPort";
import { GhPullRequestViewedPort } from "../code/ghPullRequestViewedPort";

export type DeliveryTargetResolver = (
  threadId: CodeThreadId,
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
}

export function createGithubForgeBridge(options: {
  /** The validated `gh` command, or the executable to validate. */
  readonly command?: GhCommandPort;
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
  return {
    claims,
    ...settled,
    ports: {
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
    },
  };
}
