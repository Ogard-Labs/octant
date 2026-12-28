import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { CodePullRequestReview } from "@octant/contracts/code-operations";
import { BrowserAutomationClientFailure } from "@octant/client-runtime/browser-automation-client";
import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import { decodeCodeProjectPullRequestView, type BrowserThreadId } from "@octant/contracts";
import type { OctantHostBridge } from "../shell/hostBridge";
import { describe, expect, it, vi } from "vitest";
import { CodePullRequestPane } from "./CodePullRequestPane";
import { DiffDisplayMaskContext } from "./diffDisplayMask";
import { PullRequestDiffWithNotes } from "./ProjectPullRequestDiff";
import { checkoutThreadClient, gitObservation, ids, scope } from "./CodeDeliveryPane.test-fixtures";

function observedReview(
  overrides: Partial<Extract<CodePullRequestReview, { state: "observed" }>> = {},
): CodePullRequestReview {
  return {
    kind: "pull-request-review",
    operationId: ids.operation,
    state: "observed",
    freshness: "fresh",
    ambiguous: false,
    staleSections: [],
    number: 182,
    url: "https://github.com/octant/octant/pull/182",
    title: "Deliver Code panes",
    pullRequestState: "open",
    baseRepository: "octant/octant",
    baseBranch: "development",
    headRepository: "octocat",
    headBranch: "feature/delivery",
    author: "octocat",
    matchesDeliveryBranch: true,
    description: { contentId: ids.content, digest: "c".repeat(64), byteLength: 128 },
    diff: { contentId: ids.content, digest: "c".repeat(64), byteLength: 128 },
    commits: [{ oid: "a".repeat(40), messageHeadline: "feat: deliver panes", author: "octocat" }],
    files: [{ path: "apps/web/src/checkout/CodePullRequestPane.tsx", additions: 12, deletions: 3 }],
    checks: [{ name: "web tests", state: "failure" }],
    reviews: [{ author: "reviewer", state: "changes-requested", body: "Tighten the guardrail." }],
    comments: [{ author: "octocat", body: "Ready for review." }],
    ...overrides,
  } as CodePullRequestReview;
}

