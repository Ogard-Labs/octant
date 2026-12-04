import type { GithubClient } from "@octant/client-runtime/github-client";
import type { GithubAssignedWorkItem } from "@octant/contracts";
import { decodeProjectId } from "@octant/contracts/projects";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Activity } from "../ui/icons";
import type { HomeStartModel } from "../shell/HomeStart";
import { HomePage, type HomePageProps } from "./HomePage";
import { HOME_LIST_CACHE_VERSION } from "./homeListCache";

const SCOPE = "home|code|http://127.0.0.1:13773";

function storage(entries: Record<string, string> = {}): Pick<Storage, "getItem" | "setItem"> {
  const values = new Map(Object.entries(entries));
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => void values.set(key, value),
  };
}

function storedAt(savedAt: number): Pick<Storage, "getItem" | "setItem"> {
  return storage({
    "octant.homeList.cache": JSON.stringify({
      version: HOME_LIST_CACHE_VERSION,
      scopes: { [SCOPE]: { savedAt, sections: [] } },
    }),
  });
}

/** A model whose one list card answers at once with nothing to list. */
function model(overrides: Partial<HomeStartModel> = {}): HomeStartModel {
  return {
    cards: [
      {
        id: "needs-you",
        title: "Needs you",
        icon: Activity,
        defaultOn: true,
        available: true,
        useListRows: () => ({ status: "ready", rows: [] }),
      },
    ],
    cardCustomization: { order: [], visibility: [] },
    onCardCustomizationChange: vi.fn(),
    ...overrides,
  };
}

function assignedWork(items: ReadonlyArray<GithubAssignedWorkItem>): GithubClient {
  return {
    readCatalogue: vi.fn(async (request: { readonly kind: string }) =>
      request.kind === "assigned-work"
        ? { kind: "assigned-work", page: { items, freshness: { status: "fresh" } } }
        : { kind: "unavailable" },
    ),
  } as unknown as GithubClient;
}

function item(overrides: Partial<GithubAssignedWorkItem>): GithubAssignedWorkItem {
  return {
    category: "issue",
    owner: "octant",
    name: "octant",
    number: 42,
    title: "Fix the flaky login test",
    author: "ada",
    updatedAt: "2026-12-04T08:00:00.000Z",
    url: "https://github.com/octant/octant/issues/42",
    ...overrides,
  } as GithubAssignedWorkItem;
}

/** The page's own header; the activity panel inside it has a header of its own. */
function pageHeader(): HTMLElement {
  const header = screen.getByRole("heading", { level: 1, name: "Home" }).closest("header");
  if (header === null) throw new Error("Home has no header");
  return header;
}

function renderHome(overrides: Partial<HomePageProps> = {}) {
  const onStartThread = vi.fn();
  const onClose = vi.fn();
  render(
    <HomePage
      cacheScope={SCOPE}
      cacheStorage={storage()}
      mode="code"
      model={model()}
      onClose={onClose}
      onStartThread={onStartThread}
      rows={{}}
      {...overrides}
    />,
  );
  return { onStartThread, onClose };
}

