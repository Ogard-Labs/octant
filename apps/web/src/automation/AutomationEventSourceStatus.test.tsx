import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AutomationEventSourceCheckpoint } from "@octant/contracts";
import { automationDefinitionFixture } from "@octant/domain/automation-fixtures";
import { AutomationEventSourceStatus } from "./AutomationEventSourceStatus";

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
      "1 event did not start a run since this automation was set up or last reviewed, because it did not match.",
    ],
    [
      3,
      "3 events did not start a run since this automation was set up or last reviewed, because they did not match it.",
    ],
  ])("counts %i left-out events from the last review, which a pause does not reset", (n, words) => {
    show({ notRun: n });
    expect(screen.getByText(words)).toBeVisible();
  });
});
