import {
  decodeProjectId,
  decodeWorkBoardQuery,
  decodeWorkCoordinatorCommand,
  decodeWorkCoordinatorProposalCommand,
  decodeWorkThreadCommand,
  type ProjectId,
  type WorkBoardQuery,
  WorkBoardView,
  type WorkCoordinatorCommand,
  WorkCoordinatorCommandOutcome,
  type WorkCoordinatorProposalCommand,
  WorkCoordinatorProposalOutcome,
  WorkCoordinatorView,
  WorkArchivedThreads,
  WorkSettings,
  WorkThreadBootstrap,
  WorkThreadView,
  type WorkThread,
  WorkThreadNavigation,
  type WorkThreadCommand,
  WorkThreadCommandResult,
  WorkTranscriptSearch,
  decodeHostAnswer,
} from "@octant/contracts";
import { bindFetchPort } from "./bindFetchPort";
import { ListReader } from "./listReader";

export interface WorkThreadClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export interface WorkThreadClient {
  bootstrap(signal?: AbortSignal): Promise<WorkThreadBootstrap>;
  /** Older clients only expose settings through bootstrap. */
  settings?(signal?: AbortSignal): Promise<WorkSettings | undefined>;
  navigation(): Promise<WorkThreadNavigation>;
  /** One page of archived threads, newest first, which bootstrap leaves out. */
  archivedThreads?(page?: {
    readonly before?: string;
    readonly limit?: number;
  }): Promise<WorkArchivedThreads>;
  /**
   * One thread by id, archived or not; bootstrap leaves archived threads out.
   * Absent on a client older than the host route: use `findWorkThread`.
   */
  thread?(threadId: string, signal?: AbortSignal): Promise<WorkThread>;
  execute(command: WorkThreadCommand): Promise<WorkThreadCommandResult>;
  queryBoard(query: WorkBoardQuery): Promise<WorkBoardView>;
  /** Message search over the Work threads the host lists for this window. */
  searchTranscript(query: string): Promise<WorkTranscriptSearch>;
  /** Reads a Work Project's coordinator designation and pending/recent proposals. */
  readCoordinator?(projectId: ProjectId): Promise<WorkCoordinatorView>;
  /** Designates or clears a Work Project's coordinator thread. */
  executeCoordinator?(command: WorkCoordinatorCommand): Promise<WorkCoordinatorCommandOutcome>;
  /** Confirms or declines a proposed Work worker thread. */
  executeCoordinatorProposal?(
    command: WorkCoordinatorProposalCommand,
  ): Promise<WorkCoordinatorProposalOutcome>;
}

export class WorkThreadClientFailure extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "WorkThreadClientFailure";
    this.status = status;
  }
}

