import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  type AggregateVersion,
  type BoundProject,
  CheckoutEnvironmentObservation,
  type ThreadId,
  type HostId,
  type ImportProviderFoldersRequest,
  ImportProviderFoldersResult,
  type MemoryCommand,
  MemoryCommandResult,
  ProjectBootstrap,
  ProjectGithubLogins,
  type ProjectCommand,
  ProjectCommandResult,
  ProjectFailure,
  type ProjectId,
  ProjectMemoryProposalDecisionResult,
  ProjectMemoryProposalList,
  ProjectMemoryView,
  ProjectSummary,
  ProviderFolderScanResult,
  decodeHostAnswer,
  type ProjectRepositoriesList,
  DesignSystemDocument,
  DesignSystemList,
  DesignSystemWriteResult,
  type DesignSystemLocation,
  type DesignSystemWriteRequest,
  type ProjectMemoryProposal,
  type ProjectMemoryProposalDecision,
} from "@octant/contracts";
import type { MobileRemoteTransport } from "./mobileInboxClient";

export interface CreateScratchProjectInput {
  readonly projectId: ProjectId;
  /** Omitted for existing Work callers. */
  readonly projectType?: BoundProject["type"];
  readonly hostId: HostId;
  readonly title: string;
}

export type CreatedScratchProject = Omit<
  Extract<ProjectCommandResult, { kind: "scratch-project-created" }>,
  "kind"
>;

export interface PromoteScratchProjectInput {
  readonly projectId: ProjectId;
  /** Expected type of the reply only. The host keeps the Project's existing type. */
  readonly projectType?: BoundProject["type"];
  readonly expectedVersion: AggregateVersion;
  readonly name: string;
  readonly initializeGit?: boolean;
}

export interface ProjectClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  /** A window's capability; a paired device sends none and its session carries it. */
  readonly windowCapability?: string;
}

export interface ProjectClient {
  bootstrap(): Promise<ProjectBootstrap>;
  githubLogins?(projectId: ProjectId, signal?: AbortSignal): Promise<ProjectGithubLogins>;
  search(query: string): Promise<ReadonlyArray<ProjectSummary>>;
  executeProject(command: ProjectCommand): Promise<ProjectCommandResult>;
  /** Makes a new scratch folder on this host and binds a folder or checkout Project to it. */
  createScratchProject?(input: CreateScratchProjectInput): Promise<CreatedScratchProject>;
  /** Turns a scratch Project into an ordinary Project of the same type in place. */
  promoteScratchProject?(input: PromoteScratchProjectInput): Promise<BoundProject>;
  memory(projectId: ProjectId): Promise<ProjectMemoryView>;
  environment(
    projectId: ProjectId,
    signal?: AbortSignal,
    fresh?: boolean,
  ): Promise<CheckoutEnvironmentObservation>;
  environmentForThread(
    projectId: ProjectId,
    threadId: ThreadId,
    signal?: AbortSignal,
    fresh?: boolean,
  ): Promise<CheckoutEnvironmentObservation>;
  executeMemory(command: MemoryCommand): Promise<MemoryCommandResult>;
  /** Memory changes this window's agents asked for, waiting for the person. */
  listMemoryProposals(signal?: AbortSignal): Promise<ReadonlyArray<ProjectMemoryProposal>>;
  decideMemoryProposal(
    decision: ProjectMemoryProposalDecision,
  ): Promise<ProjectMemoryProposalDecisionResult>;
  /** The `DESIGN.md` files in a folder or checkout Project's folders. */
  listDesignSystems(projectId: ProjectId, signal?: AbortSignal): Promise<DesignSystemList>;
  readDesignSystem(
    projectId: ProjectId,
    location: DesignSystemLocation,
    signal?: AbortSignal,
  ): Promise<DesignSystemDocument>;
  /** Create (no base revision) or replace exactly the revision it was edited from. */
  saveDesignSystem(request: DesignSystemWriteRequest): Promise<DesignSystemWriteResult>;
  /** Discovered Git repositories and `.code-workspace` folders for a checkout Project. */
  listRepositories?(projectId: ProjectId, signal?: AbortSignal): Promise<ProjectRepositoriesList>;
  /** Host-side read-only scan of folders used by local providers during first run. */
  scanProviderFolders?(signal?: AbortSignal): Promise<ProviderFolderScanResult>;
  /** Import ticked opaque provider folder IDs as checkout Projects through host folder receipts. */
  importProviderFolders?(
    request: ImportProviderFoldersRequest,
  ): Promise<ImportProviderFoldersResult>;
}

