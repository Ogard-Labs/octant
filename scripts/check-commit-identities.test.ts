import { describe, expect, it } from "vitest";
import {
  findRefusedIdentities,
  isPlaceholderAddress,
  readCommitList,
  type PullRequestCommit,
} from "./check-commit-identities";

const maintainer = { name: "Octant Maintainer", email: "maintainer@octant.sh" };

function commit(overrides: Partial<PullRequestCommit>): PullRequestCommit {
  return {
    sha: "0123456789abcdef",
    author: maintainer,
    committer: maintainer,
    message: "Change",
    ...overrides,
  };
}

describe("commit identities", () => {
  it("refuses the x <x@x> identity that two squash merges credited to an unrelated account", () => {
    const placeholder = { name: "x", email: "x@x" };

    expect(
      findRefusedIdentities([commit({ author: placeholder, committer: placeholder })]),
    ).toEqual([
      { sha: "0123456789abcdef", role: "author", identity: placeholder },
      { sha: "0123456789abcdef", role: "committer", identity: placeholder },
    ]);
  });

  it("refuses addresses with no dotted domain or at domains reserved for examples, tests, and the local network", () => {
    const placeholders = [
      "",
      "nobody",
      "@example.com",
      "root@localhost",
      "x@x.",
      "you@example.com",
      "you@mail.example.org",
      "qa@example.invalid",
      "test@octant.local",
      "ada@Adas-MacBook.local",
      "root@build.localdomain",
      "ci@runner.test",
      "a@b.example",
    ];

    expect(placeholders.filter((email) => !isPlaceholderAddress(email))).toEqual([]);
  });

  it("accepts personal, vendor, and GitHub noreply addresses", () => {
    const real = [
      "maintainer@octant.sh",
      "noreply@anthropic.com",
      "cursoragent@cursor.com",
      "158243242+devin-ai-integration[bot]@users.noreply.github.com",
      "noreply@github.com",
      "someone@myexample.com",
      "someone@example.com.au",
      "ada@devbox.tailnet.ts.net",
    ];

    expect(real.filter(isPlaceholderAddress)).toEqual([]);
  });

  it("refuses a placeholder co-author trailer but not prose that only mentions one", () => {
    const message = [
      "Settle a refused Work turn",
      "",
      "The old Co-authored-by: x@x line credited a stranger.",
      "",
      "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>",
      "Co-authored-by: Octant QA <qa@example.invalid>",
    ].join("\n");

    expect(findRefusedIdentities([commit({ message })])).toEqual([
      {
        sha: "0123456789abcdef",
        role: "co-author",
        identity: { name: "Octant QA", email: "qa@example.invalid" },
      },
    ]);
  });

  it("fails closed when the commit listing is empty or not commits", () => {
    expect(readCommitList("\n").status).toBe("unreadable");
    expect(readCommitList('{"message":"no identities"}').status).toBe("unreadable");
    expect(readCommitList("Bad credentials").status).toBe("unreadable");
    expect(
      readCommitList(
        JSON.stringify({ sha: "abc", author: maintainer, committer: maintainer, message: "m" }),
      ),
    ).toEqual({
      status: "read",
      commits: [{ sha: "abc", author: maintainer, committer: maintainer, message: "m" }],
    });
  });
});
