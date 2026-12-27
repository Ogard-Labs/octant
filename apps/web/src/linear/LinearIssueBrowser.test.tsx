import type {
  LinearIssueDetail,
  LinearIssueFilterOptions,
  LinearIssueGetInput,
  LinearIssueListInput,
  LinearIssueListPage,
  LinearIssueRow,
} from "@octant/contracts/linear-issues";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { LinearIssueBrowser, type LinearIssueBrowserProps } from "./LinearIssueBrowser";

const row: LinearIssueRow = {
  id: "11111111-1111-4111-8111-111111111111",
  identifier: "ENG-12",
  title: "Browse issues in the workspace",
  state: { name: "In Progress", type: "started" },
  assignee: "Ada",
  url: "https://linear.app/ogard-labs/issue/ENG-12",
};

const page: LinearIssueListPage = {
  rows: [row],
  hasNextPage: false,
};

const detail: LinearIssueDetail = {
  ...row,
  description: "Read-only description.",
  descriptionTruncated: false,
  comments: [],
};

const filters: LinearIssueFilterOptions = {
  teams: [{ id: "22222222-2222-4222-8222-222222222222", label: "Engineering (ENG)" }],
  states: [{ id: "33333333-3333-4333-8333-333333333333", label: "In Progress" }],
  assignees: [{ id: "unassigned", label: "Unassigned" }],
  projects: [{ id: "44444444-4444-4444-8444-444444444444", label: "Octant" }],
};

function renderBrowser(
  options: {
    readonly listIssues?: (input?: LinearIssueListInput) => Promise<LinearIssueListPage>;
    readonly getIssue?: (input: LinearIssueGetInput) => Promise<LinearIssueDetail>;
    readonly listIssueFilters?: () => Promise<LinearIssueFilterOptions>;
    readonly onStartThread?: LinearIssueBrowserProps["onStartThread"];
    readonly page?: LinearIssueListPage;
  } = {},
) {
  const listIssues = options.listIssues ?? vi.fn(async () => options.page ?? page);
  const getIssue = options.getIssue ?? vi.fn(async () => detail);
  const listIssueFilters = options.listIssueFilters ?? vi.fn(async () => filters);
  render(
    <LinearIssueBrowser
      getIssue={getIssue}
      listIssueFilters={listIssueFilters}
      listIssues={listIssues}
      {...(options.onStartThread === undefined ? {} : { onStartThread: options.onStartThread })}
    />,
  );
  return { listIssues, getIssue };
}

