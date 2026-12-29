import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  boundPrincipalIsRestricted,
  boundPrincipalIsAgent,
  boundPrincipalIsHubIntroduced,
  authenticateRoutePrincipal,
  retainRouteAdmissionCurrent,
} from "./principalRouteContext";
import { hubActRefusal, type HubActScopePort } from "./hub/hubActScope";
import { isAgentGrantSession, principalActsAsHostPerson } from "./clientPrincipal";
import {
  decodeImportProviderFoldersRequest,
  decodeMemoryCommand,
  decodeProjectMemoryProposalDecision,
  decodeProjectMemoryProposalDecisionResult,
  decodeProjectMemoryProposalList,
  decodeThreadId,
  decodeProjectCommand,
  decodeProjectId,
  type ProjectFailure,
  type ProjectId,
  type ProjectRepositoriesList,
  type WindowId,
} from "@octant/contracts";
import type { CheckoutEnvironmentServiceApi } from "./checkoutEnvironmentService";
import { authenticateProjectRequest } from "./projectBindingRoutes";
import { readPrincipalRouteContext } from "./principalRouteContext";
import type { ProjectIconReader } from "./projectIcon";
import { MAX_PROJECT_ICON_BYTES, projectIconTypesAccepted } from "./projectIcon";
import type { ProjectCustomIconStore } from "./projectIconStore";
import { eventActorForPrincipal } from "./principalEventActor";
import type { ProviderFolderScanApi } from "./providerFolderScanService";
import { ProjectServiceError, type ProjectServiceApi } from "./projectService";
import type { ProjectMemoryProposalService } from "./projectMemory/projectMemoryProposalService";
import { isLoopbackHostname } from "./shellRoutes";
import { WindowAuthorityError, type WindowAuthorityStore } from "./windowAuthorityStore";

const DEFAULT_BODY_LIMIT = 1_048_576;
const METHODS = "GET, POST, PUT, DELETE, OPTIONS";
const HEADERS = "content-type, x-octant-window-capability";

export interface ProjectRouteDependencies {
  readonly service: ProjectServiceApi;
  readonly environmentService: CheckoutEnvironmentServiceApi;
  readonly windowAuthorityStore: WindowAuthorityStore;
  /** Absent on a host with no icon lookup: every Project then has no icon. */
  readonly icons?: ProjectIconReader;
  /** Absent on a host that cannot keep a chosen icon: setting one is then refused. */
  readonly customIcons?: Pick<ProjectCustomIconStore, "write" | "remove">;
  /** Memory changes agents asked for, answered by the window whose turn raised them. */
  readonly memoryProposals?: Pick<ProjectMemoryProposalService, "list" | "decide">;
  /** Read-only bounded repository discovery for a bound checkout Project. */
  readonly listRepositories?: (
    windowId: WindowId,
    projectId: ProjectId,
    signal: AbortSignal,
  ) => Promise<ProjectRepositoriesList>;
  /** Read-only first-run provider folder discovery and one-click checkout Project import. */
  readonly providerFolderScan?: ProviderFolderScanApi;
  readonly maxRequestBodySize?: number;
  readonly now?: () => number;
  /** The member's Act item, read at each request; undefined while this host is in no hub. */
  readonly hubActScope?: () => HubActScopePort | undefined;
}