export class ProjectClientFailure extends Error {
  readonly category: ProjectFailure["category"];
  readonly currentVersion?: Extract<ProjectFailure, { category: "conflict" }>["currentVersion"];
  constructor(failure: ProjectFailure) {
    super(failure.message);
    this.name = "ProjectClientFailure";
    this.category = failure.category;
    if (failure.category === "conflict") this.currentVersion = failure.currentVersion;
  }
}

/** A reply for a different Project must never supply a thread's binding or name. */
export function matchesScratchProjectResult<T extends BoundProject["type"]>(
  project: BoundProject,
  projectId: ProjectId,
  projectType: T,
  action: "created" | "promoted",
): project is Extract<BoundProject, { readonly type: T }> {
  return (
    project.id === projectId &&
    project.type === projectType &&
    project.origin === (action === "created" ? "scratch" : undefined)
  );
}

export function createProjectClient(options: ProjectClientOptions): ProjectClient {
  const headers: Record<string, string> =
    options.windowCapability === undefined || options.windowCapability === ""
      ? {}
      : { "x-octant-window-capability": options.windowCapability };
  function executeProject(command: ProjectCommand) {
    return request(
      options.fetch,
      new URL("/api/projects/commands", options.baseUrl).toString(),
      {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(command),
      },
      decodeHostAnswer(ProjectCommandResult),
    );
  }
  return {
    bootstrap() {
      return request(
        options.fetch,
        new URL("/api/projects/bootstrap", options.baseUrl).toString(),
        { method: "GET", headers },
        decodeHostAnswer(ProjectBootstrap),
      );
    },
    search(query) {
      const url = new URL("/api/projects/search", options.baseUrl);
      url.searchParams.set("q", query);
      return request(options.fetch, url.toString(), { method: "GET", headers }, decodeSummaryArray);
    },
    executeProject,
    githubLogins(projectId, signal) {
      return request(
        options.fetch,
        new URL(
          "/api/projects/" + encodeURIComponent(projectId) + "/github-logins",
          options.baseUrl,
        ).toString(),
        { method: "GET", headers, ...(signal === undefined ? {} : { signal }) },
        decodeHostAnswer(ProjectGithubLogins),
      );
    },
    async createScratchProject(input) {
      const result = await executeProject({
        kind: "create-scratch-project",
        projectId: input.projectId,
        expectedVersion: 0 as AggregateVersion,
        ...(input.projectType === undefined ? {} : { projectType: input.projectType }),
        hostId: input.hostId,
        title: input.title,
      });
      if (
        result.kind !== "scratch-project-created" ||
        !matchesScratchProjectResult(
          result.project,
          input.projectId,
          input.projectType ?? THREAD_ROUTE.folder,
          "created",
        )
      ) {
        throw unavailable("Project service returned an invalid response.");
      }
      return {
        project: result.project,
        ...(result.warning === undefined ? {} : { warning: result.warning }),
      };
    },
    async promoteScratchProject(input) {
      const result = await executeProject({
        kind: "promote-scratch-project",
        projectId: input.projectId,
        expectedVersion: input.expectedVersion,
        name: input.name,
        ...(input.initializeGit === true ? { initializeGit: true as const } : {}),
      });
      if (
        result.kind !== "scratch-project-promoted" ||
        !matchesScratchProjectResult(
          result.project,
          input.projectId,
          input.projectType ?? THREAD_ROUTE.folder,
          "promoted",
        )
      ) {
        throw unavailable("Project service returned an invalid response.");
      }
      return result.project;
    },
    memory(projectId) {
      return request(
        options.fetch,
        new URL(
          `/api/projects/${encodeURIComponent(projectId)}/memory`,
          options.baseUrl,
        ).toString(),
        { method: "GET", headers },
        decodeHostAnswer(ProjectMemoryView),
      );
    },
    environment(projectId, signal, fresh = false) {
      const url = new URL(
        `/api/projects/${encodeURIComponent(projectId)}/environment`,
        options.baseUrl,
      );
      if (fresh) url.searchParams.set("fresh", "1");
      return request(
        options.fetch,
        url.toString(),
        { method: "GET", headers, ...(signal === undefined ? {} : { signal }) },
        decodeHostAnswer(CheckoutEnvironmentObservation),
      );
    },
    environmentForThread(projectId, threadId, signal, fresh = false) {
      const url = new URL(
        `/api/projects/${encodeURIComponent(projectId)}/environment`,
        options.baseUrl,
      );
      url.searchParams.set("threadId", threadId);
      if (fresh) url.searchParams.set("fresh", "1");
      return request(
        options.fetch,
        url.toString(),
        { method: "GET", headers, ...(signal === undefined ? {} : { signal }) },
        decodeHostAnswer(CheckoutEnvironmentObservation),
      );
    },
    executeMemory(command) {
      return request(
        options.fetch,
        new URL("/api/projects/memory/commands", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(command),
        },
        decodeHostAnswer(MemoryCommandResult),
      );
    },
    listMemoryProposals(signal) {
      return request(
        options.fetch,
        new URL("/api/projects/memory/proposals", options.baseUrl).toString(),
        { method: "GET", headers, ...(signal === undefined ? {} : { signal }) },
        (value) => decodeHostAnswer(ProjectMemoryProposalList)(value).proposals,
      );
    },
    decideMemoryProposal(decision) {
      return request(
        options.fetch,
        new URL("/api/projects/memory/proposals/decide", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(decision),
        },
        decodeHostAnswer(ProjectMemoryProposalDecisionResult),
      );
    },
    listDesignSystems(projectId, signal) {
      const url = new URL("/api/design-systems", options.baseUrl);
      url.searchParams.set("projectId", projectId);
      return request(
        options.fetch,
        url.toString(),
        { method: "GET", headers, ...(signal === undefined ? {} : { signal }) },
        decodeHostAnswer(DesignSystemList),
      );
    },
    readDesignSystem(projectId, location, signal) {
      const url = new URL("/api/design-systems/file", options.baseUrl);
      url.searchParams.set("projectId", projectId);
      url.searchParams.set("folder", location.folder);
      url.searchParams.set("path", location.path);
      return request(
        options.fetch,
        url.toString(),
        { method: "GET", headers, ...(signal === undefined ? {} : { signal }) },
        decodeHostAnswer(DesignSystemDocument),
      );
    },
    saveDesignSystem(body) {
      return request(
        options.fetch,
        new URL("/api/design-systems/file", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(DesignSystemWriteResult),
      );
    },
    scanProviderFolders(signal) {
      return request(
        options.fetch,
        new URL("/api/projects/provider-folders/scan", options.baseUrl).toString(),
        { method: "POST", headers, ...(signal === undefined ? {} : { signal }) },
        decodeHostAnswer(ProviderFolderScanResult),
      );
    },
    importProviderFolders(body) {
      return request(
        options.fetch,
        new URL("/api/projects/provider-folders/import", options.baseUrl).toString(),
        {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify(body),
        },
        decodeHostAnswer(ImportProviderFoldersResult),
      );
    },
  };
}

async function request<T>(
  fetch: typeof globalThis.fetch,
  url: string,
  init: RequestInit,
  decode: (value: unknown) => T,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, init);
  } catch {
    throw unavailable("Octant Project service is unavailable.");
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw unavailable("Project service returned an invalid response.");
  }
  if (!response.ok) {
    try {
      throw new ProjectClientFailure(decodeHostAnswer(ProjectFailure)(body));
    } catch (error) {
      if (error instanceof ProjectClientFailure) throw error;
      throw unavailable("Project service returned an invalid response.");
    }
  }
  try {
    return decode(body);
  } catch {
    throw unavailable("Project service returned an invalid response.");
  }
}

function decodeSummaryArray(value: unknown): ReadonlyArray<ProjectSummary> {
  if (!Array.isArray(value)) throw new Error("invalid");
  return value.map((item) => decodeHostAnswer(ProjectSummary)(item));
}

function unavailable(message: string): ProjectClientFailure {
  return new ProjectClientFailure({ category: "unavailable", message });
}

/**
 * The phone's Project client for one paired computer, carried over its signed
 * device session without a window capability. The host enforces whether this
 * device may mutate each Project setting.
 */
export function createMobileProjectClient(transport: MobileRemoteTransport): ProjectClient {
  return createProjectClient({
    baseUrl: "https://paired-host.invalid",
    fetch: async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      const body = typeof init?.body === "string" ? init.body : undefined;
      return transport.authenticatedFetch({
        method: init?.method ?? "GET",
        path: `${url.pathname}${url.search}`,
        ...(body === undefined ? {} : { body, contentType: "application/json" }),
        ...(init?.signal === undefined || init.signal === null ? {} : { signal: init.signal }),
      });
    },
  });
}
