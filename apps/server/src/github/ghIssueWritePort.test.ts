import { describe, expect, it, vi } from "vitest";
import type { GhCommandPort } from "../checkout/ghPullRequestPort";
import { createTrackerIssuePort } from "../trackerIssues/trackerIssuePorts";
import { GhIssueWritePort } from "./ghIssueWritePort";

const issue = { owner: "acme", repository: "app", number: 12 };

// A fake `gh`: each test scripts its answers, and nothing reaches GitHub.
function fakeGh(answers: Record<string, { exitCode: number; stdout: string; stderr?: string }>) {
  const run = vi.fn<GhCommandPort["run"]>(async (args) => {
    const key = args.slice(0, 2).join(" ");
    return answers[key] ?? { exitCode: 1, stdout: "", stderr: "unexpected" };
  });
  return { port: new GhIssueWritePort({ command: { run }, inheritedEnvironment: {} }), run };
}

describe("GhIssueWritePort", () => {
  it("closes an issue as completed with the issues-write capability", async () => {
    const { port, run } = fakeGh({
      "api repos/acme/app": { exitCode: 0, stdout: JSON.stringify({ triage: true }) },
      "issue close": { exitCode: 0, stdout: "" },
    });
    expect(await port.close(issue)).toEqual({ status: "applied" });
    expect(run.mock.calls.at(-1)?.[0]).toEqual([
      "issue",
      "close",
      "12",
      "--repo",
      "github.com/acme/app",
      "--reason",
      "completed",
    ]);
  });

  it("posts a comment from stdin, never as an argument", async () => {
    const { port, run } = fakeGh({
      "api repos/acme/app": { exitCode: 0, stdout: JSON.stringify({ push: true }) },
      "issue comment": { exitCode: 0, stdout: "" },
    });
    expect(await port.comment({ ...issue, body: "Merged in #9." })).toEqual({
      status: "applied",
    });
    const last = run.mock.calls.at(-1);
    expect(last?.[0]).toEqual([
      "issue",
      "comment",
      "12",
      "--repo",
      "github.com/acme/app",
      "--body-file",
      "-",
    ]);
    expect(last?.[1].stdin).toBe("Merged in #9.");
  });

  it("fails closed without write access to the repository's issues", async () => {
    const { port, run } = fakeGh({
      "api repos/acme/app": {
        exitCode: 0,
        stdout: JSON.stringify({ pull: true, triage: false, push: false }),
      },
    });
    expect(await port.close(issue)).toEqual({ status: "refused", reason: "missing-capability" });
    expect(await port.comment({ ...issue, body: "x" })).toEqual({
      status: "refused",
      reason: "missing-capability",
    });
    expect(run.mock.calls.every((call) => call[0][0] === "api")).toBe(true);
  });

  it("comments on and closes an issue on the Project's Enterprise host", async () => {
    const { port, run } = fakeGh({
      "api repos/acme/app": { exitCode: 0, stdout: JSON.stringify({ push: true }) },
      "issue comment": { exitCode: 0, stdout: "" },
      "issue close": { exitCode: 0, stdout: "" },
      "issue create": { exitCode: 0, stdout: "https://ghe.example.com:8443/acme/app/issues/31\n" },
    });
    const enterprise = { ...issue, host: "ghe.example.com:8443" };
    expect(await port.comment({ ...enterprise, body: "Merged." })).toEqual({ status: "applied" });
    expect(await port.close(enterprise)).toEqual({ status: "applied" });
    expect(
      await port.create({
        host: "ghe.example.com:8443",
        owner: "acme",
        repository: "app",
        title: "T",
      }),
    ).toEqual({
      status: "created",
      number: 31,
      url: "https://ghe.example.com:8443/acme/app/issues/31",
    });
    for (const [arguments_] of run.mock.calls) {
      const repo = arguments_.indexOf("--repo");
      const hostname = arguments_.indexOf("--hostname");
      expect(repo >= 0 ? arguments_[repo + 1] : arguments_[hostname + 1]).toMatch(
        /^ghe\.example\.com:8443(\/acme\/app)?$/,
      );
    }
  });

  it("reads whether an issue is open", async () => {
    const { port } = fakeGh({
      "issue view": { exitCode: 0, stdout: JSON.stringify({ state: "CLOSED" }) },
    });
    expect(await port.readState(issue)).toEqual({ status: "read", open: false });
  });
});

describe("createTrackerIssuePort", () => {
  it("writes nothing to GitHub while Octant's GitHub integration is off, even with a gh login", async () => {
    const { port: github, run } = fakeGh({
      "api repos/acme/app": { exitCode: 0, stdout: JSON.stringify({ triage: true }) },
      "issue close": { exitCode: 0, stdout: "" },
    });
    let effective = false;
    const port = createTrackerIssuePort({
      linear: vi.fn(),
      github,
      githubIsEffective: () => effective,
    });
    const linked = { forge: "github" as const, ...issue };
    expect(await port.githubClose(linked)).toEqual({ status: "refused", reason: "not-connected" });
    expect(await port.githubComment(linked, "Merged.")).toEqual({
      status: "refused",
      reason: "not-connected",
    });
    expect(run).not.toHaveBeenCalled();
    effective = true;
    expect(await port.githubClose(linked)).toEqual({ status: "applied" });
  });
});
