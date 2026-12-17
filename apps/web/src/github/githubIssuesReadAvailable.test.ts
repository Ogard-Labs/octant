import { describe, expect, it, vi } from "vitest";
import type { GithubAuthenticationSnapshot } from "@octant/contracts";
import type { GithubClient } from "@octant/client-runtime/github-client";
import { githubIssuesReadAvailable, withGithubIssuesReadSync } from "./githubIssuesReadAvailable";

const readySnapshot: GithubAuthenticationSnapshot = {
  state: "ready",
  capabilities: [
    { kind: "repository-catalogue", available: true },
    { kind: "issues-read", available: true },
  ],
};

const unauthorizedSnapshot: GithubAuthenticationSnapshot = {
  state: "unauthorized",
  capabilities: [{ kind: "issues-read", available: false }],
};

function makeClient(snapshot: GithubAuthenticationSnapshot): GithubClient {
  return {
    authenticationSnapshot: async () => snapshot,
    executeAuthenticationCommand: async () => snapshot,
    readCatalogue: async () => {
      throw new Error("not used");
    },
    recordRecentRepository: async () => {
      throw new Error("not used");
    },
  };
}

describe("github issues-read capability sync", () => {
  it("updates issue availability when status refresh observes completed sign-in or lost access", async () => {
    const onAvailable = vi.fn();
    const authenticationSnapshot = vi
      .fn()
      .mockResolvedValueOnce(readySnapshot)
      .mockResolvedValueOnce(unauthorizedSnapshot);
    const client = withGithubIssuesReadSync(
      { ...makeClient(readySnapshot), authenticationSnapshot },
      onAvailable,
    );
    expect(await client.authenticationSnapshot()).toBe(readySnapshot);
    expect(onAvailable).toHaveBeenLastCalledWith(true);
    expect(await client.authenticationSnapshot()).toBe(unauthorizedSnapshot);
    expect(onAvailable).toHaveBeenLastCalledWith(false);
  });

  it("changes reader authority on account and scope changes and ignores a late sign-in status after logout", async () => {
    const late = Promise.withResolvers<GithubAuthenticationSnapshot>();
    const authority = vi.fn();
    const account = (login: string, scopes = ["repo"]) => ({
      ...readySnapshot,
      account: { login, scopes, gitProtocol: "https" as const },
    });
    const client = withGithubIssuesReadSync(
      {
        ...makeClient(unauthorizedSnapshot),
        authenticationSnapshot: vi
          .fn()
          .mockResolvedValueOnce(account("first"))
          .mockResolvedValueOnce(account("second"))
          .mockResolvedValueOnce(account("second", []))
          .mockReturnValueOnce(late.promise),
      },
      vi.fn(),
      authority,
    );
    await client.authenticationSnapshot();
    await client.authenticationSnapshot();
    await client.authenticationSnapshot();
    expect(new Set(authority.mock.calls.map(([key]) => key)).size).toBe(3);
    const reading = client.authenticationSnapshot();
    await client.executeAuthenticationCommand({
      kind: "logout",
      confirmation: "confirm-github-local-logout",
    });
    late.resolve(account("first"));
    await reading;
    expect(authority).toHaveBeenLastCalledWith(undefined);
  });

  it("treats a snapshot as available only when issues-read is present and true", () => {
    expect(githubIssuesReadAvailable(readySnapshot)).toBe(true);
    expect(githubIssuesReadAvailable(unauthorizedSnapshot)).toBe(false);
    expect(githubIssuesReadAvailable({ state: "ready", capabilities: [] })).toBe(false);
  });

  it("refreshes availability after a successful authentication command", async () => {
    const onAvailable = vi.fn();
    const client = withGithubIssuesReadSync(makeClient(unauthorizedSnapshot), onAvailable);
    await client.executeAuthenticationCommand({
      kind: "logout",
      confirmation: "confirm-github-local-logout",
    });
    expect(onAvailable).toHaveBeenCalledWith(false);
  });

  it("does not refresh availability when the authentication command fails", async () => {
    const onAvailable = vi.fn();
    const client = withGithubIssuesReadSync(
      {
        ...makeClient(readySnapshot),
        executeAuthenticationCommand: async () => {
          throw new Error("GitHub is unavailable.");
        },
      },
      onAvailable,
    );
    await expect(
      client.executeAuthenticationCommand({
        kind: "setup",
        confirmation: "confirm-github-setup",
      }),
    ).rejects.toThrow("GitHub is unavailable.");
    expect(onAvailable).not.toHaveBeenCalled();
  });

  it("does not invent issue availability when a status read fails", async () => {
    const onAvailable = vi.fn();
    const client = withGithubIssuesReadSync(
      {
        ...makeClient(readySnapshot),
        authenticationSnapshot: async () => {
          throw new Error("GitHub is unavailable.");
        },
      },
      onAvailable,
    );
    await expect(client.authenticationSnapshot()).rejects.toThrow("GitHub is unavailable.");
    expect(onAvailable).not.toHaveBeenCalled();
  });
});
