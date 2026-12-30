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
    ...initialRoutineScheduleState(undefined, { kind: "integration-event" }),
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

  it("says under a Webhook field what to write to group deliveries and to skip repeats", () => {
    const webhook = {
      ...source,
      fields: [
        { id: "fold-by", label: "Group deliveries by this field", required: false },
        { id: "replay-key", label: "Skip repeats", required: false },
      ],
    };
    const { unmount } = show({}, [webhook]);
    expect(screen.getByLabelText("Group deliveries by this field")).toHaveAccessibleDescription(
      /same value in this field share one run/,
    );
    expect(screen.getByLabelText("Skip repeats")).toHaveAccessibleDescription(
      /like \{\{body\.id\}\}.*within seven days starts nothing/,
    );
    unmount();
    // Another source may use the same ids for something else.
    show({}, [{ ...webhook, integrationId: "github" }]);
    expect(screen.queryByText(/share one run/)).toBeNull();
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

  it("says under the field it is about that what a run opens itself can start the next one", () => {
    const fields = (hold: string) => [
      { id: "kind", label: "Watch", required: true },
      { id: hold, label: "Hold its own", required: false },
    ];
    const described = (kind: string | undefined, hold: string, label: string) => {
      const view = show(kind === undefined ? {} : { kind }, [{ ...source, fields: fields(hold) }]);
      const by = screen.getByLabelText(label).getAttribute("aria-describedby");
      const text = by === null ? "" : (document.getElementById(by)?.textContent ?? "");
      expect(
        screen.getByLabelText("Hold for review after this many events"),
      ).toHaveAccessibleDescription(
        "Events found during a run wait for your review. Turning the automation on again skips the ones that wait.",
      );
      view.unmount();
      return text;
    };
    const pulls = "hold-own-pull-requests";
    expect(described("pull-requests", pulls, "Hold its own")).toBe(
      "Left off, a pull request it opens itself can start its next run.",
    );
    expect(described("pull-requests", pulls, "Watch")).toBe("");
    expect(described("issues", pulls, "Watch")).toBe(
      "An issue this automation opens itself can start its next run.",
    );
    expect(described("issues", pulls, "Hold its own")).toBe("");
    expect(described(undefined, "hold-own-merge-requests", "Hold its own")).toBe(
      "Left off, a merge request it opens itself can start its next run.",
    );
    expect(described("issues", "branch", "Watch")).toBe("");
  });

  it("says what the first check does, and that Octant has to be running", () => {
    const first = "The first check only notes what is there and starts nothing.";
    const webhook = show({});
    expect(screen.getByLabelText("Check every (minutes)")).toHaveAccessibleDescription(
      `${first} Octant has to be running to take deliveries: one sent while it is closed may be lost.`,
    );
    webhook.unmount();
    const other = { ...source, integrationId: "octant.github" };
    render(
      <RoutineEventFields
        onChange={() => undefined}
        sources={[other]}
        trigger={initialRoutineScheduleState(undefined, {
          kind: "integration-event",
          integrationId: other.integrationId,
        })}
      />,
    );
    expect(screen.getByLabelText("Check every (minutes)")).toHaveAccessibleDescription(
      `${first} Octant checks only while it runs on this computer.`,
    );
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
