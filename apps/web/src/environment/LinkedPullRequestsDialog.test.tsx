import {
  decodeCodeProjectPullRequestView,
  decodeProjectId,
  decodeThreadBoardPullRequestSummaries,
  type ThreadBoardPullRequestIdentity,
} from "@octant/contracts";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { LinkedPullRequestsDialog } from "./LinkedPullRequestsDialog";

const projectId = decodeProjectId("00000000-0000-4000-8000-000000000901");
const identity = (number: number): ThreadBoardPullRequestIdentity => ({
  projectId,
  repositoryOwner: "acme",
  repositoryName: "app",
  number,
});

function row(number: number, title: string, overrides: Readonly<Record<string, unknown>> = {}) {
  return {
    projectId,
    projectName: "App",
    repositoryOwner: "acme",
    repositoryName: "app",
    number,
    title,
    draft: false,
    state: "open",
    mergeability: "mergeable",
    author: "sam",
    baseBranch: "main",
    headBranch: `feature/${String(number)}`,
    updatedAt: "2026-12-31T09:00:00Z",
    checks: "passing",
    review: "none",
    linkedThreads: [],
    ...overrides,
  };
}

const ROWS = [
  row(12, "Keep the last sign-in"),
  row(14, "Faster start", { author: "kim", draft: true }),
  row(17, "Sign-in by code"),
];

function setup(
  options: {
    readonly rows?: ReadonlyArray<ReturnType<typeof row>>;
    readonly listed?: ReadonlyArray<number>;
    readonly read?: () => Promise<unknown>;
    readonly link?: () => Promise<string | undefined>;
    readonly repository?: string | undefined;
  } = {},
) {
  const onLink = vi.fn(options.link ?? (async (): Promise<string | undefined> => undefined));
  const onUnlink = vi.fn(async (): Promise<string | undefined> => undefined);
  const onClose = vi.fn();
  const refresh = vi.fn(
    options.read ??
      (async () => ({ detail: { state: "observed" }, freshness: { status: "fresh" } })),
  );
  const view = decodeCodeProjectPullRequestView({
    version: 1,
    query: { version: 1 },
    projects: [
      {
        kind: "connected",
        projectId,
        projectName: "App",
        repositoryOwner: "acme",
        repositoryName: "app",
      },
    ],
    rows: options.rows ?? ROWS,
    repositoriesTruncated: false,
    pullRequestsTruncated: false,
    freshness: { status: "empty" },
    generatedAt: "2026-12-31T09:00:00.000Z",
  });
  const query = vi.fn(async () => view);
  render(
    <LinkedPullRequestsDialog
      linking={{
        projectId,
        repository: "repository" in options ? options.repository : "acme/app",
        host: "github.com",
        client: {
          queryProjectPullRequests: query,
          refreshProjectPullRequestDetail: refresh as never,
        },
        onLink,
        onUnlink,
      }}
      listed={
        decodeThreadBoardPullRequestSummaries({
          hiddenCount: 0,
          items: (options.listed ?? []).map((number) => ({
            identity: identity(number),
            title: `Listed ${String(number)}`,
            state: "open",
            checks: "unknown",
            review: "unknown",
            mergeability: "unknown",
            freshness: "fresh",
            readyToMerge: false,
          })),
        }).items
      }
      onClose={onClose}
    />,
  );
  const field = screen.getByRole("combobox", { name: "Link a pull request" });
  return { onLink, onUnlink, onClose, refresh, query, field, user: userEvent.setup() };
}

