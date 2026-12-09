import { decodeProjectId } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { githubPullRequestUrl, projectRepositoryHost } from "./githubPullRequestUrl";

const projectId = decodeProjectId("10000000-0000-4000-8000-000000000001");

describe("githubPullRequestUrl", () => {
  it("builds the exact github.com address for a pull-request identity", () => {
    expect(
      githubPullRequestUrl(
        { projectId, repositoryOwner: "octant", repositoryName: "octant.app", number: 12 },
        "github.com",
      ),
    ).toBe("https://github.com/octant/octant.app/pull/12");
  });

  it("Open on GitHub opens the pull request on the Project's Enterprise host", () => {
    const projects = [
      {
        id: String(projectId),
        connectedRepository: {
          host: "github.acme.example:8443",
          owner: "octant",
          repository: "app",
        },
      },
    ];
    const identity = { projectId, repositoryOwner: "octant", repositoryName: "app", number: 7 };

    expect(githubPullRequestUrl(identity, projectRepositoryHost(projects, projectId))).toBe(
      "https://github.acme.example:8443/octant/app/pull/7",
    );
    // A fork's remotes name no single repository, only their shared host.
    expect(
      githubPullRequestUrl(
        identity,
        projectRepositoryHost([{ id: String(projectId), repositoryHost: "github.com" }], projectId),
      ),
    ).toBe("https://github.com/octant/app/pull/7");
    // Before the server resolves the Project's host, no address is drawn at all.
    expect(
      githubPullRequestUrl(identity, projectRepositoryHost([{ id: String(projectId) }], projectId)),
    ).toBeUndefined();
    expect(githubPullRequestUrl(identity, projectRepositoryHost([], projectId))).toBeUndefined();
    for (const host of ["user@github.acme.example", "github.acme.example/x", "GITHUB.COM", ""]) {
      expect(githubPullRequestUrl(identity, host)).toBeUndefined();
    }
  });

  it("refuses an identity that would not decode or would leave github.com", () => {
    const attempts = [
      { repositoryOwner: "user:secret@evil.example", repositoryName: "octant", number: 12 },
      { repositoryOwner: "octant", repositoryName: "octant/../../settings", number: 12 },
      { repositoryOwner: "octant", repositoryName: "octant?tab=x", number: 12 },
      { repositoryOwner: "octant", repositoryName: "octant", number: 0 },
      { repositoryOwner: "octant", repositoryName: "octant", number: 1.5 },
      { repositoryOwner: "", repositoryName: "octant", number: 12 },
    ];
    for (const attempt of attempts) {
      expect(githubPullRequestUrl({ projectId, ...attempt }, "github.com")).toBeUndefined();
    }
  });
});
