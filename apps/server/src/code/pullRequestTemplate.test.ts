import { describe, expect, it, vi } from "vitest";
import type { GitObservationPort } from "./gitObservationPort";
import { readPullRequestTemplate, templateBaseRefs } from "./pullRequestTemplate";

const target = {
  remoteName: "origin",
  proposedBaseBranch: "main",
  proposedBaseRepository: "team/project",
};
const options = { checkoutRoot: "/repo", target, admittedHosts: new Set(["enterprise.test"]) };
const origin = "refs/remotes/origin/main";
const upstream = "refs/remotes/upstream/main";
const local = "refs/heads/main";
const base = "git@enterprise.test:Team/Project.git";
const fork = { name: "origin", fetchUrl: "https://github.com/me/project", pushUrl: base };

describe("pull request templates", () => {
  it("reads a fork's template from the remote fetching the base repository", async () => {
    const remotes = [fork, { name: "upstream", fetchUrl: base, pushUrl: base }];
    const found = { status: "found", path: "PULL_REQUEST_TEMPLATE.md", text: "# Why" } as const;
    const readCommittedTextFile = vi
      .fn<GitObservationPort["readCommittedTextFile"]>()
      .mockResolvedValue(found);
    const git = { observeRemotes: async () => remotes, readCommittedTextFile };
    expect(await readPullRequestTemplate(git, options)).toEqual({ ...found, baseRef: upstream });
    expect(readCommittedTextFile).toHaveBeenCalledWith(
      expect.objectContaining({ ref: upstream, maxBytes: 16_384 }),
      undefined,
    );
    expect(templateBaseRefs(target, remotes, options.admittedHosts)).toEqual([upstream, local]);
    expect(
      templateBaseRefs(
        target,
        [...remotes.slice(1), { ...fork, fetchUrl: base }],
        options.admittedHosts,
      ),
    ).toEqual([origin, upstream, local]);
  });

  it("tries the delivery remote then the local branch and reports an unfetched base", async () => {
    const readCommittedTextFile = vi
      .fn<GitObservationPort["readCommittedTextFile"]>()
      .mockResolvedValue({ status: "no-ref" });
    const git = { observeRemotes: async () => [fork], readCommittedTextFile };
    expect(await readPullRequestTemplate(git, options)).toEqual({
      status: "unavailable",
      reason: "base-not-fetched",
    });
    expect(readCommittedTextFile.mock.calls.map(([input]) => input.ref)).toEqual([origin, local]);
    readCommittedTextFile.mockResolvedValueOnce({ status: "absent" });
    expect(await readPullRequestTemplate(git, options)).toEqual({
      status: "none",
      baseRef: origin,
    });
    readCommittedTextFile.mockResolvedValueOnce({ status: "unavailable" });
    expect(await readPullRequestTemplate(git, options)).toEqual({
      status: "unavailable",
      reason: "unreadable",
    });
    expect(readCommittedTextFile).toHaveBeenCalledTimes(4);
  });
});