describe("LinkedPullRequestsDialog", () => {
  it("searches the pull requests the host holds, and the keyboard links one", async () => {
    const { user, field, onLink, refresh, query } = setup();
    await waitFor(() => expect(field).toHaveFocus());
    expect(await screen.findAllByRole("option")).toHaveLength(3);
    // Nothing is chosen until the person types or moves, so Enter cannot link by accident.
    expect(screen.getByRole("button", { name: "Link" })).toBeDisabled();
    await user.keyboard("{Enter}");
    expect(onLink).not.toHaveBeenCalled();

    await user.type(field, "sign-in");
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(2);
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{ArrowDown}");
    const second = screen.getByRole("option", { name: /Sign-in by code/ });
    expect(second).toHaveAttribute("aria-selected", "true");
    expect(field).toHaveAttribute("aria-activedescendant", second.id);
    await user.keyboard("{Enter}");
    await waitFor(() => expect(onLink).toHaveBeenCalledWith(identity(17)));
    // Its title and state are in the list already, so nothing is read for it.
    expect(refresh).not.toHaveBeenCalled();
    expect(query).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(field).toHaveValue(""));
    expect(field).toHaveFocus();
  });

  it.each([
    ["https://github.com/acme/app/pull/123/files", identity(123)],
    ["acme/app#123", identity(123)],
    ["#123", identity(123)],
  ])("links %s after one read of it", async (text, expected) => {
    const { user, field, onLink, refresh } = setup();
    await user.type(field, `${text}{Enter}`);
    await waitFor(() => expect(onLink).toHaveBeenCalledWith(expected));
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledWith(expected);
  });

  it("says a wrong address is none, and links nothing", async () => {
    const { user, field, onLink, refresh } = setup();
    await user.type(field, "https://github.com/acme/app/issues/12");
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    await user.click(screen.getByRole("button", { name: "Link" }));
    expect(screen.getByText(/That names no pull request here/)).toBeVisible();
    await user.type(field, "3");
    expect(screen.queryByText(/That names no pull request here/)).toBeNull();
    expect(onLink).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("says a pull request it could not read, and links it by number if the person still wants to", async () => {
    const { user, field, onLink } = setup({
      read: async () => ({
        detail: { state: "unavailable" },
        freshness: { status: "stale", staleReason: "refresh-failed" },
      }),
    });
    await user.type(field, "#123{Enter}");
    expect(await screen.findByText(/Octant could not read pull request #123/)).toBeVisible();
    expect(onLink).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Link #123 anyway" }));
    await waitFor(() => expect(onLink).toHaveBeenCalledWith(identity(123)));
    expect(screen.queryByText(/could not read/)).toBeNull();
  });

  it("says that a signed-out GitHub is why it could not be read, and when it will be listed", async () => {
    const { user, field } = setup({
      read: async () => ({
        detail: { state: "unavailable" },
        freshness: { status: "stale", staleReason: "github-signed-out" },
      }),
    });
    await user.type(field, "#123{Enter}");
    expect(await screen.findByText(/not signed in to GitHub, so it cannot read/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Link #123 anyway" })).toBeEnabled();
  });

  it("keeps the text and says why when the host refuses", async () => {
    const refusal = "This thread's Project reads pull requests from acme/app only.";
    const { user, field, onClose } = setup({
      read: async () => ({ detail: { state: "empty" }, freshness: { status: "empty" } }),
      link: async () => refusal,
    });
    await user.type(field, "other/lib#4{Enter}");
    expect(await screen.findByText(refusal)).toBeVisible();
    expect(field).toHaveValue("other/lib#4");
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("lists what the thread has, unlinks one, and offers none of them again", async () => {
    const { user, field, onLink, onUnlink } = setup({ listed: [12] });
    expect(await screen.findAllByRole("option")).toHaveLength(2);
    await user.type(field, "#12{Enter}");
    expect(await screen.findByText("This thread already lists #12.")).toBeVisible();
    expect(onLink).not.toHaveBeenCalled();
    const [listed] = screen.getAllByRole("listitem");
    expect(within(listed as HTMLElement).getByText("Listed 12")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Unlink #12, Listed 12" }));
    await waitFor(() => expect(onUnlink).toHaveBeenCalledWith(identity(12)));
    await waitFor(() => expect(field).toHaveFocus());
  });
});
