import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTabActivationRegistry, TabActivationProvider } from "../shell/TabActivation";
import TerminalModule from "./TerminalModule";
import { knownWorkDockShell, rememberWorkDockShell } from "./workDockShells";
import { dockTabIds } from "./workspaceDockTab";

const WORK_PROJECT = "a0000000-0000-4000-8000-000000000001";
const FOLDER_THREAD = "b0000000-0000-4000-8000-000000000001";
const KNOWN_SHELL = "c0000000-0000-4000-8000-000000000001";
const place = {
  projectId: WORK_PROJECT as never,
  folderThreadId: FOLDER_THREAD,
  tabId: "terminal",
};

/** The person opened the Terminal tool in this sitting. */
function opened(children: ReactNode) {
  const registry = createTabActivationRegistry();
  registry.noteActivated(dockTabIds.terminal);
  return <TabActivationProvider registry={registry}>{children}</TabActivationProvider>;
}

function workTerminal(execute: ReturnType<typeof vi.fn>) {
  return (
    <TerminalModule
      projectTerminalClient={{ execute } as never}
      projects={[{ id: WORK_PROJECT, name: "Launch", type: "work", lifecycle: "active" } as never]}
      subject={{ mode: "work", threadId: FOLDER_THREAD, projectId: WORK_PROJECT as never }}
    />
  );
}

describe("the dock's Terminal in a Work window", () => {
  afterEach(() => sessionStorage.clear());

  it("starts the folder Project's own shell with its Developer tools off", async () => {
    const execute = vi.fn(async (command: { readonly kind: string }) =>
      command.kind === "start"
        ? { kind: "project-terminal-refused", message: "This computer is busy." }
        : { kind: "project-terminal-refused", message: "Not asked." },
    );
    render(
      opened(
        <TerminalModule
          projectTerminalClient={{ execute } as never}
          projects={[
            // No `developerTools` at all: the switch was never turned on.
            { id: WORK_PROJECT, name: "Launch", type: "work", lifecycle: "active" } as never,
          ]}
          subject={{ mode: "work", threadId: FOLDER_THREAD, projectId: WORK_PROJECT as never }}
        />,
      ),
    );

    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "start",
          projectId: WORK_PROJECT,
          folderThreadId: FOLDER_THREAD,
        }),
      ),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("This computer is busy.");
  });

  it("says where the Terminal opens when the folder thread has no Project here", () => {
    const execute = vi.fn();
    render(
      <TerminalModule
        projectTerminalClient={{ execute } as never}
        projects={[]}
        subject={{ mode: "work", threadId: FOLDER_THREAD }}
      />,
    );

    expect(screen.getByRole("heading", { name: "Terminal can't open here" })).toBeVisible();
    expect(screen.getByText("Open a Project with a folder on this computer.")).toBeVisible();
    expect(execute).not.toHaveBeenCalled();
  });

  it("starts no shell for a tab restored with the layout until the person asks", async () => {
    const execute = vi.fn(async () => ({ kind: "project-terminal-refused", message: "Busy." }));
    render(workTerminal(execute));

    fireEvent.click(await screen.findByRole("button", { name: "Start terminal" }));
    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(expect.objectContaining({ kind: "start" })),
    );
  });

  it("reattaches the shell it had before a reload while the host lists it running", async () => {
    rememberWorkDockShell(place, KNOWN_SHELL as never);
    const execute = vi.fn(async (command: { readonly kind: string }) =>
      command.kind === "list-running"
        ? { kind: "project-shells-running", shells: [{ terminalId: KNOWN_SHELL }] }
        : { kind: "project-terminal-refused", message: "Not asked." },
    );
    render(workTerminal(execute));

    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(expect.objectContaining({ kind: "list-running" })),
    );
    expect(screen.queryByRole("button", { name: "Start terminal" })).toBeNull();
    const kinds = execute.mock.calls.map(([command]) => command.kind);
    expect(kinds).not.toContain("start");
    expect(kinds).not.toContain("stop");
  });

  it("neither stops nor replaces its shell when the host's list does not come back", async () => {
    rememberWorkDockShell(place, KNOWN_SHELL as never);
    const execute = vi.fn(async (command: { readonly kind: string }) => {
      if (command.kind === "list-running") throw new Error("connection lost");
      return { kind: "project-terminal-refused", message: "Not asked." };
    });
    render(opened(workTerminal(execute)));

    expect(await screen.findByRole("alert")).toHaveTextContent("could not be listed");
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(execute.mock.calls.map(([command]) => command.kind)).toEqual(["list-running"]);
    expect(knownWorkDockShell(place)).toBe(KNOWN_SHELL);
  });

  it("remembers its shell before the host answers the start, so a reload then reattaches it", async () => {
    const execute = vi.fn(
      (command: { readonly kind: string; readonly terminalId?: string }) =>
        new Promise((resolve) => {
          if (command.kind !== "start") resolve({ kind: "project-terminal-refused", message: "-" });
        }),
    );
    render(opened(workTerminal(execute)));

    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(expect.objectContaining({ kind: "start" })),
    );
    const start = execute.mock.calls.find(([command]) => command.kind === "start")?.[0];
    expect(start?.terminalId).toBeDefined();
    expect(knownWorkDockShell(place)).toBe(start?.terminalId);
  });

  it("leaves the shell a moved tab reattached running when the start it began answers late", async () => {
    let answerStart: (answer: unknown) => void = () => undefined;
    const execute = vi.fn(
      (command: { readonly kind: string; readonly terminalId?: string }) =>
        new Promise((resolve) => {
          if (command.kind === "start") answerStart = resolve;
          else if (command.kind === "list-running") {
            const known = knownWorkDockShell(place);
            resolve({ kind: "project-shells-running", shells: [{ terminalId: known }] });
          } else resolve({ kind: "project-terminal-refused", message: "-" });
        }),
    );
    // The tool moves to the bottom panel while its shell is starting: the
    // tab mounts again there, and the shell it had is listed running.
    const first = render(opened(workTerminal(execute)));
    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(expect.objectContaining({ kind: "start" })),
    );
    const started = knownWorkDockShell(place);
    first.unmount();
    render(opened(workTerminal(execute)));
    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(expect.objectContaining({ kind: "list-running" })),
    );

    answerStart({ kind: "project-terminal", terminal: { terminalId: started, state: "running" } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(execute.mock.calls.map(([command]) => command.kind)).not.toContain("stop");
    expect(knownWorkDockShell(place)).toBe(started);
  });

  it("forgets a shell whose start the host refused", async () => {
    const execute = vi.fn(async () => ({
      kind: "project-terminal-refused",
      message: "This computer is busy.",
    }));
    render(opened(workTerminal(execute)));

    expect(await screen.findByRole("alert")).toHaveTextContent("This computer is busy.");
    expect(knownWorkDockShell(place)).toBeUndefined();
  });
});