describe("Linear issue browser", () => {
  it("lists identifier, title, state, and assignee from the connected workspace", async () => {
    renderBrowser();
    expect(await screen.findByRole("heading", { name: "Linear" })).toBeVisible();
    expect(await screen.findByText("ENG-12")).toBeVisible();
    expect(screen.getByText("Browse issues in the workspace")).toBeVisible();
    expect(screen.getByText("In Progress")).toBeVisible();
    expect(screen.getByText("Ada")).toBeVisible();
  });

  it("opens an issue for description, status, and Open in Linear", async () => {
    const user = userEvent.setup();
    const { getIssue } = renderBrowser();
    await user.click(await screen.findByRole("button", { name: /ENG-12/ }));
    expect(getIssue).toHaveBeenCalledWith({ id: row.id });
    const article = await screen.findByRole("article", { name: "ENG-12" });
    expect(within(article).getByText("Read-only description.")).toBeVisible();
    expect(within(article).getByText("In Progress")).toBeVisible();
    // The chip says the state; the identifier beside it keeps the list's ink.
    expect(within(article).getByText("ENG-12")).not.toHaveAttribute("data-forge-state");
    const link = within(article).getByRole("link", { name: "Open in Linear" });
    expect(link).toHaveAttribute("href", row.url);
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("pre-filters issues to the active Project's Linear binding when opened", async () => {
    const listIssues = vi.fn(async () => page);
    render(
      <LinearIssueBrowser
        defaultLinearTarget={{
          teamId: "22222222-2222-4222-8222-222222222222",
          teamKey: "ENG",
          teamName: "Engineering",
          projectId: "44444444-4444-4444-8444-444444444444",
          projectName: "Octant",
        }}
        getIssue={vi.fn(async () => detail)}
        listIssueFilters={vi.fn(async () => filters)}
        listIssues={listIssues}
      />,
    );
    await waitFor(() =>
      expect(listIssues).toHaveBeenCalledWith({
        filter: {
          teamId: "22222222-2222-4222-8222-222222222222",
          projectId: "44444444-4444-4444-8444-444444444444",
        },
      }),
    );
  });

  it("sends search to the Integration read", async () => {
    const user = userEvent.setup();
    const { listIssues } = renderBrowser();
    await screen.findByText("ENG-12");
    await user.type(screen.getByRole("searchbox", { name: "Search Linear issues" }), "browse");
    await waitFor(() =>
      expect(listIssues).toHaveBeenCalledWith(expect.objectContaining({ search: "browse" })),
    );
  });

  it("fails closed when Linear issue browse is unavailable", async () => {
    renderBrowser({
      listIssues: vi.fn(async () => {
        throw new Error("Connect Linear to authorize this host.");
      }),
    });
    expect(await screen.findByRole("heading", { name: "Issues unavailable" })).toBeVisible();
    expect(screen.getByText("Connect Linear to authorize this host.")).toBeVisible();
    expect(screen.queryByText("ENG-12")).not.toBeInTheDocument();
  });

  it("keeps the rows it last read under the notice when a refresh fails, with the reason on screen", async () => {
    const user = userEvent.setup();
    let failing = false;
    renderBrowser({
      listIssues: vi.fn(async () => {
        if (failing) throw new Error("Linear did not answer. Try again in a few minutes.");
        return page;
      }),
    });
    expect(await screen.findByText("ENG-12")).toBeVisible();

    failing = true;
    await user.click(screen.getByRole("button", { name: "Refresh issues" }));
    const notice = await screen.findByRole("alert", { name: "Issues unavailable" });
    expect(
      within(notice).getByText("Linear did not answer. Try again in a few minutes."),
    ).toBeVisible();
    expect(within(notice).getByText("Showing what was loaded a moment ago.")).toBeVisible();
    expect(screen.getByText("ENG-12")).toBeVisible();

    await user.click(within(notice).getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("alert", { name: "Issues unavailable" })).toBeVisible();
    expect(screen.getByText("ENG-12")).toBeVisible();
  });

  it("keeps the issue being read open when the list is refreshed", async () => {
    const user = userEvent.setup();
    const { listIssues, getIssue } = renderBrowser();
    await user.click(await screen.findByRole("button", { name: /ENG-12/ }));
    expect(await screen.findByText("Read-only description.")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Refresh issues" }));
    await waitFor(() => expect(listIssues).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("button", { name: /ENG-12/ })).toBeVisible();
    expect(screen.getByText("Read-only description.")).toBeVisible();
    expect(getIssue).toHaveBeenCalledTimes(1);
  });

  it("offers Retry beside an issue that could not be read", async () => {
    const user = userEvent.setup();
    let failing = true;
    const { getIssue } = renderBrowser({
      getIssue: vi.fn(async () => {
        if (failing) throw new Error("Linear did not answer. Try again in a few minutes.");
        return detail;
      }),
    });
    await user.click(await screen.findByRole("button", { name: /ENG-12/ }));
    expect(await screen.findByText("Issue unavailable")).toBeVisible();
    expect(screen.getByText("Linear did not answer. Try again in a few minutes.")).toBeVisible();

    failing = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Read-only description.")).toBeVisible();
    expect(getIssue).toHaveBeenCalledTimes(2);
    expect(getIssue).toHaveBeenLastCalledWith({ id: row.id });
  });

  it("closes the reader when a refresh no longer lists the issue it holds", async () => {
    const user = userEvent.setup();
    let rows: ReadonlyArray<LinearIssueRow> = [row];
    renderBrowser({ listIssues: vi.fn(async () => ({ rows: [...rows], hasNextPage: false })) });
    await user.click(await screen.findByRole("button", { name: /ENG-12/ }));
    expect(await screen.findByText("Read-only description.")).toBeVisible();

    rows = [];
    await user.click(screen.getByRole("button", { name: "Refresh issues" }));
    expect(await screen.findByText("No issues in this workspace")).toBeVisible();
    expect(screen.queryByRole("article", { name: "ENG-12" })).not.toBeInTheDocument();
  });

  it("says a failure once when the list and the issue being opened both fail", async () => {
    const user = userEvent.setup();
    let failing = false;
    const fail = () => {
      throw new Error("Linear did not answer. Try again in a few minutes.");
    };
    const { listIssues, getIssue } = renderBrowser({
      listIssues: vi.fn(async () => (failing ? fail() : page)),
      getIssue: vi.fn(async () => (failing ? fail() : detail)),
    });
    await user.click(await screen.findByRole("button", { name: /ENG-12/ }));
    expect(await screen.findByText("Read-only description.")).toBeVisible();

    failing = true;
    await user.click(screen.getByRole("button", { name: "Refresh issues" }));
    expect(await screen.findByRole("alert", { name: "Issues unavailable" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: /ENG-12/ }));
    expect(await screen.findByText("Issue unavailable")).toBeVisible();
    expect(screen.queryByRole("alert", { name: "Issues unavailable" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Retry" })).toHaveLength(1);

    failing = false;
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("Read-only description.")).toBeVisible();
    expect(listIssues).toHaveBeenCalledTimes(3);
    expect(getIssue).toHaveBeenCalledTimes(3);
  });

  it("names a state in the list and the reader, and colours neither name", async () => {
    const user = userEvent.setup();
    renderBrowser();
    await user.click(await screen.findByRole("button", { name: /ENG-12/ }));
    const article = await screen.findByRole("article", { name: "ENG-12" });
    const inList = within(screen.getByRole("list", { name: "Linear issues" })).getByText(
      "In Progress",
    );
    expect(inList).toHaveClass("work-list__meta-text");
    expect(within(article).getByText("In Progress")).toHaveAttribute("data-tone", "neutral");
  });

  it("gives a done issue one colour, its glyph's, and counts the list as Issues does", async () => {
    const done = {
      ...row,
      id: "55555555-5555-4555-8555-555555555555",
      identifier: "ENG-14",
      title: "Ship the reader",
      state: { name: "Done", type: "completed" },
    };
    renderBrowser({ page: { rows: [row, done], hasNextPage: true, endCursor: "page-2" } });
    const list = await screen.findByRole("list", { name: "Linear issues" });
    // A purple check beside a green chip gave one state two colours, so the
    // name keeps the line's ink.
    expect(within(list).getByText("Done")).not.toHaveAttribute("data-tone");
    expect(within(list).getByText("In Progress")).not.toHaveAttribute("data-tone");
    expect(within(list).getByRole("img", { name: "Done" })).toHaveAttribute(
      "data-forge-state",
      "completed",
    );
    // The Issues page's own row: the state's name sits on the meta line, so a
    // Linear row is no taller than a GitHub one, and the identifier keeps one ink.
    expect(within(list).getByText("Done").closest(".work-list__meta")).not.toBeNull();
    expect(within(list).getByText("ENG-14")).not.toHaveAttribute("data-forge-state");
    // "2 issues shown" beside Issues' "12 issues": Load more says there are more.
    expect(screen.getByText("2 issues")).toBeVisible();
    expect(screen.getByRole("button", { name: "Load more" })).toBeVisible();
  });

  it("names what each filter narrows while it narrows nothing, and counts the ones that do", async () => {
    const user = userEvent.setup();
    renderBrowser();
    await screen.findByText("ENG-12");
    await user.click(screen.getByRole("button", { name: "Filter" }));
    const menu = await screen.findByRole("menu", { name: "Filter" });
    for (const [group, choice] of [
      ["Team", "All teams"],
      ["State", "Any state"],
      ["Assignee", "Anyone"],
      ["Project", "All projects"],
    ] as const) {
      expect(
        within(within(menu).getByRole("group", { name: group })).getByRole("menuitemradio", {
          name: choice,
        }),
      ).toHaveAttribute("aria-checked", "true");
    }
    const team = within(menu).getByRole("group", { name: "Team" });
    await user.click(within(team).getAllByRole("menuitemradio")[1] as HTMLElement);
    // The page's own button says that something narrows the list.
    expect(
      await screen.findByRole("button", { name: "Filter, 1 active", hidden: true }),
    ).toBeInTheDocument();
    await user.click(within(menu).getByRole("menuitem", { name: "Reset filters" }));
    expect(await screen.findByRole("button", { name: "Filter" })).toBeVisible();
  });

  it("hands the issue being read to a new thread, as Issues does", async () => {
    const user = userEvent.setup();
    const onStartThread = vi.fn();
    renderBrowser({ onStartThread });
    await user.click(await screen.findByRole("button", { name: /ENG-12/ }));
    const article = await screen.findByRole("article", { name: "ENG-12" });
    const start = within(article).getByRole("button", { name: "Start a thread" });
    expect(start).toHaveAttribute("data-variant", "default");
    await user.click(start);
    expect(onStartThread).toHaveBeenCalledWith({
      id: row.id,
      identifier: "ENG-12",
      title: "Browse issues in the workspace",
    });
  });

  it("caps search length and retains the last valid query when decoding fails", async () => {
    const user = userEvent.setup();
    const { listIssues } = renderBrowser();
    const search = await screen.findByRole("searchbox", { name: "Search Linear issues" });
    expect(search).toHaveAttribute("maxLength", "128");
    await user.type(search, "browse");
    await waitFor(() =>
      expect(listIssues).toHaveBeenCalledWith(expect.objectContaining({ search: "browse" })),
    );
    await user.clear(search);
    await user.type(search, "lin_api_abcdefghijklmnop");
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(listIssues).not.toHaveBeenCalledWith(
      expect.objectContaining({ search: "lin_api_abcdefghijklmnop" }),
    );
  });

  it("ignores a slower detail response after a later issue is selected", async () => {
    const user = userEvent.setup();
    const later: LinearIssueRow = {
      ...row,
      id: "22222222-2222-4222-8222-222222222222",
      identifier: "ENG-13",
      title: "Later issue",
      url: "https://linear.app/ogard-labs/issue/ENG-13",
    };
    let releaseFirst: ((value: LinearIssueDetail) => void) | undefined;
    const firstDetail = new Promise<LinearIssueDetail>((resolve) => {
      releaseFirst = resolve;
    });
    const getIssue = vi.fn(async (input: LinearIssueGetInput) => {
      if (input.id === row.id) return firstDetail;
      return {
        ...later,
        description: "Later description.",
        descriptionTruncated: false,
        comments: [],
      };
    });
    renderBrowser({
      getIssue,
      page: { rows: [row, later], hasNextPage: false },
    });
    await user.click(await screen.findByRole("button", { name: /ENG-12/ }));
    await user.click(await screen.findByRole("button", { name: /ENG-13/ }));
    expect(await screen.findByRole("article", { name: "ENG-13" })).toBeVisible();
    expect(screen.getByText("Later description.")).toBeVisible();
    releaseFirst?.({ ...detail });
    await Promise.resolve();
    expect(screen.getByRole("article", { name: "ENG-13" })).toBeVisible();
    expect(screen.queryByText("Read-only description.")).not.toBeInTheDocument();
  });

  it("ignores a slower Load more response after the query changes", async () => {
    const user = userEvent.setup();
    const later: LinearIssueRow = {
      ...row,
      id: "22222222-2222-4222-8222-222222222222",
      identifier: "ENG-13",
      title: "Later page",
      url: "https://linear.app/ogard-labs/issue/ENG-13",
    };
    const searched: LinearIssueRow = {
      ...row,
      id: "33333333-3333-4333-8333-333333333333",
      identifier: "ENG-14",
      title: "Search hit",
      url: "https://linear.app/ogard-labs/issue/ENG-14",
    };
    let releaseMore: ((value: LinearIssueListPage) => void) | undefined;
    const morePage = new Promise<LinearIssueListPage>((resolve) => {
      releaseMore = resolve;
    });
    const listIssues = vi.fn(async (input?: LinearIssueListInput) => {
      if (input?.cursor === "page-2") return morePage;
      if (input?.search === "browse") {
        return { rows: [searched], hasNextPage: false };
      }
      return { rows: [row], hasNextPage: true, endCursor: "page-2" };
    });
    renderBrowser({ listIssues });
    expect(await screen.findByText("ENG-12")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Load more" }));
    await user.type(screen.getByRole("searchbox", { name: "Search Linear issues" }), "browse");
    expect(await screen.findByText("ENG-14")).toBeVisible();
    expect(screen.queryByText("ENG-12")).not.toBeInTheDocument();
    releaseMore?.({ rows: [later], hasNextPage: false });
    await Promise.resolve();
    expect(screen.getByText("ENG-14")).toBeVisible();
    expect(screen.queryByText("ENG-13")).not.toBeInTheDocument();
    expect(screen.queryByText("ENG-12")).not.toBeInTheDocument();
  });

  it("ignores a slower Retry response after the query changes", async () => {
    const user = userEvent.setup();
    const searched: LinearIssueRow = {
      ...row,
      id: "33333333-3333-4333-8333-333333333333",
      identifier: "ENG-14",
      title: "Search hit",
      url: "https://linear.app/ogard-labs/issue/ENG-14",
    };
    let releaseRetry: ((value: LinearIssueListPage) => void) | undefined;
    const retryPage = new Promise<LinearIssueListPage>((resolve) => {
      releaseRetry = resolve;
    });
    let attempts = 0;
    const listIssues = vi.fn(async (input?: LinearIssueListInput) => {
      if (input?.search === "browse") {
        return { rows: [searched], hasNextPage: false };
      }
      attempts += 1;
      if (attempts === 1) throw new Error("Linear is unavailable.");
      return retryPage;
    });
    renderBrowser({ listIssues });
    expect(await screen.findByRole("heading", { name: "Issues unavailable" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    await user.type(screen.getByRole("searchbox", { name: "Search Linear issues" }), "browse");
    expect(await screen.findByText("ENG-14")).toBeVisible();
    releaseRetry?.({ rows: [row], hasNextPage: false });
    await Promise.resolve();
    expect(screen.getByText("ENG-14")).toBeVisible();
    expect(screen.queryByText("ENG-12")).not.toBeInTheDocument();
  });

  it("shows a Workspace picker when multiple Linear accounts are connected and scopes calls to the selected account", async () => {
    const listIssues = vi.fn(async (_input?: LinearIssueListInput, _accountRef?: string) => page);
    const listIssueFilters = vi.fn(async (_accountRef?: string) => filters);
    render(
      <LinearIssueBrowser
        accounts={[
          {
            accountRef: "acct-personal",
            state: "ready",
            account: {
              login: "personal",
              workspace: "Personal",
              source: "oauth",
              scopes: ["read"],
            },
            capabilities: [{ operationId: "list-issues", available: true }],
            isLegacy: true,
          },
          {
            accountRef: "acct-company",
            state: "ready",
            account: { login: "company", workspace: "Company", source: "oauth", scopes: ["read"] },
            capabilities: [{ operationId: "list-issues", available: true }],
          },
        ]}
        getIssue={vi.fn(async () => detail)}
        listIssueFilters={listIssueFilters}
        listIssues={listIssues}
      />,
    );
    expect(await screen.findByLabelText("Workspace")).toBeInTheDocument();
    await waitFor(() => expect(listIssues).toHaveBeenCalledWith({}, "acct-personal"));
    expect(listIssueFilters).toHaveBeenCalledWith("acct-personal");
  });

  it("passes the sole ready non-legacy account explicitly when the legacy account is unavailable", async () => {
    const listIssues = vi.fn(async (_input?: LinearIssueListInput, _accountRef?: string) => page);
    const listIssueFilters = vi.fn(async (_accountRef?: string) => filters);
    render(
      <LinearIssueBrowser
        accounts={[
          {
            accountRef: "acct-company",
            state: "ready",
            account: { login: "company", workspace: "Company", source: "oauth", scopes: ["read"] },
            capabilities: [{ operationId: "list-issues", available: true }],
          },
        ]}
        getIssue={vi.fn(async () => detail)}
        listIssueFilters={listIssueFilters}
        listIssues={listIssues}
      />,
    );
    await waitFor(() => expect(listIssues).toHaveBeenCalledWith({}, "acct-company"));
    expect(listIssueFilters).toHaveBeenCalledWith("acct-company");
  });
});
