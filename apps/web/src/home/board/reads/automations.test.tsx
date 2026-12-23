import type { AutomationClient } from "@octant/client-runtime";
import { decodeProjectId, decodeUtcTimestamp, type AutomationSummary } from "@octant/contracts";
import { render, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { automationSummaryFixture } from "../../../automation/automationTestFixtures";
import { HomeBoard } from "../HomeBoard";
import {
  boardSources,
  findWidget,
  NOW,
  PROJECT_ID,
  renderWidget,
} from "../HomeBoard.test-fixtures";
import type { HomeBoardSources } from "./sources";

const OTHER_PROJECT_ID = decodeProjectId("10000000-0000-4000-8000-000000000002");

function routine(
  index: number,
  overrides: {
    readonly displayName?: string;
    readonly projectId?: typeof PROJECT_ID;
    readonly lifecycle?: "enabled" | "paused" | "archived";
    readonly nextDueAt?: string | null;
    readonly latestRunLifecycle?: "completed" | "failed" | "running";
  } = {},
): AutomationSummary {
  const base = automationSummaryFixture({
    id: `30000000-0000-4000-8000-00000000000${String(index)}` as AutomationSummary["id"],
    mode: "code",
    projectId: overrides.projectId ?? PROJECT_ID,
    displayName: overrides.displayName ?? `Routine ${String(index)}`,
    lifecycle: overrides.lifecycle ?? "enabled",
    nextDueAt:
      overrides.nextDueAt === undefined
        ? decodeUtcTimestamp("2026-12-04T14:30:00.000Z")
        : overrides.nextDueAt === null
          ? null
          : decodeUtcTimestamp(overrides.nextDueAt),
    updatedAt: decodeUtcTimestamp(new Date(NOW).toISOString()),
  });
  if (overrides.latestRunLifecycle === undefined) {
    const { latestRunLifecycle: _removed, ...withoutLatest } = base;
    return withoutLatest;
  }
  return { ...base, latestRunLifecycle: overrides.latestRunLifecycle };
}

function makeClient(items: ReadonlyArray<AutomationSummary>): {
  readonly client: AutomationClient;
  readonly list: ReturnType<typeof vi.fn>;
} {
  const list = vi.fn(async () => ({ items }));
  return { client: { list } as unknown as AutomationClient, list };
}

function withAutomations(
  client: AutomationClient,
  overrides: Partial<NonNullable<HomeBoardSources["automations"]>> = {},
  boardOverrides: Partial<HomeBoardSources> = {},
): HomeBoardSources {
  return boardSources({
    automations: {
      client,
      projectNames: new Map([
        [String(PROJECT_ID), "Octant"],
        [String(OTHER_PROJECT_ID), "Docs"],
      ]),
      timeZone: "UTC",
      onOpen: vi.fn(),
      onOpenAll: vi.fn(),
      ...overrides,
    },
    ...boardOverrides,
  });
}

describe("Routines due today on Home", () => {
  it("lists enabled routines due today in ascending time order across all Projects when no Project is active", async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    const onOpenAll = vi.fn();
    const laterToday = routine(1, {
      displayName: "Afternoon release check",
      projectId: PROJECT_ID,
      nextDueAt: "2026-12-04T16:15:00.000Z",
      latestRunLifecycle: "completed",
    });
    const earlierToday = routine(2, {
      displayName: "Morning triage",
      projectId: OTHER_PROJECT_ID,
      nextDueAt: "2026-12-04T09:00:00.000Z",
    });
    const tomorrow = routine(3, {
      displayName: "Tomorrow sweep",
      nextDueAt: "2026-12-05T08:00:00.000Z",
    });
    const yesterday = routine(4, {
      displayName: "Yesterday job",
      nextDueAt: "2026-12-03T23:59:00.000Z",
    });
    const pausedToday = routine(5, {
      displayName: "Paused today",
      lifecycle: "paused",
      nextDueAt: "2026-12-04T11:00:00.000Z",
    });
    const unscheduled = routine(6, {
      displayName: "Manual only",
      nextDueAt: null,
    });
    const { client } = makeClient([
      laterToday,
      earlierToday,
      tomorrow,
      yesterday,
      pausedToday,
      unscheduled,
    ]);

    renderWidget("routines-due-today", "wide", withAutomations(client, { onOpen, onOpenAll }));

    const tile = await findWidget("Routines due today");
    await waitFor(() => expect(tile.dataset.state).toBe("ready"));

    const titles = [...tile.querySelectorAll(".home-tile__row-title")].map(
      (element) => element.textContent,
    );
    expect(titles).toEqual(["Morning triage", "Afternoon release check"]);
    expect(within(tile).getByText("9:00 · Docs")).toBeVisible();
    expect(within(tile).getByText("16:15 · Octant · Last run: finished")).toBeVisible();
    expect(within(tile).getByText("2")).toBeVisible();

    await user.click(within(tile).getByRole("button", { name: /Morning triage/ }));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(String(earlierToday.id));

    await user.click(within(tile).getByRole("button", { name: "See all of Routines due today" }));
    expect(onOpenAll).toHaveBeenCalledTimes(1);
  });

  it("filters to the active Project when one is open", async () => {
    const activeProjectRoutine = routine(1, {
      displayName: "Octant lint check",
      projectId: PROJECT_ID,
      nextDueAt: "2026-12-04T11:30:00.000Z",
    });
    const otherProjectRoutine = routine(2, {
      displayName: "Docs link check",
      projectId: OTHER_PROJECT_ID,
      nextDueAt: "2026-12-04T12:00:00.000Z",
    });
    const { client } = makeClient([activeProjectRoutine, otherProjectRoutine]);

    renderWidget(
      "routines-due-today",
      "small",
      withAutomations(client, {}, { activeProjectId: PROJECT_ID }),
    );

    const tile = await findWidget("Routines due today");
    await waitFor(() => expect(tile.dataset.state).toBe("ready"));

    expect(within(tile).getByText("Octant lint check")).toBeVisible();
    expect(within(tile).queryByText("Docs link check")).toBeNull();
    // Active Project is already the tile's scope, so meta does not repeat its name.
    expect(within(tile).getByText("11:30")).toBeVisible();
  });

  it("shares one automations fetch when placed beside Automations", async () => {
    const due = routine(1, { displayName: "Daily check", nextDueAt: "2026-12-04T14:00:00.000Z" });
    const { client, list } = makeClient([due]);
    render(
      <HomeBoard
        counts={{ needYou: 0, working: 0 }}
        generation={0}
        placements={[
          { id: "automations", size: "wide" },
          { id: "routines-due-today", size: "small" },
        ]}
        pullRequestsPart={false}
        sources={withAutomations(client)}
      />,
    );

    const dueTile = await findWidget("Routines due today");
    const allTile = await findWidget("Automations");
    await waitFor(() => expect(dueTile.dataset.state).toBe("ready"));
    await waitFor(() => expect(allTile.dataset.state).toBe("ready"));
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("shows honest empty, unavailable, and failed states without drawing failed as empty", async () => {
    const { client: emptyClient } = makeClient([]);
    const { rerenderWidget } = renderWidget(
      "routines-due-today",
      "small",
      withAutomations(emptyClient),
    );
    const tile = await findWidget("Routines due today");
    expect(await within(tile).findByText("No automations due today.")).toBeVisible();
    expect(tile.dataset.state).toBe("empty");

    rerenderWidget(boardSources({ automations: undefined }));
    expect(within(tile).getByText("This window cannot list automations.")).toBeVisible();
    expect(tile.dataset.state).toBe("unavailable");

    const failingClient = {
      list: vi.fn(async () => {
        throw new Error("unreachable");
      }),
    } as unknown as AutomationClient;
    rerenderWidget(withAutomations(failingClient));
    expect(await within(tile).findByText("Octant could not read automations.")).toBeVisible();
    expect(tile.dataset.state).toBe("failed");
    expect(within(tile).queryByText("No automations due today.")).toBeNull();
  });
});