export function createProjectRouteHandler(dependencies: ProjectRouteDependencies) {
  const now = dependencies.now ?? Date.now;
  const bodyLimit = dependencies.maxRequestBodySize ?? DEFAULT_BODY_LIMIT;
  return async (request: Request): Promise<Response | undefined> => {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/projects/")) return undefined;
    const origin = request.headers.get("origin");
    if (!isLoopbackHostname(url.hostname))
      return response(
        { category: "unsupported", message: "Project API requests must use loopback." },
        400,
        null,
      );
    if (origin !== null && !isAllowedOrigin(origin))
      return response(
        { category: "unsupported", message: "Renderer origin is not allowed." },
        400,
        null,
      );
    if (request.method === "OPTIONS")
      return new Response(null, { status: 204, headers: corsHeaders(origin) });

    const isBootstrap = url.pathname === "/api/projects/bootstrap";
    const isSearch = url.pathname === "/api/projects/search";
    const isCommands = url.pathname === "/api/projects/commands";
    const isMemoryCommands = url.pathname === "/api/projects/memory/commands";
    const isMemoryProposals = url.pathname === "/api/projects/memory/proposals";
    const isMemoryProposalDecision = url.pathname === "/api/projects/memory/proposals/decide";
    const isProviderFolderScan = url.pathname === "/api/projects/provider-folders/scan";
    const isProviderFolderImport = url.pathname === "/api/projects/provider-folders/import";
    const memoryMatch = /^\/api\/projects\/([^/]+)\/memory$/.exec(url.pathname);
    const isMemory = memoryMatch !== null;
    const environmentMatch = /^\/api\/projects\/([^/]+)\/environment$/.exec(url.pathname);
    const isEnvironment = environmentMatch !== null;
    const repositoriesMatch = /^\/api\/projects\/([^/]+)\/repositories$/.exec(url.pathname);
    const isRepositories = repositoriesMatch !== null;
    const githubMatch = /^\/api\/projects\/([^/]+)\/github-logins$/.exec(url.pathname);
    const isGithub = githubMatch !== null;
    const iconMatch = /^\/api\/projects\/([^/]+)\/icon$/.exec(url.pathname);
    const isIcon = iconMatch !== null;
    if (
      !isBootstrap &&
      !isSearch &&
      !isCommands &&
      !isMemoryCommands &&
      !isMemoryProposals &&
      !isMemoryProposalDecision &&
      !isProviderFolderScan &&
      !isProviderFolderImport &&
      !isMemory &&
      !isEnvironment &&
      !isGithub &&
      !isRepositories &&
      !isIcon
    )
      return undefined;
    const isPost =
      isCommands ||
      isMemoryCommands ||
      isMemoryProposalDecision ||
      isProviderFolderScan ||
      isProviderFolderImport;
    const changesIcon = isIcon && (request.method === "PUT" || request.method === "DELETE");
    if (
      ((isBootstrap ||
        isSearch ||
        isMemory ||
        isMemoryProposals ||
        isEnvironment ||
        isGithub ||
        isRepositories) &&
        request.method !== "GET") ||
      (isIcon && request.method !== "GET" && !changesIcon) ||
      (isPost && request.method !== "POST")
    ) {
      return response(
        { category: "unsupported", message: "HTTP method is not supported for this route." },
        400,
        origin,
      );
    }

    let body: unknown = {};
    if (isPost && !isProviderFolderScan) {
      const read = await readJson(request, bodyLimit);
      if (read.kind === "too-large")
        return response(
          { category: "invalid", message: "Request body is too large." },
          413,
          origin,
        );
      if (read.kind === "invalid")
        return response(
          { category: "invalid", message: "Command body must be valid JSON." },
          400,
          origin,
        );
      body = read.value;
    }
    if (
      (isBootstrap && url.search !== "") ||
      (isSearch && [...url.searchParams.keys()].some((key) => key !== "q")) ||
      ((isPost || isMemory || isMemoryProposals || isIcon || isGithub || isRepositories) &&
        url.search !== "") ||
      (isEnvironment &&
        [...url.searchParams.keys()].some((key) => key !== "threadId" && key !== "fresh"))
    ) {
      return response({ category: "invalid", message: "Project request is invalid." }, 400, origin);
    }

    let windowId;
    try {
      windowId = authenticateProjectRequest({
        request,
        body,
        store: dependencies.windowAuthorityStore,
        now: now(),
      });
    } catch (error) {
      if (error instanceof WindowAuthorityError)
        return response(
          { category: "unauthorized", message: "Project request is unauthorized." },
          401,
          origin,
        );
      return response({ category: "invalid", message: "Project request is invalid." }, 400, origin);
    }

    try {
      // A device only the hub introduced starts checkout threads only in a
      // Project the member's Act item names, so the checkout Projects it reads
      // are those, read at this request; the Code route refuses the rest.
      const actScope = boundPrincipalIsHubIntroduced(request)
        ? dependencies.hubActScope?.()
        : undefined;
      const outsideAct = (project: { readonly id: unknown; readonly type: string }) =>
        actScope !== undefined &&
        project.type === THREAD_ROUTE.checkout &&
        hubActRefusal(actScope, String(project.id), "start") !== undefined;
      if (isBootstrap) {
        const bootstrap = await dependencies.service.bootstrap(windowId);
        if (actScope === undefined) return response(bootstrap, 200, origin);
        const hidden = new Set(
          [...bootstrap.active, ...bootstrap.archived]
            .filter(outsideAct)
            .map((project) => String(project.id)),
        );
        return response(
          {
            active: bootstrap.active.filter((project) => !hidden.has(String(project.id))),
            archived: bootstrap.archived.filter((project) => !hidden.has(String(project.id))),
            availability: bootstrap.availability.filter(
              (entry) => !hidden.has(String(entry.projectId)),
            ),
            memory: bootstrap.memory.filter((entry) => !hidden.has(String(entry.projectId))),
          },
          200,
          origin,
        );
      }
      if (isSearch)
        return response(
          (await dependencies.service.search(url.searchParams.get("q") ?? "")).filter(
            // Bootstrap and internal policy reads still need the binding.
            // Project suggestions must never offer another thread's folder.
            (project) =>
              !outsideAct(project) &&
              (project.type === THREAD_ROUTE.text || project.origin !== "scratch"),
          ),
          200,
          origin,
        );
      if (changesIcon) {
        return await changeIcon({
          request,
          windowId,
          iconId: iconMatch[1] ?? "",
          origin,
          dependencies,
        });
      }
      if (isIcon) {
        let projectId;
        try {
          projectId = decodeProjectId(decodeURIComponent(iconMatch[1] ?? ""));
        } catch {
          return response({ category: "invalid", message: "Project ID is invalid." }, 400, origin);
        }
        const icon = (await dependencies.icons?.read(
          windowId,
          projectId,
          projectIconTypesAccepted(request.headers.get("accept")),
        )) ?? { status: "none" };
        // No icon is the ordinary case, so it is a plain refusal, not a failure.
        if (icon.status === "none") {
          const none = response(
            { category: "not-found", message: "This Project has no icon." },
            404,
            origin,
          );
          // An asker of other types may have an icon here.
          none.headers.append("vary", "accept");
          return none;
        }
        const headers = corsHeaders(origin);
        // Which file answers depends on the types the asker says it draws.
        headers.append("vary", "accept");
        headers.set("etag", icon.etag);
        // Which icon this is, so the page can offer to go back to the folder's own.
        headers.set("x-octant-project-icon-source", icon.source ?? "found");
        headers.set("x-octant-project-icon-found", icon.foundAvailable === false ? "0" : "1");
        // Revalidate on every use; the body is small and the person may edit the file.
        headers.set("cache-control", "private, no-cache");
        headers.set("x-content-type-options", "nosniff");
        // An SVG here is the Project's own file: it may draw, never run.
        headers.set(
          "content-security-policy",
          "default-src 'none'; style-src 'unsafe-inline'; sandbox",
        );
        if (request.headers.get("if-none-match") === icon.etag) {
          return new Response(null, { status: 304, headers });
        }
        headers.set("content-type", icon.mediaType);
        return new Response(icon.bytes, { status: 200, headers });
      }
      if (isGithub) {
        const principal = readPrincipalRouteContext(request)?.principal;
        if (principal !== undefined && principal.kind !== "local-window") {
          return response(
            { category: "unauthorized", message: "Choose a GitHub login in a local window." },
            403,
            origin,
          );
        }
        let projectId;
        try {
          projectId = decodeProjectId(decodeURIComponent(githubMatch[1] ?? ""));
        } catch {
          return response({ category: "invalid", message: "Project ID is invalid." }, 400, origin);
        }
        const store = dependencies.windowAuthorityStore;
        const context = authenticateRoutePrincipal({ request, store, now: now() });
        const current = retainRouteAdmissionCurrent({ request, context, store, now });
        const answer = await dependencies.service.githubLogins?.(projectId, request.signal);
        if (!current())
          return response(
            { category: "unauthorized", message: "Project request is unauthorized." },
            401,
            origin,
          );
        return response(answer ?? { status: "unavailable", profiles: [] }, 200, origin);
      }
      if (isRepositories) {
        if (dependencies.listRepositories === undefined) {
          return response(
            { category: "unavailable", message: "Repository discovery is unavailable." },
            503,
            origin,
          );
        }
        let projectId;
        try {
          projectId = decodeProjectId(decodeURIComponent(repositoriesMatch[1] ?? ""));
        } catch {
          return response({ category: "invalid", message: "Project ID is invalid." }, 400, origin);
        }
        if (
          actScope !== undefined &&
          hubActRefusal(actScope, String(projectId), "start") !== undefined
        ) {
          return response(
            { category: "unauthorized", message: "Project request is unauthorized." },
            403,
            origin,
          );
        }
        return response(
          await dependencies.listRepositories(windowId, projectId, request.signal),
          200,
          origin,
        );
      }
      if (isEnvironment) {
        const freshValue = url.searchParams.get("fresh");
        if (freshValue !== null && freshValue !== "1") {
          return response(
            { category: "invalid", message: "Project request is invalid." },
            400,
            origin,
          );
        }
        const fresh = freshValue === "1";
        let projectId;
        try {
          projectId = decodeProjectId(decodeURIComponent(environmentMatch[1] ?? ""));
        } catch {
          return response({ category: "invalid", message: "Project ID is invalid." }, 400, origin);
        }
        const threadValue = url.searchParams.get("threadId");
        if (threadValue !== null) {
          let threadId;
          try {
            threadId = decodeThreadId(threadValue);
          } catch {
            return response({ category: "invalid", message: "Thread ID is invalid." }, 400, origin);
          }
          return response(
            await dependencies.environmentService.observeThread(
              windowId,
              projectId,
              threadId,
              request.signal,
              fresh,
            ),
            200,
            origin,
          );
        }
        return response(
          await dependencies.environmentService.observe(windowId, projectId, request.signal, fresh),
          200,
          origin,
        );
      }
      if (isMemory) {
        let projectId;
        try {
          projectId = decodeProjectId(decodeURIComponent(memoryMatch[1] ?? ""));
        } catch {
          return response({ category: "invalid", message: "Project ID is invalid." }, 400, origin);
        }
        return response(await dependencies.service.memory(projectId), 200, origin);
      }
      if (isMemoryProposals || isMemoryProposalDecision) {
        const principal = readPrincipalRouteContext(request)?.principal;
        if (
          boundPrincipalIsAgent(request) ||
          (principal !== undefined && !principalActsAsHostPerson(principal))
        ) {
          return response(
            {
              category: "unauthorized",
              message:
                "Project memory confirmation cards are available only from a window on this computer or a device its person paired at Full.",
            },
            403,
            origin,
          );
        }
      }
      if (isMemoryProposals) {
        return response(
          decodeProjectMemoryProposalList({
            kind: "project-memory-proposal-list",
            proposals: dependencies.memoryProposals?.list(windowId) ?? [],
          }),
          200,
          origin,
        );
      }
      if (isMemoryProposalDecision) {
        let decision;
        try {
          decision = decodeProjectMemoryProposalDecision(body);
        } catch {
          return response(
            { category: "invalid", message: "Memory proposal decision is invalid." },
            400,
            origin,
          );
        }
        const result =
          dependencies.memoryProposals === undefined
            ? { kind: "project-memory-proposal-gone" as const }
            : await dependencies.memoryProposals.decide(
                windowId,
                decision,
                eventActorForPrincipal(readPrincipalRouteContext(request)?.principal),
              );
        return response(decodeProjectMemoryProposalDecisionResult(result), 200, origin);
      }
      if (isMemoryCommands) {
        let command;
        try {
          command = decodeMemoryCommand(body);
        } catch {
          return response(
            { category: "invalid", message: "Memory command is invalid." },
            400,
            origin,
          );
        }
        return response(
          await dependencies.service.executeMemory(
            command,
            eventActorForPrincipal(readPrincipalRouteContext(request)?.principal),
          ),
          200,
          origin,
        );
      }
      if (isProviderFolderScan || isProviderFolderImport) {
        const principal = readPrincipalRouteContext(request)?.principal;
        if (principal !== undefined && principal.kind !== "local-window") {
          return response(
            {
              category: "unauthorized",
              message: "Scanning provider folders on this computer requires a local window.",
            },
            403,
            origin,
          );
        }
        if (dependencies.providerFolderScan === undefined) {
          return response(
            {
              category: "unavailable",
              message: "Provider folder discovery is unavailable on this host.",
            },
            503,
            origin,
          );
        }
        if (isProviderFolderScan) {
          return response(
            await dependencies.providerFolderScan.scan(windowId, request.signal),
            200,
            origin,
          );
        }
        let importRequest;
        try {
          importRequest = decodeImportProviderFoldersRequest(body);
        } catch {
          return response(
            { category: "invalid", message: "Provider folder import request is invalid." },
            400,
            origin,
          );
        }
        return response(
          await dependencies.providerFolderScan.importFolders(
            windowId,
            importRequest,
            eventActorForPrincipal(principal),
          ),
          200,
          origin,
        );
      }
      let command;
      try {
        command = decodeProjectCommand(body);
      } catch {
        return response(
          { category: "invalid", message: "Project command is invalid." },
          400,
          origin,
        );
      }
      if (
        boundPrincipalIsRestricted(request) &&
        (command.kind === "change-code-project-permission-mode" ||
          command.kind === "change-work-project-permission-mode") &&
        ((command.strict !== undefined &&
          (command.strict !== true || boundPrincipalIsAgent(request))) ||
          command.fullAccessSandbox !== undefined)
      ) {
        return response(
          {
            category: "unauthorized",
            message:
              "Only you, from a window or a device you paired, can change Strict protections.",
          },
          403,
          origin,
        );
      }
      // Remembering or dropping a Code access grant is host work — a persisted
      // "project-default" is what lets thread creation skip native
      // confirmation, so the decision cannot arrive from a paired device.
      if (
        (command.kind === "change-code-project-access" ||
          ((command.kind === "change-code-project-permission-mode" ||
            command.kind === "change-work-project-permission-mode") &&
            command.permissionMode === "full-access")) &&
        boundPrincipalIsRestricted(request)
      ) {
        return response(
          {
            category: "unauthorized",
            message: "Access to this Project is decided on the computer itself.",
          },
          403,
          origin,
        );
      }
      // A Project's Strict default turned off widens what its threads'
      // providers may do; a restricted principal may turn it on, never off,
      // and leaving it out returns the Project to Settings, which may be off.
      if (
        (command.kind === "change-code-project-permission-mode" ||
          command.kind === "change-work-project-permission-mode") &&
        command.strict !== true &&
        boundPrincipalIsRestricted(request) &&
        (command.strict === false ||
          (await dependencies.service.search("")).some(
            (project) =>
              String(project.id) === String(command.projectId) &&
              project.type !== THREAD_ROUTE.text &&
              project.defaultStrict === true,
          ))
      ) {
        return response(
          {
            category: "unauthorized",
            message: "A Project's Strict default is turned off on the computer itself.",
          },
          403,
          origin,
        );
      }
      // A saved action is a command the person later clicks to run in their own
      // shell, so only a window on the host writes the list.
      if (
        (command.kind === "change-code-project-actions" ||
          command.kind === "change-work-project-actions") &&
        boundPrincipalIsRestricted(request)
      ) {
        return response(
          {
            category: "unauthorized",
            message: "A Project's actions are set on the computer itself.",
          },
          403,
          origin,
        );
      }
      // A folder Project's Developer tools switch is the person's, set at a
      // window on this host and journaled as the host's local user with the
      // time, so a paired device does not set it on their behalf.
      if (
        command.kind === "change-work-project-developer-tools" &&
        boundPrincipalIsRestricted(request)
      ) {
        return response(
          {
            category: "unauthorized",
            message: "Turn on Developer tools for this Project on the host.",
          },
          403,
          origin,
        );
      }
      // A desktop recipe chooses what this host runs and for how long, so only
      // the host's own person (a local window or a device they paired at Full)
      // sets or removes it; hub-introduced and restricted devices are refused.
      if (
        (command.kind === "change-code-project-desktop-recipe" ||
          command.kind === "change-work-project-desktop-recipe") &&
        boundPrincipalIsRestricted(request)
      ) {
        return response(
          {
            category: "unauthorized",
            message: "The desktop recipe for this Project is set on the computer itself.",
          },
          403,
          origin,
        );
      }
      // A Project's Linear binding scopes project-pinned Linear agent reads on
      // this host, so only the host's own person (a local window or a device
      // they paired) sets or clears it; hub-introduced and restricted devices
      // are refused.
      if (command.kind === "change-project-linear-target" && boundPrincipalIsRestricted(request)) {
        return response(
          {
            category: "unauthorized",
            message: "A Project's Linear binding is set on the computer itself.",
          },
          403,
          origin,
        );
      }
      // Trusting a key provider in a Project lets that runtime load the
      // Project's own hooks, MCP servers, and plugins, code no Octant review
      // step saw, so only the host's own person decides it, at a local
      // window or on a device they paired.
      const principal = readPrincipalRouteContext(request)?.principal;
      if (
        command.kind === "set-project-hooks" &&
        principal !== undefined &&
        principal.kind !== "local-window"
      ) {
        return response(
          {
            category: "unauthorized",
            message: "Project hooks can only be changed in a local Project window.",
          },
          403,
          origin,
        );
      }
      // A scratch folder is a new place on this computer where a thread gets
      // file and shell tools, so only the host's own person (at a local window
      // or a non-read-only device they paired, never a restricted,
      // hub-introduced, or agent-grant session) may make or promote one.
      if (
        (command.kind === "create-scratch-project" || command.kind === "promote-scratch-project") &&
        principal !== undefined &&
        (!principalActsAsHostPerson(principal) || isAgentGrantSession(principal))
      ) {
        return response(
          {
            category: "unauthorized",
            message:
              "Only you can create or promote a thread's own folder, from a window on this computer or a device you paired.",
          },
          403,
          origin,
        );
      }
      if (
        command.kind === "change-project-native-providers" &&
        principal !== undefined &&
        !principalActsAsHostPerson(principal)
      ) {
        return response(
          {
            category: "unauthorized",
            message: "A Project's trust in a provider's own setup is set on the computer itself.",
          },
          403,
          origin,
        );
      }
      // Opening a Project to other members' Code work is the person's choice
      // about their own repository, and the mark carries the delivery target
      // they confirmed, so a device the hub introduced cannot set it.
      if (
        command.kind === "change-code-project-delegated-code" &&
        principal !== undefined &&
        !principalActsAsHostPerson(principal)
      ) {
        return response(
          {
            category: "unauthorized",
            message: "Only this computer’s owner can allow the Project to accept delegated work.",
          },
          403,
          origin,
        );
      }
      // The Project's own toolchain is a program the repository supplies, so
      // choosing to run it is the host's own person's act, at a local window
      // or on a device they paired.
      if (
        command.kind === "change-code-project-own-toolchain" &&
        principal !== undefined &&
        !principalActsAsHostPerson(principal)
      ) {
        return response(
          {
            category: "unauthorized",
            message: "Whether a Project uses its own toolchain is set on the computer itself.",
          },
          403,
          origin,
        );
      }
      // Letting an agent merge, comment, push to the default branch, or write
      // Project memory without asking each time is the person's standing
      // permission, so only the host's own person sets it: at a window on this
      // host or on a device they paired, which is that person. A device the
      // hub's roster introduced cannot widen it on their behalf.
      if (
        (command.kind === "change-code-project-agent-merge" ||
          command.kind === "change-code-project-agent-pull-request-comments" ||
          command.kind === "change-code-project-agent-default-branch-push" ||
          command.kind === "change-code-project-issue-updates" ||
          command.kind === "change-project-agent-memory-writes" ||
          command.kind === "change-project-cross-project-thread-reads") &&
        principal !== undefined &&
        !principalActsAsHostPerson(principal)
      ) {
        return response(
          {
            category: "unauthorized",
            message:
              command.kind === "change-code-project-agent-merge"
                ? "Whether agents may merge is set on the computer itself."
                : command.kind === "change-code-project-agent-pull-request-comments"
                  ? "Whether agents may comment on pull requests is set on the computer itself."
                  : command.kind === "change-code-project-agent-default-branch-push"
                    ? "Whether agents may push to the default branch is set on the computer itself."
                    : command.kind === "change-code-project-issue-updates"
                      ? "Whether Octant and agents update issues is set on the computer itself."
                      : command.kind === "change-project-cross-project-thread-reads"
                        ? "Whether agents in other Projects may read threads here is set on the computer itself."
                        : "Whether agents may write Project memory without asking is set on the computer itself.",
          },
          403,
          origin,
        );
      }
      // The highest level holds everything that runs in the Project, so
      // nothing it holds may move it: only the host's own person does, at a
      // window or on a device they paired, never an agent's session.
      if (
        command.kind === "change-project-access-limit" &&
        principal !== undefined &&
        (!principalActsAsHostPerson(principal) || isAgentGrantSession(principal))
      ) {
        return response(
          {
            category: "unauthorized",
            message: "A Project's highest level is set on the computer itself.",
          },
          403,
          origin,
        );
      }
      // A kept image choice lets every later agent call in the Project spend at
      // the person's image provider without a card, so only the host's own
      // person sets or clears it: at a local window or on a device they paired.
      if (
        command.kind === "change-project-image-generation-choice" &&
        principal !== undefined &&
        !principalActsAsHostPerson(principal)
      ) {
        return response(
          {
            category: "unauthorized",
            message: `The ${command.media ?? "image"} model agents use without asking is set on the host.`,
          },
          403,
          origin,
        );
      }
      if (
        command.kind === "change-code-project-github-profile" &&
        principal !== undefined &&
        principal.kind !== "local-window"
      ) {
        return response(
          { category: "unauthorized", message: "Choose a GitHub login in a local window." },
          403,
          origin,
        );
      }
      const actor = eventActorForPrincipal(principal);
      if (
        command.kind === "change-code-project-github-profile" ||
        command.kind === "create-scratch-project" ||
        command.kind === "promote-scratch-project"
      ) {
        const store = dependencies.windowAuthorityStore;
        const context = authenticateRoutePrincipal({ request, store, now: now() });
        const admissionCurrent = retainRouteAdmissionCurrent({ request, context, store, now });
        return response(
          await dependencies.service.executeProject(windowId, command, actor, {
            actsAsHostPerson: true,
            admissionCurrent,
          }),
          200,
          origin,
        );
      }
      return response(
        await dependencies.service.executeProject(windowId, command, actor),
        200,
        origin,
      );
    } catch (error) {
      if (error instanceof ProjectServiceError) return failureResponse(error.failure, origin);
      return response(
        { category: "unavailable", message: "Octant Project service is unavailable." },
        503,
        origin,
      );
    }
  };
}

