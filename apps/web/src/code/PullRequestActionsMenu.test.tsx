import { githubPullRequestUrl } from "../threadBoard/githubPullRequestUrl";
import {
  decodeCodeProjectPullRequestRow,
  decodeCodeThreadId,
  decodeProjectId,
  type ThreadBoardPullRequestIdentity,
} from "@octant/contracts";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  PullRequestActionsContext,
  PullRequestContextMenu,
  PullRequestMoreMenu,
  type PullRequestActions,
  type PullRequestIdentity,
} from "./PullRequestActionsMenu";
import { buildPullRequestCatalog } from "./PullRequestReferenceCatalog";

const identity: ThreadBoardPullRequestIdentity = {
  projectId: decodeProjectId("00000000-0000-4000-8000-000000000901"),
  repositoryOwner: "Ogard-Labs",
  repositoryName: "octant",
  number: 3101,
};

const threadId = decodeCodeThreadId("00000000-0000-4000-8000-000000000701");

function createActions(overrides: Partial<PullRequestActions> = {}): PullRequestActions {
  return {
    activeMode: "code",
    openInSidePanel: vi.fn(),
    openAsTab: vi.fn(),
    openInBrowser: vi.fn(),
    openInSystemBrowser: vi.fn(),
    copyLink: vi.fn(),
    addressOf: (identity) => githubPullRequestUrl(identity, "github.com"),
    unlinkFromThread: vi.fn(async () => ({ status: "ok" as const })),
    ...overrides,
  };
}

describe("PullRequestActionsMenu", () => {
  it("offers the six ways to open or unlink a pull request, in order, on a right-click", async () => {
    const user = userEvent.setup();
    const actions = createActions();
    render(
      <PullRequestActionsContext value={actions}>
        <PullRequestContextMenu
          linkedToThread
          pullRequest={identity}
          threadId={threadId}
          title="Move the phone app to the new tab bar"
        >
          <button type="button">#3101</button>
        </PullRequestContextMenu>
      </PullRequestActionsContext>,
    );

    const trigger = screen.getByRole("button", { name: "#3101" });
    fireEvent.contextMenu(trigger);

    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      "Open in side panel",
      "Open as a tab",
      "Open in Browser",
      "Open in system browser",
      "Copy link",
      "Unlink from thread",
    ]);

    await user.click(items[0] as HTMLElement);
    expect(actions.openInSidePanel).toHaveBeenCalledWith(
      identity,
      "Move the phone app to the new tab bar",
    );

    fireEvent.contextMenu(trigger);
    await user.click(await screen.findByRole("menuitem", { name: "Open as a tab" }));
    expect(actions.openAsTab).toHaveBeenCalledWith(
      identity,
      "Move the phone app to the new tab bar",
      threadId,
    );

    fireEvent.contextMenu(trigger);
    await user.click(await screen.findByRole("menuitem", { name: "Open in Browser" }));
    expect(actions.openInBrowser).toHaveBeenCalledWith(identity, threadId);

    fireEvent.contextMenu(trigger);
    await user.click(await screen.findByRole("menuitem", { name: "Open in system browser" }));
    expect(actions.openInSystemBrowser).toHaveBeenCalledWith(identity);

    fireEvent.contextMenu(trigger);
    await user.click(await screen.findByRole("menuitem", { name: "Copy link" }));
    expect(actions.copyLink).toHaveBeenCalledWith(identity);

    fireEvent.contextMenu(trigger);
    await user.click(await screen.findByRole("menuitem", { name: "Unlink from thread" }));
    expect(actions.unlinkFromThread).toHaveBeenCalledWith(threadId, identity);
  });

  it("leaves Unlink out where no thread is in view or the pull request is not linked", async () => {
    const user = userEvent.setup();
    const actions = createActions();
    const { rerender } = render(
      <PullRequestActionsContext value={actions}>
        <PullRequestContextMenu pullRequest={identity}>
          <button type="button">PR row</button>
        </PullRequestContextMenu>
      </PullRequestActionsContext>,
    );

    fireEvent.contextMenu(screen.getByRole("button", { name: "PR row" }));
    expect(
      (await screen.findAllByRole("menuitem")).map((item) => item.textContent?.trim()),
    ).toEqual([
      "Open in side panel",
      "Open as a tab",
      "Open in Browser",
      "Open in system browser",
      "Copy link",
    ]);
    await user.keyboard("{Escape}");

    rerender(
      <PullRequestActionsContext value={actions}>
        <PullRequestContextMenu linkedToThread={false} pullRequest={identity} threadId={threadId}>
          <button type="button">PR row</button>
        </PullRequestContextMenu>
      </PullRequestActionsContext>,
    );
    fireEvent.contextMenu(screen.getByRole("button", { name: "PR row" }));
    expect(
      (await screen.findAllByRole("menuitem")).map((item) => item.textContent?.trim()),
    ).toEqual([
      "Open in side panel",
      "Open as a tab",
      "Open in Browser",
      "Open in system browser",
      "Copy link",
    ]);
  });

  it("offers the same items in its More menu for keyboard access and disables Open in Browser in Chat", async () => {
    const user = userEvent.setup();
    const actions = createActions({ activeMode: "chat", openInBrowser: undefined });
    render(
      <PullRequestActionsContext value={actions}>
        <PullRequestMoreMenu
          pullRequest={identity}
          title="Move the phone app to the new tab bar"
          triggerLabel="More for pull request #3101"
        />
      </PullRequestActionsContext>,
    );

    await user.click(screen.getByRole("button", { name: "More for pull request #3101" }));
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      "Open in side panel",
      "Open as a tab",
      expect.stringContaining("Open in Browser"),
      "Open in system browser",
      "Copy link",
    ]);
    expect(items[2]).toHaveAttribute("aria-disabled", "true");
    // Open as a tab stays enabled even in Chat (standalone tab).
    expect(items[1]).not.toHaveAttribute("aria-disabled", "true");
  });
});

