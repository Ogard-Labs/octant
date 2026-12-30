import {
  decodeActivityView,
  type ActivityQuery,
  type ActivityView,
  type HomeActivityCustomization,
} from "@octant/contracts/code-home-activity";
import type { HomeCardCustomization } from "@octant/contracts/shell";
import { DEFAULT_HOME_ACTIVITY, resolveActivityRange } from "@octant/domain/activity-range-policy";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useMemo, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { HomeSectionsView } from "./sections/HomeSectionsView";
import {
  ACTIVITY_SNAPSHOT as SNAPSHOT,
  activityView as view,
  homeSources,
} from "./sections/HomeSectionsView.test-fixtures";
import type { ActivityReadSource } from "./sections/reads/sources";
import type { ActivityThreadTarget } from "./CodeHomeActivity";
import { HomePage } from "./HomePage";

type ActivityRead = ActivityReadSource["read"];

const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const BASE = homeSources();
const STRIP_ONLY: HomeCardCustomization = {
  order: [],
  visibility: [],
  sections: [{ id: "activity", column: "side" }],
};

function reads(viewFor: (query: ActivityQuery) => ActivityView): {
  readonly read: ActivityRead;
  readonly calls: () => ReadonlyArray<ActivityQuery>;
} {
  const calls: ActivityQuery[] = [];
  return {
    read: (query) => {
      calls.push(query);
      return Promise.resolve(viewFor(query));
    },
    calls: () => calls,
  };
}

/**
 * Home with only the strip of numbers, its timeframe in its heading, keeping
 * the person's choices as the settings write keeps them.
 */
function Harness(props: {
  readonly initial?: HomeActivityCustomization;
  readonly read: ActivityRead;
  readonly onOpenThread?: (target: ActivityThreadTarget) => void;
  readonly onOpenExternal?: (url: string) => void;
  readonly onChange?: (next: HomeCardCustomization) => void;
}) {
  const [customization, setCustomization] = useState<HomeCardCustomization>(() =>
    props.initial === undefined ? STRIP_ONLY : { ...STRIP_ONLY, activity: props.initial },
  );
  const { read, onOpenThread, onOpenExternal } = props;
  const choice = customization.activity ?? DEFAULT_HOME_ACTIVITY;
  const sources = useMemo(
    () => ({
      ...BASE,
      activity: {
        read,
        choice,
        onOpenThread: onOpenThread ?? (() => undefined),
        ...(onOpenExternal === undefined ? {} : { onOpenExternal }),
        weekStartsOn: 1,
      },
    }),
    [choice, onOpenExternal, onOpenThread, read],
  );
  return (
    <HomePage
      counts={{ needYou: 0, working: 0, finished: 0 }}
      customization={customization}
      onCustomizationChange={(next) => {
        setCustomization(next);
        props.onChange?.(next);
      }}
      onNewThread={() => undefined}
      sources={sources}
    />
  );
}

/** The strip alone, its choices arriving as props, as a settings write delivers them. */
function stripFor(choice: HomeActivityCustomization, read: ActivityRead) {
  return (
    <HomeSectionsView
      counts={{ needYou: 0, working: 0, finished: 0 }}
      generation={0}
      onRefresh={() => undefined}
      sections={[{ id: "activity", column: "side" }]}
      sources={{
        ...BASE,
        activity: { read, choice, onOpenThread: () => undefined, weekStartsOn: 1 },
      }}
    />
  );
}

/** The strip's line for one count, once it says something. */
function count(words: RegExp): Promise<HTMLElement> {
  return waitFor(() => {
    const line = lines().find((candidate) => words.test(candidate.textContent ?? ""));
    if (line === undefined) throw new Error(`The strip says nothing of ${String(words)}.`);
    return line;
  });
}

function lines(): ReadonlyArray<HTMLElement> {
  return [...document.querySelectorAll<HTMLElement>(".home-figure")];
}

const MERGED = /pull requests? merged/;
const RUNS = /successful runs?/;

function windowStart(kind: "this-week" | "today"): string {
  const resolved = resolveActivityRange({
    range: { kind },
    nowMs: Date.now(),
    timeZone,
    weekStartsOn: 1,
  });
  if (resolved.status !== "ready" || resolved.current.startMs === null) {
    throw new Error("fixture range refused");
  }
  return new Date(resolved.current.startMs).toISOString();
}

