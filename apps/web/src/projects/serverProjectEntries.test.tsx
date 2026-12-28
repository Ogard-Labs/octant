import { fireEvent, render, renderHook, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  ServerCodeProjectsContext,
  serverProjectEntries,
  useServerCodeProjectsSource,
  type ServerCheckoutProject,
} from "./serverProjectEntries";
import { useCloudMachineProjectWake } from "./useCloudMachineProjectWake";

const serverId = "5e7e0000-0000-4000-8000-0000000000aa";
const projectId = "77777777-7777-4777-8777-777777777777";

function view() {
  return {
    projects: [
      {
        id: projectId,
        name: "Service",
        serverId,
        folder: "/home/build/service",
        boundAt: "2026-10-30T10:00:00.000Z",
      },
    ],
  } as never;
}

describe("useServerCodeProjectsSource", () => {
  it("names each server Project by its registered alias and folder, and its server by the alias", async () => {
    const { result } = renderHook(() =>
      useServerCodeProjectsSource(
        { read: vi.fn().mockResolvedValue(view()) },
        { read: vi.fn().mockResolvedValue({ servers: [{ serverId, alias: "devbox" }] }) },
      ),
    );
    await waitFor(() => expect(result.current.projects).toHaveLength(1));
    expect(result.current.projects[0]).toMatchObject({
      name: "Service",
      location: "devbox:/home/build/service",
      serverName: "devbox",
    });
    expect(serverProjectEntries(result.current.projects)).toMatchObject([
      { kind: "server-project", displayName: "Service", location: "devbox:/home/build/service" },
    ]);
  });

  it("falls back to the folder when the registry cannot be read", async () => {
    const { result } = renderHook(() =>
      useServerCodeProjectsSource(
        { read: vi.fn().mockResolvedValue(view()) },
        { read: vi.fn().mockRejectedValue(new Error("down")) },
      ),
    );
    await waitFor(() => expect(result.current.projects).toHaveLength(1));
    expect(result.current.projects[0]?.location).toBe("/home/build/service");
    expect(result.current.projects[0]?.serverName).toBeUndefined();
  });

  it("lists a folder Project on a server apart from the Code ones, with its threads' binding", async () => {
    const work = {
      projects: [
        ...(view() as { projects: ReadonlyArray<unknown> }).projects,
        {
          id: "77777777-7777-4777-8777-777777777778",
          name: "Notes",
          serverId,
          folder: "/home/build/notes",
          boundAt: "2026-10-30T10:00:00.000Z",
          mode: "work",
          workBindingRevisionId: "77777777-7777-4777-8777-777777777779",
        },
      ],
    } as never;
    const { result } = renderHook(() =>
      useServerCodeProjectsSource({ read: vi.fn().mockResolvedValue(work) }, undefined),
    );
    await waitFor(() => expect(result.current.projects).toHaveLength(1));
    expect(result.current.projects.map((project) => project.name)).toEqual(["Service"]);
    expect(result.current.folderProjects).toEqual([
      {
        projectId: "77777777-7777-4777-8777-777777777778",
        name: "Notes",
        location: "/home/build/notes",
        folder: "/home/build/notes",
        bindingRevisionId: "77777777-7777-4777-8777-777777777779",
      },
    ]);
  });

  it("lists nothing without a server Projects client", () => {
    const { result } = renderHook(() => useServerCodeProjectsSource(undefined, undefined));
    expect(result.current.projects).toEqual([]);
  });

  it("wakes a suspended server Project once when opened, clears the notice once running, and lets the person retry a refusal", async () => {
    const machineId = "88888888-8888-4888-8888-888888888888";
    let state: "suspended" | "resuming" | "running" = "suspended";
    const read = vi.fn(async () => ({
      projects: [
        {
          id: projectId,
          name: "Service",
          serverId,
          folder: "/home/build/service",
          boundAt: "2026-10-30T10:00:00.000Z",
          cloudMachine: {
            machineId,
            targetId: "octant.boat/cloud-machine",
            state,
            stateObservedAt: "2026-10-30T10:05:00.000Z",
          },
        },
      ],
    }));
    const cloudMachinesCommand = vi
      .fn()
      .mockResolvedValueOnce({
        kind: "cloud-machines-refused",
        reason: "provider-failed",
        message: "The provider did not answer.",
      })
      .mockImplementationOnce(async () => {
        state = "running";
        return { kind: "cloud-machines-updated", view: { targets: [], machines: [] } };
      });

    function Probe() {
      const source = useServerCodeProjectsSource(
        { read: read as never, cloudMachinesCommand: cloudMachinesCommand as never },
        undefined,
      );
      return (
        <ServerCodeProjectsContext.Provider value={source}>
          <OpenedProject project={source.projects[0]} />
        </ServerCodeProjectsContext.Provider>
      );
    }

    function OpenedProject(props: { readonly project: ServerCheckoutProject | undefined }) {
      const notice = useCloudMachineProjectWake({ project: props.project });
      if (notice === undefined) return <div>Awake</div>;
      return (
        <div>
          <span>{notice.text}</span>
          {notice.action}
        </div>
      );
    }

    render(<Probe />);
    await waitFor(() =>
      expect(screen.getByText("The provider did not answer.")).toBeInTheDocument(),
    );
    expect(cloudMachinesCommand).toHaveBeenCalledTimes(1);
    expect(cloudMachinesCommand).toHaveBeenCalledWith({
      kind: "wake-cloud-machine-for-project",
      projectId,
    });

    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByText("Awake")).toBeInTheDocument());
    expect(cloudMachinesCommand).toHaveBeenCalledTimes(2);
  });

  it("does not automatically wake a suspended Project on a read-only view", async () => {
    const read = vi.fn(async () => ({
      projects: [
        {
          id: projectId,
          name: "Service",
          serverId,
          folder: "/home/build/service",
          boundAt: "2026-10-30T10:00:00.000Z",
          cloudMachine: {
            machineId: "88888888-8888-4888-8888-888888888888",
            targetId: "octant.boat/cloud-machine",
            state: "suspended",
            stateObservedAt: "2026-10-30T10:05:00.000Z",
          },
        },
      ],
    }));
    const cloudMachinesCommand = vi.fn();

    function Probe() {
      const source = useServerCodeProjectsSource(
        { read: read as never, cloudMachinesCommand: cloudMachinesCommand as never },
        undefined,
      );
      return (
        <ServerCodeProjectsContext.Provider value={source}>
          <ReadOnlyOpenedProject project={source.projects[0]} />
        </ServerCodeProjectsContext.Provider>
      );
    }

    function ReadOnlyOpenedProject(props: { readonly project: ServerCheckoutProject | undefined }) {
      const notice = useCloudMachineProjectWake({ project: props.project, autoWake: false });
      return <div>{notice?.text ?? "None"}</div>;
    }

    render(<Probe />);
    await waitFor(() =>
      expect(
        screen.getByText("Service is suspended. Resume it in Settings › Computers & devices."),
      ).toBeInTheDocument(),
    );
    expect(screen.queryByRole("button", { name: "Check status" })).toBeNull();
    expect(cloudMachinesCommand).not.toHaveBeenCalled();
  });

  it("hides Check status for a resuming Project on a read-only view", async () => {
    const read = vi.fn(async () => ({
      projects: [
        {
          id: projectId,
          name: "Service",
          serverId,
          folder: "/home/build/service",
          boundAt: "2026-10-30T10:00:00.000Z",
          cloudMachine: {
            machineId: "88888888-8888-4888-8888-888888888888",
            targetId: "octant.boat/cloud-machine",
            state: "resuming",
            stateObservedAt: "2026-10-30T10:05:00.000Z",
          },
        },
      ],
    }));
    const cloudMachinesCommand = vi.fn();

    function Probe() {
      const source = useServerCodeProjectsSource(
        { read: read as never, cloudMachinesCommand: cloudMachinesCommand as never },
        undefined,
      );
      return (
        <ServerCodeProjectsContext.Provider value={source}>
          <ReadOnlyResumingProject project={source.projects[0]} />
        </ServerCodeProjectsContext.Provider>
      );
    }

    function ReadOnlyResumingProject(props: {
      readonly project: ServerCheckoutProject | undefined;
    }) {
      const notice = useCloudMachineProjectWake({ project: props.project, autoWake: false });
      return (
        <div>
          <span>{notice?.text ?? "None"}</span>
          {notice?.action}
        </div>
      );
    }

    render(<Probe />);
    await waitFor(() => expect(screen.getByText("Waking Service…")).toBeInTheDocument());
    expect(screen.queryByRole("button", { name: "Check status" })).toBeNull();
    expect(cloudMachinesCommand).not.toHaveBeenCalled();
  });

  it("preserves a failed wake notice and Try again action across a transient catalog read failure", async () => {
    const machineId = "88888888-8888-4888-8888-888888888888";
    const suspendedView = {
      projects: [
        {
          id: projectId,
          name: "Service",
          serverId,
          folder: "/home/build/service",
          boundAt: "2026-10-30T10:00:00.000Z",
          cloudMachine: {
            machineId,
            targetId: "octant.boat/cloud-machine",
            state: "suspended" as const,
            stateObservedAt: "2026-10-30T10:05:00.000Z",
          },
        },
      ],
    };
    const read = vi
      .fn()
      .mockResolvedValueOnce(suspendedView)
      .mockRejectedValueOnce(new Error("temporary host hiccup"))
      .mockResolvedValue(suspendedView);
    const cloudMachinesCommand = vi.fn().mockResolvedValue({
      kind: "cloud-machines-refused",
      reason: "provider-failed",
      message: "The provider did not answer.",
    });

    function Probe() {
      const source = useServerCodeProjectsSource(
        { read: read as never, cloudMachinesCommand: cloudMachinesCommand as never },
        undefined,
      );
      return (
        <ServerCodeProjectsContext.Provider value={source}>
          <OpenedProject project={source.projects[0]} onRefresh={source.refresh} />
        </ServerCodeProjectsContext.Provider>
      );
    }

    function OpenedProject(props: {
      readonly project: ServerCheckoutProject | undefined;
      readonly onRefresh: () => void;
    }) {
      const notice = useCloudMachineProjectWake({ project: props.project });
      return (
        <div>
          <button onClick={props.onRefresh} type="button">
            Reload catalog
          </button>
          <span>{notice?.text ?? "None"}</span>
          {notice?.action}
        </div>
      );
    }

    render(<Probe />);
    // Initial wake fails and triggers a catalog refresh which transiently fails.
    await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
    // Catalog recovers with the same suspended observation.
    fireEvent.click(screen.getByRole("button", { name: "Reload catalog" }));
    await waitFor(() =>
      expect(screen.getByText("The provider did not answer.")).toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(cloudMachinesCommand).toHaveBeenCalledTimes(1);
  });
});
