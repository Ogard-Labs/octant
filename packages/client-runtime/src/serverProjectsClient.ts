import { RemoteSetupCheckResult, type RemoteSetupCheckInput } from "@octant/contracts/remote-setup";
import { decodeHostAnswer } from "@octant/contracts";
import {
  type CloudMachinesCommand,
  CloudMachinesCommandResult,
  CloudMachinesView,
} from "@octant/contracts/cloud-machines";
import {
  type ServerProjectsCommand,
  ServerProjectsCommandResult,
  ServerProjectsView,
  ServerPortForwardResult,
  ServerPortForwardView,
  ServerPreviewResult,
  ServerPreviewView,
  type ServerPortForwardCommand,
  ServerProjectListenerList,
  type ServerPreviewCommand,
} from "@octant/contracts/server-projects";
import { bindFetchPort } from "./bindFetchPort";
import { createHostResourceClient, type HostResourceRead } from "./hostResourceClient";

const SERVER_PROJECT_LISTENERS_PATH = "/api/server-project-listeners";
const SERVER_PROJECT_RESOURCES_PATH = "/api/server-projects/resources";

/**
 * The checkout Projects bound to a folder on one of the person's registered
 * servers. A refused change is a value the caller shows; only a transport
 * failure throws.
 */

export interface ServerProjectsClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export interface ServerProjectsClient {
  read(signal?: AbortSignal): Promise<ServerProjectsView>;
  check?(input: RemoteSetupCheckInput, signal?: AbortSignal): Promise<RemoteSetupCheckResult>;
  previewRead?(projectId: string, signal?: AbortSignal): Promise<ServerPreviewView | null>;
  previewCommand?(command: ServerPreviewCommand): Promise<ServerPreviewResult>;
  /** A raw TCP forward to this computer's loopback; only a window on this computer has one. */
  forwardRead?(projectId: string, signal?: AbortSignal): Promise<ServerPortForwardView | null>;
  forwardCommand?(command: ServerPortForwardCommand): Promise<ServerPortForwardResult>;
  /** The TCP ports the login serves from the Project's folder on its server; a window on this computer only. */
  listeners?(projectId: string, signal?: AbortSignal): Promise<ServerProjectListenerList>;
  /** Machines in the person's cloud account; admitted for local windows and person-paired devices. */
  cloudMachinesRead?(signal?: AbortSignal): Promise<CloudMachinesView>;
  cloudMachinesCommand?(command: CloudMachinesCommand): Promise<CloudMachinesCommandResult>;
  /** Load snapshot on the Linux server this Project runs on; local windows and person-paired devices. */
  resources?(projectId: string, signal?: AbortSignal): Promise<HostResourceRead>;
  command(
    command: ServerProjectsCommand,
    signal?: AbortSignal,
  ): Promise<ServerProjectsCommandResult>;
}

export class ServerProjectsClientFailure extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = "ServerProjectsClientFailure";
    this.status = status;
  }
}

const PATH = "/api/server-projects";

export function createServerProjectsClient(
  options: ServerProjectsClientOptions,
): ServerProjectsClient {
  const fetch = bindFetchPort(options.fetch);
  const send = async (init: RequestInit, path = PATH): Promise<unknown> => {
    let response: Response;
    try {
      response = await fetch(new URL(path, options.baseUrl).toString(), {
        ...init,
        headers: {
          "content-type": "application/json",
          "x-octant-window-capability": options.windowCapability,
        },
      });
    } catch {
      throw new ServerProjectsClientFailure("Server Projects are unavailable.", 0);
    }
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw new ServerProjectsClientFailure(
        "The server Projects answer is malformed.",
        response.status,
      );
    }
    const refusal =
      typeof body === "object" &&
      body !== null &&
      ((body as { kind?: unknown }).kind === "server-projects-refused" ||
        (body as { kind?: unknown }).kind === "cloud-machines-refused" ||
        (body as { kind?: unknown }).kind === "refused");
    if (!response.ok && !refusal) {
      const message =
        typeof (body as { error?: unknown } | null)?.error === "string"
          ? (body as { error: string }).error
          : "The server Projects request failed.";
      throw new ServerProjectsClientFailure(message, response.status);
    }
    return body;
  };
  return {
    async check(input, signal) {
      return decodeHostAnswer(RemoteSetupCheckResult)(
        await send(
          {
            method: "POST",
            body: JSON.stringify(input),
            ...(signal === undefined ? {} : { signal }),
          },
          "/api/remote-setup-check",
        ),
      );
    },
    async previewRead(projectId, signal) {
      const body = await send(
        { method: "GET", ...(signal === undefined ? {} : { signal }) },
        `/api/server-project-preview?projectId=${encodeURIComponent(projectId)}`,
      );
      const view = (body as { view?: unknown }).view;
      return view === null ? null : decodeHostAnswer(ServerPreviewView)(view);
    },
    async previewCommand(command) {
      return decodeHostAnswer(ServerPreviewResult)(
        await send(
          { method: "POST", body: JSON.stringify(command) },
          "/api/server-project-preview",
        ),
      );
    },
    async forwardRead(projectId, signal) {
      const body = await send(
        { method: "GET", ...(signal === undefined ? {} : { signal }) },
        `/api/server-project-forward?projectId=${encodeURIComponent(projectId)}`,
      );
      const view = (body as { view?: unknown }).view;
      return view === null ? null : decodeHostAnswer(ServerPortForwardView)(view);
    },
    async forwardCommand(command) {
      return decodeHostAnswer(ServerPortForwardResult)(
        await send(
          { method: "POST", body: JSON.stringify(command) },
          "/api/server-project-forward",
        ),
      );
    },
    async listeners(projectId, signal) {
      return decodeHostAnswer(ServerProjectListenerList)(
        await send(
          { method: "GET", ...(signal === undefined ? {} : { signal }) },
          `${SERVER_PROJECT_LISTENERS_PATH}?projectId=${encodeURIComponent(projectId)}`,
        ),
      );
    },
    async cloudMachinesRead(signal) {
      const body = await send(
        { method: "GET", ...(signal === undefined ? {} : { signal }) },
        "/api/cloud-machines",
      );
      return decodeHostAnswer(CloudMachinesView)((body as { view?: unknown }).view);
    },
    async cloudMachinesCommand(command) {
      return decodeHostAnswer(CloudMachinesCommandResult)(
        await send({ method: "POST", body: JSON.stringify(command) }, "/api/cloud-machines"),
      );
    },
    resources(projectId, signal) {
      return createHostResourceClient({
        baseUrl: options.baseUrl,
        fetch,
        path: `${SERVER_PROJECT_RESOURCES_PATH}?projectId=${encodeURIComponent(projectId)}`,
        windowCapability: options.windowCapability,
      }).read(signal);
    },
    async read(signal) {
      const body = await send({ method: "GET", ...(signal === undefined ? {} : { signal }) });
      return decodeHostAnswer(ServerProjectsView)((body as { view?: unknown }).view);
    },
    async command(command, signal) {
      return decodeHostAnswer(ServerProjectsCommandResult)(
        await send({
          method: "POST",
          body: JSON.stringify(command),
          ...(signal === undefined ? {} : { signal }),
        }),
      );
    },
  };
}