describe("a GitLab merge request's menu", () => {
  const gitlab: PullRequestIdentity = {
    projectId: decodeProjectId("00000000-0000-4000-8000-000000000902"),
    forge: "gitlab",
    repositoryOwner: "acme/platform",
    repositoryName: "app",
    number: 12,
  };

  it("a GitLab merge request offers no Open as tab or browser link on Home or the reference catalog", async () => {
    const actions = createActions();
    render(
      <PullRequestActionsContext value={actions}>
        <PullRequestContextMenu linkedToThread pullRequest={gitlab} threadId={threadId}>
          <button type="button">!12</button>
        </PullRequestContextMenu>
        <PullRequestMoreMenu pullRequest={gitlab} triggerLabel="More for merge request !12" />
      </PullRequestActionsContext>,
    );

    fireEvent.contextMenu(screen.getByRole("button", { name: "!12" }));
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent?.trim())).toEqual(["Open in side panel"]);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

    await userEvent.click(screen.getByRole("button", { name: "More for merge request !12" }));
    expect(
      (await screen.findAllByRole("menuitem")).map((item) => item.textContent?.trim()),
    ).toEqual(["Open in side panel"]);

    // Thread text cannot name it yet, so the reference catalog never holds it.
    const row = decodeCodeProjectPullRequestRow({
      projectId: gitlab.projectId,
      projectName: "App",
      forge: "gitlab",
      repositoryOwner: "acme/platform",
      repositoryName: "app",
      number: 12,
      title: "Read merge requests",
      draft: false,
      state: "open",
      mergeability: "mergeable",
      author: "grace",
      baseBranch: "main",
      headBranch: "feature/read",
      updatedAt: "2026-08-22T07:00:00.000Z",
      checks: "passing",
      review: "approved",
      linkedThreads: [],
    });
    const catalog = buildPullRequestCatalog({ projects: [], rows: [row] });
    expect(catalog.entriesByKey.size).toBe(0);
    expect(catalog.entriesByProjectNumber.size).toBe(0);
  });
});
