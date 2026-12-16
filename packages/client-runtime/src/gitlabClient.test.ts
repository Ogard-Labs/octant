import { describe, expect, it, vi } from "vitest";
import { createGitlabClient, GitlabClientFailure } from "./gitlabClient";

const snapshot = {
  glab: { status: "installed", version: "1.140.0" },
  minimumGlabVersion: "1.130.0",
  gitlabVersionFloor: "19.4",
  hosts: [
    {
      state: "signed-out",
      host: "gitlab.acme.example",
      reason: "no-login",
      line: "Not signed in to gitlab.acme.example. Run glab auth login --hostname gitlab.acme.example.",
      signInCommand: "glab auth login --hostname gitlab.acme.example",
    },
  ],
};

function client(fetch: ReturnType<typeof vi.fn>) {
  return createGitlabClient({
    baseUrl: "http://127.0.0.1:4317",
    fetch: fetch as never,
    windowCapability: "capability-token",
  });
}

describe("createGitlabClient", () => {
  it("reads Settings › GitLab and asks the host to check again", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => Response.json(snapshot));
    const gitlab = client(fetch);
    await expect(gitlab.connection()).resolves.toEqual(snapshot);
    await expect(gitlab.checkAgain()).resolves.toEqual(snapshot);
    expect(fetch.mock.calls.map(([url, init]) => [url, init.method])).toEqual([
      ["http://127.0.0.1:4317/api/gitlab/connection", "GET"],
      ["http://127.0.0.1:4317/api/gitlab/connection/check", "POST"],
    ]);
    expect(fetch.mock.calls[0]?.[1].headers).toEqual({
      "x-octant-window-capability": "capability-token",
    });
  });

  it("refuses an answer that carries a token in a line", async () => {
    const leaked = {
      ...snapshot,
      hosts: [{ ...snapshot.hosts[0], line: `token glpat-${"Zq9Xw8Vt".repeat(4)}` }],
    };
    const gitlab = client(vi.fn(async () => Response.json(leaked)));
    await expect(gitlab.connection()).rejects.toBeInstanceOf(GitlabClientFailure);
  });

  it("refuses a base URL that is not loopback", () => {
    expect(() =>
      createGitlabClient({
        baseUrl: "https://example.com",
        fetch: vi.fn() as never,
        windowCapability: "x",
      }),
    ).toThrow(GitlabClientFailure);
  });
});
