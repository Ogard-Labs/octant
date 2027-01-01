import type { ActiveWorkAnswer, ActiveWorkClient } from "@octant/client-runtime/active-work-client";
import { decodeActiveWorkRow, type ActiveWorkRow } from "@octant/contracts/active-work";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { WORK_GROUP_PRESENTATION } from "@octant/theme/work-presentation";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ListedThreadActivityContext } from "../projects/threadRowShortAge";
import { CoordinatorProgressPrivacyContext } from "../projects/useWorkingRowLine";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { threadBoardStatusReasonLabel } from "../threadBoard/threadBoardGrouping";
import { ActiveWorkView, type ActiveWorkViewProps } from "./ActiveWorkView";
import type { ActiveWorkHost } from "./useActiveWork";

const id = (tail: string) => `00000000-0000-4000-8000-0000000000${tail}`;

function row(overrides: Partial<Record<keyof ActiveWorkRow, unknown>>): ActiveWorkRow {
  return decodeActiveWorkRow({
    kind: "thread",
    mode: "code",
    threadId: id("21"),
    title: "Fix the parser",
    board: { status: "ready", reason: "idle-unmet-delivery" },
    pullRequests: [],
    issues: [],
    updatedAt: "2026-11-25T10:00:00.000Z",
    ...overrides,
  });
}

function client(answer: ActiveWorkAnswer | (() => Promise<ActiveWorkAnswer>)) {
  return {
    read: vi.fn(typeof answer === "function" ? answer : async () => answer),
  } satisfies ActiveWorkClient;
}

const answered = (rows: ReadonlyArray<ActiveWorkRow>, truncated = false): ActiveWorkAnswer => ({
  status: "answered",
  work: { rows, truncated },
});

function host(overrides: Partial<ActiveWorkHost> & { readonly hostId: string }): ActiveWorkHost {
  return { name: overrides.hostId, reach: "ready", revision: 0, ...overrides };
}

function view(hosts: ReadonlyArray<ActiveWorkHost>, props: Partial<ActiveWorkViewProps> = {}) {
  return <ActiveWorkView canOpen={() => true} hosts={hosts} onOpen={() => undefined} {...props} />;
}