describe("the Home page", () => {
  it("titles the page Home with today's date, and says when its list was last brought up to date", async () => {
    renderHome({
      cacheStorage: storedAt(Date.now() - 3 * 60_000 - 5_000),
      model: model({ cards: [] }),
    });
    const page = screen.getByRole("region", { name: "Home" });
    expect(within(page).getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
    const today = new Intl.DateTimeFormat(undefined, {
      weekday: "long",
      month: "long",
      day: "numeric",
    }).format(new Date());
    expect(within(page).getByText(`${today} · Updated 3 minutes ago`)).toBeVisible();
  });

  it("names no time it cannot know, and says just now once its list has answered", async () => {
    let answer: "loading" | "ready" = "loading";
    const { rerender } = render(
      <HomePage
        cacheScope={SCOPE}
        cacheStorage={storage()}
        mode="work"
        model={model({
          cards: [
            {
              id: "needs-you",
              title: "Needs you",
              icon: Activity,
              defaultOn: true,
              available: true,
              useListRows: () =>
                answer === "loading" ? { status: "loading" } : { status: "ready", rows: [] },
            },
          ],
        })}
        onClose={vi.fn()}
        onStartThread={vi.fn()}
        rows={{}}
      />,
    );
    expect(screen.queryByText(/Updated/)).toBeNull();

    answer = "ready";
    rerender(
      <HomePage
        cacheScope={SCOPE}
        cacheStorage={storage()}
        mode="work"
        model={model()}
        onClose={vi.fn()}
        onStartThread={vi.fn()}
        rows={{}}
      />,
    );
    expect(await screen.findByText(/· Updated just now$/)).toBeVisible();
  });

  it("puts the timeframe, Refresh and Customize at the header's end in Code, and no timeframe in Work", () => {
    const read = vi.fn(async () => {
      throw new Error("not read in this test");
    });
    const { unmount } = render(
      <HomePage
        cacheScope={SCOPE}
        cacheStorage={storage()}
        mode="code"
        model={model({ codeActivity: { read, openThread: vi.fn() } })}
        onClose={vi.fn()}
        onStartThread={vi.fn()}
        rows={{}}
      />,
    );
    const header = pageHeader();
    expect(within(header).getByRole("combobox", { name: "Activity timeframe" })).toBeVisible();
    expect(within(header).getByRole("button", { name: "Refresh Home" })).toBeVisible();
    expect(within(header).getByRole("button", { name: "Customize" })).toBeVisible();
    // The panel keeps its title and its own Customize, and leaves the timeframe to the header.
    const activity = screen.getByRole("region", { name: "Activity" });
    expect(within(activity).queryByRole("combobox", { name: "Activity timeframe" })).toBeNull();
    unmount();

    renderHome({ mode: "work" });
    const workHeader = pageHeader();
    expect(within(workHeader).queryByRole("combobox", { name: "Activity timeframe" })).toBeNull();
    expect(within(workHeader).getByRole("button", { name: "Refresh Home" })).toBeVisible();
    expect(within(workHeader).getByRole("button", { name: "Customize" })).toBeVisible();
  });

  it("leaves for the workspace by its Back", async () => {
    const user = userEvent.setup();
    const { onClose } = renderHome();
    await user.click(screen.getByRole("button", { name: "Back to workspace" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("hands an issue assigned to the person to New thread, issue and all", async () => {
    const user = userEvent.setup();
    const { onStartThread } = renderHome({
      rows: { githubClient: assignedWork([item({})]) },
    });

    await user.click(await screen.findByRole("button", { name: /Fix the flaky login test/ }));

    expect(onStartThread).toHaveBeenCalledWith({
      kind: "issue",
      issue: expect.objectContaining({
        owner: "octant",
        name: "octant",
        number: 42,
        title: "Fix the flaky login test",
      }),
    });
  });

  it("hands a pull request to New thread as a review with nothing attached", async () => {
    const user = userEvent.setup();
    const { onStartThread } = renderHome({
      rows: {
        githubClient: assignedWork([
          item({
            category: "review-request",
            number: 7,
            title: "Keep Home still while it loads",
            url: "https://github.com/octant/octant/pull/7",
          }),
        ]),
      },
    });

    await user.click(await screen.findByRole("button", { name: /Keep Home still while it loads/ }));

    expect(onStartThread).toHaveBeenCalledWith({
      kind: "prompt",
      prompt: "Review pull request octant/octant#7: Keep Home still while it loads",
    });
  });

  it("hands a Linear issue to New thread with the Project its team is bound to", async () => {
    const user = userEvent.setup();
    const projectId = decodeProjectId("00000000-0000-4000-8000-0000000000a1");
    const { onStartThread } = renderHome({
      rows: {
        loadAssignedLinearIssues: async () => ({
          rows: [
            {
              id: "issue-1",
              identifier: "OCT-7",
              title: "Draw the board",
              url: "https://linear.app/octant/issue/OCT-7",
              state: { name: "Todo", type: "unstarted" },
              teamId: "team-1",
              teamKey: "OCT",
            },
          ] as never,
        }),
        codeProjects: [
          {
            id: projectId,
            type: "code",
            name: "Octant",
            lifecycle: "active",
            linearTarget: { teamId: "team-1", teamKey: "OCT", teamName: "Octant" },
          } as never,
        ],
      },
    });

    await user.click(await screen.findByRole("button", { name: /Draw the board/ }));

    await waitFor(() =>
      expect(onStartThread).toHaveBeenCalledWith({
        kind: "prompt",
        prompt: "Work on OCT-7: Draw the board",
        createFrom: { kind: "linear", request: { id: "issue-1" }, label: "OCT-7" },
        projectId,
      }),
    );
  });
});