describe("the week's numbers on Home", () => {
  it("reads every count on Home's timeframe, and keeps a pinned timeframe stored but unused", async () => {
    const user = userEvent.setup();
    const source = reads(() => view());
    const onChange = vi.fn();
    render(
      <Harness
        initial={{
          sharedRange: { kind: "this-week" },
          source: "github",
          pins: [{ card: "prs-merged", range: { kind: "last-month" } }],
        }}
        onChange={onChange}
        read={source.read}
      />,
    );
    await count(MERGED);
    await waitFor(() => expect(source.calls()).toHaveLength(4));
    expect(
      source.calls().map((query) => (query.kind === "read" ? query.current.from : "")),
    ).toEqual(Array.from({ length: 4 }, () => windowStart("this-week")));
    expect(screen.queryByText("Last month")).toBeNull();

    await user.click(screen.getByRole("combobox", { name: "Activity timeframe" }));
    await user.click(await screen.findByRole("option", { name: "Today" }));

    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({
        activity: {
          sharedRange: { kind: "today" },
          source: "github",
          pins: [{ card: "prs-merged", range: { kind: "last-month" } }],
        },
      }),
    );
    await waitFor(() => expect(source.calls()).toHaveLength(8));
    expect(
      source
        .calls()
        .slice(4)
        .map((query) => (query.kind === "read" ? query.current.from : "")),
    ).toEqual(Array.from({ length: 4 }, () => windowStart("today")));
    expect(screen.getByRole("heading", { level: 2, name: "Today" })).toBeVisible();
  });

  it("always reads runs from Octant while deliveries follow the chosen source", async () => {
    const source = reads(() => view());
    render(
      <Harness
        initial={{ sharedRange: { kind: "today" }, source: "github", pins: [] }}
        read={source.read}
      />,
    );
    await waitFor(() => expect(source.calls()).toHaveLength(4));
    const byCard = new Map(
      source.calls().flatMap((query) => (query.kind === "read" ? [[query.card, query]] : [])),
    );
    const runs = byCard.get("runs");
    const merged = byCard.get("prs-merged");
    expect(runs?.kind === "read" ? runs.source : "").toBe("octant");
    expect(merged?.kind === "read" ? merged.source : "").toBe("github");
  });

  it("says whose count it is when GitHub is not connected", async () => {
    const source = reads((query) =>
      query.kind === "read" && query.card === "runs"
        ? view({ source: "octant" })
        : view({ fallback: "no-github-connection", source: "octant" }),
    );
    render(<Harness read={source.read} />);
    const merged = await count(MERGED);
    const explanation = "GitHub is not connected. Octant shows what it recorded.";
    expect(merged).toHaveAttribute("title", `Recorded by Octant · ${explanation}`);
    expect(within(merged).getByText(explanation)).toHaveClass("sr-only");
    expect(within(await count(RUNS)).queryByText(explanation)).toBeNull();
  });

  it("leaves out a count of none and one nobody can know, rather than draw 0 or a dash", async () => {
    const source = reads((query) => {
      const empty = { source: "octant", count: 0, records: [], nextOffset: undefined };
      if (query.kind !== "read") return view();
      switch (query.card) {
        case "prs-merged":
          return view();
        case "issues-closed":
          return view({ ...empty, fallback: "insecure-github-storage" });
        case "releases-published":
          return view({ status: "unavailable", reason: "not-recorded", records: [] });
        default:
          return view(empty);
      }
    });
    render(<Harness read={source.read} />);
    await count(MERGED);
    expect(lines()).toHaveLength(1);
    expect(screen.queryByText("Not recorded yet.")).toBeNull();
    expect(screen.queryByText(/could not read/)).toBeNull();
  });

  it("says once that the counts could not be read when every read failed, and Try again reads them", async () => {
    const user = userEvent.setup();
    const source = reads(() =>
      view({ status: "unavailable", reason: "rate-limited", records: [] }),
    );
    render(<Harness read={source.read} />);
    expect(await screen.findByText("Octant could not read your activity.")).toBeVisible();
    expect(lines()).toHaveLength(0);

    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(source.calls()).toHaveLength(8));
    expect(
      source
        .calls()
        .slice(4)
        .every((query) => query.kind === "read" && query.refresh === true),
    ).toBe(true);
  });

  it("says a read is partial instead of calling it complete", async () => {
    const source = reads(() => view({ status: "partial", reason: "incomplete" }));
    render(<Harness read={source.read} />);
    const merged = await count(MERGED);
    expect(
      within(merged).getByText("Only part of this history could be read."),
    ).toBeInTheDocument();
    // A partial read never claims the previous window's honest count.
    expect(within(merged).queryByText(/vs last week/)).toBeNull();
  });

  it("names the host to sign in to when some of its repositories could not be read", async () => {
    const source = reads(() =>
      view({
        status: "partial",
        reason: "signed-out",
        signedOutHosts: ["github.acme.example"],
      }),
    );
    render(<Harness read={source.read} />);
    expect(
      within(await count(MERGED)).getByText(
        "Not signed in to github.acme.example. Run gh auth login --hostname github.acme.example.",
      ),
    ).toBeInTheDocument();
  });

  it("reads the same count as the last window without a delta", async () => {
    const source = reads(() => view({ count: 3, comparisonCount: 3 }));
    render(<Harness read={source.read} />);
    expect(within(await count(MERGED)).getByText("Same as last week")).toBeInTheDocument();
  });

  it("shows the comparison only when the read returns one", async () => {
    const source = reads((query) =>
      query.kind === "read" && query.card === "runs"
        ? view({ source: "octant", comparisonCount: undefined })
        : view(),
    );
    render(<Harness read={source.read} />);
    const merged = await count(MERGED);
    expect(await within(merged).findByText("+1 vs last week")).toBeInTheDocument();
    const runs = await count(RUNS);
    expect(within(runs).queryByText(/vs last week/)).toBeNull();
  });
});