describe("CodePullRequestPane", () => {
  it("keeps the skip notice masked and removes it for stale evidence", async () => {
    const evidence =
      "diff --git a/check.test.ts b/check.test.ts\n--- a/check.test.ts\n+++ b/check.test.ts\n@@ -0,0 +1 @@\n+test.skip('loads user@example.com', run);\n";
    const client = checkoutThreadClient({ evidence });
    const pane = (stale: boolean) => (
      <DiffDisplayMaskContext value={{ enabled: true }}>
        <CodePullRequestPane
          client={client}
          createOperationId={() => ids.operation as never}
          executionPolicy="full-access"
          scope={scope}
          review={observedReview({ staleSections: stale ? ["diff"] : [] })}
        />
      </DiffDisplayMaskContext>
    );
    const view = render(pane(false));
    const notice = (await screen.findByText("1 possible new test skip")).closest('[role="note"]');
    expect(notice).toHaveTextContent("loads");
    expect(notice).not.toHaveTextContent("user@example.com");
    view.rerender(pane(true));
    expect(screen.queryByText("1 possible new test skip")).toBeNull();
  });

  it.each(["added", "removed"])(
    "masks both sides of a raw diff when a block is extended on the %s side",
    async (side) => {
      const end = "-----END PRIVATE KEY-----";
      const patch = [
        " before",
        " -----BEGIN PRIVATE KEY-----",
        " shared-example",
        ...(side === "added"
          ? [`-${end}`, "+extra-example", `+${end}`]
          : [`+${end}`, "-extra-example", `-${end}`]),
        " after",
      ].join("\n");
      const { container } = render(
        <DiffDisplayMaskContext value={{ enabled: true }}>
          <PullRequestDiffWithNotes
            diff={patch}
            diffTruncated={false}
            linkedThreads={[]}
            noticeClassName="notice"
          />
          <CodePullRequestPane
            client={checkoutThreadClient({ evidence: patch })}
            createOperationId={() => ids.operation as never}
            executionPolicy="full-access"
            review={observedReview()}
            scope={scope}
          />
        </DiffDisplayMaskContext>,
      );
      await waitFor(() => expect(container.querySelectorAll("pre code")).toHaveLength(2));
      for (const code of container.querySelectorAll("pre code")) {
        expect(code.textContent).toContain("before");
        expect(code.textContent).toContain("after");
        expect(code.textContent?.split("\n")).toHaveLength(7);
        expect(code.textContent).not.toMatch(/example|PRIVATE KEY/);
      }
    },
  );

  it.each([false, true])(
    "keeps Copy code tied to the displayed raw diff with masking set to %s",
    async (enabled) => {
      const user = userEvent.setup();
      const patch =
        "--- a/home/localuser/.env\n+++ b/home/localuser/.env\n-APP_TOKEN=old-value\n+APP_TOKEN=new-value\n";
      const { container } = render(
        <DiffDisplayMaskContext value={{ enabled }}>
          <PullRequestDiffWithNotes
            diff={patch}
            diffTruncated={false}
            linkedThreads={[]}
            noticeClassName="notice"
          />
        </DiffDisplayMaskContext>,
      );
      const shown = enabled
        ? "--- a/home/••••/.env\n+++ b/home/••••/.env\n-APP_••••\n+APP_••••\n"
        : patch;
      expect(container.querySelector("pre code")?.textContent).toBe(shown);
      await user.click(screen.getByRole("button", { name: "Copy code" }));
      expect(await navigator.clipboard.readText()).toBe(shown);
    },
  );

  it("one action commits staged files, pushes and creates, and stops at the first failure", async () => {
    const git = {
      observation: gitObservation,
      deliveryBranch: "feature/delivery",
      baseBranch: "development",
      remote: "origin",
      createGitOperationId: () => ids.git as never,
    };
    const run = (pushState: "completed" | "rejected") => {
      const client = checkoutThreadClient();
      client.executeOperation = vi.fn(async (command: { readonly kind: string }) =>
        command.kind === "observe-git"
          ? gitObservation
          : command.kind === "commit-git" || command.kind === "push-git"
            ? ({
                kind: "git-mutation-state",
                operationId: ids.operation,
                gitOperationId: ids.git,
                mutation: command.kind === "commit-git" ? "commit" : "push",
                state: command.kind === "push-git" ? pushState : "completed",
              } as never)
            : ({
                kind: "pull-request-state",
                operationId: ids.operation,
                state: "created",
                number: 183,
                url: "https://github.com/octant/octant/pull/183",
                headRepository: "octant/octant",
                headBranch: "feature/delivery",
                baseRepository: "octant/octant",
                baseBranch: "development",
              } as never),
      ) as never;
      const view = render(
        <CodePullRequestPane
          client={client}
          createOperationId={() => ids.operation as never}
          executionPolicy="full-access"
          git={git}
          scope={scope}
        />,
      );
      fireEvent.change(screen.getByLabelText("Pull request title"), {
        target: { value: "Deliver Code panes" },
      });
      fireEvent.change(screen.getByLabelText("Pull request body"), {
        target: { value: "Adds the panes." },
      });
      // The unstaged file stays out, and the form says so.
      expect(screen.getByText(/Unstaged and untracked files are left out/)).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Commit, push and create pull request" }));
      return { client, view };
    };

    const ok = run("completed");
    expect(await screen.findByRole("link", { name: "Open pull request #183" })).toBeVisible();
    const kinds = (ok.client.executeOperation as ReturnType<typeof vi.fn>).mock.calls.map(
      ([command]) => (command as { readonly kind: string }).kind,
    );
    expect(kinds).toEqual([
      "observe-git",
      "commit-git",
      "observe-git",
      "push-git",
      "create-pull-request",
    ]);
    expect(ok.client.executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "commit-git",
        message: "Deliver Code panes\n\nAdds the panes.",
        stagedSummary: [{ path: "src/staged.ts", index: "M", worktree: " " }],
      }),
    );
    expect(ok.client.executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "push-git",
        remote: "origin",
        localRef: "refs/heads/feature/delivery",
        remoteRef: "refs/heads/feature/delivery",
        authorization: { kind: "full-access" },
      }),
    );
    ok.view.unmount();

    const refused = run("rejected");
    expect(
      await screen.findByText(
        /Committed the staged files\. The push did not complete\..*No pull request was opened\./,
      ),
    ).toBeVisible();
    expect(refused.client.executeOperation).not.toHaveBeenCalledWith(
      expect.objectContaining({ kind: "create-pull-request" }),
    );
  });

  it("retries after a commit that landed by pushing with the checkout's new state, never committing twice", async () => {
    const committed: typeof gitObservation = {
      ...gitObservation,
      head: { kind: "branch", name: "feature/delivery", oid: "c".repeat(40) },
      stateToken: "d".repeat(64),
      status: [{ path: "src/changed.ts", index: " ", worktree: "M" }],
    } as never;
    const observations = [gitObservation, committed, committed];
    let pushes = 0;
    const client = checkoutThreadClient();
    client.executeOperation = vi.fn(async (command: { readonly kind: string }) =>
      command.kind === "observe-git"
        ? (observations.shift() ?? committed)
        : command.kind === "commit-git" || command.kind === "push-git"
          ? ({
              kind: "git-mutation-state",
              operationId: ids.operation,
              gitOperationId: ids.git,
              mutation: command.kind === "commit-git" ? "commit" : "push",
              state: command.kind === "push-git" && (pushes += 1) === 1 ? "rejected" : "completed",
            } as never)
          : ({
              kind: "pull-request-state",
              operationId: ids.operation,
              state: "created",
              number: 184,
              url: "https://github.com/octant/octant/pull/184",
              headRepository: "octant/octant",
              headBranch: "feature/delivery",
              baseRepository: "octant/octant",
              baseBranch: "development",
            } as never),
    ) as never;
    render(
      <CodePullRequestPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        git={{
          observation: gitObservation,
          deliveryBranch: "feature/delivery",
          baseBranch: "development",
          remote: "origin",
          createGitOperationId: () => ids.git as never,
        }}
        scope={scope}
      />,
    );
    fireEvent.change(screen.getByLabelText("Pull request title"), {
      target: { value: "Deliver Code panes" },
    });
    const button = screen.getByRole("button", { name: "Commit, push and create pull request" });
    fireEvent.click(button);
    expect(await screen.findByText(/Committed the staged files\./)).toBeVisible();
    fireEvent.click(button);
    expect(await screen.findByRole("link", { name: "Open pull request #184" })).toBeVisible();
    const calls = (client.executeOperation as ReturnType<typeof vi.fn>).mock.calls.map(
      ([command]) => command as { readonly kind: string; readonly expectedStateToken?: string },
    );
    expect(calls.filter((command) => command.kind === "commit-git")).toHaveLength(1);
    expect(calls.filter((command) => command.kind === "push-git").at(-1)).toMatchObject({
      expectedStateToken: "d".repeat(64),
      expectedHeadOid: "c".repeat(40),
    });
  });

  it("commits nothing when what is staged changed after the form named it", async () => {
    const moreStaged: typeof gitObservation = {
      ...gitObservation,
      status: [...gitObservation.status, { path: "src/agent.ts", index: "A", worktree: " " }],
    } as never;
    const client = checkoutThreadClient();
    client.executeOperation = vi.fn(async () => moreStaged) as never;
    render(
      <CodePullRequestPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        git={{
          observation: gitObservation,
          deliveryBranch: "feature/delivery",
          baseBranch: "development",
          remote: "origin",
          createGitOperationId: () => ids.git as never,
        }}
        scope={scope}
      />,
    );
    fireEvent.change(screen.getByLabelText("Pull request title"), {
      target: { value: "Deliver Code panes" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Commit, push and create pull request" }));
    expect(
      await screen.findByText(/What is staged changed since this form was shown/),
    ).toBeVisible();
    const kinds = (client.executeOperation as ReturnType<typeof vi.fn>).mock.calls.map(
      ([command]) => (command as { readonly kind: string }).kind,
    );
    expect(kinds).toEqual(["observe-git"]);
  });

  it("says approval is unavailable, and sends nothing, when a gated thread has no way to ask", async () => {
    const client = checkoutThreadClient();
    client.executeOperation = vi.fn(async () => gitObservation) as never;
    render(
      <CodePullRequestPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="approval-gated"
        git={{
          observation: gitObservation,
          deliveryBranch: "feature/delivery",
          baseBranch: "development",
          remote: "origin",
          createGitOperationId: () => ids.git as never,
        }}
        scope={scope}
      />,
    );
    fireEvent.change(screen.getByLabelText("Pull request title"), {
      target: { value: "Deliver Code panes" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Commit, push and create pull request" }));
    expect(
      await screen.findByText("Approval is unavailable here, so nothing was committed or pushed."),
    ).toBeVisible();
    const kinds = (client.executeOperation as ReturnType<typeof vi.fn>).mock.calls.map(
      ([command]) => (command as { readonly kind: string }).kind,
    );
    expect(kinds).toEqual(["observe-git"]);
  });

  it("creates with a stable idempotency key and renders retry-safe existing metadata", async () => {
    const client = checkoutThreadClient();
    client.executeOperation = vi.fn(
      async () =>
        ({
          kind: "pull-request-state",
          operationId: ids.operation,
          state: "existing",
          number: 182,
          url: "https://github.com/octant/octant/pull/182",
          headRepository: "octant/octant",
          headBranch: "feature/delivery",
          baseRepository: "octant/octant",
          baseBranch: "development",
        }) as never,
    );
    render(
      <CodePullRequestPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        scope={scope}
      />,
    );
    fireEvent.change(screen.getByLabelText("Pull request title"), {
      target: { value: "Deliver Code panes" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create pull request" }));

    expect(await screen.findByRole("link", { name: "Open pull request #182" })).toHaveAttribute(
      "href",
      "https://github.com/octant/octant/pull/182",
    );
    expect(screen.getByText(/feature\/delivery → development/)).toBeVisible();
    expect(client.executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "create-pull-request",
      }),
    );
  });

  it("a created GitLab merge request reads Open merge request !N", async () => {
    const client = checkoutThreadClient();
    client.executeOperation = vi.fn(
      async () =>
        ({
          kind: "pull-request-state",
          operationId: ids.operation,
          state: "created",
          number: 12,
          url: "https://code.acme.io/acme/platform/app/-/merge_requests/12",
          headRepository: "acme/platform/app",
          headBranch: "feature/read",
          baseRepository: "acme/platform/app",
          baseBranch: "main",
          forge: "gitlab",
        }) as never,
    );
    render(
      <CodePullRequestPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        scope={scope}
      />,
    );
    fireEvent.change(screen.getByLabelText("Pull request title"), {
      target: { value: "Read merge requests" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create pull request" }));

    expect(await screen.findByRole("link", { name: "Open merge request !12" })).toHaveAttribute(
      "href",
      "https://code.acme.io/acme/platform/app/-/merge_requests/12",
    );
    expect(screen.getByText("Merge request created")).toBeVisible();
    expect(screen.queryByText(/pull request #12/)).toBeNull();
  });

  describe("on a GitLab Project", () => {
    const projectId = "c0000000-0000-4000-8000-000000000001";

    /** A client whose pull-request view names the thread's Project as `connection`. */
    function gitlabProjectClient(connection: "connected" | "signed-out") {
      const client = checkoutThreadClient();
      client.queryProjectPullRequests = vi.fn(async () =>
        decodeCodeProjectPullRequestView({
          version: 1,
          query: { version: 1, forges: ["gitlab"] },
          projects: [
            connection === "connected"
              ? {
                  kind: "connected",
                  projectId,
                  projectName: "App",
                  forge: "gitlab",
                  repositoryOwner: "acme/platform",
                  repositoryName: "app",
                  host: "code.acme.io",
                }
              : {
                  kind: "unconnected",
                  projectId,
                  projectName: "App",
                  signedOut: { forge: "gitlab", host: "code.acme.io" },
                },
          ],
          rows: [],
          repositoriesTruncated: false,
          pullRequestsTruncated: false,
          freshness: { status: "empty" },
          generatedAt: "2026-08-21T12:00:00.000Z",
        }),
      );
      return client;
    }

    async function createOn(client: ReturnType<typeof checkoutThreadClient>) {
      render(
        <CodePullRequestPane
          client={client}
          createOperationId={() => ids.operation as never}
          executionPolicy="full-access"
          projectId={projectId as never}
          scope={scope}
        />,
      );
      await waitFor(() => expect(client.queryProjectPullRequests).toHaveBeenCalled());
      fireEvent.change(screen.getByLabelText("Pull request title"), {
        target: { value: "Read merge requests" },
      });
      fireEvent.click(screen.getByRole("button", { name: "Create pull request" }));
      return screen.findByRole("alert");
    }

    it("a create that fails names GitLab and glab, not GitHub", async () => {
      const client = gitlabProjectClient("connected");
      (client.executeOperation as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("offline"));
      const alert = await createOn(client);
      expect(alert).toHaveTextContent(
        "Merge request command failed. Retry, and confirm glab is installed and signed in to this Project's GitLab.",
      );
      expect(alert.textContent).not.toMatch(/GitHub/);
    });

    it("an unavailable create names GitLab and glab, not GitHub, even while GitLab is signed out", async () => {
      for (const connection of ["connected", "signed-out"] as const) {
        const client = gitlabProjectClient(connection);
        client.executeOperation = vi.fn(
          async () =>
            ({
              kind: "pull-request-state",
              operationId: ids.operation,
              state: "unavailable",
            }) as never,
        );
        const alert = await createOn(client);
        expect(alert).toHaveTextContent(
          "Merge request creation is unavailable. Confirm glab is installed and signed in to this Project's GitLab, then retry.",
        );
        expect(alert.textContent).not.toMatch(/GitHub/);
        cleanup();
      }
    });
  });

  it("keeps Plan metadata read-only", () => {
    render(
      <CodePullRequestPane
        client={checkoutThreadClient()}
        createOperationId={() => ids.operation as never}
        executionPolicy="plan"
        scope={scope}
      />,
    );
    expect(screen.getByText(/Plan access is read-only/i)).toBeVisible();
    expect(screen.queryByRole("button", { name: /create pull request/i })).not.toBeInTheDocument();
  });

  it("offers Change access beside the Plan-mode notice and opens the Access menu without switching mode", () => {
    const client = checkoutThreadClient();
    const onOpenModeMenu = vi.fn();
    render(
      <CodePullRequestPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="plan"
        onOpenModeMenu={onOpenModeMenu}
        scope={scope}
      />,
    );

    expect(
      screen.getByText("Plan access is read-only. Pull request creation is unavailable."),
    ).toBeVisible();
    const changeMode = screen.getByRole("button", { name: "Change access" });
    expect(changeMode).toBeVisible();
    fireEvent.click(changeMode);
    expect(onOpenModeMenu).toHaveBeenCalledOnce();
    expect(client.executeOperation).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /create pull request/i })).not.toBeInTheDocument();
  });

  it("renders an actionable pull-request command failure", async () => {
    const client = checkoutThreadClient();
    (client.executeOperation as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("offline"));
    render(
      <CodePullRequestPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        scope={scope}
      />,
    );
    fireEvent.change(screen.getByLabelText("Pull request title"), {
      target: { value: "Deliver Code panes" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create pull request" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/pull request command failed/i);
  });

  it("explains when the checkout has no GitHub remote", async () => {
    const client = checkoutThreadClient();
    client.executeOperation = vi.fn(
      async () =>
        ({
          kind: "pull-request-state",
          operationId: ids.operation,
          state: "unavailable",
          failureCode: "no-remote",
        }) as never,
    );
    render(
      <CodePullRequestPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        scope={scope}
      />,
    );
    fireEvent.change(screen.getByLabelText("Pull request title"), {
      target: { value: "Deliver Code panes" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Create pull request" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This checkout has no GitHub remote, so there is nowhere to open a pull request. Add a GitHub remote to the repository, then retry.",
    );
  });

  it("explains a missing GitHub remote instead of blaming GitHub authentication", () => {
    render(
      <CodePullRequestPane
        client={checkoutThreadClient()}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        review={{
          kind: "pull-request-review",
          operationId: ids.operation as never,
          state: "unavailable",
          freshness: "stale",
          failureCode: "no-remote",
        }}
        scope={scope}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "This checkout has no GitHub remote, so there is no pull request to observe or open. Add a GitHub remote to the repository, then retry.",
    );
    expect(screen.getByRole("alert")).not.toHaveTextContent(/GitHub authentication/i);
  });

  it("renders the linked PR review window read-only with every observed section", async () => {
    const client = checkoutThreadClient({ evidence: "Delivers the review window." });
    const onNavigateWorktree = vi.fn();
    const onNavigateThread = vi.fn();
    render(
      <CodePullRequestPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        onNavigateThread={onNavigateThread}
        onNavigateWorktree={onNavigateWorktree}
        review={observedReview()}
        scope={scope}
      />,
    );

    expect(screen.getByRole("heading", { name: "Deliver Code panes" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Open on GitHub" })).toHaveAttribute(
      "href",
      "https://github.com/octant/octant/pull/182",
    );
    expect(screen.getByText("feat: deliver panes")).toBeVisible();
    expect(screen.getByText("apps/web/src/checkout/CodePullRequestPane.tsx")).toBeVisible();
    expect(screen.getByText("#182")).toHaveAttribute("data-forge-state", "open");
    expect(screen.getByText("+12")).toHaveAttribute("data-diff-kind", "addition");
    expect(screen.getByText("−3")).toHaveAttribute("data-diff-kind", "deletion");
    expect(screen.getByText("Failing")).toBeVisible();
    expect(screen.getByText("Tighten the guardrail.")).toBeVisible();
    expect(screen.getByText("Ready for review.")).toBeVisible();
    expect(await screen.findAllByText("Delivers the review window.")).not.toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Go to worktree" }));
    fireEvent.click(screen.getByRole("button", { name: "Open thread" }));
    expect(onNavigateWorktree).toHaveBeenCalledOnce();
    expect(onNavigateThread).toHaveBeenCalledOnce();

    expect(
      screen.queryByRole("button", { name: /merge|approve|request changes|comment|close/i }),
    ).not.toBeInTheDocument();
    expect(client.executeOperation).not.toHaveBeenCalled();
  });

  it("labels stale GitHub metadata and shows Waiting, never Done", () => {
    render(
      <CodePullRequestPane
        client={checkoutThreadClient()}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        review={observedReview({
          freshness: "stale",
          ambiguous: true,
          staleSections: ["checks", "reviews"],
        })}
        scope={scope}
      />,
    );
    expect(screen.getByRole("alert")).toHaveTextContent(/Waiting on a fresh GitHub observation/i);
    expect(screen.getByText(/never marks delivery Done/i)).toBeVisible();
    expect(
      screen
        .getAllByRole("note")
        .some((node) => /checks could not be refreshed/i.test(node.textContent ?? "")),
    ).toBe(true);
  });

  it("offers creation when no pull request is linked", () => {
    render(
      <CodePullRequestPane
        client={checkoutThreadClient()}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        review={{
          kind: "pull-request-review",
          operationId: ids.operation as never,
          state: "none",
          freshness: "fresh",
        }}
        scope={scope}
      />,
    );
    expect(screen.getByText(/No linked pull request yet/i)).toBeVisible();
    expect(screen.getByRole("button", { name: "Create pull request" })).toBeVisible();
  });

  it("fills the title and description from a provider draft without creating anything", async () => {
    const client = checkoutThreadClient();
    (client.executeOperation as ReturnType<typeof vi.fn>).mockResolvedValue({
      kind: "git-draft-state",
      operationId: ids.operation,
      purpose: "pull-request",
      state: "completed",
      title: "Deliver the Git pane controls",
      body: "Adds unstage, discard, and drafted delivery text.",
    });
    render(
      <CodePullRequestPane
        client={client}
        createOperationId={() => ids.operation as never}
        executionPolicy="full-access"
        scope={scope}
      />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Suggest title and description" }));
    await waitFor(() =>
      expect(screen.getByLabelText("Pull request title")).toHaveValue(
        "Deliver the Git pane controls",
      ),
    );
    expect(screen.getByLabelText("Pull request body")).toHaveValue(
      "Adds unstage, discard, and drafted delivery text.",
    );
    expect(client.executeOperation).toHaveBeenCalledTimes(1);
    expect(client.executeOperation).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "draft-git-text", purpose: "pull-request" }),
    );
  });

  describe("Browser proof choice", () => {
    const browserThread = "c1000000-0000-4000-8000-000000000001" as BrowserThreadId;
    const step = (number: number, overrides: Record<string, unknown> = {}) => ({
      stepId: `c3000000-0000-4000-8000-00000000000${number}`,
      threadId: browserThread,
      operation: "click",
      element: { role: "button", name: "Save" },
      origin: "https://example.com",
      path: "/settings",
      changed: "The page's text changed.",
      recordedAt: `2026-10-12T09:00:0${number}.000Z`,
      ...overrides,
    });
    const shot = {
      captureId: "c2000000-0000-4000-8000-000000000001",
      threadId: browserThread,
      origin: "https://example.com",
      url: "https://example.com/settings",
      hash: "a".repeat(64),
      size: 8,
      mime: "image/png",
      capturedAt: "2026-10-12T09:00:01.500Z",
    };

    function proofClient(
      steps: unknown[] = [step(1), step(2, { operation: "screenshot", captureId: shot.captureId })],
    ) {
      return {
        listSteps: vi.fn(async () => ({ steps })),
        listCaptures: vi.fn(async () => ({ captures: [shot] })),
        readCapture: vi.fn(async () => ({
          captureId: shot.captureId,
          dataUrl: "data:image/png;base64,AAAA",
        })),
      } as unknown as BrowserAutomationClient;
    }

    function renderPane(
      browser: BrowserAutomationClient,
      hostBridge?: OctantHostBridge,
      client = checkoutThreadClient(),
    ) {
      client.executeOperation = vi.fn(async () => ({
        kind: "pull-request-state",
        operationId: ids.operation,
        state: "created",
        number: 7,
        url: "https://github.com/octant/octant/pull/7",
        headRepository: "octant/octant",
        headBranch: "feature/x",
        baseRepository: "octant/octant",
        baseBranch: "development",
      })) as never;
      render(
        <CodePullRequestPane
          browserProof={{ client: browser, threadId: browserThread, hostBridge }}
          client={client}
          createOperationId={() => ids.operation as never}
          executionPolicy="full-access"
          scope={scope}
        />,
      );
      fireEvent.change(screen.getByLabelText("Pull request title"), { target: { value: "T" } });
      fireEvent.change(screen.getByLabelText("Pull request body"), {
        target: { value: "What changed." },
      });
      return client;
    }

    it("is off by default and creates the pull request with the body as written", async () => {
      const browser = proofClient();
      const client = renderPane(browser);
      expect(screen.getByRole("checkbox", { name: "Include Browser proof" })).not.toBeChecked();
      fireEvent.click(screen.getByRole("button", { name: "Create pull request" }));
      await waitFor(() => expect(client.executeOperation).toHaveBeenCalled());
      expect(client.executeOperation).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "create-pull-request", body: "What changed." }),
      );
      // Nothing was read from the Browser without the choice.
      expect(browser.listSteps).not.toHaveBeenCalled();
    });

    it("adds a Browser check section with the numbered steps only when chosen", async () => {
      const client = renderPane(proofClient());
      fireEvent.click(screen.getByRole("checkbox", { name: "Include Browser proof" }));
      expect(await screen.findByText(/Adds a “Browser check” section with 2 steps/)).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Create pull request" }));
      await waitFor(() => expect(client.executeOperation).toHaveBeenCalled());
      const sent = vi.mocked(client.executeOperation).mock.calls.at(-1)?.[0] as { body: string };
      expect(sent.body).toContain("What changed.\n\n## Browser check\n");
      expect(sent.body).toContain('1. click button "Save" on https://example.com/settings');
      expect(sent.body).toContain("   - Screenshot: browser-check-01.png");
      // The section names files; no picture or data URL goes into the body.
      expect(sent.body).not.toContain("data:image");
    });

    it("offers Save screenshots only in the desktop app, and writes through its folder picker", async () => {
      const browser = proofClient();
      const saveBrowserProofScreenshots = vi.fn(async () => ({
        kind: "saved" as const,
        count: 1,
        folderName: "pr-7",
      }));
      renderPane(browser, { saveBrowserProofScreenshots } as unknown as OctantHostBridge);
      fireEvent.click(screen.getByRole("checkbox", { name: "Include Browser proof" }));
      fireEvent.click(await screen.findByRole("button", { name: "Save screenshots…" }));
      expect(await screen.findByText("Saved 1 screenshot to “pr-7”.")).toBeVisible();
      expect(saveBrowserProofScreenshots).toHaveBeenCalledWith([
        { fileNumber: 1, dataUrl: "data:image/png;base64,AAAA" },
      ]);
    });

    it("asks for another save when the captures changed after the files were saved", async () => {
      const browser = proofClient();
      const saveBrowserProofScreenshots = vi.fn(async () => ({
        kind: "saved" as const,
        count: 1,
        folderName: "pr-7",
      }));
      const client = renderPane(browser, {
        saveBrowserProofScreenshots,
      } as unknown as OctantHostBridge);
      fireEvent.click(screen.getByRole("checkbox", { name: "Include Browser proof" }));
      fireEvent.click(await screen.findByRole("button", { name: "Save screenshots…" }));
      await screen.findByText("Saved 1 screenshot to “pr-7”.");

      // A newer capture arrives before Create.
      const newer = {
        ...shot,
        captureId: "c2000000-0000-4000-8000-000000000002",
        capturedAt: "2026-10-12T09:00:09.000Z",
      };
      (browser.listCaptures as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
        captures: [shot, newer],
      });
      fireEvent.click(screen.getByRole("button", { name: "Create pull request" }));
      expect(await screen.findByText(/changed since you saved them/)).toBeVisible();
      expect(client.executeOperation).not.toHaveBeenCalled();
    });

    it("offers no save without the desktop app's folder picker", async () => {
      renderPane(proofClient());
      fireEvent.click(screen.getByRole("checkbox", { name: "Include Browser proof" }));
      await screen.findByText(/Adds a “Browser check” section/);
      expect(screen.queryByRole("button", { name: "Save screenshots…" })).not.toBeInTheDocument();
    });

    it("says so, and creates nothing, when a window cannot read the proof", async () => {
      const browser = {
        listSteps: vi
          .fn()
          .mockRejectedValue(new BrowserAutomationClientFailure("unauthorized", "No.")),
        listCaptures: vi
          .fn()
          .mockRejectedValue(new BrowserAutomationClientFailure("unauthorized", "No.")),
      } as unknown as BrowserAutomationClient;
      const client = renderPane(browser);
      fireEvent.click(screen.getByRole("checkbox", { name: "Include Browser proof" }));
      expect(
        await screen.findByText(
          "Browser proof can be attached only from a window on this computer.",
        ),
      ).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Create pull request" }));
      await waitFor(() => expect(screen.getAllByRole("alert").length).toBeGreaterThan(0));
      expect(client.executeOperation).not.toHaveBeenCalled();
    });

    it("offers no choice on a host that keeps no Browser proof", () => {
      render(
        <CodePullRequestPane
          client={checkoutThreadClient()}
          createOperationId={() => ids.operation as never}
          executionPolicy="full-access"
          scope={scope}
        />,
      );
      expect(
        screen.queryByRole("checkbox", { name: "Include Browser proof" }),
      ).not.toBeInTheDocument();
    });
  });
});
