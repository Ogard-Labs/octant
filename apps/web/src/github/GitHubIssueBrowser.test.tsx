import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type {
  GithubCatalogueReadRequest,
  GithubCatalogueReadResponse,
  GithubIssueDetail,
  GithubIssueRow,
  GithubRepositoryRow,
} from "@octant/contracts";
import type { GithubClient } from "@octant/client-runtime/github-client";
import { GitHubIssueBrowser } from "./GitHubIssueBrowser";

function repositoryRow(
  n: number,
  overrides: Partial<GithubRepositoryRow> = {},
): GithubRepositoryRow {
  return {
    nodeId: `R_node${n}`,
    owner: "octant",
    name: `repo-${n}`,
    visibility: "private",
    defaultBranch: "main",
    viewerPermission: "admin",
    capabilities: [],
    ...overrides,
  } as GithubRepositoryRow;
}

function issueRow(n: number, overrides: Partial<GithubIssueRow> = {}): GithubIssueRow {
  return {
    number: n,
    title: `Issue ${n}`,
    state: "open",
    author: "octocat",
    updatedAt: "2026-08-28T09:00:00.000Z",
    url: `https://github.com/octant/repo-1/issues/${n}`,
    ...overrides,
  };
}

function issueDetail(n: number, overrides: Partial<GithubIssueDetail> = {}): GithubIssueDetail {
  return {
    number: n,
    title: `Issue ${n}`,
    state: "open",
    author: "octocat",
    createdAt: "2026-08-20T08:00:00.000Z",
    updatedAt: "2026-08-28T09:00:00.000Z",
    url: `https://github.com/octant/repo-1/issues/${n}`,
    labels: ["bug"],
    body: `Body of issue ${n}. See https://github.com/octant/repo-1 for context.`,
    bodyTruncated: false,
    comments: [
      {
        author: "reviewer",
        createdAt: "2026-08-21T10:00:00.000Z",
        body: "Please check https://github.com/octant/repo-1/wiki.",
        truncated: false,
      },
    ],
    ...overrides,
  };
}

const recents: GithubCatalogueReadResponse = {
  kind: "recent-repositories",
  rows: [],
};

const repositories: GithubCatalogueReadResponse = {
  kind: "repositories",
  page: {
    rows: [repositoryRow(1)],
    sort: "pushed-desc",
    hasNextPage: false,
    freshness: { status: "fresh" },
  },
};

const issuesPageOne: GithubCatalogueReadResponse = {
  kind: "issues",
  page: {
    rows: [issueRow(1), issueRow(2, { title: "Login timeout" })],
    sort: "updated-desc",
    hasNextPage: true,
    endCursor: "cursor-issues-2",
    freshness: { status: "fresh" },
  },
};

const issuesPageTwo: GithubCatalogueReadResponse = {
  kind: "issues",
  page: {
    rows: [issueRow(3, { title: "Third page row" })],
    sort: "updated-desc",
    hasNextPage: false,
    freshness: { status: "fresh" },
  },
};

function makeClient(
  readCatalogue: (request: GithubCatalogueReadRequest) => Promise<GithubCatalogueReadResponse>,
): GithubClient {
  return {
    authenticationSnapshot: async () => {
      throw new Error("not used");
    },
    executeAuthenticationCommand: async () => {
      throw new Error("not used");
    },
    readCatalogue,
    recordRecentRepository: async () => recents,
  };
}

function memoryStorage(): Pick<Storage, "getItem" | "setItem"> {
  const values = new Map<string, string>();
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  };
}

async function selectFirstRepository() {
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: "Repository: Choose a repository" }));
  const option = await screen.findByRole("option", { name: /octant\/repo-1/ });
  fireEvent.click(option);
}