async function readJson(
  request: Request,
  maxBytes: number,
): Promise<{ kind: "ok"; value: unknown } | { kind: "invalid" } | { kind: "too-large" }> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return { kind: "too-large" };
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) return { kind: "too-large" };
  try {
    return { kind: "ok", value: JSON.parse(text) };
  } catch {
    return { kind: "invalid" };
  }
}

function failureResponse(failure: ProjectFailure, origin: string | null): Response {
  const status =
    failure.category === "unauthorized"
      ? 401
      : failure.category === "not-found"
        ? 404
        : failure.category === "conflict"
          ? 409
          : failure.category === "unavailable"
            ? 503
            : 400;
  return response(failure, status, origin);
}

function response(body: unknown, status: number, origin: string | null): Response {
  return Response.json(body, { status, headers: corsHeaders(origin) });
}

function corsHeaders(origin: string | null): Headers {
  const headers = new Headers({
    "access-control-allow-methods": METHODS,
    "access-control-allow-headers": HEADERS,
    "access-control-expose-headers": "x-octant-project-icon-source, x-octant-project-icon-found",
    vary: "Origin",
  });
  if (origin !== null && isAllowedOrigin(origin))
    headers.set("access-control-allow-origin", origin);
  return headers;
}

function isAllowedOrigin(origin: string): boolean {
  if (origin === "file://") return true;
  try {
    const url = new URL(origin);
    return (
      origin === url.origin &&
      url.protocol === "http:" &&
      isLoopbackHostname(url.hostname) &&
      url.username === "" &&
      url.password === "" &&
      url.pathname === "/" &&
      url.search === "" &&
      url.hash === ""
    );
  } catch {
    return false;
  }
}

