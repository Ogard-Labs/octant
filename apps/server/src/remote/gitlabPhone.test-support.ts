import { randomUUID } from "node:crypto";
import { decodeThreadId, decodeProjectId, type EventActor } from "@octant/contracts";
import { decodeForgeHost } from "@octant/contracts/forge-identity";
import { vi } from "vitest";
import { CodeProjectPullRequestService } from "../checkout/codeProjectPullRequestService";
import { CodeProjectPullRequestActionService } from "../checkout/codeProjectPullRequestActionService";
import {
  CodeProjectPullRequestSwitchService,
  pullRequestAutoFixRoutes,
} from "../checkout/codeProjectPullRequestSwitchService";
import { GitlabProjectMergeRequests } from "../checkout/gitlabProjectMergeRequests";
import {
  GitlabMergeRequestActions,
  journalGitlabMerge,
  journalGitlabMergeWhenReady,
  journalPullRequestActionV2,
} from "../checkout/gitlabMergeRequestActions";
import { PullRequestLinkService } from "../checkout/pullRequestLinkService";
import type { CheckoutThreadRouteService } from "../checkoutThreadRoutes";
import { createForgeRouter, type ForgeRouterWrites } from "../forges/forgeRouter";
import { createGithubForgeBridge } from "../forges/githubForgeBridge";
import type { Journal } from "../persistence/journal";