describe("GitHubIssueBrowser", () => {
  it("opens on the page header with the repository beside the title, and no Back of its own", () => {
    const readCatalogue = vi.fn(async () => ({ kind: "recent-repositories", rows: [] }) as const);
    render(<GitHubIssueBrowser client={makeClient(readCatalogue)} />);

    const title = screen.getByRole("heading", { level: 1, name: "Issues" });
    const scope = screen.getByRole("button", { name: "Repository: Choose a repository" });
    expect(title.closest(".surface-header")).toContainElement(scope);
    expect(title.compareDocumentPosition(scope) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Back/ })).toBeNull();
  });

  it("retries an empty scope on return and updates recent repositories on refresh", async () => {
    let count = 0;
    const client = makeClient(async (request) => {
      if (request.kind === "recent-repositories") {
        if (count === 0) throw new Error("Offline");
        return {
          kind: "recent-repositories",
          rows: [repositoryRow(1), repositoryRow(2)].slice(0, count),
        };
      }
      return request.kind === "issues" && request.name === "repo-1" ? issuesPageOne : issuesPageTwo;
    });
    const { rerender } = render(<GitHubIssueBrowser client={client} />);
    expect(await screen.findByRole("button", { name: "Choose a repository" })).toBeVisible();
    rerender(<GitHubIssueBrowser client={client} open={false} />);
    count = 1;
    rerender(<GitHubIssueBrowser client={client} />);
    expect(await screen.findByText("Login timeout")).toBeVisible();
    count = 2;
    fireEvent.click(screen.getByRole("button", { name: "Refresh issues" }));
    expect(await screen.findByText("Third page row")).toBeVisible();
  });

  it("keeps other repositories readable after an issue detail loses access", async () => {
    const slow = Promise.withResolvers<GithubCatalogueReadResponse>();
    const client = makeClient(async (request) => {
      if (request.kind === "recent-repositories")
        return { kind: "recent-repositories", rows: [repositoryRow(1), repositoryRow(2)] };
      if (request.kind === "issue")
        return { kind: "unavailable", capability: "issues-read", reason: "scope-limited" };
      return request.kind === "issues" && request.name === "repo-1" ? issuesPageOne : slow.promise;
    });
    render(<GitHubIssueBrowser client={client} />);
    fireEvent.click(await screen.findByText("Login timeout"));
    await waitFor(() => expect(screen.queryByText("Login timeout")).toBeNull());
    await act(async () => slow.resolve(issuesPageTwo));
    expect(screen.getByText("Third page row")).toBeVisible();
    expect(screen.queryByText("Login timeout")).toBeNull();
  });

  it("shows the first repository immediately and ignores late progress from an old filter", async () => {
    const slow = Promise.withResolvers<GithubCatalogueReadResponse>();
    const client = makeClient(async (request) => {
      if (request.kind === "recent-repositories") {
        return { kind: "recent-repositories", rows: [repositoryRow(1), repositoryRow(2)] };
      }
      if (request.kind === "issues" && request.state === "closed") {
        return request.name === "repo-1"
          ? issuesPageTwo
          : {
              kind: "issues",
              page: { ...issuesPageTwo.page, rows: [] },
            };
      }
      return request.kind === "issues" && request.name === "repo-1" ? issuesPageOne : slow.promise;
    });
    render(<GitHubIssueBrowser client={client} />);
    expect(await screen.findByText("Login timeout")).toBeVisible();
    expect(screen.getByText(/1 of 2 repositories/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Closed" }));
    expect(await screen.findByText("Third page row")).toBeVisible();
    await act(async () => slow.resolve(issuesPageOne));
    expect(screen.queryByText("Login timeout")).toBeNull();
    expect(screen.getByText("Third page row")).toBeVisible();
  });

  it("keeps the list and reader in place while rechecking old data and drops revoked content", async () => {
    const refresh = Promise.withResolvers<GithubCatalogueReadResponse>();
    let refreshing = false;
    const readCatalogue = vi.fn(
      async (request: GithubCatalogueReadRequest): Promise<GithubCatalogueReadResponse> => {
        if (request.kind === "recent-repositories") {
          return { kind: "recent-repositories", rows: [repositoryRow(1)] };
        }
        if (refreshing) return refresh.promise;
        if (request.kind === "issues") return issuesPageOne;
        return { kind: "issue", issue: issueDetail(1), freshness: { status: "fresh" } };
      },
    );
    const client = makeClient(readCatalogue);
    const view = (open: boolean) => (
      <GitHubIssueBrowser open={open} client={client} projectRepository={repositoryRow(1)} />
    );
    const { rerender } = render(view(true));
    fireEvent.click(await screen.findByRole("button", { name: /Issue 1/ }));
    const article = await screen.findByRole("article");
    const body = article.querySelector(".pr-detail__body");
    const list = screen.getByRole("list", { name: "GitHub issues" }).closest(".pr-page__list");
    if (body === null || list === null) throw new Error("Missing issue scroller");
    fireEvent.scroll(body, { target: { scrollTop: 142 } });
    fireEvent.scroll(list, { target: { scrollTop: 75 } });
    rerender(view(false));
    expect(screen.queryByRole("article")).toBeNull();
    rerender(view(true));
    expect(screen.getByRole("article").querySelector(".pr-detail__body")?.scrollTop).toBe(142);
    expect(
      screen.getByRole("list", { name: "GitHub issues" }).closest(".pr-page__list")?.scrollTop,
    ).toBe(75);
    expect(readCatalogue).toHaveBeenCalledTimes(3);
    rerender(view(false));
    const now = Date.now();
    const clock = vi.spyOn(Date, "now").mockReturnValue(now + 31_000);
    try {
      refreshing = true;
      rerender(view(true));
      expect(screen.getByRole("article")).toHaveTextContent("Body of issue 1");
      expect(screen.getByText("Login timeout")).toBeVisible();
      expect(readCatalogue).toHaveBeenCalledTimes(5);
      await act(async () =>
        refresh.resolve({ kind: "unavailable", capability: "issues-read", reason: "unauthorized" }),
      );
      expect(screen.queryByText("Login timeout")).toBeNull();
      expect(screen.queryByRole("article")).toBeNull();
    } finally {
      clock.mockRestore();
    }
  });

  it("drops the previous reader when the connection or Project changes, even with a read still pending", async () => {
    const late = Promise.withResolvers<GithubCatalogueReadResponse>();
    const client = makeClient(async (request) => {
      if (request.kind === "recent-repositories")
        return { kind: "recent-repositories", rows: [repositoryRow(1), repositoryRow(2)] };
      if (request.kind === "issue") return late.promise;
      return request.kind === "issues" && request.name === "repo-1" ? issuesPageOne : issuesPageTwo;
    });
    const { rerender } = render(
      <GitHubIssueBrowser client={client} projectRepository={repositoryRow(1)} />,
    );
    fireEvent.click(await screen.findByText("Login timeout"));
    rerender(<GitHubIssueBrowser client={client} projectRepository={repositoryRow(2)} />);
    expect(await screen.findByText("Third page row")).toBeVisible();
    await act(async () =>
      late.resolve({ kind: "issue", issue: issueDetail(2), freshness: { status: "fresh" } }),
    );
    expect(screen.queryByRole("article")).toBeNull();
    rerender(
      <GitHubIssueBrowser
        client={makeClient(async () => recents)}
        projectRepository={repositoryRow(2)}
      />,
    );
    expect(screen.queryByText("Third page row")).toBeNull();
    expect(await screen.findByRole("button", { name: "Choose a repository" })).toBeVisible();
  });

  it("refreshes in place and keeps the last readable rows through a temporary outage", async () => {
    let offline = false;
    const client = makeClient(async (request) => {
      if (request.kind === "recent-repositories")
        return { kind: "recent-repositories", rows: [repositoryRow(1)] };
      if (offline) throw new Error("Offline");
      if (request.kind === "issues") return issuesPageOne;
      return { kind: "issue", issue: issueDetail(1), freshness: { status: "fresh" } };
    });
    render(<GitHubIssueBrowser client={client} />);
    fireEvent.click(await screen.findByText("Issue 1"));
    const article = await screen.findByRole("article");
    const refresh = screen.getByRole("button", { name: "Refresh issues" });
    offline = true;
    fireEvent.click(refresh);
    // What is on screen is still from the last read, and Refresh says how old.
    expect(refresh).toHaveAttribute("title", "Refresh issues · Updated just now");
    expect(screen.getByRole("button", { name: "Refresh issues", busy: true })).toBeVisible();
    expect(article).toBeVisible();
    expect(await screen.findByText(/Offline/)).toBeVisible();
    expect(screen.getByText("Login timeout")).toBeVisible();
    // The list says the refresh failed, with the one Retry; the reader does
    // not say it a second time.
    expect(article).not.toHaveTextContent("Issues may be out of date");
    expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(1);
    offline = false;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(screen.queryByText(/Offline/)).toBeNull());
    expect(article).toHaveTextContent("Body of issue 1.");
  });

  it("opens on every recent repository, attributes each row, and sorts across them", async () => {
    const readCatalogue = vi.fn(async (request: GithubCatalogueReadRequest) => {
      if (request.kind === "recent-repositories") {
        return {
          kind: "recent-repositories",
          rows: [repositoryRow(1), repositoryRow(2)],
        } satisfies GithubCatalogueReadResponse;
      }
      if (request.kind === "repositories") return repositories;
      if (request.kind === "issues" && request.name === "repo-2") {
        return {
          kind: "issues",
          page: {
            rows: [
              issueRow(40, { title: "Newest in repo-2", updatedAt: "2026-09-01T09:00:00.000Z" }),
            ],
            sort: "updated-desc",
            hasNextPage: false,
            freshness: { status: "fresh" },
          },
        } satisfies GithubCatalogueReadResponse;
      }
      if (request.kind === "issues") return issuesPageOne;
      if (request.kind === "issue") {
        return {
          kind: "issue",
          issue: issueDetail(request.number, { title: `Detail ${request.number}` }),
          freshness: { status: "fresh" },
        } satisfies GithubCatalogueReadResponse;
      }
      throw new Error(`unexpected ${request.kind}`);
    });
    const user = userEvent.setup();
    render(<GitHubIssueBrowser client={makeClient(readCatalogue)} />);

    const list = await screen.findByRole("list", { name: "GitHub issues" });
    const rows = within(list).getAllByRole("button");
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining("Newest in repo-2"),
      expect.stringContaining("Issue 1"),
      expect.stringContaining("Login timeout"),
    ]);
    expect(rows[0]).toHaveTextContent("repo-2");
    expect(rows[1]).toHaveTextContent("repo-1");
    expect(screen.getByRole("button", { name: "Repository: All repositories" })).toBeVisible();
    expect(screen.getByText(/Showing the newest 20 from octant\/repo-1/)).toBeVisible();

    fireEvent.click(rows[0]!);
    expect(await screen.findByRole("heading", { name: /Detail 40/ })).toBeVisible();
    expect(readCatalogue).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "issue", name: "repo-2", number: 40 }),
    );

    await user.click(screen.getByRole("button", { name: "Repository: All repositories" }));
    expect(await screen.findByRole("option", { name: /octant\/repo-1/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /All repositories/, pressed: true })).toBeVisible();
  });

  it("asks for a repository before listing anything and hands the issue being read to a new thread", async () => {
    const onStartThread = vi.fn();
    const readCatalogue = vi.fn(async (request: GithubCatalogueReadRequest) => {
      if (request.kind === "recent-repositories") return recents;
      if (request.kind === "repositories") return repositories;
      if (request.kind === "issues") return issuesPageOne;
      if (request.kind === "issue") {
        return {
          kind: "issue",
          issue: issueDetail(request.number),
          freshness: { status: "fresh" },
        } as GithubCatalogueReadResponse;
      }
      throw new Error(`unexpected ${request.kind}`);
    });
    render(<GitHubIssueBrowser client={makeClient(readCatalogue)} onStartThread={onStartThread} />);

    expect(await screen.findByRole("button", { name: "Choose a repository" })).toBeVisible();
    expect(screen.queryByRole("list", { name: "GitHub issues" })).not.toBeInTheDocument();
    expect(readCatalogue).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "issues" }));

    await selectFirstRepository();
    fireEvent.click(await screen.findByRole("button", { name: /Login timeout/ }));
    const detail = await screen.findByRole("article", { name: "Issue #2" });
    const start = within(detail).getByRole("button", { name: "Start a thread" });
    expect(start).toHaveAttribute("data-variant", "default");
    fireEvent.click(start);
    expect(onStartThread).toHaveBeenCalledWith({
      owner: "octant",
      name: "repo-1",
      number: 2,
      title: "Issue 2",
      state: "open",
      author: "octocat",
      updatedAt: "2026-08-28T09:00:00.000Z",
      url: "https://github.com/octant/repo-1/issues/2",
    });
  });

  it("lists issues for the selected repository and opens a plain-text detail pane", async () => {
    const readCatalogue = vi.fn(async (request: GithubCatalogueReadRequest) => {
      if (request.kind === "recent-repositories") return recents;
      if (request.kind === "repositories") return repositories;
      if (request.kind === "issues") return issuesPageOne;
      if (request.kind === "issue") {
        return {
          kind: "issue",
          issue: issueDetail(request.number),
          freshness: { status: "fresh" },
        } as GithubCatalogueReadResponse;
      }
      throw new Error(`unexpected ${request.kind}`);
    });
    render(<GitHubIssueBrowser client={makeClient(readCatalogue)} />);

    await selectFirstRepository();
    expect(await screen.findByRole("button", { name: /Issue 1/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Login timeout/ })).toBeInTheDocument();
    expect(readCatalogue).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "issues",
        owner: "octant",
        name: "repo-1",
        state: "open",
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: /Issue 1/ }));
    const detail = await screen.findByRole("article", { name: "Issue #1" });
    expect(detail).toHaveTextContent("Body of issue 1.");
    expect(within(detail).getByRole("link", { name: "Open on GitHub" })).toHaveAttribute(
      "href",
      "https://github.com/octant/repo-1/issues/1",
    );
    expect(detail).not.toHaveTextContent("https://github.com/octant/repo-1/issues/1");
    expect(detail).toHaveTextContent("Please check");
    expect(detail.querySelector("pre.github-issue-browser__body-text")).toBeNull();
  });

  it("keeps an issue's title ahead of its text and its facts, on the issue layout the shared pane stylesheet leaves alone", async () => {
    const readCatalogue = vi.fn(async (request: GithubCatalogueReadRequest) => {
      if (request.kind === "recent-repositories") return recents;
      if (request.kind === "repositories") return repositories;
      if (request.kind === "issues") return issuesPageOne;
      if (request.kind === "issue") {
        return {
          kind: "issue",
          issue: issueDetail(request.number),
          freshness: { status: "fresh" },
        } as GithubCatalogueReadResponse;
      }
      throw new Error(`unexpected ${request.kind}`);
    });
    render(<GitHubIssueBrowser client={makeClient(readCatalogue)} />);
    await selectFirstRepository();
    fireEvent.click(await screen.findByRole("button", { name: /Issue 1/ }));
    const detail = await screen.findByRole("article", { name: "Issue #1" });

    expect(detail).toHaveAttribute("data-layout", "issues");
    const title = detail.querySelector("h1.pr-detail__title");
    const meta = detail.querySelector("p.pr-detail__meta");
    expect(title).not.toBeNull();
    expect(meta).not.toBeNull();
    const content = detail.querySelector(".pr-detail__content") as Node;
    expect(title?.compareDocumentPosition(content)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(detail.querySelector(".pr-detail__fact-icon")).toBeNull();
  });

  it("reads an issue's description as markdown with its checklist as read-only boxes and no bordered box", async () => {
    const body =
      "## Problem and evidence\n\nIt is **broken**.\n\n- [ ] Show open pull requests\n- [x] List repositories";
    const readCatalogue = vi.fn(async (request: GithubCatalogueReadRequest) => {
      if (request.kind === "recent-repositories") return recents;
      if (request.kind === "repositories") return repositories;
      if (request.kind === "issues") return issuesPageOne;
      if (request.kind === "issue") {
        return {
          kind: "issue",
          issue: issueDetail(request.number, { body }),
          freshness: { status: "fresh" },
        } as GithubCatalogueReadResponse;
      }
      throw new Error(`unexpected ${request.kind}`);
    });
    render(<GitHubIssueBrowser client={makeClient(readCatalogue)} />);
    await selectFirstRepository();
    fireEvent.click(await screen.findByRole("button", { name: /Issue 1/ }));
    const detail = await screen.findByRole("article", { name: "Issue #1" });

    expect(within(detail).getByRole("heading", { name: "Problem and evidence" })).toBeVisible();
    expect(within(detail).getByText("broken").tagName).toBe("STRONG");
    expect(detail).not.toHaveTextContent("## Problem");
    expect(detail).not.toHaveTextContent("- [ ]");
    const boxes = within(detail).getAllByRole("checkbox");
    expect(boxes).toHaveLength(2);
    expect(boxes.map((box) => (box as HTMLInputElement).checked)).toEqual([false, true]);
    expect(boxes.every((box) => (box as HTMLInputElement).disabled)).toBe(true);
    expect(detail.querySelector(".github-issue-browser__reader")).toBeNull();
  });

  it("sends the search query through the catalogue read", async () => {
    const user = userEvent.setup();
    const readCatalogue = vi.fn(async (request: GithubCatalogueReadRequest) => {
      if (request.kind === "recent-repositories") return recents;
      if (request.kind === "repositories") return repositories;
      if (request.kind === "issues" && request.search === "login") {
        return {
          kind: "issues",
          page: {
            rows: [issueRow(2, { title: "Login timeout" })],
            sort: "updated-desc",
            hasNextPage: false,
            freshness: { status: "fresh" },
          },
        } as GithubCatalogueReadResponse;
      }
      if (request.kind === "issues") return issuesPageOne;
      throw new Error(`unexpected ${request.kind}`);
    });
    render(<GitHubIssueBrowser client={makeClient(readCatalogue)} />);
    await selectFirstRepository();
    await screen.findByRole("button", { name: /Issue 1/ });

    await user.type(screen.getByRole("searchbox", { name: "Search GitHub issues" }), "login");
    await waitFor(() =>
      expect(readCatalogue).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "issues", search: "login" }),
      ),
    );
    expect(await screen.findByRole("button", { name: /Login timeout/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Issue 1/ })).not.toBeInTheDocument();
  });

  it("shows the newest version of each issue once when pages overlap on load and refresh", async () => {
    const user = userEvent.setup();
    const readCatalogue = vi.fn(async (request: GithubCatalogueReadRequest) => {
      if (request.kind === "recent-repositories") return recents;
      if (request.kind === "repositories") return repositories;
      if (request.kind === "issues" && request.cursor === "cursor-issues-2") {
        return {
          ...issuesPageTwo,
          page: {
            ...issuesPageTwo.page,
            rows: [
              issueRow(2, { title: "Login timeout resolved", updatedAt: "2026-08-28T09:01:00Z" }),
              ...issuesPageTwo.page.rows,
            ],
          },
        };
      }
      if (request.kind === "issues") return issuesPageOne;
      throw new Error(`unexpected ${request.kind}`);
    });
    render(<GitHubIssueBrowser client={makeClient(readCatalogue)} />);
    await selectFirstRepository();
    await screen.findByRole("button", { name: /Issue 1/ });

    await user.click(screen.getByRole("button", { name: "Load more issues" }));
    expect(await screen.findByRole("button", { name: /Third page row/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Issue 1/ })).toBeInTheDocument();
    expect(readCatalogue).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "issues", cursor: "cursor-issues-2" }),
    );
    expect(screen.getByRole("button", { name: /Login timeout resolved/ })).toBeVisible();
    const listed = () =>
      screen
        .getAllByRole("button", { name: /Issue 1|Login timeout|Third page row/ })
        .map((button) => within(button).getByText(/^#\d+$/).textContent);
    expect(listed()).toEqual(["#2", "#1", "#3"]);
    await user.click(screen.getByRole("button", { name: "Refresh issues" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Refresh issues", busy: false })).toBeVisible(),
    );
    expect(listed()).toEqual(["#2", "#1", "#3"]);
  });

  it("keeps loaded rows and explains a failed load-more request until retry succeeds", async () => {
    const user = userEvent.setup();
    let failMore = true;
    const readCatalogue = vi.fn(async (request: GithubCatalogueReadRequest) => {
      if (request.kind === "recent-repositories") return recents;
      if (request.kind === "repositories") return repositories;
      if (request.kind === "issues" && request.cursor === "cursor-issues-2") {
        if (failMore) {
          failMore = false;
          return {
            kind: "unavailable",
            capability: "issues-read",
            reason: "rate-limited",
            remediation: "Wait before loading more issues.",
            retryAfterSeconds: 20,
          } as GithubCatalogueReadResponse;
        }
        return issuesPageTwo;
      }
      if (request.kind === "issues") return issuesPageOne;
      throw new Error(`unexpected ${request.kind}`);
    });
    render(<GitHubIssueBrowser client={makeClient(readCatalogue)} />);
    await selectFirstRepository();
    await screen.findByRole("button", { name: /Issue 1/ });

    await user.click(screen.getByRole("button", { name: "Load more issues" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not load more issues. Wait before loading more issues. Try again in a minute.",
    );
    expect(screen.getByRole("button", { name: /Issue 1/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Third page row/ })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("button", { name: /Third page row/ })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not read the previous issue from a newly selected repository", async () => {
    const user = userEvent.setup();
    const twoRepositories: GithubCatalogueReadResponse = {
      kind: "repositories",
      page: {
        rows: [repositoryRow(1), repositoryRow(2)],
        sort: "pushed-desc",
        hasNextPage: false,
        freshness: { status: "fresh" },
      },
    };
    const repoTwoIssues: GithubCatalogueReadResponse = {
      kind: "issues",
      page: {
        rows: [issueRow(9, { title: "Other repo" })],
        sort: "updated-desc",
        hasNextPage: false,
        freshness: { status: "fresh" },
      },
    };
    const readCatalogue = vi.fn(async (request: GithubCatalogueReadRequest) => {
      if (request.kind === "recent-repositories") return recents;
      if (request.kind === "repositories") return twoRepositories;
      if (request.kind === "issues" && request.name === "repo-2") return repoTwoIssues;
      if (request.kind === "issues") return issuesPageOne;
      if (request.kind === "issue") {
        return {
          kind: "issue",
          issue: issueDetail(request.number),
          freshness: { status: "fresh" },
        } as GithubCatalogueReadResponse;
      }
      throw new Error(`unexpected ${request.kind}`);
    });
    render(<GitHubIssueBrowser client={makeClient(readCatalogue)} />);
    await selectFirstRepository();
    fireEvent.click(await screen.findByRole("button", { name: /Issue 1/ }));
    expect(await screen.findByRole("article", { name: "Issue #1" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Repository: octant/repo-1" }));
    fireEvent.click(await screen.findByRole("option", { name: /octant\/repo-2/ }));

    expect(await screen.findByRole("button", { name: /Other repo/ })).toBeInTheDocument();
    expect(screen.queryByRole("article", { name: "Issue #1" })).not.toBeInTheDocument();
    expect(screen.getByText("Select an issue to read it")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Repository: octant/repo-2" }));
    await user.click(await screen.findByRole("button", { name: /^All repositories/ }));
    expect(await screen.findByText("Login timeout")).toBeVisible();
    expect(await screen.findByText("Other repo")).toBeVisible();
    expect(
      readCatalogue.mock.calls.some(
        ([request]) =>
          request.kind === "issue" && request.name === "repo-2" && request.number === 1,
      ),
    ).toBe(false);
  });

  it("keeps the stale label on a served stale issue page", async () => {
    const user = userEvent.setup();
    const readCatalogue = vi.fn(async (request: GithubCatalogueReadRequest) => {
      if (request.kind === "recent-repositories") return recents;
      if (request.kind === "repositories") return repositories;
      if (request.kind === "issues") {
        return {
          kind: "issues",
          page: {
            rows: [issueRow(1)],
            sort: "updated-desc",
            hasNextPage: false,
            freshness: { status: "stale", staleReason: "rate-limited" },
          },
        } as GithubCatalogueReadResponse;
      }
      throw new Error(`unexpected ${request.kind}`);
    });
    render(<GitHubIssueBrowser client={makeClient(readCatalogue)} />);
    await selectFirstRepository();

    expect(await screen.findByRole("button", { name: /Issue 1/ })).toBeInTheDocument();
    expect(screen.getByText("Issues may be out of date")).toBeInTheDocument();
    expect(screen.getByText(/rate limit/)).toBeInTheDocument();
    const issuesCalls = () =>
      readCatalogue.mock.calls.filter(([request]) => request.kind === "issues").length;
    expect(issuesCalls()).toBe(1);
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(issuesCalls()).toBe(2));
  });

  it("does not restore a previous issue after the list resets", async () => {
    const user = userEvent.setup();
    let releaseDetail: ((value: GithubCatalogueReadResponse) => void) | undefined;
    const pendingDetail = new Promise<GithubCatalogueReadResponse>((resolve) => {
      releaseDetail = resolve;
    });
    const readCatalogue = vi.fn(async (request: GithubCatalogueReadRequest) => {
      if (request.kind === "recent-repositories") return recents;
      if (request.kind === "repositories") return repositories;
      if (request.kind === "issues" && request.search === "login") {
        return {
          kind: "issues",
          page: {
            rows: [issueRow(2, { title: "Login timeout" })],
            sort: "updated-desc",
            hasNextPage: false,
            freshness: { status: "fresh" },
          },
        } as GithubCatalogueReadResponse;
      }
      if (request.kind === "issues") return issuesPageOne;
      if (request.kind === "issue") return pendingDetail;
      throw new Error(`unexpected ${request.kind}`);
    });
    render(<GitHubIssueBrowser client={makeClient(readCatalogue)} />);
    await selectFirstRepository();
    fireEvent.click(await screen.findByRole("button", { name: /Issue 1/ }));
    expect(await screen.findByText("Loading issue…")).toBeInTheDocument();

    await user.type(screen.getByRole("searchbox", { name: "Search GitHub issues" }), "login");
    await waitFor(() =>
      expect(readCatalogue).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "issues", search: "login" }),
      ),
    );
    expect(await screen.findByRole("button", { name: /Login timeout/ })).toBeInTheDocument();

    releaseDetail?.({
      kind: "issue",
      issue: issueDetail(1),
      freshness: { status: "fresh" },
    });
    await waitFor(() =>
      expect(screen.queryByRole("article", { name: "Issue #1" })).not.toBeInTheDocument(),
    );
    expect(screen.getByText("Select an issue to read it")).toBeInTheDocument();
  });

  it("renders unavailable reason, remediation, and retry delay", async () => {
    const readCatalogue = vi.fn(async (request: GithubCatalogueReadRequest) => {
      if (request.kind === "recent-repositories") return recents;
      if (request.kind === "repositories") return repositories;
      if (request.kind === "issues") {
        return {
          kind: "unavailable",
          capability: "issues-read",
          reason: "rate-limited",
          remediation: "Wait before reading issues again.",
          retryAfterSeconds: 45,
        } as GithubCatalogueReadResponse;
      }
      throw new Error(`unexpected ${request.kind}`);
    });
    render(<GitHubIssueBrowser client={makeClient(readCatalogue)} />);
    await selectFirstRepository();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Wait before reading issues again. Try again in a minute.",
    );
  });

  it("says once, in minutes, that GitHub is rate limiting every repository and lists nothing under it", async () => {
    const readCatalogue = vi.fn(async (request: GithubCatalogueReadRequest) => {
      if (request.kind === "recent-repositories") {
        return {
          kind: "recent-repositories",
          rows: [repositoryRow(1), repositoryRow(2), repositoryRow(3)],
        } satisfies GithubCatalogueReadResponse;
      }
      if (request.kind === "issues") {
        return {
          kind: "unavailable",
          capability: "issues-read",
          reason: "rate-limited",
          retryAfterSeconds: 900,
        } satisfies GithubCatalogueReadResponse;
      }
      throw new Error(`unexpected ${request.kind}`);
    });
    render(<GitHubIssueBrowser client={makeClient(readCatalogue)} />);

    const notice = await screen.findByRole("alert");
    expect(notice).toHaveTextContent("GitHub reported a rate limit. Try again in 15 minutes.");
    expect(notice).not.toHaveTextContent("octant/repo-1");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.queryByText("No issues match.")).not.toBeInTheDocument();
  });

  it("says the rows under a failed refresh are old and offers no reader prompt beside an empty list", async () => {
    let limited = false;
    let empty = false;
    const readCatalogue = vi.fn(async (request: GithubCatalogueReadRequest) => {
      if (request.kind === "recent-repositories") {
        return {
          kind: "recent-repositories",
          rows: [repositoryRow(1)],
        } satisfies GithubCatalogueReadResponse;
      }
      if (request.kind === "issues" && limited) {
        return {
          kind: "unavailable",
          capability: "issues-read",
          reason: "rate-limited",
          retryAfterSeconds: 900,
        } satisfies GithubCatalogueReadResponse;
      }
      if (request.kind === "issues" && empty) {
        return {
          kind: "issues",
          page: {
            rows: [],
            sort: "updated-desc",
            hasNextPage: false,
            freshness: { status: "fresh" },
          },
        } satisfies GithubCatalogueReadResponse;
      }
      if (request.kind === "issues") return issuesPageOne;
      throw new Error(`unexpected ${request.kind}`);
    });
    render(<GitHubIssueBrowser client={makeClient(readCatalogue)} />);
    expect(await screen.findByText("Select an issue to read it")).toBeInTheDocument();

    limited = true;
    fireEvent.click(screen.getByRole("button", { name: "Refresh issues" }));
    const notice = await screen.findByRole("alert");
    // The reason stays on screen: without it a rate limit read as a Retry to
    // press at once.
    expect(
      within(notice).getByText(/GitHub reported a rate limit\. Try again in 15 minutes\.$/),
    ).toBeVisible();
    expect(notice).toHaveTextContent("Showing what was loaded a moment ago.");
    expect(within(notice).getByRole("button", { name: "Retry" })).toBeVisible();

    limited = false;
    empty = true;
    fireEvent.click(within(notice).getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No open issues")).toBeInTheDocument();
    expect(screen.queryByText("Select an issue to read it")).not.toBeInTheDocument();
  });

  it("goes back to the list column and its empty state when the list empties under a chosen issue", async () => {
    let empty = false;
    const client = makeClient(async (request) => {
      if (request.kind === "recent-repositories")
        return { kind: "recent-repositories", rows: [repositoryRow(1)] };
      if (request.kind === "issue")
        return { kind: "unavailable", capability: "issues-read", reason: "unavailable" };
      if (request.kind === "issues" && empty)
        return {
          kind: "issues",
          page: {
            rows: [],
            sort: "updated-desc",
            hasNextPage: false,
            freshness: { status: "fresh" },
          },
        };
      if (request.kind === "issues") return issuesPageOne;
      throw new Error(`unexpected ${request.kind}`);
    });
    render(<GitHubIssueBrowser client={client} />);
    fireEvent.click(await screen.findByText("Login timeout"));
    const page = screen.getByRole("region", { name: "GitHub issues" });
    expect(page).toHaveAttribute("data-detail", "open");

    empty = true;
    const refresh = screen.getByRole("button", { name: "Refresh issues" });
    await waitFor(() => expect(refresh).toHaveAttribute("aria-busy", "false"));
    fireEvent.click(refresh);
    expect(await screen.findByText("No open issues")).toBeInTheDocument();
    // A narrow page shows one column: the cleared reader no longer hides the list.
    expect(page).toHaveAttribute("data-detail", "none");
    expect(screen.queryByRole("button", { name: "Back to issues" })).toBeNull();
  });

  it("marks the current issue with fill and text emphasis in increased contrast", () => {
    const stylesheet = readFileSync(
      resolve(import.meta.dirname, "../styles/work-list.css"),
      "utf8",
    );
    expect(stylesheet).toMatch(
      /\[data-octant-increased-contrast="true"\] \.work-list__row[^{]*\{[^}]*?background:\s*var\(--octant-control-hover\);[\s\S]*?text-decoration:\s*underline/,
    );
    expect(stylesheet).not.toMatch(/box-shadow:\s*inset 0 0 0 2px/);
  });

  it("gives the repository beside the title its own width, not the filter's", () => {
    // The list filter's trigger is a fixed 148px, which cut an ordinary name here.
    const stylesheet = readFileSync(resolve(import.meta.dirname, "../styles/github.css"), "utf8");
    expect(stylesheet).toMatch(
      /\.surface-header \.work-list__repository-trigger\s*\{[^}]*?flex:\s*0 1 auto;/,
    );
  });

  describe("closed issues", () => {
    const closedRows = [
      issueRow(1, { title: "Shipped", state: "closed", stateReason: "completed" }),
      issueRow(2, { title: "Declined", state: "closed", stateReason: "not-planned" }),
      issueRow(3, { title: "Seen before", state: "closed", stateReason: "duplicate" }),
      issueRow(4, { title: "No reason given", state: "closed" }),
    ];

    function closedClient(rows: ReadonlyArray<GithubIssueRow> = closedRows) {
      const readCatalogue = vi.fn(
        async (request: GithubCatalogueReadRequest): Promise<GithubCatalogueReadResponse> => {
          if (request.kind === "recent-repositories") return recents;
          if (request.kind === "repositories") return repositories;
          if (request.kind === "issues") {
            return {
              kind: "issues",
              page: {
                rows: [...rows],
                sort: "updated-desc",
                hasNextPage: request.cursor === undefined,
                ...(request.cursor === undefined ? { endCursor: "next" } : {}),
                freshness: { status: "fresh" },
              },
            };
          }
          if (request.kind === "issue") {
            const row = rows.find((candidate) => candidate.number === request.number);
            return {
              kind: "issue",
              issue: issueDetail(request.number, {
                state: row?.state ?? "open",
                ...(row?.stateReason === undefined ? {} : { stateReason: row.stateReason }),
              }),
              freshness: { status: "fresh" },
            };
          }
          throw new Error(`unexpected ${request.kind}`);
        },
      );
      return { readCatalogue, client: makeClient(readCatalogue) };
    }

    function lastIssuesRead(readCatalogue: ReturnType<typeof closedClient>["readCatalogue"]) {
      return readCatalogue.mock.calls
        .map(([request]) => request)
        .filter((request) => request.kind === "issues")
        .at(-1);
    }

    it("says in words why each closed issue was closed, and plain Closed when GitHub does not", async () => {
      const { client } = closedClient();
      render(<GitHubIssueBrowser client={client} />);
      await selectFirstRepository();

      for (const [title, words, state] of [
        ["Shipped", "Closed as completed", "completed"],
        ["Declined", "Closed as not planned", "not-planned"],
        ["Seen before", "Closed as duplicate", "closed"],
        ["No reason given", "Closed", "closed"],
      ] as const) {
        const row = await screen.findByRole("button", { name: new RegExp(title) });
        expect(within(row).getByRole("img", { name: words })).toHaveAttribute(
          "data-forge-state",
          state,
        );
        expect(within(row).getByText(/^#\d+$/)).toHaveAttribute("data-forge-state", state);
        fireEvent.click(row);
        const number = closedRows.find((issue) => issue.title === title)?.number;
        const article = await screen.findByRole("article", { name: `Issue #${number}` });
        expect(within(article).getByText(words, { exact: true })).toBeVisible();
        // The reader's chip says the state; its number keeps the meta ink.
        const where = within(article).getByText(new RegExp(`· #${String(number)}$`));
        expect(where).not.toHaveAttribute("data-forge-state");
        expect(where.querySelector("[data-forge-state]")).toBeNull();
      }

      const glyph = (title: string) =>
        within(screen.getByRole("button", { name: new RegExp(title) })).getByRole("img").innerHTML;
      expect(glyph("Declined")).not.toBe(glyph("Shipped"));
      expect(glyph("Seen before")).toBe(glyph("Declined"));
      expect(glyph("No reason given")).toBe(glyph("Shipped"));
    });

    it("offers closed reasons only under Closed, reads the chosen one, and forgets it on leaving", async () => {
      const user = userEvent.setup();
      const { client, readCatalogue } = closedClient();
      render(<GitHubIssueBrowser client={client} />);
      await selectFirstRepository();
      await screen.findByRole("button", { name: /Shipped/ });
      expect(screen.queryByRole("group", { name: "Closed reason" })).toBeNull();

      const states = screen.getByRole("group", { name: "Issue state" });
      await user.click(within(states).getByRole("button", { name: "Closed" }));
      const reasons = screen.getByRole("group", { name: "Closed reason" });
      expect(
        within(reasons)
          .getAllByRole("button")
          .map((chip) => chip.textContent),
      ).toEqual(["All closed", "Completed", "Not planned"]);
      expect(within(reasons).getByRole("button", { name: "All closed" })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
      await waitFor(() => expect(lastIssuesRead(readCatalogue)).toMatchObject({ state: "closed" }));
      expect(lastIssuesRead(readCatalogue)).not.toHaveProperty("closedReason");

      await user.click(within(reasons).getByRole("button", { name: "Not planned" }));
      await waitFor(() =>
        expect(lastIssuesRead(readCatalogue)).toMatchObject({
          state: "closed",
          closedReason: "not-planned",
        }),
      );
      await user.click(await screen.findByRole("button", { name: "Load more issues" }));
      await waitFor(() =>
        expect(lastIssuesRead(readCatalogue)).toMatchObject({
          cursor: "next",
          closedReason: "not-planned",
        }),
      );

      await user.click(within(states).getByRole("button", { name: "All" }));
      expect(screen.queryByRole("group", { name: "Closed reason" })).toBeNull();
      await waitFor(() => expect(lastIssuesRead(readCatalogue)).toMatchObject({ state: "all" }));
      expect(lastIssuesRead(readCatalogue)).not.toHaveProperty("closedReason");

      await user.click(within(states).getByRole("button", { name: "Closed" }));
      expect(
        within(screen.getByRole("group", { name: "Closed reason" })).getByRole("button", {
          name: "All closed",
        }),
      ).toHaveAttribute("aria-pressed", "true");
    });

    it("narrows every repository to the chosen reason when listing all of them", async () => {
      const user = userEvent.setup();
      const readCatalogue = vi.fn(
        async (request: GithubCatalogueReadRequest): Promise<GithubCatalogueReadResponse> => {
          if (request.kind === "recent-repositories") {
            return { kind: "recent-repositories", rows: [repositoryRow(1), repositoryRow(2)] };
          }
          if (request.kind === "issues") {
            return {
              kind: "issues",
              page: {
                rows: [],
                sort: "updated-desc",
                hasNextPage: false,
                freshness: { status: "fresh" },
              },
            };
          }
          throw new Error(`unexpected ${request.kind}`);
        },
      );
      render(<GitHubIssueBrowser client={makeClient(readCatalogue)} storage={memoryStorage()} />);
      await screen.findByText("No open issues");

      await user.click(screen.getByRole("button", { name: "Closed" }));
      await user.click(screen.getByRole("button", { name: "Completed" }));

      await waitFor(() => {
        for (const name of ["repo-1", "repo-2"]) {
          expect(readCatalogue).toHaveBeenCalledWith(
            expect.objectContaining({ name, state: "closed", closedReason: "completed" }),
          );
        }
      });
      expect(await screen.findByText("No issues match.")).toBeVisible();
    });
  });

  describe("the shared list", () => {
    function acrossClient() {
      return makeClient(async (request: GithubCatalogueReadRequest) => {
        if (request.kind === "recent-repositories") {
          return {
            kind: "recent-repositories",
            rows: [repositoryRow(1), repositoryRow(2)],
          } satisfies GithubCatalogueReadResponse;
        }
        if (request.kind === "issues" && request.name === "repo-2") {
          return {
            kind: "issues",
            page: {
              rows: [
                issueRow(40, { title: "Newest in repo-2", updatedAt: "2026-09-01T09:00:00.000Z" }),
              ],
              sort: "updated-desc",
              hasNextPage: false,
              freshness: { status: "fresh" },
            },
          } satisfies GithubCatalogueReadResponse;
        }
        if (request.kind === "issues") {
          return {
            kind: "issues",
            page: {
              rows: [
                issueRow(1, { updatedAt: "2026-08-20T09:00:00.000Z" }),
                issueRow(2, { title: "Closed one", state: "closed" }),
              ],
              sort: "updated-desc",
              hasNextPage: false,
              freshness: { status: "fresh" },
            },
          } satisfies GithubCatalogueReadResponse;
        }
        throw new Error(`unexpected ${request.kind}`);
      });
    }

    function titles(): ReadonlyArray<string> {
      return Array.from(document.querySelectorAll(".work-list__title")).map(
        (element) => element.textContent ?? "",
      );
    }

    it("draws an issue as a title and one meta line with the number at the trailing edge", async () => {
      render(<GitHubIssueBrowser client={acrossClient()} storage={memoryStorage()} />);

      const row = await screen.findByRole("button", { name: /Newest in repo-2/ });
      expect(within(row).getByText("Newest in repo-2")).toHaveClass("work-list__title");
      expect(within(row).getByRole("img", { name: "Open" })).toBeInTheDocument();
      expect(within(row).getByText("octant/repo-2")).toBeVisible();
      expect(within(row).getByText("octocat")).toBeVisible();
      expect(within(row).getByText("#40")).toHaveClass("work-list__number");
      expect(
        within(screen.getByRole("button", { name: /Closed one/ })).getByRole("img", {
          name: "Closed",
        }),
      ).toBeInTheDocument();
      expect(await screen.findByText("3 issues")).toBeVisible();
    });

    it("sorts from an icon menu and offers Repository only across repositories", async () => {
      const user = userEvent.setup();
      render(<GitHubIssueBrowser client={acrossClient()} storage={memoryStorage()} />);
      await screen.findByText("Newest in repo-2");

      await user.click(screen.getByRole("button", { name: "Sort issues" }));
      expect((await screen.findAllByRole("menuitemradio")).map((item) => item.textContent)).toEqual(
        ["Recently updated", "Least recently updated", "Highest number", "Repository"],
      );
      await user.click(
        await screen.findByRole("menuitemradio", { name: "Least recently updated" }),
      );
      expect(titles()[0]).toBe("Issue 1");
    });

    it("groups by repository under a slim header and remembers the choice", async () => {
      const user = userEvent.setup();
      const storage = memoryStorage();
      const first = render(<GitHubIssueBrowser client={acrossClient()} storage={storage} />);
      await screen.findByText("Newest in repo-2");

      await user.click(screen.getByRole("button", { name: "Sort issues" }));
      await user.click(
        await screen.findByRole("menuitemcheckbox", { name: "Group by repository" }),
      );
      const group = await screen.findByRole("region", { name: "octant/repo-2" });
      expect(within(group).getByRole("heading", { name: "octant/repo-2" })).toBeVisible();
      expect(within(group).getByText("1")).toBeVisible();
      expect(within(group).queryByText("Issue 1")).toBeNull();
      first.unmount();

      render(<GitHubIssueBrowser client={acrossClient()} storage={storage} />);
      expect(await screen.findByRole("region", { name: "octant/repo-1" })).toBeVisible();
    });

    it("names the owner only on an ungrouped list across repositories", async () => {
      const user = userEvent.setup();
      render(<GitHubIssueBrowser client={acrossClient()} storage={memoryStorage()} />);
      const row = await screen.findByRole("button", { name: /Newest in repo-2/ });
      expect(within(row).getByText("octant/repo-2")).toBeVisible();

      await user.click(screen.getByRole("button", { name: "Sort issues" }));
      await user.click(
        await screen.findByRole("menuitemcheckbox", { name: "Group by repository" }),
      );
      const group = await screen.findByRole("region", { name: "octant/repo-2" });
      expect(
        within(group).getByText("repo-2", { selector: ".work-list__meta-text" }),
      ).toBeVisible();
      // Each grouped list is named by its group, not "GitHub issues" twice.
      expect(within(group).getByRole("list", { name: "octant/repo-2" })).toBeVisible();
      expect(screen.queryByRole("list", { name: "GitHub issues" })).toBeNull();
    });

    it("renders no row again when the page renders with the same rows", async () => {
      const client = acrossClient();
      const storage = memoryStorage();
      const { rerender } = render(<GitHubIssueBrowser client={client} storage={storage} />);
      await screen.findByText("Newest in repo-2");

      const formatted = vi.spyOn(Date.prototype, "toLocaleString");
      try {
        rerender(<GitHubIssueBrowser client={client} storage={storage} />);
        expect(formatted).not.toHaveBeenCalled();
      } finally {
        formatted.mockRestore();
      }
    });

    it("lays the list column and the reading pane out as the pull request page does", async () => {
      const { container } = render(
        <GitHubIssueBrowser client={acrossClient()} storage={memoryStorage()} />,
      );
      await screen.findByText("Newest in repo-2");
      expect(container.querySelector(".pr-page > .pr-page__frame > .pr-page__list")).not.toBeNull();
      expect(container.querySelector(".pr-page__frame > .pr-page__detail")).not.toBeNull();
      const chips = screen.getByRole("group", { name: "Issue state" });
      expect(
        within(chips)
          .getAllByRole("button")
          .map((chip) => chip.textContent),
      ).toEqual(["Open", "Closed", "All"]);
      expect(
        container.querySelector(".pr-page__frame > .surface__head .surface-header"),
      ).toContainElement(screen.getByRole("heading", { level: 1, name: "Issues" }));
    });
  });
});
