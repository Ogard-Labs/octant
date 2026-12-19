import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MarkdownLinkActionsContext } from "../markdown/markdownLinkActions";
import { PullRequestChecksPopover, describePullRequestChecks } from "./PullRequestChecksPopover";

describe("describePullRequestChecks", () => {
  it("reports running checks first and folds completed checks behind Show all", () => {
    const checks = [
      ...Array.from({ length: 23 }, (_, index) => ({
        name: `job-${String(index + 1).padStart(2, "0")}`,
        state: "success" as const,
      })),
      {
        name: "test (core)",
        state: "pending" as const,
        detailsUrl: "https://github.com/octant/octant/actions/runs/1/job/10",
      },
      {
        name: "snapshot-test",
        state: "pending" as const,
        detailsUrl: "https://github.com/octant/octant/actions/runs/1/job/11",
      },
    ];
    const info = describePullRequestChecks(checks, 25);
    expect(info.heading).toBe("Some checks haven't completed yet");
    expect(info.summary).toBe("2 of 25 running");
    expect(info.pillLabel).toBe("2 running");
    expect(info.tone).toBe("progress");
    expect(info.triggerState).toBe("pending");
    expect(info.collapsed.map((check) => check.name)).toEqual(["snapshot-test", "test (core)"]);
    expect(info.hiddenCount).toBe(23);
  });

  it("prioritizes failing checks ahead of running and passed ones", () => {
    const info = describePullRequestChecks([
      { name: "build", state: "success" },
      { name: "e2e", state: "pending" },
      { name: "lint", state: "failure" },
    ]);
    expect(info.heading).toBe("Some checks were not successful");
    expect(info.summary).toBe("1 failing · 1 of 3 running");
    expect(info.pillLabel).toBe("1 failing");
    expect(info.tone).toBe("negative");
    expect(info.triggerState).toBe("failure");
    expect(info.sorted.map((check) => check.name)).toEqual(["lint", "e2e", "build"]);
  });

  it("reports all checks passed when every check succeeded or was skipped", () => {
    const info = describePullRequestChecks([
      { name: "lint", state: "success" },
      { name: "deploy-preview", state: "neutral" },
    ]);
    expect(info.heading).toBe("All checks have passed");
    expect(info.summary).toBe("1 passed · 1 skipped");
    expect(info.pillLabel).toBe("Checks passing");
    expect(info.tone).toBe("positive");
    expect(info.triggerState).toBe("success");
  });

  it("distinguishes truncated same-state counts from complete totals", () => {
    const allPassing = describePullRequestChecks(
      Array.from({ length: 100 }, (_, index) => ({
        name: `pass-${String(index)}`,
        state: "success" as const,
      })),
      120,
    );
    expect(allPassing.summary).toBe("120 of 120 passed");
    expect(allPassing.pillLabel).toBe("Checks passing");

    const allRunning = describePullRequestChecks(
      Array.from({ length: 100 }, (_, index) => ({
        name: `run-${String(index)}`,
        state: "pending" as const,
      })),
      120,
    );
    expect(allRunning.summary).toBe("100+ of 120 running");
    expect(allRunning.pillLabel).toBe("100+ running");

    const allFailing = describePullRequestChecks(
      Array.from({ length: 100 }, (_, index) => ({
        name: `fail-${String(index)}`,
        state: "failure" as const,
      })),
      120,
    );
    expect(allFailing.summary).toBe("100+ of 120 failing");
    expect(allFailing.pillLabel).toBe("100+ failing");

    const failingAndTruncatedRunning = describePullRequestChecks(
      [
        ...Array.from({ length: 40 }, (_, index) => ({
          name: `fail-${String(index)}`,
          state: "failure" as const,
        })),
        ...Array.from({ length: 60 }, (_, index) => ({
          name: `run-${String(index)}`,
          state: "pending" as const,
        })),
      ],
      120,
    );
    expect(failingAndTruncatedRunning.summary).toBe("40 failing · 60+ of 120 running");
    expect(failingAndTruncatedRunning.pillLabel).toBe("40 failing");

    const skippedAndTruncatedPassing = describePullRequestChecks(
      [
        ...Array.from({ length: 10 }, (_, index) => ({
          name: `skip-${String(index)}`,
          state: "neutral" as const,
        })),
        ...Array.from({ length: 90 }, (_, index) => ({
          name: `pass-${String(index)}`,
          state: "success" as const,
        })),
      ],
      120,
    );
    expect(skippedAndTruncatedPassing.summary).toBe("90+ passed · 10 skipped");

    const skippedFillingCapAheadOfPassing = describePullRequestChecks(
      Array.from({ length: 100 }, (_, index) => ({
        name: `skip-${String(index)}`,
        state: "neutral" as const,
      })),
      { checkCounts: { passed: 20, total: 20 }, truncated: true },
    );
    expect(skippedFillingCapAheadOfPassing.summary).toBe("20 passed · 100+ skipped");
    expect(skippedFillingCapAheadOfPassing.truncated).toBe(true);

    const unknownFillingCap = describePullRequestChecks(
      Array.from({ length: 100 }, (_, index) => ({
        name: `unknown-${String(index)}`,
        state: "unknown" as const,
      })),
      { checkCounts: { passed: 20, total: 20 }, truncated: true },
    );
    expect(unknownFillingCap.summary).toBe("100+ checks");
    expect(unknownFillingCap.truncated).toBe(true);
  });
});