/** A local checkout Project with a linked merge request, no gh, and in-memory forge replies. */
export function gitlabPhoneProject(
  journal: Journal,
  clock: () => string,
  sessionIsCurrent: Parameters<typeof pullRequestAutoFixRoutes>[1],
) {
  const projectId = decodeProjectId(randomUUID());
  const threadId = decodeThreadId(randomUUID());
  const target = {
    projectId,
    forge: "gitlab",
    repositoryOwner: "acme/platform",
    repositoryName: "app",
    number: 12,
  } as const;
  const host = decodeForgeHost("gitlab.com");
  const path = "acme/platform/app";
  const remote = `https://${host}/${path}.git`;
  const headSha = "a".repeat(40);
  const row = {
    number: target.number,
    title: "Search the index",
    author: "ada",
    state: "open",
    baseBranch: "main",
    headBranch: "search",
    headSha,
    mergeability: "mergeable",
    updatedAt: clock(),
    pullRequestNodeId: "9012",
    url: `https://${host}/${path}/-/merge_requests/12`,
  } as const;
  const router = createForgeRouter({
    github: createGithubForgeBridge({ admittedHosts: () => new Set() }),
  });
  const merge = vi.fn<ForgeRouterWrites["merge"]>().mockResolvedValue({ status: "merged" });
  const requiredChecks = vi.fn<ForgeRouterWrites["requiredChecks"]>().mockResolvedValue("passing");
  const writes: ForgeRouterWrites = {
    ...router.forgeWrites,
    summary: async () => ({
      ...row,
      status: "read",
      state: merge.mock.calls.length ? "merged" : "open",
    }),
    comment: async () => ({ status: "done" }),
    review: async () => ({ status: "done" }),
    mergeOptions: async () => ({
      status: "read",
      state: "open",
      headSha,
      baseBranch: "main",
      methods: ["squash"],
      rebaseNeeded: false,
      train: false,
      queued: false,
    }),
    viewerPermissions: async () => ({ status: "read", merge: true, approve: true }),
    observe: async () => ({
      status: "observed",
      state: "open",
      headSha,
      autoMerge: false,
      queued: false,
    }),
    setAutoMerge: async ({ enabled }) => ({ status: enabled ? "enabled" : "disabled" }),
    requiredChecks,
    merge,
  };
  const registry = new PullRequestLinkService({ journal, clock, uuid: randomUUID });
  const projects = new CodeProjectPullRequestService({
    clock,
    projects: {
      validatedCodeRoot: async (id, signal) =>
        id === projectId && !signal.aborted ? "/repos/app" : undefined,
      bootstrap: async () => ({
        active: [
          {
            id: projectId,
            name: "App",
            type: "code",
            lifecycle: "active",
            binding: { canonicalRoot: "/repos/app" },
          },
        ],
      }),
    },
    remotes: { remotes: async () => [{ name: "origin", fetchUrl: remote, pushUrl: remote }] },
    list: router.pullRequests,
    detail: router.pullRequests,
    threads: { list: async () => [] },
    gitlab: new GitlabProjectMergeRequests({
      clock,
      threadLinks: {
        registry,
        readThread: (id) => ({ id, projectId, title: row.title }),
        created: () => [{ host, path, number: row.number, threadId }],
      },
      reads: {
        isEffective: () => true,
        remoteRepository: async () => ({ status: "resolved", host, path }),
        summary: writes.summary,
        listActive: async () => ({
          status: "ok",
          rows: [
            {
              ...row,
              draft: false,
              checks: "passing",
              review: "pending",
              reviewRequestedFrom: ["alice.dev"],
              failingChecks: [],
              crossRepository: false,
            },
          ],
        }),
        observeReviewByIdentity: async () => ({
          status: "observed",
          freshness: "fresh",
          staleSections: [],
          ambiguous: false,
          pullRequest: {
            ...row,
            baseRepository: path,
            headRepository: path,
            matchesDeliveryBranch: false,
          },
          description: "Adds search.",
          diff: "",
          diffTruncated: false,
          files: [],
          commits: [],
          reviews: [],
          comments: [],
          checks: [],
        }),
      },
    }),
    gitlabMergeOptions: (...args) => gitlab.detailMergeOptions(...args),
  });
  const audit = (actor?: EventActor) => ({ clock, uuid: randomUUID, ...(actor && { actor }) });
  const gitlab = new GitlabMergeRequestActions({
    clock,
    writes,
    repository: projects.gitlabRepository.bind(projects),
    record: (record, actor) => journalPullRequestActionV2(journal, record, audit(actor)),
    recordMerge: (record, actor) => journalGitlabMerge(journal, record, audit(actor)),
    recordMergeWhenReady: (entry, actor) =>
      journalGitlabMergeWhenReady(journal, entry, audit(actor)),
  });
  const actions = new CodeProjectPullRequestActionService({
    authority: projects,
    forge: router.actions,
    gitlab,
    merge: vi.fn(),
    record: vi.fn(),
  });
  const switches = new CodeProjectPullRequestSwitchService({
    journal,
    clock,
    uuid: randomUUID,
    gitlab,
    authority: projects,
    forge: router.switches,
    threads: {
      inspect: () => ({ status: "available", turnActive: false }),
      markOutsideContent: vi.fn(),
      startTurn: vi.fn(),
      notifyPerson: vi.fn(),
    },
  });
  const service: Partial<CheckoutThreadRouteService> = {
    refreshProjectPullRequests: (scope, command, signal) =>
      projects.refresh(scope, command, signal ?? AbortSignal.timeout(5000)),
    refreshProjectPullRequestDetail: (scope, command, signal) =>
      projects.refreshDetail(scope, command, signal ?? AbortSignal.timeout(5000)),
    actOnProjectPullRequest: actions.act.bind(actions),
    mergeProjectPullRequest: (scope, command, signal, caller, actor) =>
      actions.merge(scope, command, signal ?? AbortSignal.timeout(5000), caller, actor),
    mergeProjectPullRequestStack: actions.mergeStack.bind(actions),
    setProjectPullRequestMergeWhenReady: (scope, command, signal, caller, actor) =>
      switches.setMergeWhenReady(scope, command, caller, signal, actor),
    ...pullRequestAutoFixRoutes(switches, sessionIsCurrent),
  };
  return { service, target, threadId, headSha, merge, requiredChecks };
}
