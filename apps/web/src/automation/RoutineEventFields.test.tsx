import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AutomationEventSourceChoice } from "@octant/contracts";
import { RoutineEventFields } from "./RoutineEventFields";
import { initialRoutineScheduleState } from "@octant/domain/routine-schedule-form";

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

function show(
  eventFilters: Readonly<Record<string, string>>,
  sources: ReadonlyArray<AutomationEventSourceChoice> = [source],
) {
  const trigger = {
    ...initialRoutineScheduleState(undefined),
    integrationId: source.integrationId,
    sourceId: source.sourceId,
    eventFilters,
  };
  return render(
    <RoutineEventFields onChange={() => undefined} sources={sources} trigger={trigger} />,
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

  it("draws the Webhook source's conditions as rows in the place of its numbered fields", () => {
    const conditions = [1, 2].map((index) => ({
      id: `when-${index}`,
      label: `Condition ${index}`,
      required: false,
    }));
    const [endpoint, replayKey] = source.fields;
    if (endpoint === undefined || replayKey === undefined) throw new Error("The fixture has both.");
    show({ "when-1": "body.action is opened" }, [
      { ...source, fields: [endpoint, ...conditions, replayKey] },
    ]);
    const group = screen.getByRole("group", { name: "Conditions" });
    expect(screen.getByLabelText("Condition 1 field")).toHaveValue("body.action");
    // The computer's own text fields for them, which older windows draw.
    expect(screen.queryByLabelText("Condition 1")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Condition 2")).not.toBeInTheDocument();
    const after = Node.DOCUMENT_POSITION_FOLLOWING;
    expect(screen.getByLabelText("Endpoint").compareDocumentPosition(group)).toBe(after);
    expect(group.compareDocumentPosition(screen.getByLabelText("Replay key"))).toBe(after);
  });

  it("says that what a run opens at its own source can start the next one", () => {
    const hint = () =>
      screen
        .getByLabelText("Hold for review after this many events")
        .getAttribute("aria-describedby") ?? "";
    const note = (kind: string | undefined, hold: string) => {
      const view = show(kind === undefined ? {} : { kind }, [
        { ...source, fields: [{ id: hold, label: "Hold its own", required: false }] },
      ]);
      const text = document.getElementById(hint())?.textContent ?? "";
      view.unmount();
      expect(text).toContain("Events that Octant finds while a run is active wait until");
      return text;
    };
    expect(note("pull-requests", "hold-own-pull-requests")).toContain(
      "A pull request the automation opens itself can start its next run, unless you hold its own pull requests above.",
    );
    expect(note("issues", "hold-own-pull-requests")).toContain(
      "An issue the automation opens itself can start its next run.",
    );
    expect(note(undefined, "hold-own-merge-requests")).toContain(
      "unless you hold its own merge requests above.",
    );
    expect(note("issues", "branch")).not.toContain("its next run");
  });

  it("shows the waiting bound of the chosen source, and none while the sources load", () => {
    const loading = show({}, []);
    expect(screen.getByLabelText("Hold for review after this many events")).toHaveAttribute(
      "placeholder",
      "",
    );
    loading.unmount();
    const webhook = show({});
    expect(screen.getByLabelText("Hold for review after this many events")).toHaveAttribute(
      "placeholder",
      "32",
    );
    webhook.unmount();
    show({}, [{ ...source, readsBack: true }]);
    expect(screen.getByLabelText("Hold for review after this many events")).toHaveAttribute(
      "placeholder",
      "No limit",
    );
  });
});
