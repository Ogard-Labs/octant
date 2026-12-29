import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import {
  initialRoutineScheduleState,
  routineScheduleFormValue,
  type RoutineScheduleFormState,
} from "@octant/domain/routine-schedule-form";
import type { WebhookFieldSuggestion } from "@octant/domain/webhook-condition-form";
import { RoutineConditionRows } from "./RoutineConditionRows";

/** What the form would store now. */
let stored: () => unknown;

function Form(props: {
  readonly filters: Readonly<Record<string, string>>;
  readonly offered: number;
  readonly fieldsSeen?: ReadonlyArray<WebhookFieldSuggestion>;
}) {
  const [trigger, setTrigger] = useState<RoutineScheduleFormState>(() =>
    initialRoutineScheduleState(undefined, {
      kind: "integration-event",
      integrationId: "octant.webhooks",
      sourceId: "endpoint",
      eventFilters: props.filters,
    }),
  );
  const [saveAttempts, setSaveAttempts] = useState(0);
  stored = () => {
    const value = routineScheduleFormValue(trigger);
    return value.kind === "integration-event" ? value.filters : undefined;
  };
  return (
    <>
      <RoutineConditionRows
        offeredIds={Array.from({ length: props.offered }, (_, index) => `when-${index + 1}`)}
        onChange={setTrigger}
        saveAttempts={saveAttempts}
        trigger={trigger}
        {...(props.fieldsSeen === undefined ? {} : { fieldsSeen: props.fieldsSeen })}
      />
      <button onClick={() => setSaveAttempts((count) => count + 1)} type="button">
        Save
      </button>
    </>
  );
}

function show(
  filters: Readonly<Record<string, string>> = {},
  options: {
    readonly offered?: number;
    readonly fieldsSeen?: ReadonlyArray<WebhookFieldSuggestion>;
  } = {},
) {
  render(<Form filters={filters} offered={32} {...options} />);
  return userEvent.setup();
}

const button = (name: string) => screen.getByRole("button", { name });
const field = (position: number) => screen.getByLabelText(`Condition ${position} field`);
const value = (position: number) => screen.getByLabelText(`Condition ${position} value`);
const comparison = (position: number) =>
  screen.getByRole("combobox", { name: `Condition ${position} comparison` });

async function compare(user: ReturnType<typeof userEvent.setup>, position: number, name: string) {
  await user.click(comparison(position));
  await user.click(await screen.findByRole("option", { name }));
}

