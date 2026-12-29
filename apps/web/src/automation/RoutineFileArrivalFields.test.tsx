import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { initialRoutineScheduleState } from "@octant/domain/routine-schedule-form";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { RoutineFileArrivalFields } from "./RoutineFileArrivalFields";

describe("the file part of an automation's form", () => {
  it("says what a run does with the files it copies, only where runs get a checkout", () => {
    const show = (mode: typeof THREAD_ROUTE.checkout | typeof THREAD_ROUTE.folder) => (
      <RoutineFileArrivalFields
        mode={mode}
        trigger={initialRoutineScheduleState(undefined, { kind: "file-arrival" })}
        onChange={() => undefined}
      />
    );
    const copies =
      "Each run gets its own copies of the files in its checkout. Review them before you commit or push.";
    const view = render(show(THREAD_ROUTE.checkout));
    const preview = screen.getByRole("region", { name: "File arrival preview" });
    expect(preview).toHaveTextContent(copies);
    expect(preview).toHaveTextContent(
      "A file that changed or is gone since the check stops the run. A different file already in the checkout is never overwritten.",
    );
    view.rerender(show(THREAD_ROUTE.folder));
    expect(preview).not.toHaveTextContent(copies);
  });

  it("says what the folder leaves out, and when nothing starts", () => {
    render(
      <RoutineFileArrivalFields
        trigger={initialRoutineScheduleState(undefined, { kind: "file-arrival" })}
        onChange={() => undefined}
      />,
    );
    // A folder that can be read again goes on by itself, so nothing says that Octant gave up.
    expect(screen.getByRole("region", { name: "File arrival preview" })).toHaveTextContent(
      "Hidden files and folders, links, excluded folders and protected files are ignored. Nothing starts while the folder is too large or cannot be read, and a replaced folder waits for you.",
    );
  });

  it("tells the person to exclude the folder the runs write to", () => {
    render(
      <RoutineFileArrivalFields
        trigger={initialRoutineScheduleState(undefined, { kind: "file-arrival" })}
        onChange={() => undefined}
      />,
    );
    expect(screen.getByLabelText("Excluded folders")).toHaveAccessibleDescription(
      "Folders inside the input folder, separated by commas. Exclude the folder the runs write to, so their output starts nothing.",
    );
  });
});
