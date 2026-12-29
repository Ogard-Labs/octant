import { githubPullRequestUrl } from "../threadBoard/githubPullRequestUrl";
import {
  decodeThreadId,
  decodeProjectId,
  type ThreadBoardPullRequestIdentity,
} from "@octant/contracts";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { FolderlessRichText } from "../folderless/FolderlessRichText";
import { PullRequestActionsContext, type PullRequestActions } from "./PullRequestActionsMenu";
import { PullRequestChip } from "./PullRequestChip";
import {
  PullRequestCatalogContext,
  PullRequestReferenceChip,
  PullRequestThreadScopeContext,
  type PullRequestCatalog,
} from "./PullRequestReferenceCatalog";

const projectId = decodeProjectId("00000000-0000-4000-8000-000000000901");
const threadId = decodeThreadId("00000000-0000-4000-8000-000000000701");

const identity3101: ThreadBoardPullRequestIdentity = {
  projectId,
  repositoryOwner: "Ogard-Labs",
  repositoryName: "octant",
  number: 3101,
};

const catalog: PullRequestCatalog = {
  connectedRepositories: new Map([["ogard-labs/octant", projectId]]),
  entriesByKey: new Map([
    [
      "ogard-labs/octant#3101",
      {
        identity: identity3101,
        title: "Move the phone app to the new tab bar",
        state: "open",
        checks: "passing",
        review: "approved",
        updatedAt: "2026-12-06T12:00:00.000Z",
      },
    ],
  ]),
  entriesByProjectNumber: new Map([
    [
      `${String(projectId)}:3101`,
      {
        identity: identity3101,
        title: "Move the phone app to the new tab bar",
        state: "open",
        checks: "passing",
        review: "approved",
        updatedAt: "2026-12-06T12:00:00.000Z",
      },
    ],
  ]),
};

function createActions(): PullRequestActions {
  return {
    activeMode: "code",
    openInSidePanel: vi.fn(),
    openAsTab: vi.fn(),
    openInBrowser: vi.fn(),
    openInSystemBrowser: vi.fn(),
    copyLink: vi.fn(),
    addressOf: (identity) => githubPullRequestUrl(identity, "github.com"),
    unlinkFromThread: vi.fn(async () => ({ status: "ok" as const })),
  };
}

describe("pull request references in thread text", () => {
  it("renders a held #number and connected PR URL as chips with preview cards, side-panel click, and shared right-click menu", async () => {
    const user = userEvent.setup();
    const actions = createActions();
    render(
      <PullRequestActionsContext value={actions}>
        <PullRequestCatalogContext value={catalog}>
          <PullRequestThreadScopeContext
            value={{
              threadId,
              projectId,
              linkedKeys: new Set(["ogard-labs/octant#3101"]),
            }}
          >
            <FolderlessRichText body="Review #3101 and https://github.com/Ogard-Labs/octant/pull/3101, leave #9999 and https://github.com/other/repo/pull/5 alone." />
          </PullRequestThreadScopeContext>
        </PullRequestCatalogContext>
      </PullRequestActionsContext>,
    );

    const chips = screen.getAllByRole("button", { name: /Pull request #3101/ });
    expect(chips).toHaveLength(2);
    // Unknown number stays plain text, unconnected repo URL stays an ordinary link.
    expect(screen.getByText(/leave #9999 and/)).toBeVisible();
    expect(
      screen.getByRole("link", { name: "https://github.com/other/repo/pull/5" }),
    ).toBeVisible();

    // Hover opens the preview card from held data only.
    await user.hover(chips[0] as HTMLElement);
    const preview = await screen.findByRole("group", { name: "Pull request #3101" });
    expect(preview).toHaveTextContent("Ogard-Labs/octant #3101");
    expect(preview).toHaveTextContent("Move the phone app to the new tab bar");
    expect(preview).toHaveTextContent("Open");
    expect(preview).toHaveTextContent("Checks");
    expect(preview).toHaveTextContent("Review");
    expect(preview).toHaveTextContent("Approved");
    expect(preview.querySelector('[data-checks="passing"]')).toHaveTextContent("Passing");
    expect(preview.querySelector('[data-review="approved"]')).toHaveTextContent("Approved");

    // Click opens in side panel.
    await user.click(chips[0] as HTMLElement);
    expect(actions.openInSidePanel).toHaveBeenCalledWith(
      identity3101,
      "Move the phone app to the new tab bar",
    );

    // Cmd-click and Ctrl-click open in system browser without opening side panel again.
    fireEvent.click(chips[0] as HTMLElement, { metaKey: true });
    fireEvent.click(chips[0] as HTMLElement, { ctrlKey: true });
    expect(actions.openInSystemBrowser).toHaveBeenCalledTimes(2);
    expect(actions.openInSystemBrowser).toHaveBeenNthCalledWith(1, identity3101);
    expect(actions.openInSystemBrowser).toHaveBeenNthCalledWith(2, identity3101);
    expect(actions.openInSidePanel).toHaveBeenCalledTimes(1);

    // Right-click opens the shared 6-item menu including Unlink since #3101 is linked to this thread.
    fireEvent.contextMenu(chips[0] as HTMLElement);
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      "Open in side panel",
      "Open as a tab",
      "Open in Browser",
      "Open in system browser",
      "Copy link",
      "Unlink from thread",
    ]);
  });

  it("keeps an open request's state separate from its failing checks on chips and previews", async () => {
    const user = userEvent.setup();
    render(
      <>
        <PullRequestChip number={3101} state="open" checks="failing" showState />
        <PullRequestReferenceChip
          fact={{
            identity: identity3101,
            state: "open",
            checks: "failing",
            review: "changes-requested",
          }}
          label="#3101"
        />
      </>,
    );
    const chip = screen.getByTitle("Pull request #3101 · Open");
    expect(chip).toHaveAttribute("data-forge-state", "open");
    expect(chip).toHaveAttribute("data-checks", "failing");
    const reference = screen.getByRole("button", { name: /Pull request #3101/ });
    await user.tab();
    expect(reference).toHaveFocus();
    const preview = await screen.findByRole("group", { name: "Pull request #3101" });
    expect(preview.querySelector(".pr-state-pill")).toHaveAttribute("data-forge-state", "open");
    expect(preview.querySelector(".pr-preview-card__head [data-forge-state]")).toHaveTextContent(
      "#3101",
    );
    expect(preview.querySelector('[data-checks="failing"]')).toHaveTextContent("Failing");
    expect(preview.querySelector('[data-review="changes-requested"]')).toHaveTextContent(
      "Changes requested",
    );
    expect(screen.getAllByRole("term").map((term) => term.textContent)).toEqual([
      "Checks",
      "Review",
    ]);
  });

  it("omits Unlink from thread on a mentioned pull request that is not linked to the thread in view", async () => {
    const actions = createActions();
    render(
      <PullRequestActionsContext value={actions}>
        <PullRequestCatalogContext value={catalog}>
          <PullRequestThreadScopeContext
            value={{
              threadId,
              projectId,
              linkedKeys: new Set(),
            }}
          >
            <FolderlessRichText body="See #3101 for context." />
          </PullRequestThreadScopeContext>
        </PullRequestCatalogContext>
      </PullRequestActionsContext>,
    );

    const chip = screen.getByRole("button", { name: /Pull request #3101/ });
    fireEvent.contextMenu(chip);
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent?.trim())).toEqual([
      "Open in side panel",
      "Open as a tab",
      "Open in Browser",
      "Open in system browser",
      "Copy link",
    ]);
  });
});
