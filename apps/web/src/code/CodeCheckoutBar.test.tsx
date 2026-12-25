import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CodeCheckoutBar } from "./CodeCheckoutBar";
import { CodeCheckoutProvider, type CodeCheckoutFacts } from "../environment/CodeCheckoutContext";

function facts(overrides: Partial<CodeCheckoutFacts> = {}): CodeCheckoutFacts {
  return {
    status: "ready",
    projectId: "10000000-0000-4000-8000-000000000001",
    projectName: "octant",
    repositoryRoot: "/Users/henrik/Dev/Repos/octant",
    worktreeRoot: "/Users/henrik/Dev/Repos/octant",
    branch: { kind: "named", name: "fix/shell-polish" },
    changes: "dirty",
    observedAt: "2026-09-05T00:00:00.000Z",
    ...overrides,
  } as CodeCheckoutFacts;
}

describe("CodeCheckoutBar", () => {
  it("keeps a blank checkout row until checkout details are available", () => {
    render(<CodeCheckoutBar onCreatePullRequest={vi.fn()} />);
    expect(screen.getByLabelText("Checkout")).toBeEmptyDOMElement();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("names the checkout the next message will be typed against", () => {
    render(
      <CodeCheckoutProvider observation={facts({ insertions: 1679, deletions: 378 })}>
        <CodeCheckoutBar />
      </CodeCheckoutProvider>,
    );

    expect(screen.getByText("octant")).toBeVisible();
    expect(screen.getByText("fix/shell-polish")).toBeVisible();
    expect(screen.getByText(`+${(1679).toLocaleString()}`)).toBeVisible();
    expect(screen.getByText(`−${(378).toLocaleString()}`)).toBeVisible();
  });

  it("opens Review from the size of the diff", async () => {
    const onOpenReview = vi.fn();
    render(
      <CodeCheckoutProvider observation={facts({ insertions: 12, deletions: 3 })}>
        <CodeCheckoutBar onOpenReview={onOpenReview} />
      </CodeCheckoutProvider>,
    );

    await userEvent.click(
      screen.getByRole("button", { name: "Review changes: 12 added, 3 removed" }),
    );

    expect(onOpenReview).toHaveBeenCalledTimes(1);
  });

  it("measures a tree with only new files in files, not in zero lines", () => {
    render(
      <CodeCheckoutProvider
        observation={facts({ insertions: 0, deletions: 0, changedFileCount: 3 })}
      >
        <CodeCheckoutBar onOpenReview={() => {}} />
      </CodeCheckoutProvider>,
    );

    expect(screen.getByRole("button", { name: "Review changes: 3 files" })).toHaveTextContent(
      "3 files",
    );
  });

  it("shows no totals for a clean tree or one the host did not measure", () => {
    const { rerender } = render(
      <CodeCheckoutProvider observation={facts({ changes: "clean" })}>
        <CodeCheckoutBar />
      </CodeCheckoutProvider>,
    );
    expect(screen.queryByText(/[+−]\d/)).not.toBeInTheDocument();

    rerender(
      <CodeCheckoutProvider observation={facts()}>
        <CodeCheckoutBar />
      </CodeCheckoutProvider>,
    );
    expect(screen.queryByText(/[+−]\d/)).not.toBeInTheDocument();
  });

  it("names the bound repository even when the Project uses a different label", () => {
    render(
      <CodeCheckoutProvider observation={facts({ projectName: "Release work" })}>
        <CodeCheckoutBar />
      </CodeCheckoutProvider>,
    );
    expect(screen.getByText("octant")).toBeVisible();
    expect(screen.getByText("fix/shell-polish")).toBeVisible();
  });

  it("offers the one action the branch and its diff lead to", async () => {
    const onCreatePullRequest = vi.fn();
    const user = userEvent.setup();
    render(
      <CodeCheckoutProvider observation={facts()}>
        <CodeCheckoutBar onCreatePullRequest={onCreatePullRequest} />
      </CodeCheckoutProvider>,
    );

    await user.click(screen.getByRole("button", { name: "Create pull request" }));
    expect(onCreatePullRequest).toHaveBeenCalledOnce();
  });

  it("hides the action rather than rendering a dead control", () => {
    render(
      <CodeCheckoutProvider observation={facts()}>
        <CodeCheckoutBar />
      </CodeCheckoutProvider>,
    );
    expect(screen.queryByRole("button", { name: "Create pull request" })).not.toBeInTheDocument();
  });

  it("names where a server Project's thread runs instead of a branch, and offers its pull request", () => {
    const createPullRequest = vi.fn();
    render(
      <CodeCheckoutProvider observation={facts()}>
        <CodeCheckoutBar
          onCreatePullRequest={createPullRequest}
          serverLocation="devbox:/home/build/service"
        />
      </CodeCheckoutProvider>,
    );
    expect(screen.getByLabelText("Checkout")).toHaveTextContent("devbox:/home/build/service");
    fireEvent.click(screen.getByRole("button", { name: "Create pull request" }));
    expect(createPullRequest).toHaveBeenCalledOnce();
  });

  it("opens Git on the server from a server Project's bar", () => {
    const openGit = vi.fn();
    render(
      <CodeCheckoutProvider observation={facts()}>
        <CodeCheckoutBar onOpenServerGit={openGit} serverLocation="devbox:/home/build/service" />
      </CodeCheckoutProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Git" }));
    expect(openGit).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Create pull request" })).not.toBeInTheDocument();
  });
});