export function createWorkThreadClient(options: WorkThreadClientOptions): WorkThreadClient {
  validateLoopbackBaseUrl(options.baseUrl);
  const fetch = bindFetchPort(options.fetch);
  const lists = new ListReader(WorkThreadNavigation, fetch);
  const read = async (path: string, signal?: AbortSignal) => {
    try {
      return await fetch(new URL(path, options.baseUrl).toString(), {
        method: "GET",
        headers: { "x-octant-window-capability": options.windowCapability },
        ...(signal === undefined ? {} : { signal }),
      });
    } catch {
      throw unavailable();
    }
  };
  async function bootstrap(signal?: AbortSignal) {
    const response = await read("/api/work/threads/bootstrap", signal);
    const body: unknown = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new WorkThreadClientFailure(
        responseMessage(body, "Work thread bootstrap failed."),
        response.status,
      );
    }

    try {
      return decodeHostAnswer(WorkThreadBootstrap)(body);
    } catch {
      throw new WorkThreadClientFailure(
        "Work thread service returned an invalid bootstrap response.",
        0,
      );
    }
  }
  return {
    bootstrap,
    async settings(signal) {
      const response = await read("/api/work/settings", signal);
      // A host predating this route still reports defaults in its bootstrap.
      if (response.status === 404) return (await bootstrap(signal)).settings;
      const body: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new WorkThreadClientFailure(
          responseMessage(body, "Work settings unavailable."),
          response.status,
        );
      }
      try {
        return decodeHostAnswer(WorkSettings)(body);
      } catch {
        throw new WorkThreadClientFailure("Work thread service returned invalid settings.", 0);
      }
    },

    navigation() {
      return lists.navigation(
        new URL("/api/work/navigation", options.baseUrl),
        async (url) => {
          try {
            return await fetch(url, {
              method: "GET",
              headers: { "x-octant-window-capability": options.windowCapability },
            });
          } catch {
            throw unavailable();
          }
        },
        async (response, decode) => {
          const body: unknown = await response.json().catch(() => ({}));
          if (!response.ok) {
            throw new WorkThreadClientFailure(
              responseMessage(body, "Work thread navigation failed."),
              response.status,
            );
          }
          try {
            return decode(body);
          } catch {
            throw new WorkThreadClientFailure(
              "Work thread service returned an invalid navigation response.",
              0,
            );
          }
        },
        unavailable,
      );
    },

    async archivedThreads(page) {
      const url = new URL("/api/work/threads/archived", options.baseUrl);
      if (page?.limit !== undefined) url.searchParams.set("limit", String(page.limit));
      if (page?.before !== undefined) url.searchParams.set("before", page.before);
      let response: Response;
      try {
        response = await fetch(url.toString(), {
          method: "GET",
          headers: { "x-octant-window-capability": options.windowCapability },
        });
      } catch {
        throw new WorkThreadClientFailure("Work thread service is unavailable.", 0);
      }
      const body: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new WorkThreadClientFailure(
          responseMessage(body, "Archived Work threads failed to load."),
          response.status,
        );
      }
      try {
        return decodeHostAnswer(WorkArchivedThreads)(body);
      } catch {
        throw new WorkThreadClientFailure(
          "Work thread service returned an invalid archive response.",
          0,
        );
      }
    },

    async thread(threadId, signal) {
      let response: Response;
      try {
        response = await fetch(
          new URL(`/api/work/threads/${encodeURIComponent(threadId)}`, options.baseUrl).toString(),
          {
            method: "GET",
            headers: { "x-octant-window-capability": options.windowCapability },
            ...(signal === undefined ? {} : { signal }),
          },
        );
      } catch {
        throw new WorkThreadClientFailure("Work thread service is unavailable.", 0);
      }
      const body: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new WorkThreadClientFailure(
          responseMessage(body, "Work thread failed to load."),
          response.status,
        );
      }
      try {
        return decodeHostAnswer(WorkThreadView)(body).thread;
      } catch {
        throw new WorkThreadClientFailure(
          "Work thread service returned an invalid thread response.",
          0,
        );
      }
    },

    async execute(command) {
      let validated: WorkThreadCommand;
      try {
        validated = decodeWorkThreadCommand(command);
      } catch {
        throw new WorkThreadClientFailure("Work thread command is invalid.", 0);
      }

      let response: Response;
      try {
        response = await fetch(new URL("/api/work/threads/commands", options.baseUrl).toString(), {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": options.windowCapability,
          },
          body: JSON.stringify(validated),
        });
      } catch {
        throw new WorkThreadClientFailure("Work thread service is unavailable.", 0);
      }

      const body: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new WorkThreadClientFailure(
          responseMessage(body, "Work thread command failed."),
          response.status,
        );
      }

      try {
        return decodeHostAnswer(WorkThreadCommandResult)(body);
      } catch {
        throw new WorkThreadClientFailure(
          "Work thread service returned an invalid command response.",
          0,
        );
      }
    },

    async searchTranscript(query) {
      const url = new URL("/api/work/transcript-search", options.baseUrl);
      url.searchParams.set("q", query);
      let response: Response;
      try {
        response = await fetch(url.toString(), {
          method: "GET",
          headers: { "x-octant-window-capability": options.windowCapability },
        });
      } catch {
        throw new WorkThreadClientFailure("Work thread service is unavailable.", 0);
      }

      const body: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new WorkThreadClientFailure(
          responseMessage(body, "Work message search is unavailable."),
          response.status,
        );
      }

      try {
        return decodeHostAnswer(WorkTranscriptSearch)(body);
      } catch {
        throw new WorkThreadClientFailure(
          "Work thread service returned an invalid message search response.",
          0,
        );
      }
    },

    async queryBoard(query) {
      let validated: WorkBoardQuery;
      try {
        validated = decodeWorkBoardQuery(query);
      } catch {
        throw new WorkThreadClientFailure("Work board query is invalid.", 0);
      }

      let response: Response;
      try {
        response = await fetch(new URL("/api/work/board", options.baseUrl).toString(), {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-octant-window-capability": options.windowCapability,
          },
          body: JSON.stringify(validated),
        });
      } catch {
        throw new WorkThreadClientFailure("Work thread service is unavailable.", 0);
      }

      const body: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new WorkThreadClientFailure(
          responseMessage(body, "Work Thread Board is unavailable."),
          response.status,
        );
      }

      try {
        return decodeHostAnswer(WorkBoardView)(body);
      } catch {
        throw new WorkThreadClientFailure(
          "Work thread service returned an invalid board response.",
          0,
        );
      }
    },

    async readCoordinator(projectId) {
      let validated: ProjectId;
      try {
        validated = decodeProjectId(projectId);
      } catch {
        throw new WorkThreadClientFailure("Work Project id is invalid.", 0);
      }

      let response: Response;
      try {
        response = await fetch(
          new URL(
            `/api/work/coordinator/${encodeURIComponent(String(validated))}`,
            options.baseUrl,
          ).toString(),
          {
            method: "GET",
            headers: { "x-octant-window-capability": options.windowCapability },
          },
        );
      } catch {
        throw new WorkThreadClientFailure("Work coordinator service is unavailable.", 0);
      }

      const body: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new WorkThreadClientFailure(
          responseMessage(body, "Work coordinator state could not be loaded."),
          response.status,
        );
      }

      try {
        return decodeHostAnswer(WorkCoordinatorView)(body);
      } catch {
        throw new WorkThreadClientFailure(
          "Work coordinator service returned an invalid response.",
          0,
        );
      }
    },

    async executeCoordinator(command) {
      let validated: WorkCoordinatorCommand;
      try {
        validated = decodeWorkCoordinatorCommand(command);
      } catch {
        throw new WorkThreadClientFailure("Work coordinator command is invalid.", 0);
      }

      let response: Response;
      try {
        response = await fetch(
          new URL("/api/work/coordinator/commands", options.baseUrl).toString(),
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-octant-window-capability": options.windowCapability,
            },
            body: JSON.stringify(validated),
          },
        );
      } catch {
        throw new WorkThreadClientFailure("Work coordinator service is unavailable.", 0);
      }

      const body: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new WorkThreadClientFailure(
          responseMessage(body, "Work coordinator command failed."),
          response.status,
        );
      }

      try {
        return decodeHostAnswer(WorkCoordinatorCommandOutcome)(body);
      } catch {
        throw new WorkThreadClientFailure(
          "Work coordinator service returned an invalid command response.",
          0,
        );
      }
    },

    async executeCoordinatorProposal(command) {
      let validated: WorkCoordinatorProposalCommand;
      try {
        validated = decodeWorkCoordinatorProposalCommand(command);
      } catch {
        throw new WorkThreadClientFailure("Work coordinator proposal command is invalid.", 0);
      }

      let response: Response;
      try {
        response = await fetch(
          new URL("/api/work/coordinator/proposals/commands", options.baseUrl).toString(),
          {
            method: "POST",
            headers: {
              "content-type": "application/json",
              "x-octant-window-capability": options.windowCapability,
            },
            body: JSON.stringify(validated),
          },
        );
      } catch {
        throw new WorkThreadClientFailure("Work coordinator service is unavailable.", 0);
      }

      const body: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new WorkThreadClientFailure(
          responseMessage(body, "Work coordinator proposal command failed."),
          response.status,
        );
      }

      try {
        return decodeHostAnswer(WorkCoordinatorProposalOutcome)(body);
      } catch {
        throw new WorkThreadClientFailure(
          "Work coordinator service returned an invalid proposal response.",
          0,
        );
      }
    },
  };
}

