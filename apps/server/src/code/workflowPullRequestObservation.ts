import type { CodeThread, CodeThreadId, ProjectId } from "@octant/contracts";
import {
  decodeScriptedWorkflowPullRequestPin,
  type ScriptedWorkflowPullRequestPin,
} from "@octant/contracts/scripted-workflows";
import type {
  CodeProjectPullRequestSwitchService,
  PullRequestObservationDemand,
} from "./codeProjectPullRequestSwitchService";
import type { ForgePullRequestSwitchRequest } from "./forgePullRequestPorts";
import { parseGithubPullRequestUrl } from "./pullRequestExtendedPort";
import type { PullRequestLinkReader } from "./pullRequestLinkService";

type Repository = Omit<ForgePullRequestSwitchRequest, "number">;
type Target =
  | { readonly threadId: CodeThreadId }
  | { readonly number: number }
  | { readonly url: string };
type Refused = { readonly status: "refused"; readonly reason: string };

export interface ScriptedWorkflowPullRequestPort {
  readonly threadInProject: (threadId: CodeThreadId, projectId: ProjectId) => boolean;
  readonly pin: (
    projectId: ProjectId,
    target: Target,
  ) => Promise<
    { readonly status: "pinned"; readonly pin: ScriptedWorkflowPullRequestPin } | Refused
  >;
  readonly authorize: (
    projectId: ProjectId,
    pin: ScriptedWorkflowPullRequestPin,
    threadId?: CodeThreadId,
  ) => Promise<{ readonly status: "authorized" } | Refused>;
  readonly demand: (demand: PullRequestObservationDemand) => void;
  readonly release: (key: string) => void;
}

const refused = (reason: string): Refused => ({ status: "refused", reason });

function sameRepository(a: Repository, b: Repository): boolean {
  return (
    a.host.toLowerCase() === b.host.toLowerCase() &&
    a.owner.toLowerCase() === b.owner.toLowerCase() &&
    a.name.toLowerCase() === b.name.toLowerCase()
  );
}

/** Host-local repository authority for read-only workflow demand. */
export function createWorkflowPullRequestObservation(options: {
  readonly repository: (projectId: ProjectId) => Promise<Repository | undefined>;
  readonly projectForge: (projectId: ProjectId) => Promise<string | undefined>;
  readonly githubAvailable: () => boolean;
  readonly supportsPullRequestWait: (host: string) => Promise<boolean>;
  readonly connectionRevoked: (host: string, projectId: ProjectId) => boolean;
  readonly readThread: (
    threadId: CodeThreadId,
  ) => Pick<CodeThread, "projectId" | "lifecycle"> | undefined;
  readonly links: Pick<
    PullRequestLinkReader,
    "resolveLink" | "listForThread" | "canonicalRepository"
  >;
  readonly poller: Pick<CodeProjectPullRequestSwitchService, "demand" | "release">;
}): ScriptedWorkflowPullRequestPort {
  async function repository(projectId: ProjectId): Promise<Repository | Refused> {
    const binding = await options.repository(projectId);
    if (binding === undefined) {
      return (await options.projectForge(projectId)) === "gitlab"
        ? refused("unsupported-forge: This forge cannot observe workflow pull-request waits.")
        : refused(
            "pull-request-outside-project: The Project does not resolve to one authorized repository.",
          );
    }
    if (!options.githubAvailable())
      return refused("forge-cli-unavailable: GitHub CLI is unavailable on this host.");
    const supported = await options.supportsPullRequestWait(binding.host);
    if (options.connectionRevoked(binding.host, projectId))
      return refused("forge-unauthorized: GitHub access is disconnected on this host.");
    return supported
      ? binding
      : refused("unsupported-forge: This forge cannot observe workflow pull-request waits.");
  }

  function belongsToRepository(
    projectId: ProjectId,
    binding: Repository,
    candidate: Repository,
  ): boolean {
    if (sameRepository(binding, candidate)) return true;
    if (candidate.host.toLowerCase() !== binding.host.toLowerCase()) return false;
    const canonical = options.links.canonicalRepository(projectId, candidate);
    return (
      canonical !== undefined && sameRepository(binding, { host: candidate.host, ...canonical })
    );
  }

  function threadInProject(threadId: CodeThreadId, projectId: ProjectId): boolean {
    const thread = options.readThread(threadId);
    return (
      thread !== undefined &&
      thread.lifecycle !== "archived" &&
      String(thread.projectId) === String(projectId)
    );
  }

  const noPullRequest = () =>
    refused("no-pull-request: The Code thread has no pull request in this Project.");
  return {
    threadInProject,
    pin: async (projectId, target) => {
      if ("threadId" in target && !threadInProject(target.threadId, projectId))
        return noPullRequest();
      const binding = await repository(projectId);
      if ("status" in binding) return binding;
      let number: number;
      let nodeId: string | undefined;
      if ("threadId" in target) {
        if (!threadInProject(target.threadId, projectId)) return noPullRequest();
        const candidates = new Map<string, { readonly number: number; readonly nodeId?: string }>();
        for (const link of options.links.listForThread(target.threadId)) {
          if (
            String(link.projectId) !== String(projectId) ||
            link.forge !== "github" ||
            !belongsToRepository(projectId, binding, {
              host: link.host,
              owner: link.repositoryOwner,
              name: link.repositoryName,
            })
          )
            continue;
          const id = link.changeRequestForgeId;
          candidates.set(id ?? String(link.number), {
            number: link.number,
            ...(id === undefined ? {} : { nodeId: id }),
          });
        }
        if (candidates.size > 1)
          return refused(
            "ambiguous-pull-request: The Code thread links to more than one pull request in this Project.",
          );
        const candidate = candidates.values().next().value;
        if (candidate === undefined) return noPullRequest();
        ({ number, nodeId } = candidate);
      } else {
        if ("number" in target) {
          number = target.number;
        } else {
          const parsed = parseGithubPullRequestUrl(target.url, binding.host);
          if (
            parsed === undefined ||
            !belongsToRepository(projectId, binding, {
              host: binding.host,
              owner: parsed.owner,
              name: parsed.repository,
            })
          )
            return refused(
              "pull-request-outside-project: The URL is outside the Project's connected repository.",
            );
          number = parsed.number;
        }
        nodeId = options.links.resolveLink({
          projectId,
          host: binding.host,
          repositoryOwner: binding.owner,
          repositoryName: binding.name,
          number,
        })?.changeRequestForgeId;
      }
      try {
        return {
          status: "pinned",
          pin: decodeScriptedWorkflowPullRequestPin({
            ...binding,
            number,
            ...(nodeId === undefined ? {} : { nodeId }),
          }),
        };
      } catch {
        return refused("no-pull-request: The repository or pull-request identity is invalid.");
      }
    },
    authorize: async (projectId, pin, threadId) => {
      const binding = await repository(projectId);
      if ("status" in binding) return binding;
      if (!sameRepository(binding, pin))
        return refused(
          "pull-request-outside-project: The pinned repository is no longer connected to the Project.",
        );
      if (threadId !== undefined && !threadInProject(threadId, projectId)) return noPullRequest();
      return { status: "authorized" };
    },
    demand: (demand) => options.poller.demand(demand),
    release: (key) => options.poller.release(key),
  };
}
