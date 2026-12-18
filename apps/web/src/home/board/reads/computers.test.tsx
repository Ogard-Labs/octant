import { decodeHostResourceSnapshot } from "@octant/contracts/host-resources";
import { act, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ComputersCardHost } from "../../computers";
import { boardSources, findWidget, NOW, renderWidget } from "../HomeBoard.test-fixtures";
import type { HomeBoardSources } from "./sources";

type ComputersSource = HomeBoardSources["computers"];
type ResourceRead = Awaited<ReturnType<ComputersSource["readResources"]>>;

function snapshot(cpuPercent = 42, disk = true) {
  return decodeHostResourceSnapshot({
    cores: 8,
    cpuPercent,
    memory: { usedBytes: 8 * 1024 * 1024 * 1024, totalBytes: 16 * 1024 * 1024 * 1024 },
    ...(disk ? { disk: { usedBytes: 40, freeBytes: 60 } } : {}),
    sampledAt: new Date(NOW).toISOString(),
  });
}

function host(
  overrides: Partial<ComputersCardHost> & Pick<ComputersCardHost, "hostId" | "name">,
): ComputersCardHost {
  return { connection: "connected", figuresAllowed: true, ...overrides };
}

function ready(cpuPercent = 42, disk = true) {
  return vi.fn(
    async (): Promise<ResourceRead> => ({ status: "ready", snapshot: snapshot(cpuPercent, disk) }),
  );
}

function computers(overrides: Partial<ComputersSource> = {}): HomeBoardSources {
  const sources = boardSources();
  return {
    ...sources,
    computers: {
      ...sources.computers,
      hosts: [host({ hostId: "local", name: "This computer", runningAgents: 2 })],
      readResources: ready(),
      ...overrides,
    },
  };
}

function renderComputers(overrides: Partial<ComputersSource> = {}) {
  return renderWidget("computers", "large", computers(overrides));
}

/** The line under a computer's name. */
function metaOf(name: string): string {
  const row = screen.getByRole("button", { name: new RegExp(name) });
  return row.querySelector(".home-tile__row-meta")?.textContent ?? "";
}

function setWindowHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    value: hidden ? "hidden" : "visible",
  });
}

afterEach(() => {
  vi.useRealTimers();
  setWindowHidden(false);
});