describe("the history the counts read", () => {
  it("reads the deliveries again from another source while runs keeps its answer", async () => {
    const source = reads(() => view());
    const { rerender } = render(
      stripFor({ sharedRange: { kind: "this-week" }, source: "github", pins: [] }, source.read),
    );
    await waitFor(() => expect(source.calls()).toHaveLength(4));

    rerender(
      stripFor({ sharedRange: { kind: "this-week" }, source: "octant", pins: [] }, source.read),
    );
    // The source moves only the three delivery counts: runs always reads
    // from Octant, so its question is unchanged and it is not re-read.
    await waitFor(() => expect(source.calls()).toHaveLength(7));
    const laterReads = source
      .calls()
      .slice(4)
      .flatMap((query) => (query.kind === "read" ? [query] : []));
    expect(laterReads.map((query) => query.card).sort()).toEqual([
      "issues-closed",
      "prs-merged",
      "releases-published",
    ]);
    expect(laterReads.every((query) => query.source === "octant")).toBe(true);
  });
});

describe("the records drill-down", () => {
  const pagesView = () =>
    view({
      count: 27,
      nextOffset: 25,
    });

  it("opens on the frozen view and pages the same snapshot for more", async () => {
    const user = userEvent.setup();
    const source = reads((query) =>
      query.kind === "page"
        ? view({
            records: [
              {
                kind: "prs-merged",
                occurredAt: "2026-11-03T08:00:00.000Z",
                id: "octant/octant#40",
                label: "Earlier merge",
                repositoryOwner: "octant",
                repositoryName: "octant",
                number: 40,
                mergedBy: "henrik",
              },
            ],
            snapshotId: query.snapshotId,
            nextOffset: undefined,
          })
        : pagesView(),
    );
    render(<Harness read={source.read} />);
    const line = await count(MERGED);
    await user.click(
      within(line).getByRole("button", { name: "27 pull requests merged. Show records" }),
    );
    const dialog = await screen.findByRole("dialog", { name: /Pull requests merged/ });
    expect(within(dialog).getByText("Ship the panel")).toBeInTheDocument();
    expect(within(dialog).getByText("#41")).toHaveAttribute("data-forge-state", "merged");
    expect(within(dialog).getByText(/Your GitHub account/)).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Load more" }));
    await waitFor(() =>
      expect(
        source
          .calls()
          .some(
            (query) =>
              query.kind === "page" && query.snapshotId === SNAPSHOT && query.offset === 25,
          ),
      ).toBe(true),
    );
    expect(await within(dialog).findByText("Earlier merge")).toBeInTheDocument();
    expect(within(dialog).queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("switches runs to every finished outcome inside the same snapshot", async () => {
    const user = userEvent.setup();
    const runsView = decodeActivityView({
      status: "ready",
      source: "octant",
      count: 1,
      finished: { successful: 1, failed: 2, canceled: 1 },
      snapshotId: SNAPSHOT,
      records: [
        {
          kind: "runs",
          occurredAt: "2026-11-04T08:00:00.000Z",
          id: "code:run-1",
          label: "Fix the flaky test",
          source: "code",
          finish: "successful",
          mode: "code",
          threadId: "10000000-0000-4000-8000-0000000000aa",
          runId: "run-1",
        },
      ],
      nextOffset: 25,
    });
    const allView = decodeActivityView({
      status: "ready",
      source: "octant",
      count: 4,
      finished: { successful: 1, failed: 2, canceled: 1 },
      snapshotId: SNAPSHOT,
      records: [
        {
          kind: "runs",
          occurredAt: "2026-11-04T09:00:00.000Z",
          id: "code:run-9",
          label: "Broke the build",
          source: "code",
          finish: "failed",
          mode: "code",
          threadId: "10000000-0000-4000-8000-0000000000aa",
          runId: "run-9",
        },
      ],
    });
    const source = reads((query) =>
      query.kind === "page" && query.allFinished === true ? allView : runsView,
    );
    render(<Harness read={source.read} />);
    const line = await count(RUNS);
    await user.click(within(line).getByRole("button", { name: "1 successful run. Show records" }));
    const dialog = await screen.findByRole("dialog", { name: /Successful runs/ });
    expect(within(dialog).getByText("1 successful · 2 failed · 1 canceled")).toBeInTheDocument();
    expect(within(dialog).getByText("Fix the flaky test")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("switch", { name: "All finished" }));
    await waitFor(() =>
      expect(
        source
          .calls()
          .some(
            (query) => query.kind === "page" && query.allFinished === true && query.offset === 0,
          ),
      ).toBe(true),
    );
    expect(await within(dialog).findByText("Broke the build")).toBeInTheDocument();
  });

  it("drops a stale page that lands after the mode it was read for changed", async () => {
    const user = userEvent.setup();
    const runsView = decodeActivityView({
      status: "ready",
      source: "octant",
      count: 1,
      finished: { successful: 1, failed: 0, canceled: 0 },
      snapshotId: SNAPSHOT,
      records: [
        {
          kind: "runs",
          occurredAt: "2026-11-04T08:00:00.000Z",
          id: "code:run-1",
          label: "Successful run",
          source: "code",
          finish: "successful",
          mode: "code",
          threadId: "10000000-0000-4000-8000-0000000000aa",
          runId: "run-1",
        },
      ],
      nextOffset: 25,
    });
    const allView = decodeActivityView({
      status: "ready",
      source: "octant",
      count: 2,
      finished: { successful: 1, failed: 1, canceled: 0 },
      snapshotId: SNAPSHOT,
      records: [
        {
          kind: "runs",
          occurredAt: "2026-11-04T09:00:00.000Z",
          id: "code:run-9",
          label: "Failed run",
          source: "code",
          finish: "failed",
          mode: "code",
          threadId: "10000000-0000-4000-8000-0000000000aa",
          runId: "run-9",
        },
      ],
    });
    const stalePage = decodeActivityView({
      status: "ready",
      source: "octant",
      count: 1,
      snapshotId: SNAPSHOT,
      records: [
        {
          kind: "runs",
          occurredAt: "2026-11-03T08:00:00.000Z",
          id: "code:run-old",
          label: "Older successful run",
          source: "code",
          finish: "successful",
          mode: "code",
          threadId: "10000000-0000-4000-8000-0000000000aa",
          runId: "run-old",
        },
      ],
    });
    let resolveStale: ((value: ActivityView) => void) | undefined;
    const read: ActivityRead = (query) => {
      if (query.kind === "page" && query.allFinished === true) return Promise.resolve(allView);
      if (query.kind === "page") {
        return new Promise<ActivityView>((resolve) => {
          resolveStale = resolve;
        });
      }
      return Promise.resolve(runsView);
    };
    render(<Harness read={read} />);
    const line = await count(RUNS);
    await user.click(within(line).getByRole("button", { name: "1 successful run. Show records" }));
    const dialog = await screen.findByRole("dialog", { name: /Successful runs/ });
    await user.click(within(dialog).getByRole("button", { name: "Load more" }));
    await user.click(within(dialog).getByRole("switch", { name: "All finished" }));
    expect(await within(dialog).findByText("Failed run")).toBeInTheDocument();
    expect(within(dialog).queryByText("Successful run")).toBeNull();

    act(() => resolveStale?.(stalePage));
    await waitFor(() => expect(within(dialog).queryByText("Older successful run")).toBeNull());
    expect(within(dialog).getByText("Failed run")).toBeInTheDocument();
  });

  it("clears the frozen rows when the snapshot's access is gone", async () => {
    const user = userEvent.setup();
    const deadPage = decodeActivityView({
      status: "unavailable",
      source: "octant",
      reason: "authorization-changed",
      records: [],
    });
    const source = reads((query) =>
      query.kind === "page" ? deadPage : view({ source: "octant" }),
    );
    render(<Harness read={source.read} />);
    const line = await count(MERGED);
    await user.click(
      within(line).getByRole("button", { name: "2 pull requests merged. Show records" }),
    );
    const dialog = await screen.findByRole("dialog", { name: /Pull requests merged/ });
    expect(within(dialog).getByText("Ship the panel")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Load more" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Access changed. Open it again to retry.",
    );
    expect(within(dialog).queryByText("Ship the panel")).toBeNull();
    expect(within(dialog).queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("retires the open records when a refresh says the read is gone", async () => {
    const user = userEvent.setup();
    const pending: Array<(value: ActivityView) => void> = [];
    const read: ActivityRead = (query) =>
      query.kind === "read" && query.refresh === true
        ? new Promise<ActivityView>((resolve) => pending.push(resolve))
        : Promise.resolve(view());
    render(<Harness read={read} />);
    const line = await count(MERGED);
    await user.click(screen.getByRole("button", { name: "Refresh Home" }));
    await user.click(
      within(line).getByRole("button", { name: "2 pull requests merged. Show records" }),
    );
    await screen.findByRole("dialog", { name: /Pull requests merged/ });

    act(() => {
      const gone = decodeActivityView({
        status: "unavailable",
        source: "octant",
        records: [],
      });
      for (const resolve of pending) resolve(gone);
    });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: /Pull requests merged/ })).toBeNull(),
    );
  });

  it("re-reads once when a records page finds the snapshot expired, and reopening uses the new one", async () => {
    const user = userEvent.setup();
    const oldView = view();
    const newView = view({
      count: 1,
      nextOffset: undefined,
      records: [
        {
          kind: "prs-merged",
          occurredAt: "2026-11-04T08:00:00.000Z",
          id: "octant/octant#77",
          label: "Fresh merge",
          repositoryOwner: "octant",
          repositoryName: "octant",
          number: 77,
          mergedBy: "henrik",
        },
      ],
      snapshotId: "20000000-0000-4000-8000-000000000002",
    });
    let first = true;
    const source = reads((query) => {
      if (query.kind === "page") {
        return decodeActivityView({
          status: "unavailable",
          source: "github",
          reason: "expired",
          records: [],
        });
      }
      const answer = first ? oldView : newView;
      first = false;
      return answer;
    });
    render(<Harness read={source.read} />);
    const line = await count(MERGED);
    await user.click(
      within(line).getByRole("button", { name: "2 pull requests merged. Show records" }),
    );
    const dialog = await screen.findByRole("dialog", { name: /Pull requests merged/ });
    await user.click(within(dialog).getByRole("button", { name: "Load more" }));
    expect(
      await within(dialog).findByText(
        "This read expired. Open the records again to see the latest.",
      ),
    ).toBeInTheDocument();
    const cardReads = () =>
      source.calls().filter((query) => query.kind === "read" && query.card === "prs-merged");
    await waitFor(() => expect(cardReads()).toHaveLength(2));
    const reread = cardReads()[1];
    expect(reread?.kind === "read" && "refresh" in reread && reread.refresh === true).toBe(false);

    // Reopening reads from the renewed snapshot, not the dead one.
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    await user.click(
      within(line).getByRole("button", { name: "1 pull request merged. Show records" }),
    );
    const reopened = await screen.findByRole("dialog", { name: /Pull requests merged/ });
    expect(await within(reopened).findByText("Fresh merge")).toBeInTheDocument();
  });

  it("re-reads once when a page finds access changed, and reopening shows the new view", async () => {
    const user = userEvent.setup();
    const oldView = view();
    const newView = view({
      count: 1,
      nextOffset: undefined,
      records: [
        {
          kind: "prs-merged",
          occurredAt: "2026-11-04T08:00:00.000Z",
          id: "octant/octant#78",
          label: "Reauthorized merge",
          repositoryOwner: "octant",
          repositoryName: "octant",
          number: 78,
          mergedBy: "henrik",
        },
      ],
      snapshotId: "20000000-0000-4000-8000-000000000003",
    });
    let first = true;
    const source = reads((query) => {
      if (query.kind === "page") {
        return decodeActivityView({
          status: "unavailable",
          source: "octant",
          reason: "authorization-changed",
          records: [],
        });
      }
      const answer = first ? oldView : newView;
      first = false;
      return answer;
    });
    render(<Harness read={source.read} />);
    const line = await count(MERGED);
    await user.click(
      within(line).getByRole("button", { name: "2 pull requests merged. Show records" }),
    );
    const dialog = await screen.findByRole("dialog", { name: /Pull requests merged/ });
    await user.click(within(dialog).getByRole("button", { name: "Load more" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "Access changed. Open it again to retry.",
    );
    const cardReads = () =>
      source.calls().filter((query) => query.kind === "read" && query.card === "prs-merged");
    await waitFor(() => expect(cardReads()).toHaveLength(2));

    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    await user.click(
      within(line).getByRole("button", { name: "1 pull request merged. Show records" }),
    );
    const reopened = await screen.findByRole("dialog", { name: /Pull requests merged/ });
    expect(await within(reopened).findByText("Reauthorized merge")).toBeInTheDocument();
    expect(within(reopened).queryByText("Ship the panel")).toBeNull();
  });

  it("opens the thread a run belongs to", async () => {
    const user = userEvent.setup();
    const onOpenThread = vi.fn();
    const runsView = decodeActivityView({
      status: "ready",
      source: "octant",
      count: 1,
      snapshotId: SNAPSHOT,
      records: [
        {
          kind: "runs",
          occurredAt: "2026-11-04T08:00:00.000Z",
          id: "work:run-2",
          label: "Draft the note",
          source: "work",
          finish: "successful",
          mode: "work",
          threadId: "10000000-0000-4000-8000-0000000000bb",
          runId: "run-2",
        },
      ],
    });
    const source = reads(() => runsView);
    render(<Harness onOpenThread={onOpenThread} read={source.read} />);
    const line = await count(RUNS);
    await user.click(within(line).getByRole("button", { name: "1 successful run. Show records" }));
    const dialog = await screen.findByRole("dialog", { name: /Successful runs/ });
    await user.click(within(dialog).getByRole("button", { name: "Open thread" }));
    expect(onOpenThread).toHaveBeenCalledWith({
      mode: "work",
      threadId: "10000000-0000-4000-8000-0000000000bb",
      title: "Draft the note",
    });
    // The title has said successful, so the rows do not repeat it.
    expect(within(dialog).queryByText(/ · successful$/)).toBeNull();
    expect(dialog).not.toHaveTextContent("run-2");
  });
});

describe("a changed scope", () => {
  it("keeps the last answer on screen while an explicit refresh reads again", async () => {
    const user = userEvent.setup();
    const pending: Array<(value: ActivityView) => void> = [];
    const calls: ActivityQuery[] = [];
    const read: ActivityRead = (query) => {
      calls.push(query);
      if (calls.length <= 4) return Promise.resolve(view());
      return new Promise((resolve) => {
        pending.push(resolve);
      });
    };
    render(<Harness read={read} />);
    const line = await count(MERGED);
    expect(within(line).getByText("2")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Refresh Home" }));
    expect(within(line).getByText("2")).toBeInTheDocument();
    await waitFor(() => expect(pending).toHaveLength(4));
    expect(calls.some((query) => query.kind === "read" && query.refresh === true)).toBe(true);
    act(() => pending.forEach((resolve) => resolve(view({ count: 5 }))));
    expect(await within(line).findByText("5")).toBeInTheDocument();
  });

  it("reads every count again when Home's timeframe moves, and nothing when a pin alone does", async () => {
    const source = reads(() => view());
    const { rerender } = render(
      stripFor({ sharedRange: { kind: "this-week" }, source: "github", pins: [] }, source.read),
    );
    await waitFor(() => expect(source.calls()).toHaveLength(4));

    rerender(stripFor({ sharedRange: { kind: "today" }, source: "github", pins: [] }, source.read));
    await waitFor(() => expect(source.calls()).toHaveLength(8));
    expect(
      source
        .calls()
        .slice(4)
        .flatMap((query) => (query.kind === "read" ? [query.card] : []))
        .sort(),
    ).toEqual(["issues-closed", "prs-merged", "releases-published", "runs"]);

    // A pin stored before Home had one timeframe asks no count a new question.
    rerender(
      stripFor(
        {
          sharedRange: { kind: "today" },
          source: "github",
          pins: [{ card: "issues-closed", range: { kind: "this-year" } }],
        },
        source.read,
      ),
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(source.calls()).toHaveLength(8);
  });

  it("keeps a refresh's retained records labelled by the window they were read under", async () => {
    const user = userEvent.setup();
    let clock = Date.parse("2026-08-10T12:00:00.000Z");
    const clockSpy = vi.spyOn(Date, "now").mockImplementation(() => clock);
    const pending: Array<(value: ActivityView) => void> = [];
    let calls = 0;
    const read: ActivityRead = () => {
      calls += 1;
      if (calls <= 4) return Promise.resolve(view());
      return new Promise((resolve) => pending.push(resolve));
    };
    try {
      render(<Harness read={read} />);
      const line = await count(MERGED);
      await waitFor(() => expect(calls).toBe(4));
      await user.click(
        within(line).getByRole("button", { name: "2 pull requests merged. Show records" }),
      );
      const header = () =>
        document.querySelector(".code-home-activity-records .octant-dialog__description")
          ?.textContent;
      const firstHeader = header();
      expect(firstHeader).toBeTruthy();
      expect(await screen.findByText("Ship the panel")).toBeInTheDocument();
      await user.click(screen.getByRole("button", { name: "Close" }));

      clock += 7 * 24 * 60 * 60 * 1000;
      await user.click(screen.getByRole("button", { name: "Refresh Home" }));
      await waitFor(() => expect(pending).toHaveLength(4));

      // While the refresh is in flight the retained answer still opens —
      // under the window it was actually read for, not the newly resolved one.
      await user.click(
        within(line).getByRole("button", { name: "2 pull requests merged. Show records" }),
      );
      expect(header()).toBe(firstHeader);
      expect(screen.getByText("Ship the panel")).toBeInTheDocument();

      act(() =>
        pending.forEach((resolve) =>
          resolve(
            view({
              count: 5,
              records: [
                {
                  kind: "prs-merged",
                  occurredAt: "2026-11-04T08:00:00.000Z",
                  id: "octant/octant#77",
                  label: "Land the refresh",
                  repositoryOwner: "octant",
                  repositoryName: "octant",
                  number: 77,
                  mergedBy: "henrik",
                },
              ],
            }),
          ),
        ),
      );
      // The already-open dialog keeps the answer it opened.
      expect(header()).toBe(firstHeader);
      expect(screen.getByText("Ship the panel")).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Close" }));
      await user.click(
        within(line).getByRole("button", { name: "5 pull requests merged. Show records" }),
      );
      expect(header()).not.toBe(firstHeader);
      expect(await screen.findByText("Land the refresh")).toBeInTheDocument();
      expect(screen.queryByText("Ship the panel")).not.toBeInTheDocument();
    } finally {
      clockSpy.mockRestore();
    }
  });
});