describe("a webhook routine's conditions as rows", () => {
  it("says what no condition means, then adds, fills and removes a row", async () => {
    const user = show();
    const group = screen.getByRole("group", { name: "Conditions" });
    expect(group).toHaveAccessibleDescription("Any delivery can start a run.");
    await user.click(button("Add condition"));
    expect(field(1)).toHaveFocus();
    expect(group).toHaveAccessibleDescription(
      "Only a delivery that meets every condition can start a run. Put commas between several values; upper and lower case matter.",
    );
    await user.type(field(1), "body.ref");
    await compare(user, 1, "starts with");
    await user.type(value(1), "refs/heads/");
    expect(stored()).toEqual({ "when-1": "body.ref starts-with refs/heads/" });
    await user.click(button("Remove condition 1"));
    expect(screen.queryByRole("list", { name: "Conditions" })).not.toBeInTheDocument();
    expect(stored()).toEqual({});
  });

  it("shows stored conditions in parts and leaves their text alone until one changes", async () => {
    const filters = {
      endpoint: "a",
      "when-1": "  body.action   is opened,reopened ",
      "when-3": "headers.x-github-event exists",
    };
    const user = show(filters);
    expect(field(1)).toHaveValue("body.action");
    expect(comparison(1)).toHaveTextContent("is");
    expect(value(1)).toHaveValue("opened,reopened");
    expect(field(2)).toHaveValue("headers.x-github-event");
    expect(comparison(2)).toHaveTextContent("is present");
    expect(stored()).toEqual(filters);
    await user.type(value(1), ", edited");
    expect(stored()).toEqual({
      ...filters,
      "when-1": "body.action is opened,reopened, edited",
    });
  });

  it("moves the focus to the next row when one is removed, then the one before, then Add", async () => {
    const user = show({
      "when-1": "body.a exists",
      "when-2": "body.b exists",
      "when-3": "body.c exists",
    });
    await user.click(button("Remove condition 2"));
    expect(field(2)).toHaveValue("body.c");
    expect(field(2)).toHaveFocus();
    await user.click(button("Remove condition 2"));
    expect(field(1)).toHaveFocus();
    await user.click(button("Remove condition 1"));
    expect(button("Add condition")).toHaveFocus();
  });

  it("puts the value away for “is present” and gives it back after", async () => {
    const user = show({ "when-1": "body.action is opened" });
    await compare(user, 1, "is present");
    expect(screen.queryByLabelText("Condition 1 value")).not.toBeInTheDocument();
    expect(stored()).toEqual({ "when-1": "body.action exists" });
    await compare(user, 1, "is not");
    expect(value(1)).toHaveValue("opened");
    expect(stored()).toEqual({ "when-1": "body.action is-not opened" });
  });

  it("says what is wrong once the person has typed and left, not while they type or pass by", async () => {
    const user = show();
    await user.click(button("Add condition"));
    await user.type(field(1), "action");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await user.tab();
    const line = "Write a field as body., headers. or query. and a name without spaces";
    expect(await screen.findByRole("alert")).toHaveTextContent(line);
    expect(field(1)).toBeInvalid();
    expect(field(1)).toHaveAccessibleDescription(expect.stringContaining(line));
    await user.clear(field(1));
    await user.type(field(1), "body.action");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(field(1)).toBeValid();
    // Past the comparison and the value without a word typed: nothing to say yet.
    await user.tab();
    await user.tab();
    await user.tab();
    expect(button("Remove condition 1")).toHaveFocus();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("says at once that a field cannot hold a space", async () => {
    const user = show();
    await user.click(button("Add condition"));
    await user.type(field(1), "body.my action");
    expect(field(1)).toHaveFocus();
    expect(screen.getByRole("alert")).toHaveTextContent("a name without spaces");
  });

  it("holds the line back until a press that left the field is over", async () => {
    const user = show();
    await user.click(button("Add condition"));
    await user.type(field(1), "action");
    fireEvent.pointerDown(button("Save"));
    fireEvent.blur(field(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.pointerUp(button("Save"));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("holds the line back through a tap, which leaves the field after its pointer is up", async () => {
    const user = show();
    await user.click(button("Add condition"));
    await user.type(field(1), "action");
    const add = button("Add condition");
    fireEvent.pointerDown(add);
    fireEvent.pointerUp(add);
    fireEvent.mouseDown(add);
    fireEvent.blur(field(1));
    // Longer than the wait the pointer's own release began.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    fireEvent.mouseUp(add);
    fireEvent.click(add);
    expect(field(2)).toHaveFocus();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("marks every unfinished row on Save and leads to the first", async () => {
    const user = show({ "when-1": "body.action is opened", "when-2": "body.ref exists" });
    await compare(user, 2, "is");
    await user.click(button("Add condition"));
    await user.click(button("Add condition"));
    await user.type(value(4), "bug");
    await user.click(button("Save"));
    expect(value(2)).toHaveFocus();
    expect(value(2)).toBeInvalid();
    expect(value(2)).toHaveAccessibleDescription("Enter a value, or choose “is present”.");
    expect(field(4)).toBeInvalid();
    expect(field(4)).toHaveAccessibleDescription("Enter a field, like body.action.");
    // An empty row asks for nothing: Save leaves it out.
    expect(field(3)).toBeValid();
    expect(screen.getAllByRole("alert")).toHaveLength(2);
  });

  it("starts a new row quiet where a wrong one was removed", async () => {
    const user = show();
    await user.click(button("Add condition"));
    await user.type(field(1), "action");
    await user.click(button("Save"));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await user.click(button("Remove condition 1"));
    await user.click(button("Add condition"));
    await user.type(field(1), "act");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps a condition it cannot show in parts whole, until the person makes it readable", async () => {
    const written = "body.labels[0].name contains bug";
    const user = show({ "when-1": written });
    const whole = screen.getByLabelText("Condition 1, as written");
    expect(whole).toHaveValue(written);
    expect(whole).toHaveAccessibleDescription(
      "Kept as it was written, because this version of Octant cannot show it in parts.",
    );
    await user.click(whole);
    await user.tab();
    expect(stored()).toEqual({ "when-1": written });
    await user.clear(whole);
    await user.type(whole, "body.action is opened");
    await user.tab();
    await waitFor(() => expect(field(1)).toHaveValue("body.action"));
    expect(value(1)).toHaveValue("opened");
  });

  it("says why no more can be added, with the number the computer offers", () => {
    show(Object.fromEntries([1, 2].map((each) => [`when-${each}`, "body.a exists"])), {
      offered: 2,
    });
    expect(button("Add condition")).toBeDisabled();
    expect(button("Add condition")).toHaveAccessibleDescription(
      "2 conditions is the most one automation can hold.",
    );
  });

  it("suggests the fields the last deliveries held, then the common ones, once each", () => {
    show(
      { "when-1": "body.a exists" },
      { fieldsSeen: [{ field: "body.action", label: "opened" }] },
    );
    const list = document.getElementById(field(1).getAttribute("list") ?? "");
    if (list === null) throw new Error("The field names its suggestions.");
    const options = within(list).getAllByRole("option", { hidden: true });
    expect(options[0]).toHaveAttribute("value", "body.action");
    expect(options[0]).toHaveAttribute("label", "opened");
    expect(options.filter((option) => option.getAttribute("value") === "body.action")).toHaveLength(
      1,
    );
    expect(options.map((option) => option.getAttribute("label"))).toContain(
      "GitHub: kind of event",
    );
  });
});
