import { decodeUtcTimestamp } from "@octant/contracts";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { decodeProjectId } from "@octant/contracts/projects";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { XtermAdapterRuntime } from "../checkout/XtermTerminalAdapter";
import {
  ServerCodeProjectsContext,
  type ServerCheckoutProjects,
} from "../projects/serverProjectEntries";
import { StartQuickTools, StartQuickToolsContext } from "./StartQuickTools";

// fish asks which terminal this is as it starts, and waits for the answer.
const { ATTRIBUTES_ANSWER, ATTRIBUTES_QUESTION, engine } = vi.hoisted(() => ({
  ATTRIBUTES_QUESTION: "\u001b[c",
  ATTRIBUTES_ANSWER: "\u001b[?1;2c",
  engine: { drawn: [] as Array<string> },
}));

// The terminal engine draws nothing under the test DOM, so a stand-in draws
// for it: it keeps what each terminal drew and answers the device-attributes
// question it draws, as typed input, as the engine does.
vi.mock("../checkout/xtermRuntime", () => {
  const mount: XtermAdapterRuntime["mount"] = (_element, options) => {
    const index = engine.drawn.push("") - 1;
    let interactive = options.interactive;
    const draw = (text: string) => {
      engine.drawn[index] = `${engine.drawn[index] ?? ""}${text}`;
      if (interactive && text.includes(ATTRIBUTES_QUESTION)) options.onData(ATTRIBUTES_ANSWER);
    };
    draw(options.output);
    return {
      dispose: () => undefined,
      focus: () => undefined,
      setInteractive: (next) => {
        interactive = next;
      },
      setOutput: (next) => {
        const drawn = engine.drawn[index] ?? "";
        if (next.startsWith(drawn)) draw(next.slice(drawn.length));
        else {
          engine.drawn[index] = "";
          draw(next);
        }
      },
    };
  };
  return { mount, loadPromptIconFont: async () => undefined };
});

const projectId = decodeProjectId("30000000-0000-4000-8000-000000000001");

function renderTools(
  execute: ReturnType<typeof vi.fn>,
  extraFolders?: (id: typeof projectId) => ReadonlyArray<string>,
  shownOn?: "paired-browser",
) {
  const services = {
    ...(extraFolders === undefined ? {} : { extraFolders }),
    ...(shownOn === undefined ? {} : { shownOn }),
    hostId: LOCAL_HOST_ID,
    projectTerminalClient: { execute } as never,
    projectBrowserClient: { execute: vi.fn() } as never,
  };
  return render(
    <StartQuickToolsContext.Provider value={services}>
      <StartQuickTools projectId={projectId} />
    </StartQuickToolsContext.Provider>,
  );
}

