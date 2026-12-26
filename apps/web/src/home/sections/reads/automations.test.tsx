import type { AutomationClient } from "@octant/client-runtime";
import { decodeProjectId, decodeUtcTimestamp, type AutomationSummary } from "@octant/contracts";
import { render, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { automationSummaryFixture } from "../../../automation/automationTestFixtures";
import { HomeSectionsView } from "../HomeSectionsView";
import {
  homeSources,
  findSection,
  NOW,
  PROJECT_ID,
  renderSection,
} from "../HomeSectionsView.test-fixtures";
import type { HomeReadSources } from "./sources";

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
  overrides: Partial<NonNullable<HomeReadSources["automations"]>> = {},
  boardOverrides: Partial<HomeReadSources> = {},
): HomeReadSources {
  return homeSources({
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

describe("Automations due today on Home", () => {
  it("lists enabled automations due today in ascending time order across all Projects when no Project is active", async () => {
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

    renderSection("routines-due-today", withAutomations(client, { onOpen, onOpenAll }));

    const section = await findSection("Automations due today");
    await waitFor(() => expect(section.dataset.state).toBe("ready"));

    const titles = [...section.querySelectorAll(".home-section__row-title")].map(
      (element) => element.textContent,
    );
    expect(titles).toEqual(["Morning triage", "Afternoon release check"]);
    // Where it runs and how it went, then its time at the row's end.
    const facts = (part: string) =>
      [...section.querySelectorAll(`.home-section__row-${part}`)].map((fact) => fact.textContent);
    expect([facts("where"), facts("when")]).toEqual([
      ["Docs", "Octant · Last run: finished"],
      ["9:00", "16:15"],
    ]);
    expect(within(section).getByText("2")).toBeVisible();

    await user.click(within(section).getByRole("button", { name: /Morning triage/ }));
    expect(onOpen).toHaveBeenCalledExactlyOnceWith(String(earlierToday.id));

    await user.click(
      within(section).getByRole("button", { name: "See all of Automations due today" }),
    );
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

    renderSection(
      "routines-due-today",
      withAutomations(client, {}, { activeProjectId: PROJECT_ID }),
    );

    const section = await findSection("Automations due today");
    await waitFor(() => expect(section.dataset.state).toBe("ready"));

    expect(within(section).getByText("Octant lint check")).toBeVisible();
    expect(within(section).queryByText("Docs link check")).toBeNull();
    // Active Project is already the section's scope, so meta does not repeat its name.
    expect(within(section).getByText("11:30")).toBeVisible();
  });

  it("shares one automations fetch when placed beside Automations", async () => {
    const due = routine(1, { displayName: "Daily check", nextDueAt: "2026-12-04T14:00:00.000Z" });
    const { client, list } = makeClient([due]);
    render(
      <HomeSectionsView
        counts={{ needYou: 0, working: 0, finished: 0 }}
        generation={0}
        onRefresh={vi.fn()}
        sections={[
          { id: "automations", column: "main" },
          { id: "routines-due-today", column: "main" },
        ]}
        sources={withAutomations(client)}
      />,
    );

    const dueSection = await findSection("Automations due today");
    const allSection = await findSection("Automations");
    await waitFor(() => expect(dueSection.dataset.state).toBe("ready"));
    await waitFor(() => expect(allSection.dataset.state).toBe("ready"));
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("says in Customize whether it is empty, unavailable or failed, and never draws failed as empty", async () => {
    const { client: emptyClient } = makeClient([]);
    const { rerenderSection, unmount } = renderSection(
      "routines-due-today",
      withAutomations(emptyClient),
      { arranged: true },
    );
    const section = await findSection("Automations due today");
    expect(await within(section).findByText("No automations due today.")).toBeVisible();
    expect(section.dataset.state).toBe("empty");

    rerenderSection(homeSources({ automations: undefined }));
    expect(within(section).getByText("This window cannot list automations.")).toBeVisible();
    expect(section.dataset.state).toBe("unavailable");

    const failingClient = {
      list: vi.fn(async () => {
        throw new Error("unreachable");
      }),
    } as unknown as AutomationClient;
    unmount();
    renderSection("routines-due-today", withAutomations(failingClient), { arranged: true });
    const failed = await findSection("Automations due today");
    expect(await within(failed).findByText("Octant could not read automations.")).toBeVisible();
    expect(failed.dataset.state).toBe("failed");
    expect(within(failed).queryByText("No automations due today.")).toBeNull();
  });
});