function responseMessage(body: unknown, fallback: string): string {
  return typeof body === "object" &&
    body !== null &&
    "message" in body &&
    typeof body.message === "string"
    ? body.message
    : fallback;
}

function unavailable(): WorkThreadClientFailure {
  return new WorkThreadClientFailure("Work thread service is unavailable.", 0);
}

function validateLoopbackBaseUrl(baseUrl: string): void {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new WorkThreadClientFailure("Work thread base URL is invalid.", 0);
  }
  if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost" && url.hostname !== "::1") {
    throw new WorkThreadClientFailure("Work thread base URL must be loopback.", 0);
  }
}

/**
 * The Work thread with this id, archived or not, or `undefined` when this
 * computer has no such thread for the window. A host that predates the
 * per-thread read answers 404; bootstrap then lists every thread, archived
 * ones included. Any other failure (a lost connection) is thrown, so a caller
 * never takes a network error for a deleted thread.
 */
export async function findWorkThread(
  client: Pick<WorkThreadClient, "bootstrap" | "thread">,
  threadId: string,
  signal?: AbortSignal,
): Promise<WorkThread | undefined> {
  if (client.thread !== undefined) {
    try {
      return await client.thread(threadId, signal);
    } catch (error) {
      if (!(error instanceof WorkThreadClientFailure)) throw error;
      if (error.status === 400) return undefined;
      if (error.status !== 404) throw error;
    }
  }
  return (await client.bootstrap(signal)).threads.find(
    (candidate) => String(candidate.id) === threadId,
  );
}