describe("StartQuickTools", () => {
  it("opens the Project's terminal without a thread and stops it when the panel closes", async () => {
    const user = userEvent.setup();
    const execute = vi.fn(async (command: { readonly kind: string }) =>
      command.kind === "start"
        ? { kind: "project-terminal", terminal: { state: "running" } }
        : { kind: "project-terminal", terminal: { state: "exited" } },
    );
    renderTools(execute);

    await user.click(screen.getByRole("button", { name: "Terminal" }));
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ kind: "start", projectId }));
    expect(await screen.findByRole("complementary", { name: "Project terminal" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Quick tools" }));
    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(expect.objectContaining({ kind: "stop", projectId })),
    );
    expect(screen.getByRole("button", { name: "Terminal" })).toBeVisible();
  });

  it("leaves a terminal opened on a paired browser running when its panel closes", async () => {
    const user = userEvent.setup();
    const execute = vi.fn(async () => ({
      kind: "project-terminal",
      terminal: { state: "running" },
    }));
    const view = renderTools(execute, undefined, "paired-browser");

    await user.click(screen.getByRole("button", { name: "Terminal" }));
    expect(await screen.findByRole("complementary", { name: "Project terminal" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Quick tools" }));
    expect(await screen.findByRole("button", { name: "Terminal" })).toBeVisible();
    view.unmount();

    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ kind: "start", projectId }));
    expect(execute).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "stop" }));
  });

  it("lists the Project's running terminals with where each was opened, and leaves one it picked up running when the panel closes", async () => {
    const user = userEvent.setup();
    const atComputer = "30000000-0000-4000-8000-0000000000a1";
    const execute = vi.fn(async (command: { readonly kind: string }) =>
      command.kind === "list-running"
        ? {
            kind: "project-shells-running",
            projectId,
            shells: [
              { terminalId: atComputer, openedFrom: { kind: "window" } },
              {
                terminalId: "30000000-0000-4000-8000-0000000000a2",
                openedFrom: { kind: "device", name: "Pocket phone" },
              },
              {
                terminalId: "30000000-0000-4000-8000-0000000000a3",
                openedFrom: { kind: "here" },
              },
            ],
          }
        : { kind: "project-terminal", terminal: { state: "running" } },
    );
    renderTools(execute, undefined, "paired-browser");

    expect(
      await screen.findByRole("button", { name: "Terminal opened on Pocket phone" }),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Terminal opened in this browser" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Terminal opened at the computer" }));

    // It attaches to that shell and starts none of its own.
    expect(await screen.findByRole("complementary", { name: "Project terminal" })).toBeVisible();
    // The terminal card loads on demand, so its first command takes a moment.
    await waitFor(
      () =>
        expect(execute).toHaveBeenCalledWith(
          expect.objectContaining({ kind: "attach", projectId, terminalId: atComputer }),
          expect.anything(),
        ),
      { timeout: 10_000 },
    );
    await user.click(screen.getByRole("button", { name: "Quick tools" }));

    expect(await screen.findByRole("button", { name: "Terminal" })).toBeVisible();
    expect(execute).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "start" }));
    expect(execute).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "stop" }));
  });

  it("answers the start-up question of a shell it just opened, and none in the recent output of one it picked up", async () => {
    const user = userEvent.setup();
    const pickedUp = "30000000-0000-4000-8000-0000000000b1";
    engine.drawn.length = 0;
    const execute = vi.fn(
      async (command: { readonly kind: string; readonly terminalId?: string }) => {
        if (command.kind === "list-running") {
          return {
            kind: "project-shells-running",
            projectId,
            shells: [{ terminalId: pickedUp, openedFrom: { kind: "window" } }],
          };
        }
        const terminal = { projectId, terminalId: command.terminalId, state: "running" };
        return command.kind === "attach"
          ? {
              kind: "project-terminal",
              terminal,
              output: {
                text: `${ATTRIBUTES_QUESTION}Welcome to fish`,
                replace: false,
                characters: 18,
              },
            }
          : { kind: "project-terminal", terminal };
      },
    );
    const writesTo = (terminalId: string | undefined) =>
      execute.mock.calls.flatMap(([command]) =>
        command.kind === "write" && command.terminalId === terminalId ? [command] : [],
      );
    renderTools(execute, undefined, "paired-browser");

    await user.click(
      await screen.findByRole("button", { name: "Terminal opened at the computer" }),
    );
    // The terminal card and its engine load on demand.
    await waitFor(() => expect(engine.drawn[0]).toContain("Welcome to fish"), {
      timeout: 10_000,
    });
    await user.click(screen.getByRole("button", { name: "Quick tools" }));

    await user.click(await screen.findByRole("button", { name: "Terminal" }));
    const started = execute.mock.calls.find(([command]) => command.kind === "start")?.[0];
    await waitFor(
      () =>
        expect(writesTo(started?.terminalId)).toEqual([
          expect.objectContaining({ data: ATTRIBUTES_ANSWER }),
        ]),
      { timeout: 10_000 },
    );
    expect(writesTo(pickedUp)).toEqual([]);
  });

  it("says why the host refused to start the Project terminal", async () => {
    const user = userEvent.setup();
    const execute = vi.fn(async () => ({
      kind: "project-terminal-refused",
      message: "Only a Code Project has a terminal.",
    }));
    renderTools(execute);

    await user.click(screen.getByRole("button", { name: "Terminal" }));
    expect(await screen.findByText("Only a Code Project has a terminal.")).toBeVisible();
  });

  it("offers nothing where the window holds no Project tools", () => {
    const { container } = render(<StartQuickTools projectId={projectId} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("stops a shell that finishes starting after the panel has gone", async () => {
    let finishStart: (() => void) | undefined;
    const execute = vi.fn((command: { readonly kind: string }) =>
      command.kind === "start"
        ? new Promise((resolve) => {
            finishStart = () =>
              resolve({ kind: "project-terminal", terminal: { state: "running" } });
          })
        : Promise.resolve({ kind: "project-terminal", terminal: { state: "exited" } }),
    );
    const user = userEvent.setup();
    const view = renderTools(execute);
    await user.click(screen.getByRole("button", { name: "Terminal" }));
    view.unmount();
    finishStart?.();

    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(expect.objectContaining({ kind: "stop", projectId })),
    );
  });

  it("starts a terminal in an extra folder the Project lists, and in the main folder otherwise", async () => {
    const user = userEvent.setup();
    const execute = vi.fn(async () => ({
      kind: "project-terminal",
      terminal: { state: "running" },
    }));
    renderTools(execute, () => ["/work/notes"]);

    await user.click(screen.getByRole("button", { name: "Terminal in notes" }));

    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "start", folder: "/work/notes" }),
    );
  });

  it("wakes a suspended cloud-machine Project and enables Terminal once running", async () => {
    const user = userEvent.setup();
    const execute = vi.fn(async (command: { readonly kind: string }) =>
      command.kind === "list-running"
        ? { kind: "project-shells-running", projectId, shells: [] }
        : { kind: "project-terminal", terminal: { state: "running" } },
    );
    const services = {
      hostId: LOCAL_HOST_ID,
      projectTerminalClient: { execute } as never,
      projectBrowserClient: { execute: vi.fn() } as never,
    };
    const wakeCloudMachine = vi.fn();
    const serverCatalog = (state: "suspended" | "running"): ServerCheckoutProjects => ({
      catalog: "ready",
      projects: [
        {
          projectId,
          name: "Boat Box",
          location: "boat:/workspace",
          serverName: "boat",
          folder: "/workspace",
          cloudMachine: {
            machineId: "80000000-0000-4000-8000-000000000099" as never,
            targetId: "octant.boat/cloud-machine",
            state,
            stateObservedAt: decodeUtcTimestamp("2026-12-11T12:00:00.000Z"),
          },
        },
      ],
      folderProjects: [],
      refresh: vi.fn(),
      wakeCloudMachine,
      cloudMachineWake: state === "suspended" ? { [String(projectId)]: { kind: "waking" } } : {},
    });
    const viewFor = (state: "suspended" | "running") => (
      <ServerCodeProjectsContext.Provider value={serverCatalog(state)}>
        <StartQuickToolsContext.Provider value={services}>
          <StartQuickTools projectId={projectId} />
        </StartQuickToolsContext.Provider>
      </ServerCodeProjectsContext.Provider>
    );

    const { rerender } = render(viewFor("suspended"));
    await waitFor(() =>
      expect(wakeCloudMachine).toHaveBeenCalledWith(projectId, {
        observedAt: "2026-12-11T12:00:00.000Z",
      }),
    );
    expect(screen.getByRole("button", { name: "Waking…" })).toBeDisabled();
    expect(execute).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "start" }));

    rerender(viewFor("running"));
    const terminalButton = await screen.findByRole("button", { name: "Terminal" });
    expect(terminalButton).toBeEnabled();
    await user.click(terminalButton);

    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(expect.objectContaining({ kind: "start", projectId })),
    );
    expect(await screen.findByRole("complementary", { name: "Project terminal" })).toBeVisible();
  });

  it("suspends running-shell polling while hidden and avoids multiplying timers across hide and show cycles", async () => {
    vi.useFakeTimers();
    const setVisibility = (state: DocumentVisibilityState) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    try {
      const execute = vi.fn(async () => ({
        kind: "project-shells-running" as const,
        shells: [],
      }));
      const view = renderTools(execute);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(execute).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(1);

      const setIntervalSpy = vi.spyOn(globalThis, "setInterval");
      act(() => setVisibility("hidden"));
      expect(vi.getTimerCount()).toBe(0);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(execute).toHaveBeenCalledTimes(1);
      expect(setIntervalSpy).not.toHaveBeenCalled();

      await act(async () => {
        setVisibility("visible");
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(execute).toHaveBeenCalledTimes(2);
      expect(vi.getTimerCount()).toBe(1);

      await act(async () => {
        setVisibility("hidden");
        setVisibility("visible");
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(execute).toHaveBeenCalledTimes(3);
      expect(vi.getTimerCount()).toBe(1);

      setIntervalSpy.mockRestore();
      view.unmount();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      setVisibility("visible");
      vi.useRealTimers();
    }
  });
});