describe("Computers on Home", () => {
  it("names a connected computer, its capacity, its load and how many agents run there", async () => {
    renderComputers();

    expect(await screen.findByText("This computer")).toBeVisible();
    await vi.waitFor(() =>
      expect(metaOf("This computer")).toBe(
        "Connected · 8 cores · 16 GB · CPU 42% · Memory 50% · Disk 40%",
      ),
    );
    expect(screen.getByText("2 agents")).toBeVisible();
  });

  it("leaves the disk out when the volume figures are absent", async () => {
    renderComputers({ readResources: ready(10, false) });

    await vi.waitFor(() => expect(metaOf("This computer")).toContain("CPU 10%"));
    expect(metaOf("This computer")).not.toContain("Disk");
  });

  it("says reconnecting in words and still shows the figures it could read", async () => {
    renderComputers({
      hosts: [
        host({ hostId: "studio", name: "Studio", connection: "reconnecting", runningAgents: 1 }),
      ],
    });

    await vi.waitFor(() => expect(metaOf("Studio")).toContain("Reconnecting"));
    await vi.waitFor(() => expect(metaOf("Studio")).toContain("CPU 42%"));
  });

  it("shows an offline computer's last seen and no figures, and does not ask it", async () => {
    const readResources = ready();
    renderComputers({
      hosts: [
        host({
          hostId: "studio",
          name: "Studio",
          connection: "offline",
          figuresAllowed: false,
          lastSeenAt: new Date(NOW - 4 * 60_000).toISOString(),
        }),
      ],
      readResources,
    });

    await vi.waitFor(() => expect(metaOf("Studio")).toBe("Offline · Last seen 4m ago"));
    expect(readResources).not.toHaveBeenCalled();
  });

  it("shows a connected computer with no figures when this window lacks authority", async () => {
    const readResources = ready();
    renderComputers({
      hosts: [host({ hostId: "studio", name: "Studio", figuresAllowed: false })],
      readResources,
    });

    expect(await screen.findByText("Studio")).toBeVisible();
    expect(metaOf("Studio")).toBe("Connected");
    expect(readResources).not.toHaveBeenCalled();
  });

  it("drops figures when the computer refuses the read and keeps it connected", async () => {
    const readResources = vi.fn(async (): Promise<ResourceRead> => ({ status: "refused" }));
    renderComputers({ readResources });

    await vi.waitFor(() => expect(readResources).toHaveBeenCalled());
    expect(metaOf("This computer")).toBe("Connected");
  });

  it("opens Running for the computer whose row was chosen", async () => {
    const onOpenRunning = vi.fn();
    const user = userEvent.setup();
    renderComputers({
      hosts: [host({ hostId: "studio", name: "Studio", runningAgents: 3 })],
      onOpenRunning,
    });

    await user.click(await screen.findByRole("button", { name: /Studio/ }));

    expect(onOpenRunning).toHaveBeenCalledWith("studio");
  });

  it("leaves out the agent count for a computer that does not report one", async () => {
    renderComputers({
      hosts: [
        host({ hostId: "local", name: "This computer", runningAgents: 2 }),
        host({ hostId: "studio", name: "Studio" }),
      ],
    });

    expect(await screen.findByText("Studio")).toBeVisible();
    expect(screen.getAllByText(/agents?$/)).toEqual([screen.getByText("2 agents")]);
  });

  it("drops figures a later read could not refresh instead of showing them as current", async () => {
    vi.useFakeTimers();
    const readResources = vi
      .fn<() => Promise<ResourceRead>>()
      .mockResolvedValueOnce({ status: "ready", snapshot: snapshot() })
      .mockResolvedValue({ status: "unavailable" });
    renderComputers({ readResources, pollMs: 10_000 });
    await act(async () => {
      await Promise.resolve();
    });
    expect(metaOf("This computer")).toContain("CPU 42%");

    await act(async () => {
      vi.advanceTimersByTime(10_000);
      await Promise.resolve();
    });
    expect(readResources).toHaveBeenCalledTimes(2);
    expect(metaOf("This computer")).toBe("Connected");
  });

  it("draws as many computers as its slots and counts them all", async () => {
    renderWidget(
      "computers",
      "wide",
      computers({
        hosts: ["One", "Two", "Three", "Four", "Five"].map((name, index) =>
          host({ hostId: name, name, runningAgents: index }),
        ),
        readResources: vi.fn(async (): Promise<ResourceRead> => ({ status: "refused" })),
      }),
    );
    const tile = await findWidget("Computers");

    expect(within(tile).getByText("One")).toBeVisible();
    expect(within(tile).getByText("Three")).toBeVisible();
    expect(within(tile).queryByText("Four")).toBeNull();
    expect(within(tile).getByText("3 of 5")).toBeVisible();
  });

  it("reads while the page is visible and stops when the window is hidden", async () => {
    vi.useFakeTimers();
    const readResources = ready();
    const view = renderComputers({ readResources, pollMs: 10_000 });
    await act(async () => {
      await Promise.resolve();
    });
    expect(readResources).toHaveBeenCalledTimes(1);

    setWindowHidden(true);
    document.dispatchEvent(new Event("visibilitychange"));
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    expect(readResources).toHaveBeenCalledTimes(1);

    setWindowHidden(false);
    document.dispatchEvent(new Event("visibilitychange"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(readResources).toHaveBeenCalledTimes(2);

    view.unmount();
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    expect(readResources).toHaveBeenCalledTimes(2);
  });

  it("does not ask a computer again while its last read is still outstanding", async () => {
    vi.useFakeTimers();
    const readResources = vi.fn(() => new Promise<ResourceRead>(() => undefined));
    renderComputers({ readResources, pollMs: 10_000 });
    await act(async () => {
      await Promise.resolve();
    });
    expect(readResources).toHaveBeenCalledTimes(1);

    // Coming back to the window asks for fresh figures at once.
    setWindowHidden(true);
    document.dispatchEvent(new Event("visibilitychange"));
    setWindowHidden(false);
    document.dispatchEvent(new Event("visibilitychange"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(readResources).toHaveBeenCalledTimes(1);
  });

  it("drops figures a computer does not answer in time and gives up on that read", async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const readResources = vi
      .fn<(hostId: string, signal: AbortSignal) => Promise<ResourceRead>>()
      .mockResolvedValueOnce({ status: "ready", snapshot: snapshot() })
      .mockImplementation((_hostId, signal) => {
        signals.push(signal);
        return new Promise<ResourceRead>(() => undefined);
      });
    renderComputers({ readResources, pollMs: 10_000 });
    await act(async () => {
      await Promise.resolve();
    });
    expect(metaOf("This computer")).toContain("CPU 42%");

    await act(async () => {
      vi.advanceTimersByTime(10_000);
      await Promise.resolve();
    });
    expect(readResources).toHaveBeenCalledTimes(2);
    expect(metaOf("This computer")).toContain("CPU 42%");

    await act(async () => {
      vi.advanceTimersByTime(5_000);
      await Promise.resolve();
    });
    expect(signals[0]?.aborted).toBe(true);
    expect(metaOf("This computer")).toBe("Connected");
  });

  it("stops a read still in flight when the page goes away", async () => {
    const signals: AbortSignal[] = [];
    const readResources = vi.fn((_hostId: string, signal: AbortSignal) => {
      signals.push(signal);
      return new Promise<ResourceRead>(() => undefined);
    });
    const view = renderComputers({ readResources });
    await act(async () => {
      await Promise.resolve();
    });
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(false);

    view.unmount();
    expect(signals[0]?.aborted).toBe(true);
  });

  it("keeps its box with one quiet sentence when the only computer is this one and no agent is running", async () => {
    const readResources = ready();
    renderComputers({
      hosts: [host({ hostId: "local", name: "This computer", runningAgents: 0 })],
      readResources,
    });
    const tile = await findWidget("Computers");

    expect(within(tile).getByText("Only this computer, with nothing running on it.")).toBeVisible();
    await act(async () => {
      await Promise.resolve();
    });
    expect(readResources).not.toHaveBeenCalled();
  });

  it("asks for no figures while this computer's agent count is still landing", async () => {
    const readResources = ready();
    renderComputers({ hosts: [host({ hostId: "local", name: "This computer" })], readResources });
    const tile = await findWidget("Computers");

    expect(within(tile).queryByText("This computer")).toBeNull();
    await act(async () => {
      await Promise.resolve();
    });
    expect(readResources).not.toHaveBeenCalled();
  });

  it("lists this computer beside a second one even while this one is idle", async () => {
    renderComputers({
      hosts: [
        host({ hostId: "local", name: "This computer", runningAgents: 0 }),
        host({ hostId: "studio", name: "Studio" }),
      ],
      readResources: vi.fn(async (): Promise<ResourceRead> => ({ status: "refused" })),
    });

    expect(await screen.findByText("This computer")).toBeVisible();
    expect(screen.getByText("Studio")).toBeVisible();
  });

  it("asks no computer for figures while Computers is not on the board", async () => {
    const readResources = ready();
    renderWidget("working-now", "small", computers({ readResources }));
    await findWidget("Working now");

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(readResources).not.toHaveBeenCalled();
  });
});
