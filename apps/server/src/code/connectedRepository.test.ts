import { describe, expect, it } from "vitest";
import { resolveConnectedGitHubRepository, unconnectedRemotesHost } from "./connectedRepository";

describe("connected GitHub repository observation", () => {
  it("returns only the owner and repository from a matching HTTPS remote pair", () => {
    expect(
      resolveConnectedGitHubRepository([
        {
          name: "origin",
          fetchUrl: "https://github.com/Acme/example.git",
          pushUrl: "https://github.com/Acme/example.git",
        },
      ]),
    ).toEqual({ host: "github.com", owner: "Acme", repository: "example" });
  });

  it.each([
    ["credential-bearing HTTPS", "https://token:secret@github.com/acme/example.git"],
    ["non-GitHub host", "https://gitlab.com/acme/example.git"],
    ["malformed path", "https://github.com/acme/example/extra.git"],
  ])("refuses %s remotes", (_label, url) => {
    expect(
      resolveConnectedGitHubRepository([{ name: "origin", fetchUrl: url, pushUrl: url }]),
    ).toBeUndefined();
  });

  it("accepts the standard non-secret GitHub SSH form", () => {
    expect(
      resolveConnectedGitHubRepository([
        {
          name: "origin",
          fetchUrl: "git@github.com:acme/example.git",
          pushUrl: "git@github.com:acme/example.git",
        },
      ]),
    ).toEqual({ host: "github.com", owner: "acme", repository: "example" });
  });

  it("refuses conflicting GitHub remotes instead of guessing", () => {
    expect(
      resolveConnectedGitHubRepository([
        {
          name: "origin",
          fetchUrl: "https://github.com/acme/one.git",
          pushUrl: "https://github.com/acme/one.git",
        },
        {
          name: "upstream",
          fetchUrl: "https://github.com/acme/two.git",
          pushUrl: "https://github.com/acme/two.git",
        },
      ]),
    ).toBeUndefined();
  });

  it("leaves a checkout unconnected when its remotes name a repository on two hosts", () => {
    const admitted = new Set(["ghe.example.com"]);
    expect(
      resolveConnectedGitHubRepository(
        [
          {
            name: "origin",
            fetchUrl: "https://ghe.example.com/acme/app.git",
            pushUrl: "https://ghe.example.com/acme/app.git",
          },
          {
            name: "mirror",
            fetchUrl: "https://github.com/acme/app.git",
            pushUrl: "https://github.com/acme/app.git",
          },
        ],
        admitted,
      ),
    ).toBeUndefined();
    expect(
      resolveConnectedGitHubRepository(
        [
          {
            name: "origin",
            fetchUrl: "https://ghe.example.com/acme/app.git",
            pushUrl: "git@github.com:acme/app.git",
          },
        ],
        admitted,
      ),
    ).toBeUndefined();
    expect(
      resolveConnectedGitHubRepository(
        [
          {
            name: "origin",
            fetchUrl: "https://ghe.example.com/acme/app.git",
            pushUrl: "git@ghe.example.com:acme/app.git",
          },
        ],
        admitted,
      ),
    ).toEqual({ host: "ghe.example.com", owner: "acme", repository: "app" });
  });

  it("refuses a fetch/push identity mismatch", () => {
    expect(
      resolveConnectedGitHubRepository([
        {
          name: "origin",
          fetchUrl: "https://github.com/acme/one.git",
          pushUrl: "https://github.com/acme/two.git",
        },
      ]),
    ).toBeUndefined();
  });

  it("refuses URLs whose credentials were redacted before observation", () => {
    expect(
      resolveConnectedGitHubRepository([
        {
          name: "origin",
          fetchUrl: "https://github.com/acme/example.git",
          pushUrl: "https://github.com/acme/example.git",
          credentialed: true,
        },
      ]),
    ).toBeUndefined();
  });

  it("refuses a valid GitHub remote beside an invalid remote", () => {
    expect(
      resolveConnectedGitHubRepository([
        {
          name: "origin",
          fetchUrl: "https://github.com/acme/example.git",
          pushUrl: "https://github.com/acme/example.git",
        },
        {
          name: "upstream",
          fetchUrl: "https://gitlab.com/acme/example.git",
          pushUrl: "https://gitlab.com/acme/example.git",
        },
      ]),
    ).toBeUndefined();
  });

  it("places a fork, or no remote, on github.com, an Enterprise fork on its host, and anything else nowhere", () => {
    const remote = (url: string) => ({ fetchUrl: url, pushUrl: url });
    const none = new Set<string>();
    expect(
      unconnectedRemotesHost(
        [remote("git@github.com:me/example.git"), remote("https://github.com/acme/example.git")],
        none,
      ),
    ).toEqual({ status: "none" });
    expect(unconnectedRemotesHost([], none)).toEqual({ status: "none" });
    expect(
      unconnectedRemotesHost([remote("git@github.com:me/example.git"), remote("../mirror")], none),
    ).toEqual({ status: "none" });
    expect(
      unconnectedRemotesHost(
        [
          remote("git@code.example.com:me/example.git"),
          remote("https://code.example.com/a/example.git"),
        ],
        new Set(["code.example.com"]),
      ),
    ).toEqual({ status: "resolved", host: "code.example.com" });
    for (const remotes of [
      [remote("git@code.example.com:me/example.git")],
      [remote("git@gitlab.com:acme/example.git")],
      [remote("https://github.com.evil.com/acme/example.git")],
      [remote("git@github.com-work:acme/example.git")],
      [
        remote("https://github.com/acme/example.git"),
        remote("https://gitlab.com/acme/example.git"),
      ],
    ]) {
      expect(unconnectedRemotesHost(remotes, none)).toEqual({ status: "unresolved" });
    }
  });
});
