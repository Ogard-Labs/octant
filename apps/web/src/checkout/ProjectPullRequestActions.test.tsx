import type {
  CodeProjectPullRequestActionContext,
  CodeProjectPullRequestActionOutcome,
} from "@octant/contracts";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  ProjectPullRequestActions,
  type ProjectPullRequestPersonAction,
} from "./ProjectPullRequestActions";

const context = async (): Promise<CodeProjectPullRequestActionContext> => ({
  status: "read",
  labels: [],
  repositoryLabels: [],
  reviewThreads: [
    {
      id: "6a9c1f",
      resolved: false,
      outdated: false,
      path: "src/read.ts",
      author: "grace",
      excerpt: "Name this better.",
    },
  ],
});

function renderGitlab(
  onAct: (action: ProjectPullRequestPersonAction) => Promise<CodeProjectPullRequestActionOutcome>,
) {
  return render(
    <ProjectPullRequestActions
      forge="gitlab"
      headSha={"9".repeat(40)}
      loadContext={context}
      onAct={onAct}
      pullRequestState="open"
    />,
  );
}

describe("the person's actions on a GitLab merge request", () => {
  it("a comment with a GitLab quick-action line is not sent, and the copy says why", async () => {
    const user = userEvent.setup();
    const onAct = vi.fn(async () => ({ status: "done" }) as const);
    renderGitlab(onAct);
    const box = await screen.findByRole("textbox", { name: "Comment" });
    await user.type(box, "Looks good.{enter}/merge");
    await user.click(screen.getByRole("button", { name: "Post comment" }));
    expect(onAct).not.toHaveBeenCalled();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That was not sent: a line that starts with / would run a GitLab quick action. Reword that line.",
    );
    // The person's text stays, so they can reword it.
    expect(box).toHaveValue("Looks good.\n/merge");

    await user.click(screen.getByRole("button", { name: "Reply" }));
    await user.type(screen.getByRole("textbox", { name: "Your reply" }), "/approve");
    await user.click(screen.getByRole("button", { name: "Post reply" }));
    expect(onAct).not.toHaveBeenCalled();

    await user.type(screen.getByRole("textbox", { name: "Review" }), "/rebase");
    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(onAct).not.toHaveBeenCalled();
  });

  it("a GitLab refusal names GitLab and the merge request", async () => {
    const user = userEvent.setup();
    const onAct = vi
      .fn<
        (action: ProjectPullRequestPersonAction) => Promise<CodeProjectPullRequestActionOutcome>
      >()
      .mockResolvedValueOnce({ status: "refused", reason: "failed" })
      .mockResolvedValueOnce({ status: "refused", reason: "stale" })
      .mockResolvedValueOnce({ status: "unavailable", reason: "unauthenticated" });
    renderGitlab(onAct);
    await user.type(await screen.findByRole("textbox", { name: "Comment" }), "Looks good.");
    await user.click(screen.getByRole("button", { name: "Post comment" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That did not go through: GitLab refused it or did not record all of it; refresh to see what was posted.",
    );
    expect(onAct).toHaveBeenCalledWith({ kind: "comment", body: "Looks good." });

    await user.click(screen.getByRole("button", { name: "Approve" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "the merge request has a newer commit than the one you read",
    );

    await user.click(screen.getByRole("button", { name: "Close merge request" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That did not go through: GitLab sign-in is unavailable.",
    );
  });

  it("offers no labels and names the merge request", async () => {
    renderGitlab(vi.fn());
    expect(
      await screen.findByRole("form", { name: "Comment on this merge request" }),
    ).toBeVisible();
    expect(screen.getByRole("form", { name: "Review this merge request" })).toBeVisible();
    expect(screen.queryByRole("group", { name: "Labels" })).toBeNull();
    expect(screen.queryByText(/GitHub/)).toBeNull();
  });
});
