import type { ProjectBrowserClient } from "@octant/client-runtime/project-browser-client";
import type { ProjectClient } from "@octant/client-runtime/project-client";
import type { ProjectTerminalClient } from "@octant/client-runtime/project-terminal-client";
import { decodeProjectSummary } from "@octant/contracts/projects";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RemoteProjectTools } from "./RemoteProjectTools";

const project = decodeProjectSummary({
  id: "80000000-0000-4000-8000-000000000001",
  type: "code",
  name: "Notes",
  lifecycle: "active",
  pinned: false,
  rank: "0/1",
  version: 3,
  createdAt: "2026-10-27T10:00:00.000Z",
  updatedAt: "2026-10-27T10:00:00.000Z",
  binding: { canonicalRoot: "/repositories/notes" },
  bindingRevisionId: "80000000-0000-4000-8000-000000000002",
  codeAccessPersistence: "current-session",
});

function projectClient(): ProjectClient {
  return {
    bootstrap: async () => ({ active: [project], archived: [], availability: [], memory: [] }),
  } as unknown as ProjectClient;
}

afterEach(cleanup);

describe("a paired browser's Project tools", () => {
  it("starts a shell in the chosen Project and shows the host's refusal", async () => {
    const execute = vi.fn<ProjectTerminalClient["execute"]>(async () => ({
      kind: "project-terminal-refused",
      reason: "unavailable",
      message: "Turn on Developer tools for this Project to open a terminal.",
    }));
    render(
      <RemoteProjectTools
        mode="code"
        projectBrowserClient={{} as ProjectBrowserClient}
        projectClient={projectClient()}
        projectTerminalClient={{ execute }}
      />,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Terminal" }));

    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "start", projectId: project.id }),
      ),
    );
    expect(
      await screen.findByText("Turn on Developer tools for this Project to open a terminal."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Browser" })).toBeInTheDocument();
  });

  it("offers nothing when the mode has no active Project", async () => {
    const { container } = render(
      <RemoteProjectTools
        mode="work"
        projectBrowserClient={{} as ProjectBrowserClient}
        projectClient={projectClient()}
        projectTerminalClient={{ execute: vi.fn() }}
      />,
    );
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });

  it("includes bound server Projects matching the active mode in a paired browser's Project tools", async () => {
    const serverProjectId = "80000000-0000-4000-8000-000000000099";
    const execute = vi.fn<ProjectTerminalClient["execute"]>(async () => ({
      kind: "project-terminal-refused",
      reason: "unavailable",
      message: "Refused for test",
    }));
    render(
      <RemoteProjectTools
        mode="work"
        projectBrowserClient={{} as ProjectBrowserClient}
        projectClient={projectClient()}
        projectTerminalClient={{ execute }}
        serverProjectsClient={{
          read: async () => ({
            projects: [
              {
                id: serverProjectId as never,
                serverId: "80000000-0000-4000-8000-000000000088" as never,
                name: "Remote Docs",
                folder: "/srv/docs",
                mode: "work",
                boundAt: "2026-11-04T00:00:00.000Z" as never,
                actions: [],
                actionsVersion: 0 as never,
              },
            ],
          }),
        }}
      />,
    );

    await userEvent.click(await screen.findByRole("button", { name: "Terminal" }));
    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "start", projectId: serverProjectId }),
      ),
    );
  });

  it("wakes a suspended cloud-machine server Project in Project tools and enables Terminal once awake", async () => {
    const serverProjectId = "80000000-0000-4000-8000-000000000097";
    let state: "suspended" | "running" = "suspended";
    let resolveWake: (() => void) | undefined;
    const cloudMachinesCommand = vi.fn(
      async () =>
        await new Promise<{ kind: "cloud-machines-updated"; view: { targets: []; machines: [] } }>(
          (resolve) => {
            resolveWake = () => {
              state = "running";
              resolve({ kind: "cloud-machines-updated", view: { targets: [], machines: [] } });
            };
          },
        ),
    );
    const execute = vi.fn<ProjectTerminalClient["execute"]>(async (command) =>
      command.kind === "list-running"
        ? { kind: "project-shells-running", projectId: command.projectId, shells: [] }
        : {
            kind: "project-terminal-refused",
            reason: "unavailable",
            message: "Refused after wake",
          },
    );
    render(
      <RemoteProjectTools
        mode="work"
        projectBrowserClient={{} as ProjectBrowserClient}
        projectClient={projectClient()}
        projectTerminalClient={{ execute }}
        serverProjectsClient={{
          read: async () => ({
            projects: [
              {
                id: serverProjectId as never,
                serverId: "80000000-0000-4000-8000-000000000088" as never,
                name: "Boat Docs",
                folder: "/home/user/docs",
                mode: "work",
                workBindingRevisionId: "80000000-0000-4000-8000-000000000096" as never,
                boundAt: "2026-12-11T00:00:00.000Z" as never,
                actions: [],
                actionsVersion: 0 as never,
                cloudMachine: {
                  machineId: "80000000-0000-4000-8000-000000000095" as never,
                  targetId: "octant.boat/cloud-machine" as never,
                  state,
                  stateObservedAt: "2026-12-11T00:05:00.000Z" as never,
                },
              },
            ],
          }),
          cloudMachinesCommand,
        }}
      />,
    );

    await waitFor(() =>
      expect(cloudMachinesCommand).toHaveBeenCalledWith({
        kind: "wake-cloud-machine-for-project",
        projectId: serverProjectId,
      }),
    );
    expect(await screen.findByText("Waking Boat Docs…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Waking…" })).toBeDisabled();

    resolveWake?.();

    const terminalButton = await screen.findByRole("button", { name: "Terminal" });
    expect(terminalButton).toBeEnabled();
    expect(screen.queryByText("Waking Boat Docs…")).toBeNull();
    await userEvent.click(terminalButton);
    await waitFor(() =>
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "start", projectId: serverProjectId }),
      ),
    );
  });
});