describe("PullRequestChecksPopover", () => {
  it("opens on click, toggles Show all and Show fewer, and routes Details links through onOpenExternal", async () => {
    const user = userEvent.setup();
    const onOpenExternal = vi.fn();
    render(
      <PullRequestChecksPopover
        checks={[
          {
            name: "test (core)",
            state: "pending",
            detailsUrl: "https://github.com/octant/octant/actions/runs/5/job/1",
          },
          {
            name: "snapshot-test",
            state: "pending",
            detailsUrl: "https://github.com/octant/octant/actions/runs/5/job/2",
          },
          {
            name: "lint",
            state: "success",
            detailsUrl: "https://github.com/octant/octant/actions/runs/5/job/3",
          },
        ]}
        onOpenExternal={onOpenExternal}
        totalCount={25}
        trigger={<span>2 running</span>}
        triggerLabel="Checks: 2 of 25 running"
      />,
    );

    await user.click(screen.getByRole("button", { name: "Checks: 2 of 25 running" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Some checks haven't completed yet",
    });
    expect(within(dialog).getByText("2 of 25 running")).toBeVisible();
    expect(within(dialog).getByText("test (core)")).toBeVisible();
    expect(within(dialog).getByText("snapshot-test")).toBeVisible();
    expect(within(dialog).queryByText("lint")).toBeNull();

    await user.click(within(dialog).getByRole("button", { name: "Details for test (core)" }));
    expect(onOpenExternal).toHaveBeenCalledWith(
      "https://github.com/octant/octant/actions/runs/5/job/1",
    );

    await user.click(within(dialog).getByRole("button", { name: "Show all" }));
    expect(within(dialog).getByText("lint")).toBeVisible();
    await user.click(within(dialog).getByRole("button", { name: "Show fewer" }));
    expect(within(dialog).queryByText("lint")).toBeNull();
  });

  it("uses MarkdownLinkActionsContext for Details and omits unsafe or absent links", async () => {
    const user = userEvent.setup();
    const openExternal = vi.fn();
    render(
      <MarkdownLinkActionsContext.Provider value={{ openExternal }}>
        <PullRequestChecksPopover
          allChecksUrl="https://github.com/octant/octant/pull/12/checks"
          checks={[
            {
              name: "unit tests",
              state: "failure",
              detailsUrl: "https://github.com/octant/octant/actions/runs/9/job/4",
            },
            {
              name: "unsafe-check",
              state: "failure",
              detailsUrl: "javascript:alert(1)",
            },
            { name: "plain-check", state: "success" },
          ]}
          totalCount={120}
          trigger={<span>2 failing</span>}
          triggerLabel="Checks: 2 failing"
        />
      </MarkdownLinkActionsContext.Provider>,
    );

    await user.click(screen.getByRole("button", { name: "Checks: 2 failing" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Some checks were not successful",
    });
    await user.click(within(dialog).getByRole("button", { name: "Details for unit tests" }));
    expect(openExternal).toHaveBeenCalledWith(
      "https://github.com/octant/octant/actions/runs/9/job/4",
    );
    expect(within(dialog).queryByRole("button", { name: "Details for unsafe-check" })).toBeNull();
    expect(within(dialog).queryByRole("link", { name: "Details for unsafe-check" })).toBeNull();

    await user.click(within(dialog).getByRole("button", { name: "View all on GitHub" }));
    expect(openExternal).toHaveBeenLastCalledWith(
      "https://github.com/octant/octant/pull/12/checks",
    );
  });

  it("offers View all on GitHub when truncated is true even if counted checks fit in the array length", async () => {
    const user = userEvent.setup();
    render(
      <PullRequestChecksPopover
        allChecksUrl="https://github.com/octant/octant/pull/15/checks"
        checkCounts={{ passed: 20, total: 20 }}
        checks={Array.from({ length: 100 }, (_, index) => ({
          name: `skip-${String(index)}`,
          state: "neutral" as const,
        }))}
        trigger={<span>Checks passing</span>}
        triggerLabel="Checks: 20 passed · 100+ skipped"
        truncated
      />,
    );

    await user.click(screen.getByRole("button", { name: "Checks: 20 passed · 100+ skipped" }));
    const dialog = await screen.findByRole("dialog", { name: "All checks have passed" });
    expect(within(dialog).getByText("20 passed · 100+ skipped")).toBeVisible();
    expect(within(dialog).getByRole("link", { name: "View all on GitHub" })).toHaveAttribute(
      "href",
      "https://github.com/octant/octant/pull/15/checks",
    );
  });
});