describe("the active-work overview", () => {
  it("leads a row with its Project, names only another computer, and says its repository, branch and links", async () => {
    render(
      view([
        host({
          hostId: String(LOCAL_HOST_ID),
          name: "studio",
          client: client(
            answered([
              row({
                projectName: "Parser",
                projectId: id("10"),
                repository: "acme/parser",
                branch: "feature/parser",
                ownWorktree: true,
                pullRequests: [
                  { owner: "acme", repository: "parser", number: 7 },
                  { owner: "acme", repository: "site", number: 2 },
                ],
                issues: [
                  { forge: "linear", identifier: "PAR-9" },
                  { forge: "github", owner: "acme", repository: "parser", number: 4 },
                ],
                board: { status: "waiting", reason: "decision-pending" },
              }),
              row({ kind: "coordinator", threadId: id("22"), title: "Plan the release" }),
            ]),
          ),
        }),
        host({
          hostId: "mini",
          client: client(
            answered([
              row({
                kind: "subagent",
                runId: id("61"),
                title: "Read the notes",
                parentTitle: "Draft the notes",
                board: { status: "in-progress", reason: "executing" },
              }),
              row({
                kind: "routine-run",
                mode: "work",
                threadId: id("24"),
                title: "Morning digest",
                board: { status: "in-progress", reason: "executing" },
              }),
            ]),
          ),
        }),
      ]),
    );
    const needsYou = await screen.findByRole("region", { name: "Needs you (1)" });
    expect(
      within(needsYou).getByText(threadBoardStatusReasonLabel("decision-pending")),
    ).toBeVisible();
    expect(
      within(needsYou).getByText(
        "acme/parser · feature/parser (own worktree) · PR #7 · PR acme/site#2 · PAR-9 · Issue #4",
      ),
    ).toBeVisible();
    expect(needsYou.querySelector(".page-row__meta .project-mark[data-scene]")).not.toBeNull();
    const running = screen.getByRole("region", { name: "Working (2)" });
    expect(within(running).getByText("Agent · For Draft the notes · mini")).toBeVisible();
    expect(within(running).getByText("Automation run · mini")).toBeVisible();
    const paused = screen.getByRole("region", { name: "Paused (1)" });
    expect(within(paused).getByText("Coordinator")).toBeVisible();
  });

  it("draws the rest on Show all and moves the focus to the first of them", async () => {
    const rows = Array.from({ length: 27 }, (_, at) =>
      row({ threadId: id(String(at + 30)), title: `Thread ${String(at + 1)}` }),
    );
    render(view([host({ hostId: String(LOCAL_HOST_ID), client: client(answered(rows)) })]));
    const more = await screen.findByRole("button", { name: "Show all 27" });
    more.focus();
    await userEvent.keyboard("{Enter}");
    const listed = screen.getAllByRole("listitem");
    expect(listed).toHaveLength(27);
    expect(document.activeElement?.closest("li")).toBe(listed[25]);
  });

  it("parts finished threads from asks in the Board's order, whichever computer they are on", async () => {
    const studio = client(
      answered([
        row({ title: "Draft notes" }),
        row({
          threadId: id("31"),
          title: "Came to an end",
          board: { status: "waiting", reason: "delivery-waiting" },
        }),
        row({
          threadId: id("32"),
          title: "Asks a question",
          board: { status: "waiting", reason: "awaiting-input" },
        }),
      ]),
    );
    const mini = client(
      answered([
        row({
          threadId: id("33"),
          title: "Ended elsewhere",
          board: { status: "waiting", reason: "delivery-waiting" },
        }),
      ]),
    );
    render(
      view([
        host({ hostId: String(LOCAL_HOST_ID), name: "studio", client: studio }),
        host({ hostId: "mini", client: mini }),
      ]),
    );

    const finished = await screen.findByRole("region", { name: "Finished (2)" });
    expect(
      screen
        .getAllByRole("region", { name: /\(\d+\)$/ })
        .map((region) => region.getAttribute("aria-label")),
    ).toEqual(["Needs you (1)", "Finished (2)", "Paused (1)"]);
    // Each row leads with its state's mark, as the Inbox's do, and no heading repeats it.
    expect(document.querySelector(".page-section__head > .status-mark")).toBeNull();
    expect(
      screen
        .getAllByRole("region", { name: /\(\d+\)$/ })
        .map((region) =>
          region.querySelector(".page-row__open > .status-mark")?.getAttribute("data-tone"),
        ),
    ).toEqual(
      (["needs-you", "finished", "paused"] as const).map(
        (group) => WORK_GROUP_PRESENTATION[group].tone,
      ),
    );
    expect(within(finished).getByRole("button", { name: /Came to an end/ })).toBeVisible();
    expect(within(finished).getByRole("button", { name: /Ended elsewhere/ })).toBeVisible();
  });

  it("settles a finished thread of this computer only, and never a run or a paired computer's", async () => {
    const user = userEvent.setup();
    const ended = { status: "waiting", reason: "delivery-waiting" };
    const parser = row({ title: "Fix the parser", board: ended });
    const brief = row({ mode: "work", threadId: id("22"), title: "Quarterly brief", board: ended });
    const digest = row({
      kind: "routine-run",
      threadId: id("25"),
      title: "Morning digest",
      board: ended,
    });
    const notes = row({
      kind: "subagent",
      runId: id("61"),
      threadId: id("23"),
      title: "Read the notes",
      parentTitle: "Draft the notes",
      board: ended,
    });
    let rows = [parser, brief, digest, notes, row({ threadId: id("24"), title: "Draft notes" })];
    const studio = client(async () => answered(rows));
    const settleListed = vi.fn(({ threadId }: { readonly threadId: string }) => async () => {
      rows = rows.filter((listed) => listed.threadId !== threadId);
      return true;
    });
    render(
      <section className="surface">
        <h1>Agents</h1>
        {view(
          [
            host({ hostId: String(LOCAL_HOST_ID), name: "studio", client: studio }),
            host({
              hostId: "mini",
              client: client(answered([row({ title: "Ended elsewhere", board: ended })])),
            }),
          ],
          { settleListed },
        )}
      </section>,
    );

    await screen.findByRole("region", { name: "Finished (5)" });
    expect(
      screen
        .getAllByRole("button", { name: /^Settle/ })
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Settle: Fix the parser", "Settle: Quarterly brief"]);
    await user.click(screen.getByRole("button", { name: "Settle: Quarterly brief" }));
    expect(settleListed).toHaveBeenLastCalledWith({ mode: "work", threadId: id("22") });
    // The page spaces its reads of one computer a second apart.
    const left = await screen.findByRole("region", { name: "Finished (4)" }, { timeout: 3_000 });
    expect(within(left).queryByText("Quarterly brief")).toBeNull();
    await waitFor(() => expect(left).toContainElement(document.activeElement as HTMLElement));
  });

  it("names a computer that is not connected with when it last was, and shows none of its rows", async () => {
    const away = client(answered([row({ title: "Old row" })]));
    const { rerender } = render(view([host({ hostId: "mini", client: away })]));
    expect(await screen.findByText("Old row")).toBeVisible();
    rerender(
      view([
        host({
          hostId: "mini",
          client: away,
          reach: "unreachable",
          lastReadyAt: new Date(Date.now() - 5 * 60_000).toISOString(),
        }),
      ]),
    );
    expect(screen.queryByText("Old row")).toBeNull();
    expect(screen.getByText("mini is unreachable. Last connected 5m ago.")).toBeVisible();
    expect(screen.getByText("No active work on the computers that answered")).toBeVisible();
  });

  it("drops a connected computer's rows when it stops answering, and keeps the others'", async () => {
    const flaky = client(answered([row({ title: "Flaky row" })]));
    const steady = client(answered([row({ title: "Steady row" })]));
    const hosts = (revision: number) => [
      host({ hostId: "flaky", client: flaky, revision }),
      host({ hostId: "steady", client: steady }),
    ];
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const { rerender } = render(view(hosts(0)));
      expect(await screen.findByText("Flaky row")).toBeVisible();
      flaky.read.mockResolvedValue({ status: "unreachable" });
      rerender(view(hosts(1)));
      await act(() => vi.advanceTimersByTimeAsync(1_100));
      expect(screen.queryByText("Flaky row")).toBeNull();
      expect(screen.getByText("flaky is unreachable. Never connected.")).toBeVisible();
      expect(screen.getByText("Steady row")).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows no rows from before a computer dropped out while it is read again", async () => {
    const mini = client(answered([row({ title: "Before" })]));
    const { rerender } = render(view([host({ hostId: "mini", client: mini })]));
    expect(await screen.findByText("Before")).toBeVisible();
    rerender(view([host({ hostId: "mini", client: mini, reach: "unreachable" })]));
    mini.read.mockImplementation(() => new Promise(() => undefined));
    rerender(view([host({ hostId: "mini", client: mini, revision: 1 })]));
    expect(screen.queryByText("Before")).toBeNull();
    expect(screen.getByText("Reading active work…")).toBeVisible();
  });

  it("tells an older Octant and a refusal apart from having no work", async () => {
    render(
      view([
        host({ hostId: "older", client: client({ status: "unsupported" }) }),
        host({ hostId: "held", client: client({ status: "refused" }) }),
        host({ hostId: "busy", client: client(answered([], true)) }),
      ]),
    );
    expect(
      await screen.findByText("older runs an older Octant that does not list its work."),
    ).toBeVisible();
    expect(screen.getByText("held does not let this device list its work.")).toBeVisible();
    expect(screen.getByText("busy has more work than it lists here.")).toBeVisible();
  });

  it("does not let one slow computer hold back another", async () => {
    render(
      view([
        host({ hostId: "slow", client: client(() => new Promise(() => undefined)) }),
        host({ hostId: "fast", client: client(answered([row({ title: "Fast row" })])) }),
      ]),
    );
    expect(await screen.findByText("Fast row")).toBeVisible();
  });

  it("reads again only when its computer's change signal moves, and a burst is one read", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const studio = client(answered([row({})]));
      const mini = client(answered([]));
      const hosts = (revision: number) => [
        host({ hostId: "studio", client: studio, revision }),
        host({ hostId: "mini", client: mini }),
      ];
      const { rerender } = render(view(hosts(0)));
      expect(await screen.findByText("Fix the parser")).toBeVisible();
      await act(() => vi.advanceTimersByTimeAsync(120_000));
      expect(studio.read).toHaveBeenCalledTimes(1);
      rerender(view(hosts(1)));
      for (const revision of [2, 3, 4, 5]) rerender(view(hosts(revision)));
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(studio.read).toHaveBeenCalledTimes(3);
      expect(mini.read).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the last answer at once when the page is opened again", async () => {
    const studio = client(answered([row({})]));
    const { unmount } = render(view([host({ hostId: "studio", client: studio })]));
    expect(await screen.findByText("Fix the parser")).toBeVisible();
    unmount();
    studio.read.mockImplementation(() => new Promise(() => undefined));
    render(view([host({ hostId: "studio", client: studio })]));
    expect(screen.getByText("Fix the parser")).toBeVisible();
  });

  it("opens a row on its own computer, and says where to open one this window cannot", async () => {
    const onOpen = vi.fn();
    const code = row({ title: "Openable" });
    const work = row({ title: "Elsewhere", mode: "work", threadId: id("25") });
    const mini = host({ hostId: "mini", client: client(answered([code, work])) });
    render(view([mini], { onOpen, canOpen: (_host, candidate) => candidate.mode === "code" }));
    await userEvent.click(await screen.findByRole("button", { name: /Openable/ }));
    expect(onOpen).toHaveBeenCalledWith(mini, code);
    expect(screen.queryByRole("button", { name: /Elsewhere/ })).toBeNull();
    expect(screen.getByText("Open it on mini")).toBeVisible();
  });

  it("ages a thread the window lists by its own last move, as its sidebar row does, and orders by it", async () => {
    vi.useFakeTimers({ now: Date.parse("2026-11-25T10:00:00.000Z"), toFake: ["Date"] });
    try {
      render(
        <ListedThreadActivityContext value={new Map([[id("21"), "2026-11-22T09:00:00.000Z"]])}>
          {view([
            host({
              hostId: "studio",
              client: client(
                answered([
                  // The host's time moved when it last looked at the checkout.
                  row({ title: "Parser thread", updatedAt: "2026-11-25T09:59:50.000Z" }),
                  row({
                    title: "Notes thread",
                    threadId: id("23"),
                    updatedAt: "2026-11-25T08:00:00.000Z",
                  }),
                ]),
              ),
            }),
          ])}
        </ListedThreadActivityContext>,
      );
      const listed = await screen.findByRole("button", { name: /Parser thread/ });
      const unlisted = screen.getByRole("button", { name: /Notes thread/ });
      expect(listed.querySelector("time")).toHaveTextContent(/^3d$/);
      expect(unlisted.querySelector("time")).toHaveTextContent(/^2h$/);
      expect(
        unlisted.compareDocumentPosition(listed) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("names agents whose task the reader may not see by their thread, in one row that counts them", async () => {
    const agent = (tail: string, overrides: Partial<Record<keyof ActiveWorkRow, unknown>> = {}) =>
      row({
        kind: "subagent",
        runId: id(tail),
        title: undefined,
        parentTitle: "Draft",
        board: { status: "in-progress", reason: "executing" },
        ...overrides,
      });
    render(
      view([
        host({
          hostId: "studio",
          client: client(
            answered([
              agent("61"),
              agent("62"),
              agent("63", { title: "Check the sums" }),
              agent("64", { threadId: id("22"), parentTitle: "Minutes" }),
            ]),
          ),
        }),
      ]),
    );
    const working = await screen.findByRole("region", { name: "Working (3)" });
    expect(within(working).getByText("2 agents for Draft")).toBeVisible();
    expect(within(working).getByText("An agent for Minutes")).toBeVisible();
    // The words a window may read stay the row's name, over what it works for.
    expect(within(working).getByText("Check the sums")).toBeVisible();
    expect(within(working).getByText("Agent · For Draft · studio")).toBeVisible();
  });

  it("files a finished thread whose reply asked something under Needs you, as the Inbox does", async () => {
    const asked = row({ board: { status: "waiting", reason: "delivery-waiting" } });
    const hosts = [host({ hostId: String(LOCAL_HOST_ID), client: client(answered([asked])) })];
    render(
      <ActiveWorkView
        canOpen={() => true}
        hosts={hosts}
        inbox={{
          waiting: [{ source: asked.mode, threadId: asked.threadId, asks: "Ship it today?" }],
        }}
        onOpen={vi.fn()}
      />,
    );
    const needsYou = await screen.findByRole("region", { name: "Needs you (1)" });
    expect(within(needsYou).getByText("Ship it today?")).toBeVisible();
    expect(screen.queryByRole("region", { name: /Finished/ })).not.toBeInTheDocument();
  });

  it("says when there is no active work and offers to start a thread", async () => {
    const onStartThread = vi.fn();
    render(view([host({ hostId: "studio", client: client(answered([])) })], { onStartThread }));
    const title = await screen.findByText("No active work");
    // Every page's empty line stands in one box, so it lands at one height.
    expect(title.closest(".surface-page-empty")).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Start a thread" }));
    expect(onStartThread).toHaveBeenCalled();
  });

  it("shows a host-derived progress line on coordinator rows", async () => {
    render(
      view([
        host({
          hostId: String(LOCAL_HOST_ID),
          client: client(
            answered([
              row({
                kind: "coordinator",
                threadId: id("77"),
                title: "Release coordinator",
                coordinatorProgress: {
                  text: "Installer review is waiting on checks",
                  updatedAt: "2026-11-18T11:55:00.000Z",
                  kind: "waiting",
                },
              }),
            ]),
          ),
        }),
      ]),
    );
    expect(await screen.findByText(/Installer review is waiting on checks/)).toBeVisible();
  });

  it("falls back to viewer-safe genericText on coordinator progress lines when display masking is enabled", async () => {
    render(
      <SettingsDisplayMaskContext.Provider value={{ enabled: true }}>
        {view([
          host({
            hostId: String(LOCAL_HOST_ID),
            client: client(
              answered([
                row({
                  kind: "coordinator",
                  threadId: id("78"),
                  title: "Release coordinator",
                  coordinatorProgress: {
                    text: "Payroll worker: shell cat secret.env",
                    genericText: "1 worker running",
                    updatedAt: "2026-11-18T11:55:00.000Z",
                    kind: "working",
                  },
                }),
              ]),
            ),
          }),
        ])}
      </SettingsDisplayMaskContext.Provider>,
    );
    expect(await screen.findByText(/1 worker running/)).toBeVisible();
    expect(screen.queryByText(/Payroll worker/)).toBeNull();
    expect(screen.queryByText(/secret\.env/)).toBeNull();
  });

  it("defaults fail-closed to genericText and respects per-Project sidebar privacy overrides", async () => {
    const projectHidden = id("a1");
    const projectVisible = id("a2");
    const hostWithBoth = host({
      hostId: String(LOCAL_HOST_ID),
      client: client(
        answered([
          row({
            kind: "coordinator",
            threadId: id("79"),
            projectId: projectHidden,
            title: "Hidden-workers coordinator",
            coordinatorProgress: {
              text: "Secret payroll worker: shell cat secret.env",
              genericText: "1 worker running",
              updatedAt: "2026-11-18T11:55:00.000Z",
              kind: "working",
            },
          }),
          row({
            kind: "coordinator",
            threadId: id("80"),
            projectId: projectVisible,
            title: "Visible-workers coordinator",
            coordinatorProgress: {
              text: "Public docs worker is running",
              genericText: "1 worker running",
              updatedAt: "2026-11-18T11:54:00.000Z",
              kind: "working",
            },
          }),
        ]),
      ),
    });

    // Without an explicit privacy context, ActiveWork fails closed to genericText (no worker title leak).
    const { unmount } = render(view([hostWithBoth]));
    expect(await screen.findAllByText(/1 worker running/)).toHaveLength(2);
    expect(screen.queryByText(/Secret payroll worker/)).toBeNull();
    expect(screen.queryByText(/Public docs worker/)).toBeNull();
    unmount();

    // Global sidebar: true + per-Project override { sidebar: false, board: true } hides only the overridden Project.
    render(
      <CoordinatorProgressPrivacyContext.Provider
        value={{
          allowWorkerTitles: true,
          allowWorkerTitlesForProject: (projectId) => projectId !== String(projectHidden),
        }}
      >
        {view([hostWithBoth])}
      </CoordinatorProgressPrivacyContext.Provider>,
    );
    expect(await screen.findByText(/Public docs worker is running/)).toBeVisible();
    expect(screen.getByText(/1 worker running/)).toBeVisible();
    expect(screen.queryByText(/Secret payroll worker/)).toBeNull();
    expect(screen.queryByText(/secret\.env/)).toBeNull();
  });
});
