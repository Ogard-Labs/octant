import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AutomationEventSourceChoice } from "@octant/contracts";
import { RoutineEventFields } from "./RoutineEventFields";
import { initialRoutineScheduleState } from "./RoutineScheduleFields";

const NOTE = "Signed body only: its query and headers are not signed.";

const source: AutomationEventSourceChoice = {
  integrationId: "octant.webhooks",
  sourceId: "endpoint",
  label: "Webhook",
  fields: [
    {
      id: "endpoint",
      label: "Endpoint",
      required: true,
      options: [
        { value: "AAAAAAAAAAAAAAAAAAAAAA", label: "Deploys" },
        {
          value: "BBBBBBBBBBBBBBBBBBBBBB",
          label: "Builds",
          note: { text: NOTE, untilFilled: "replay-key" },
        },
      ],
    },
    { id: "replay-key", label: "Replay key", required: false },
  ],
};

function show(eventFilters: Readonly<Record<string, string>>) {
  const trigger = {
    ...initialRoutineScheduleState(undefined),
    integrationId: source.integrationId,
    sourceId: source.sourceId,
    eventFilters,
  };
  return render(
    <RoutineEventFields onChange={() => undefined} sources={[source]} trigger={trigger} />,
  );
}

describe("a routine's event fields", () => {
  it("shows an option's note while it is chosen, until the field the note names is filled", () => {
    const { unmount } = show({ endpoint: "BBBBBBBBBBBBBBBBBBBBBB" });
    expect(screen.getByLabelText("Endpoint")).toHaveAccessibleDescription(NOTE);
    unmount();
    const replay = show({ endpoint: "BBBBBBBBBBBBBBBBBBBBBB", "replay-key": "{{body.id}}" });
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
    replay.unmount();
    show({ endpoint: "AAAAAAAAAAAAAAAAAAAAAA" });
    expect(screen.queryByText(NOTE)).not.toBeInTheDocument();
  });
});
