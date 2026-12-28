import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { AutomationEventSourceChoice } from "@octant/contracts";
import { readWebhookCondition } from "@octant/domain";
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

const CONDITIONS = [1, 2].map((index) => ({
  id: `when-${index}`,
  label: `Condition ${index}`,
  required: false,
}));

/** The fields of a source with conditions, and the line that says how one is written. */
function showConditions(): HTMLElement {
  show({ "when-1": "body.action is opened" }, [
    { ...source, fields: [...source.fields, ...CONDITIONS] },
  ]);
  return screen.getByText(/Write each like/);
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

  it("says once how a condition is written, with one example, and ties it to every condition", () => {
    const note = showConditions();
    for (const { label } of CONDITIONS) {
      expect(screen.getByLabelText(label)).toHaveAccessibleDescription(note.textContent ?? "");
    }
    const example = /“([^”]+)”/.exec(note.textContent ?? "")?.[1] ?? "";
    expect(readWebhookCondition(example)).toMatchObject({ test: { kind: "is" } });
    // Each word the line offers is one the host reads.
    for (const test of ["is", "is-not", "starts-with", "exists"]) {
      expect(note).toHaveTextContent(test);
      const value = test === "exists" ? "" : " opened";
      expect(readWebhookCondition(`body.action ${test}${value}`)).toBeDefined();
    }
  });

  it("says that exists stands alone, since the host refuses it with a value", () => {
    const note = showConditions();
    expect(note).toHaveTextContent("is, is-not or starts-with and a value, or exists with nothing");
    for (const test of ["is", "is-not", "starts-with"]) {
      expect(readWebhookCondition(`body.action ${test}`)).toBeUndefined();
    }
    expect(readWebhookCondition("body.action exists opened")).toBeUndefined();
  });

  it("puts that line above the first condition, so it stands for them all", () => {
    const note = showConditions();
    const after = Node.DOCUMENT_POSITION_FOLLOWING;
    expect(screen.getByLabelText("Replay key").compareDocumentPosition(note)).toBe(after);
    expect(note.compareDocumentPosition(screen.getByText("Condition 1"))).toBe(after);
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
