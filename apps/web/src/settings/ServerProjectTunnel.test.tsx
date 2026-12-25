import { act, fireEvent, render, screen } from "@testing-library/react";
import type {
  ServerPortForwardResult,
  ServerPreviewResult,
  ServerProject,
} from "@octant/contracts/server-projects";
import { afterEach, expect, it, vi } from "vitest";
import { ServerProjectPortForward } from "./ServerProjectPortForward";
import { ServerProjectPreviewTunnel } from "./ServerProjectPreviewTunnel";

const project: ServerProject = {
  id: "11111111-1111-4111-8111-111111111111" as ServerProject["id"],
  serverId: "22222222-2222-4222-8222-222222222222" as ServerProject["serverId"],
  name: "Site",
  folder: "/srv/site",
  boundAt: "2026-11-04T00:00:00.000Z" as ServerProject["boundAt"],
};

function toggle(title: string, open: boolean) {
  const panel = screen.getByText(title).closest("details");
  if (panel === null) throw new Error("Missing panel");
  panel.open = open;
  fireEvent(panel, new Event("toggle"));
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it.each(["Dev server preview", "Forward a port"])(
  "%s reads only when open and visible, without overlapping slow reads",
  async (title) => {
    vi.useFakeTimers();
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    const slow = Promise.withResolvers<null>();
    const read = vi
      .fn(async (_id: string, _signal?: AbortSignal) => null)
      .mockReturnValueOnce(slow.promise);
    const listeners = vi.fn(async () => ({ status: "listed" as const, listeners: [] }));
    render(
      title === "Dev server preview" ? (
        <ServerProjectPreviewTunnel
          project={project}
          client={{ previewRead: read, previewCommand: vi.fn(), listeners }}
        />
      ) : (
        <ServerProjectPortForward
          project={project}
          client={{ forwardRead: read, forwardCommand: vi.fn() }}
        />
      ),
    );
    toggle(title, true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    expect(read).not.toHaveBeenCalled();
    expect(listeners).not.toHaveBeenCalled();

    visibility.mockReturnValue("visible");
    fireEvent(document, new Event("visibilitychange"));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    expect(read).toHaveBeenCalledOnce();

    visibility.mockReturnValue("hidden");
    fireEvent(document, new Event("visibilitychange"));
    await act(async () => {
      slow.resolve(null);
      await vi.advanceTimersByTimeAsync(6_000);
    });
    expect(read).toHaveBeenCalledOnce();

    visibility.mockReturnValue("visible");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(read).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(read).toHaveBeenCalledTimes(3);
    expect(listeners).toHaveBeenCalledTimes(title === "Dev server preview" ? 1 : 0);

    toggle(title, false);
    expect(read.mock.calls.at(-1)?.[1]?.aborted).toBe(true);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6_000);
    });
    expect(read).toHaveBeenCalledTimes(3);
  },
);

it("keeps a new forward when a previous status read returns late and skips reads during a command", async () => {
  vi.useFakeTimers();
  const slow = Promise.withResolvers<null>();
  const start = Promise.withResolvers<ServerPortForwardResult>();
  const forwardRead = vi.fn(async () => null).mockReturnValueOnce(slow.promise);
  const forwardCommand = vi.fn(() => start.promise);
  render(<ServerProjectPortForward project={project} client={{ forwardRead, forwardCommand }} />);
  toggle("Forward a port", true);
  fireEvent.change(screen.getByLabelText("Port on the server"), { target: { value: "5432" } });
  fireEvent.click(screen.getByRole("button", { name: "Forward port" }));
  await act(async () => {
    slow.resolve(null);
    await vi.advanceTimersByTimeAsync(6_000);
  });
  expect(forwardRead).toHaveBeenCalledOnce();
  await act(async () => {
    start.resolve({
      kind: "forward",
      view: { projectId: project.id, remotePort: 5432, localPort: 5432, status: "listening" },
    });
  });
  expect(screen.getByRole("button", { name: "Stop forward" })).toBeEnabled();
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2_000);
  });
  expect(forwardRead).toHaveBeenCalledTimes(2);
  expect(screen.getByRole("button", { name: "Forward port" })).toBeEnabled();
});

it("ignores a late status failure after starting a preview and a late stop after switching Projects", async () => {
  const slow = Promise.withResolvers<null>();
  const stop = Promise.withResolvers<ServerPreviewResult>();
  const previewRead = vi
    .fn(async (_id: string, _signal?: AbortSignal) => null)
    .mockReturnValueOnce(slow.promise);
  const view = {
    projectId: project.id,
    remotePort: 5173,
    localPort: 5173,
    endpoint: "http://127.0.0.1:5173",
    status: "listening" as const,
  };
  const previewCommand = vi.fn(() => stop.promise).mockResolvedValueOnce({ kind: "tunnel", view });
  const client = { previewRead, previewCommand };
  const { rerender } = render(<ServerProjectPreviewTunnel project={project} client={client} />);
  toggle("Dev server preview", true);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Start preview" }));
  });
  await act(async () => {
    slow.reject(new Error("stale read"));
  });
  expect(screen.getByRole("status")).not.toHaveTextContent("unavailable");
  fireEvent.click(screen.getByRole("button", { name: "Stop preview" }));

  const other = { ...project, id: "33333333-3333-4333-8333-333333333333" as ServerProject["id"] };
  rerender(<ServerProjectPreviewTunnel project={other} client={client} />);
  expect(previewRead.mock.calls[0]?.[1]?.aborted).toBe(true);
  expect(previewRead.mock.calls.at(-1)?.[0]).toBe(other.id);
  await act(async () => {
    stop.resolve({ kind: "refused", reason: "already-owned" });
  });
  expect(screen.getByRole("status")).not.toHaveTextContent("refused");
  expect(screen.getByRole("button", { name: "Start preview" })).toBeEnabled();
});
