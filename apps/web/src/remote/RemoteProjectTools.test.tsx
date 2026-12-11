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

  it("opens live Server Project vitals on request and hides Vitals for local Projects", async () => {
    const serverProjectId = "80000000-0000-4000-8000-000000000099";
    const resources = vi.fn(async () => ({
      status: "ready" as const,
      snapshot: {
        cores: 8,
        cpuPercent: 41,
        memory: { usedBytes: 6_000_000_000, totalBytes: 16_000_000_000 },
        sampledAt: "2026-12-11T12:00:00.000Z" as never,
      },
    }));
    const listEmpty = vi.fn<ProjectTerminalClient["execute"]>(async () => ({
      kind: "project-shells-running",
      projectId: serverProjectId as never,
      shells: [],
    }));
    const user = userEvent.setup();
    render(
      <RemoteProjectTools
        mode="work"
        projectBrowserClient={{} as ProjectBrowserClient}
        projectClient={projectClient()}
        projectTerminalClient={{ execute: listEmpty }}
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
          resources,
        }}
      />,
    );

    const vitalsButton = await screen.findByRole("button", { name: "Vitals" });
    // Opening Project tools does not open an SSH poll until the person asks for Vitals.
    expect(resources).not.toHaveBeenCalled();

    await user.click(vitalsButton);
    expect(await screen.findByText("CPU · 8 cores")).toBeVisible();
    expect(screen.getByText("41%")).toBeVisible();
    expect(resources).toHaveBeenCalledWith(serverProjectId, expect.any(AbortSignal));

    // Closing Vitals hides the panel again.
    await user.click(vitalsButton);
    expect(screen.queryByText("CPU · 8 cores")).toBeNull();
  });

  it("reports a non-Linux server and a host refusal plainly in Project tools Vitals", async () => {
    const serverProjectId = "80000000-0000-4000-8000-000000000099";
    const listEmpty = vi.fn<ProjectTerminalClient["execute"]>(async () => ({
      kind: "project-shells-running",
      projectId: serverProjectId as never,
      shells: [],
    }));
    const user = userEvent.setup();
    const { unmount } = render(
      <RemoteProjectTools
        mode="work"
        projectBrowserClient={{} as ProjectBrowserClient}
        projectClient={projectClient()}
        projectTerminalClient={{ execute: listEmpty }}
        serverProjectsClient={{
          read: async () => ({
            projects: [
              {
                id: serverProjectId as never,
                serverId: "80000000-0000-4000-8000-000000000088" as never,
                name: "Mac Mini",
                folder: "/srv/docs",
                mode: "work",
                boundAt: "2026-11-04T00:00:00.000Z" as never,
                actions: [],
                actionsVersion: 0 as never,
              },
            ],
          }),
          resources: async () => ({ status: "unsupported" }),
        }}
      />,
    );

    await user.click(await screen.findByRole("button", { name: "Vitals" }));
    expect(
      await screen.findByText("This server does not report load. Vitals needs a Linux server."),
    ).toBeVisible();
    unmount();

    render(
      <RemoteProjectTools
        mode="work"
        projectBrowserClient={{} as ProjectBrowserClient}
        projectClient={projectClient()}
        projectTerminalClient={{ execute: listEmpty }}
        serverProjectsClient={{
          read: async () => ({
            projects: [
              {
                id: serverProjectId as never,
                serverId: "80000000-0000-4000-8000-000000000088" as never,
                name: "Locked Server",
                folder: "/srv/docs",
                mode: "work",
                boundAt: "2026-11-04T00:00:00.000Z" as never,
                actions: [],
                actionsVersion: 0 as never,
              },
            ],
          }),
          resources: async () => ({ status: "refused" }),
        }}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Vitals" }));
    expect(await screen.findByText("This browser may not read this server's load.")).toBeVisible();
  });
});
