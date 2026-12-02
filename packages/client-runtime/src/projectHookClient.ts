import {
  PROJECT_HOOK_RESULTS_PATH,
  RUN_PROJECT_HOOK_PATH,
  decodeProjectHookResults,
  decodeProjectHookRun,
  type ProjectHookManualRun,
  type ProjectHookResults,
  type ProjectHookRun,
  type ProjectHookThread,
} from "@octant/contracts";
import { bindFetchPort } from "./bindFetchPort";

export interface ProjectHookClient {
  readProjectHooks(input: ProjectHookThread, signal?: AbortSignal): Promise<ProjectHookResults>;
  runProjectHook(input: ProjectHookManualRun): Promise<ProjectHookRun>;
}

export function createProjectHookClient(options: {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}): ProjectHookClient {
  const fetch = bindFetchPort(options.fetch);
  const headers = { "x-octant-window-capability": options.windowCapability };
  return {
    async readProjectHooks(input, signal) {
      const url = new URL(PROJECT_HOOK_RESULTS_PATH, options.baseUrl);
      url.search = new URLSearchParams({ mode: input.mode, threadId: input.threadId }).toString();
      const response = await fetch(url.toString(), {
        headers,
        ...(signal === undefined ? {} : { signal }),
      });
      if (!response.ok) throw new Error("Project hook results are unavailable.");
      return decodeProjectHookResults(await response.json());
    },
    async runProjectHook(input) {
      const response = await fetch(new URL(RUN_PROJECT_HOOK_PATH, options.baseUrl).toString(), {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(input),
      });
      if (!response.ok) throw new Error("The Project hook could not start.");
      return decodeProjectHookRun(await response.json());
    },
  };
}

export async function readMobileProjectHookResults(
  transport: import("./mobileInboxClient").MobileRemoteTransport,
  thread: ProjectHookThread,
  signal: AbortSignal,
): Promise<ProjectHookResults> {
  const response = await transport.authenticatedFetch({
    method: "GET",
    path: PROJECT_HOOK_RESULTS_PATH,
    query: `?${new URLSearchParams({ mode: thread.mode, threadId: thread.threadId }).toString()}`,
    signal,
  });
  if (!response.ok) throw new Error("Project hook results are unavailable.");
  return decodeProjectHookResults(await response.json());
}
