import {
  decodeHostAnswer,
  decodeProjectId,
  TerminalSessionHistoryResponse,
  TerminalSessionListResponse,
  type ImportedTerminalSession,
  type TerminalSessionSummary,
} from "@octant/contracts";
import {
  CloudMachinesCommandResult,
  type CloudMachinesCommand,
} from "@octant/contracts/cloud-machines";
import { ServerProjectsView, type ServerProjectEntry } from "@octant/contracts/server-projects";
import { createHostResourceClient, type HostResourceRead } from "./hostResourceClient";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import { createMobileProductFetch, MOBILE_PRODUCT_BASE_URL } from "./mobileProductFetch";

export type {
  CloudMachinesCommandResult,
  HostResourceRead,
  ImportedTerminalSession,
  ServerProjectEntry,
  TerminalSessionSummary,
};

/**
 * Lists the checkout and folder Projects bound to folders on registered servers
 * (`GET /api/server-projects`). Returns an empty list on older hosts or
 * sessions that do not expose server Projects so local Projects keep loading.
 */
export async function fetchMobileServerProjects(
  transport: MobileRemoteTransport,
  signal?: AbortSignal,
): Promise<ReadonlyArray<ServerProjectEntry>> {
  try {
    const response = await transport.authenticatedFetch({
      method: "GET",
      path: "/api/server-projects",
      ...(signal === undefined ? {} : { signal }),
    });
    if (!response.ok) return [];
    const body = (await response.json()) as { readonly view?: unknown };
    return decodeHostAnswer(ServerProjectsView)(body.view).projects;
  } catch {
    return [];
  }
}

/**
 * Reads CPU, memory, and disk vitals for a Server Project's Linux host
 * (`GET /api/server-projects/resources?projectId=...`).
 */
export function readMobileServerProjectResources(
  transport: MobileRemoteTransport,
  projectId: string,
  signal?: AbortSignal,
): Promise<HostResourceRead> {
  return createHostResourceClient({
    baseUrl: MOBILE_PRODUCT_BASE_URL,
    fetch: createMobileProductFetch(transport),
    path: `/api/server-projects/resources?projectId=${encodeURIComponent(projectId)}`,
  }).read(signal);
}

async function sendMobileCloudMachinesCommand(
  transport: MobileRemoteTransport,
  command: CloudMachinesCommand,
  signal?: AbortSignal,
): Promise<CloudMachinesCommandResult> {
  try {
    const response = await transport.authenticatedFetch({
      method: "POST",
      path: "/api/cloud-machines",
      contentType: "application/json",
      body: JSON.stringify(command),
      ...(signal === undefined ? {} : { signal }),
    });
    const body: unknown = await response.json().catch(() => undefined);
    if (body !== undefined && typeof body === "object" && body !== null && "kind" in body) {
      return decodeHostAnswer(CloudMachinesCommandResult)(body);
    }
    return {
      kind: "cloud-machines-refused",
      reason: response.status === 401 || response.status === 403 ? "needs-person" : "unavailable",
      message: "This cloud computer could not be woken.",
    };
  } catch {
    return {
      kind: "cloud-machines-refused",
      reason: "unavailable",
      message: "This cloud computer could not be reached.",
    };
  }
}

/**
 * Wakes a suspended cloud machine bound to a Server Project when the person
 * opens one of its threads or panes (`POST /api/cloud-machines`).
 */
export function wakeMobileCloudMachineForProject(
  transport: MobileRemoteTransport,
  projectId: string,
  signal?: AbortSignal,
): Promise<CloudMachinesCommandResult> {
  return sendMobileCloudMachinesCommand(
    transport,
    { kind: "wake-cloud-machine-for-project", projectId: decodeProjectId(projectId) },
    signal,
  );
}

/**
 * Lists recent Claude Code and Codex terminal sessions in a Project's folder on
 * the host (`POST /api/terminal-sessions/list`).
 */
export async function listMobileTerminalSessions(
  transport: MobileRemoteTransport,
  projectId: string,
  signal?: AbortSignal,
): Promise<
  | { readonly status: "ready"; readonly sessions: ReadonlyArray<TerminalSessionSummary> }
  | { readonly status: "refused"; readonly message: string }
  | { readonly status: "unavailable"; readonly message: string }
> {
  try {
    const response = await transport.authenticatedFetch({
      method: "POST",
      path: "/api/terminal-sessions/list",
      contentType: "application/json",
      body: JSON.stringify({ projectId: decodeProjectId(projectId) }),
      ...(signal === undefined ? {} : { signal }),
    });
    if (response.status === 401 || response.status === 403) {
      return {
        status: "refused",
        message: "Only the computer's own person can read terminal sessions.",
      };
    }
    if (!response.ok) {
      return {
        status: "unavailable",
        message: "Terminal sessions are unavailable on this computer.",
      };
    }
    const decoded = decodeHostAnswer(TerminalSessionListResponse)(await response.json());
    return { status: "ready", sessions: decoded.sessions };
  } catch {
    return { status: "unavailable", message: "Terminal sessions could not be read." };
  }
}

/**
 * Reads the imported terminal session history a thread started from
 * (`POST /api/terminal-sessions/history`).
 */
export async function readMobileTerminalSessionHistory(
  transport: MobileRemoteTransport,
  threadId: string,
  signal?: AbortSignal,
): Promise<ImportedTerminalSession | undefined> {
  try {
    const response = await transport.authenticatedFetch({
      method: "POST",
      path: "/api/terminal-sessions/history",
      contentType: "application/json",
      body: JSON.stringify({ threadId }),
      ...(signal === undefined ? {} : { signal }),
    });
    if (!response.ok) return undefined;
    return decodeHostAnswer(TerminalSessionHistoryResponse)(await response.json()).imported;
  } catch {
    return undefined;
  }
}
