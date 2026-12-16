import { decodeHostAnswer } from "@octant/contracts";
import {
  GitlabConnectionSnapshot,
  type GitlabConnectionSnapshot as GitlabConnectionSnapshotType,
} from "@octant/contracts/gitlab-connection";
import { bindFetchPort } from "./bindFetchPort";

export interface GitlabClientOptions {
  readonly baseUrl: string;
  readonly fetch: typeof globalThis.fetch;
  readonly windowCapability: string;
}

export interface GitlabClient {
  /** Settings › GitLab: glab and one row per GitLab host a Project's remote names. */
  connection(): Promise<GitlabConnectionSnapshotType>;
  /** Check again: the host forgets its cached GitLab answers and reads afresh. */
  checkAgain(): Promise<GitlabConnectionSnapshotType>;
}

export class GitlabClientFailure extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "GitlabClientFailure";
    this.status = status;
  }
}

/**
 * Typed transport for the host's GitLab connection routes. There is no
 * sign-in or sign-out here: the login belongs to the person's `glab`.
 */
export function createGitlabClient(options: GitlabClientOptions): GitlabClient {
  let base: URL;
  try {
    base = new URL(options.baseUrl);
  } catch {
    throw new GitlabClientFailure("GitLab base URL is invalid.", 0);
  }
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(base.hostname)) {
    throw new GitlabClientFailure("GitLab base URL must be loopback.", 0);
  }
  const fetch = bindFetchPort(options.fetch);
  const headers = { "x-octant-window-capability": options.windowCapability } as const;
  const decode = decodeHostAnswer(GitlabConnectionSnapshot);

  async function send(path: string, method: "GET" | "POST"): Promise<GitlabConnectionSnapshotType> {
    let response: Response;
    try {
      response = await fetch(new URL(path, options.baseUrl).toString(), { method, headers });
    } catch {
      throw new GitlabClientFailure("GitLab is unavailable.", 0);
    }
    const body: unknown = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message =
        typeof body === "object" &&
        body !== null &&
        "message" in body &&
        typeof body.message === "string"
          ? body.message
          : "GitLab request failed.";
      throw new GitlabClientFailure(message, response.status);
    }
    try {
      return decode(body);
    } catch {
      throw new GitlabClientFailure("GitLab returned an invalid response.", 0);
    }
  }

  return {
    connection: () => send("/api/gitlab/connection", "GET"),
    checkAgain: () => send("/api/gitlab/connection/check", "POST"),
  };
}
