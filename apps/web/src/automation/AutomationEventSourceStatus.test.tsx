import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AutomationEventSourceCheckpoint } from "@octant/contracts";
import { automationDefinitionFixture } from "@octant/domain/automation-fixtures";
import { AutomationEventSourceStatus } from "./AutomationEventSourceStatus";
import type { AutomationCommandOutcome } from "./useAutomationCenterController";

const automation = automationDefinitionFixture({
  trigger: {
    kind: "integration-event",
    integrationId: "github",
    sourceId: "github.opened",
    sourceLabel: "Newly opened issues",
    sourceIdentity: "c".repeat(64),
    filters: {},
    pollMinutes: 5,
    automaticStartLimit: 8,
  },
  nextDueAt: null,
});
const stopped: AutomationEventSourceCheckpoint = {
  sourceIdentity: "c".repeat(64),
  observationRevision: 4,
  automaticStarts: 8,
  baselineReady: true,
  seen: [],
  pending: [],
  observedAt: automation.updatedAt,
  phase: "needs-rearm",
  reason: "automatic-start-limit",
  coverageGap: false,
};

function show(props: Partial<Parameters<typeof AutomationEventSourceStatus>[0]> = {}) {
  return render(
    <AutomationEventSourceStatus
      automation={automation}
      source={stopped}
      execute={async () => ({ kind: "automation-updated", automation })}
      refresh={() => undefined}
      {...props}
    />,
  );
}

describe("an event automation's page", () => {
  it("names both steps for a paused one out of runs, since Resume alone gives no new count", () => {
    const paused = show({ automation: { ...automation, lifecycle: "paused" } });
    expect(screen.getByRole("status")).toHaveTextContent(
      "It has started as many runs as you allowed. Resume it, then choose Review and turn on again.",
    );
    expect(screen.queryByRole("button", { name: "Review and turn on again" })).toBeNull();
    paused.unmount();
    show();
    expect(screen.getByRole("status")).toHaveTextContent("Turn it on again to start a new count.");
    expect(screen.getByRole("button", { name: "Review and turn on again" })).toBeEnabled();
  });

  it.each([
    [
      1,
      "1 event did not match and started no run since this automation was set up or last reviewed.",
    ],
    [
      3,
      "3 events did not match and started no run since this automation was set up or last reviewed.",
    ],
  ])("counts %i left-out events from the last review, which a pause does not reset", (n, words) => {
    show({ notRun: n });
    expect(screen.getByText(words)).toBeVisible();
  });

  it.each([
    [1, "1 delivery started no run since this automation was set up or last reviewed."],
    [3, "3 deliveries started no run since this automation was set up or last reviewed."],
  ])("says what left %i deliveries out where their list cannot be read", async (n, words) => {
    show({
      automation: automationDefinitionFixture({
        trigger: { ...automation.trigger, integrationId: "octant.webhooks" } as never,
        nextDueAt: null,
      }),
      notRun: n,
      webhookDeliveries: async () => Promise.reject(new Error("forbidden")),
    });
    expect(screen.getByText(words)).toBeVisible();
    expect(await screen.findByText(/^A delivery starts no run when/u)).toBeVisible();
  });

  it("says that events missed while it was not checking cannot be had back", () => {
    show({ source: { ...stopped, coverageGap: true } });
    expect(
      screen.getByText(
        "Octant may have missed events while it was not checking, and cannot get them back.",
      ),
    ).toBeVisible();
  });

  it("says in its review what turning it on again skips and starts over", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: "Review and turn on again" }));
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "Turning it on again skips the events that wait and what is already at the source, and counts its runs from zero.",
    );
  });

  it("gives the computer's reason when a review is refused, and says when the answer was lost", async () => {
    const turnOn = "Turn on and skip the events that wait";
    let answer: AutomationCommandOutcome = {
      kind: "automation-command-failed",
      reason: "blocked",
      message: "Octant could not check this source. Check its connection.",
    };
    show({ execute: async () => answer });
    fireEvent.click(screen.getByRole("button", { name: "Review and turn on again" }));
    const dialog = within(screen.getByRole("dialog"));

    fireEvent.click(dialog.getByRole("button", { name: turnOn }));
    expect(
      await dialog.findByText("Octant could not check this source. Check its connection."),
    ).toBeVisible();
    expect(dialog.queryByText(/could not confirm/u)).toBeNull();
    // Nothing changed, so the person may choose again once the cause is gone.
    expect(dialog.getByRole("button", { name: turnOn })).toBeEnabled();

    answer = {
      kind: "automation-command-failed",
      reason: "stale-version",
      message: "Automation definition expected version is stale.",
    };
    fireEvent.click(dialog.getByRole("button", { name: turnOn }));
    expect(
      await dialog.findByText(
        "The automation changed. Close this review and refresh its current state.",
      ),
    ).toBeVisible();

    answer = { kind: "automation-transport-failed", message: "The connection was lost." };
    fireEvent.click(dialog.getByRole("button", { name: turnOn }));
    expect(
      await dialog.findByText(/^Octant could not confirm that the automation is on again\./u),
    ).toBeVisible();
    expect(dialog.getByRole("button", { name: turnOn })).toBeDisabled();
  });
});
