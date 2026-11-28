import {
  decodeHostAnswer,
  type CodeCheckoutId,
  type CodeThreadId,
  type ProjectId,
} from "@octant/contracts";
import {
  CheckoutSubmodulesView,
  ProjectRepositoriesList,
  RetryCheckoutSubmodulesResult,
} from "@octant/contracts/project-repositories";
import { bindFetchPort } from "./bindFetchPort";

export interface ProjectRepositoriesClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export interface ProjectRepositoriesClient {
  list(projectId: ProjectId, signal?: AbortSignal): Promise<ProjectRepositoriesList>;
  listCheckoutSubmodules?(
    threadId: CodeThreadId,
    checkoutId: CodeCheckoutId,
    signal?: AbortSignal,
  ): Promise<CheckoutSubmodulesView>;
  retryCheckoutSubmodules?(
    threadId: CodeThreadId,
    checkoutId: CodeCheckoutId,
    signal?: AbortSignal,
  ): Promise<RetryCheckoutSubmodulesResult>;
}

/**
 * Client for discovering Git repositories, `.code-workspace` entries, and
 * checkout submodule status/init inside a Code Project's already-granted
 * folders. Kept outside `projectClient` so its schemas load lazily rather than
 * in the initial renderer bundle.
 */
export function createProjectRepositoriesClient(
  options: ProjectRepositoriesClientOptions,
): ProjectRepositoriesClient {
  const fetch = bindFetchPort(options.fetch);
  const headers = {
    "x-octant-window-capability": options.windowCapability,
  };
  const decodeRepositories = decodeHostAnswer(ProjectRepositoriesList);
  const decodeSubmodules = decodeHostAnswer(CheckoutSubmodulesView);
  const decodeRetrySubmodules = decodeHostAnswer(RetryCheckoutSubmodulesResult);

  return {
    async list(projectId, signal) {
      const response = await fetch(
        new URL(
          `/api/projects/${encodeURIComponent(projectId)}/repositories`,
          options.baseUrl,
        ).toString(),
        { method: "GET", headers, ...(signal === undefined ? {} : { signal }) },
      );
      if (!response.ok) {
        throw new Error(`Project repositories request failed with ${response.status}.`);
      }
      const body: unknown = await response.json();
      return decodeRepositories(body);
    },

    async listCheckoutSubmodules(threadId, checkoutId, signal) {
      const response = await fetch(
        new URL(
          `/api/code/threads/${encodeURIComponent(threadId)}/checkouts/${encodeURIComponent(checkoutId)}/submodules`,
          options.baseUrl,
        ).toString(),
        { method: "GET", headers, ...(signal === undefined ? {} : { signal }) },
      );
      if (!response.ok) {
        throw new Error(`Checkout submodules request failed with ${response.status}.`);
      }
      const body: unknown = await response.json();
      return decodeSubmodules(body);
    },

    async retryCheckoutSubmodules(threadId, checkoutId, signal) {
      const response = await fetch(
        new URL(
          `/api/code/threads/${encodeURIComponent(threadId)}/checkouts/${encodeURIComponent(checkoutId)}/submodules/init`,
          options.baseUrl,
        ).toString(),
        { method: "POST", headers, ...(signal === undefined ? {} : { signal }) },
      );
      if (!response.ok && response.status !== 409) {
        throw new Error(`Checkout submodule initialization failed with ${response.status}.`);
      }
      const body: unknown = await response.json();
      return decodeRetrySubmodules(body);
    },
  };
}
