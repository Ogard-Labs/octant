import { decodeUtcTimestamp } from "@octant/contracts";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { decodeProjectId } from "@octant/contracts/projects";
import type { ProjectId } from "@octant/contracts/projects";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useContext, useEffect } from "react";
import { describe, expect, it, vi } from "vitest";
import type { XtermAdapterRuntime } from "../code/XtermTerminalAdapter";
import {
  ServerCodeProjectsContext,
  type ServerCodeProjects,
} from "../projects/serverProjectEntries";
import {
  StartQuickTools,
  StartQuickToolsContext,
  StartQuickToolsPlacementContext,
  StartQuickToolsPlacementProvider,
} from "./StartQuickTools";

// fish asks which terminal this is as it starts, and waits for the answer.
const { ATTRIBUTES_ANSWER, ATTRIBUTES_QUESTION, engine } = vi.hoisted(() => ({
  ATTRIBUTES_QUESTION: "\u001b[c",
  ATTRIBUTES_ANSWER: "\u001b[?1;2c",
  engine: { drawn: [] as Array<string> },
}));

// The terminal engine draws nothing under the test DOM, so a stand-in draws
// for it: it keeps what each terminal drew and answers the device-attributes
// question it draws, as typed input, as the engine does.
vi.mock("../code/xtermRuntime", () => {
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
const otherProjectId = decodeProjectId("30000000-0000-4000-8000-000000000002");

/** Registers a start screen's Project the way a Code draft does. */
function DraftRegistration(props: { readonly scope: string; readonly projectId: ProjectId }) {
  const chooseProject = useContext(StartQuickToolsPlacementContext)?.chooseProject;
  useEffect(() => {
    chooseProject?.(props.scope, props.projectId);
    return () => chooseProject?.(props.scope, undefined);
  }, [chooseProject, props.scope, props.projectId]);
  return null;
}

function DockProject() {
  const placement = useContext(StartQuickToolsPlacementContext);
  return <output aria-label="Dock Project">{String(placement?.projectId ?? "none")}</output>;
}

function SplitDrafts(props: { readonly active: string; readonly withSecond: boolean }) {
  return (
    <StartQuickToolsPlacementProvider activeDraftScope={props.active}>
      <DraftRegistration projectId={projectId} scope="code:left" />
      {props.withSecond ? (
        <DraftRegistration projectId={otherProjectId} scope="code:right" />
      ) : null}
      <DockProject />
    </StartQuickToolsPlacementProvider>
  );
}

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

  it("keeps each split pane's start-screen Project when the other draft becomes a thread", () => {
    const { rerender } = render(<SplitDrafts active="code:right" withSecond />);
    const dock = screen.getByRole("status", { name: "Dock Project" });
    expect(dock).toHaveTextContent(String(otherProjectId));

    rerender(<SplitDrafts active="code:left" withSecond />);
    expect(dock).toHaveTextContent(String(projectId));

    // The right draft starts its task and leaves; the left keeps its Project.
    rerender(<SplitDrafts active="code:left" withSecond={false} />);
    expect(dock).toHaveTextContent(String(projectId));
  });

  it("opens straight into the Project terminal or browser the header button asked for, and reports which is open", async () => {
    const execute = vi.fn(async (command: { readonly kind: string }) =>
      command.kind === "start"
        ? { kind: "project-terminal", terminal: { state: "running" } }
        : { kind: "project-terminal", terminal: { state: "exited" } },
    );
    const services = {
      hostId: LOCAL_HOST_ID,
      projectTerminalClient: { execute } as never,
      projectBrowserClient: { execute: vi.fn() } as never,
    };
    const open = vi.fn();
    const consume = vi.fn();
    const placement = (request?: { tool: "terminal" | "browser"; nonce: number }) => (
      <StartQuickToolsContext.Provider value={services}>
        <StartQuickToolsPlacementContext.Provider
          value={{
            projectId,
            chooseProject: vi.fn(),
            request,
            consumeRequest: consume,
            reportOpen: open,
          }}
        >
          <StartQuickTools projectId={projectId} />
        </StartQuickToolsPlacementContext.Provider>
      </StartQuickToolsContext.Provider>
    );
    const { rerender } = render(placement({ tool: "terminal", nonce: 1 }));
    expect(await screen.findByRole("complementary", { name: "Project terminal" })).toBeVisible();
    // The panel renders before the effect that reports it open, so wait for the report.
    await waitFor(() => expect(consume).toHaveBeenCalled());
    await waitFor(() => expect(open).toHaveBeenLastCalledWith("terminal"));

    rerender(placement({ tool: "browser", nonce: 2 }));
    expect(await screen.findByRole("complementary", { name: "Project browser" })).toBeVisible();
    await waitFor(() => expect(open).toHaveBeenLastCalledWith("browser"));
    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(expect.objectContaining({ kind: "stop", projectId })),
    );
  });

  it("starts one shell when the header button is pressed twice before the first has started", async () => {
    let finishStart: (() => void) | undefined;
    const execute = vi.fn((command: { readonly kind: string }) =>
      command.kind === "start"
        ? new Promise((resolve) => {
            finishStart = () =>
              resolve({ kind: "project-terminal", terminal: { state: "running" } });
          })
        : Promise.resolve({ kind: "project-terminal", terminal: { state: "exited" } }),
    );
    const services = {
      hostId: LOCAL_HOST_ID,
      projectTerminalClient: { execute } as never,
      projectBrowserClient: { execute: vi.fn() } as never,
    };
    const placement = (nonce: number) => (
      <StartQuickToolsContext.Provider value={services}>
        <StartQuickToolsPlacementContext.Provider
          value={{
            projectId,
            chooseProject: vi.fn(),
            request: { tool: "terminal", nonce },
            consumeRequest: vi.fn(),
            reportOpen: vi.fn(),
          }}
        >
          <StartQuickTools projectId={projectId} />
        </StartQuickToolsPlacementContext.Provider>
      </StartQuickToolsContext.Provider>
    );
    const { rerender } = render(placement(1));
    rerender(placement(2));
    rerender(placement(3));
    finishStart?.();

    expect(await screen.findByRole("complementary", { name: "Project terminal" })).toBeVisible();
    expect(execute.mock.calls.filter(([command]) => command.kind === "start")).toHaveLength(1);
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

  it("replays a header Project terminal request once a waking cloud machine reaches running", async () => {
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
    const consume = vi.fn();
    const wakeCloudMachine = vi.fn();
    const serverCatalog = (state: "suspended" | "running"): ServerCodeProjects => ({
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
      workProjects: [],
      refresh: vi.fn(),
      wakeCloudMachine,
      cloudMachineWake: state === "suspended" ? { [String(projectId)]: { kind: "waking" } } : {},
    });
    const viewFor = (
      state: "suspended" | "running",
      request?: { readonly tool: "terminal"; readonly nonce: number },
    ) => (
      <ServerCodeProjectsContext.Provider value={serverCatalog(state)}>
        <StartQuickToolsContext.Provider value={services}>
          <StartQuickToolsPlacementContext.Provider
            value={{
              projectId,
              chooseProject: vi.fn(),
              request,
              consumeRequest: consume,
              reportOpen: vi.fn(),
            }}
          >
            <StartQuickTools projectId={projectId} />
          </StartQuickToolsPlacementContext.Provider>
        </StartQuickToolsContext.Provider>
      </ServerCodeProjectsContext.Provider>
    );

    const { rerender } = render(viewFor("suspended", { tool: "terminal", nonce: 1 }));
    await waitFor(() => expect(consume).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(wakeCloudMachine).toHaveBeenCalledWith(projectId, {
        observedAt: "2026-12-11T12:00:00.000Z",
      }),
    );
    expect(execute).not.toHaveBeenCalledWith(expect.objectContaining({ kind: "start" }));

    // Placement clears the consumed request while the machine is still waking;
    // once running arrives, the queued terminal opens automatically.
    rerender(viewFor("suspended", undefined));
    rerender(viewFor("running", undefined));

    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(expect.objectContaining({ kind: "start", projectId })),
    );
    expect(await screen.findByRole("complementary", { name: "Project terminal" })).toBeVisible();
  });
});
