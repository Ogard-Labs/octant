import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import TerminalModule from "./TerminalModule";

const WORK_PROJECT = "a0000000-0000-4000-8000-000000000001";
const WORK_THREAD = "b0000000-0000-4000-8000-000000000001";

describe("the dock's Terminal in a Work window", () => {
  it("starts the Work Project's own shell with its Developer tools off", async () => {
    const execute = vi.fn(async (command: { readonly kind: string }) =>
      command.kind === "start"
        ? { kind: "project-terminal-refused", message: "This computer is busy." }
        : { kind: "project-terminal-refused", message: "Not asked." },
    );
    render(
      <TerminalModule
        projectTerminalClient={{ execute } as never}
        projects={[
          // No `developerTools` at all: the switch was never turned on.
          { id: WORK_PROJECT, name: "Launch", type: "work", lifecycle: "active" } as never,
        ]}
        subject={{ mode: "work", threadId: WORK_THREAD, projectId: WORK_PROJECT as never }}
      />,
    );

    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "start",
          projectId: WORK_PROJECT,
          workThreadId: WORK_THREAD,
        }),
      ),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("This computer is busy.");
  });

  it("says where the Terminal opens when the Work thread has no Project here", () => {
    const execute = vi.fn();
    render(
      <TerminalModule
        projectTerminalClient={{ execute } as never}
        projects={[]}
        subject={{ mode: "work", threadId: WORK_THREAD }}
      />,
    );

    expect(
      screen.getByText("The Terminal opens for a Work Project on this computer."),
    ).toBeVisible();
    expect(execute).not.toHaveBeenCalled();
  });
});