/**
 * Sets or drops the icon a person chose for a Project. Only a window on this
 * host that can reach the Project does it: a paired device reads the icon but
 * does not change what the host keeps. The body is the image itself, which the
 * host copies into its own data folder; no path from the person's disk is ever
 * read here.
 */
async function changeIcon(input: {
  readonly request: Request;
  readonly windowId: Parameters<ProjectServiceApi["bootstrap"]>[0];
  readonly iconId: string;
  readonly origin: string | null;
  readonly dependencies: ProjectRouteDependencies;
}): Promise<Response> {
  const { request, origin, dependencies } = input;
  let projectId;
  try {
    projectId = decodeProjectId(decodeURIComponent(input.iconId));
  } catch {
    return response({ category: "invalid", message: "Project ID is invalid." }, 400, origin);
  }
  const principal = readPrincipalRouteContext(request)?.principal;
  if (principal !== undefined && !principalActsAsHostPerson(principal)) {
    return response(
      { category: "unauthorized", message: "A Project's icon is chosen on the computer itself." },
      403,
      origin,
    );
  }
  const reachable = (await dependencies.service.bootstrap(input.windowId)).active.some(
    (candidate) => candidate.id === projectId,
  );
  if (!reachable || dependencies.customIcons === undefined) {
    return response(
      { category: "not-found", message: "This Project is not available." },
      404,
      origin,
    );
  }
  if (request.method === "DELETE") {
    await dependencies.customIcons.remove(projectId);
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_PROJECT_ICON_BYTES) {
    return response(
      {
        category: "too-large",
        message: "That image is larger than 256 KB. Choose a smaller icon.",
      },
      413,
      origin,
    );
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  const stored = await dependencies.customIcons.write(
    projectId,
    bytes,
    request.headers.get("content-type"),
  );
  if (stored.status === "refused") {
    return response(
      { category: stored.reason, message: stored.message },
      stored.reason === "too-large" ? 413 : 400,
      origin,
    );
  }
  return new Response(null, { status: 204, headers: corsHeaders(origin) });
}
