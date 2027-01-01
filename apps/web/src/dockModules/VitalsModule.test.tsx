import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { HostResourceSnapshot } from "@octant/contracts/host-resources";
import VitalsModule, { forgetVitalsReadings, VitalsView } from "./VitalsModule";
import { ServerCodeProjectsContext } from "../projects/serverProjectEntries";

const snapshot = (overrides: Record<string, unknown> = {}) => ({
  cores: 8,
  cpuPercent: 54,
  memory: { usedBytes: 12_100_000_000, totalBytes: 16_000_000_000 },
  sampledAt: new Date().toISOString(),
  ...overrides,
});

afterEach(() => {
  cleanup();
  forgetVitalsReadings();
  vi.unstubAllGlobals();
});

const readings = (container: HTMLElement) =>
  [...container.querySelectorAll(".vitals__label")].map((label) => label.textContent);

it("shows this host's load and draws no Battery reading when it has no battery", async () => {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL) =>
    Response.json(snapshot({ gpu: { percent: 42 } })),
  );
  vi.stubGlobal("fetch", fetchMock);
  const { container } = render(
    <VitalsModule serverUrl="http://127.0.0.1:4000" subject={{ mode: "code", threadId: "t" }} />,
  );
  await waitFor(() => expect(screen.getByText("54%")).toBeVisible());
  expect(screen.getByText("This computer")).toBeVisible();
  expect(screen.getByText("8 cores")).toBeVisible();
  expect(screen.getByText("42%")).toBeVisible();
  expect(screen.getByText("12.1 GB")).toBeVisible();
  expect(screen.getByText("of 16 GB")).toBeVisible();
  expect(screen.getByText("3.9 GB free")).toBeVisible();
  // One sample is a figure, not a line: no chart yet, and the rates the host
  // measures from the second sample on stand in their cells with a dash.
  expect(container.querySelector(".vitals__chart")).toBeNull();
  expect(readings(container)).toEqual(["CPU", "GPU", "Memory", "Network", "Disk activity"]);
  expect(screen.getAllByText("—")).toHaveLength(4);
  // The empty plots say why they are empty.
  expect(screen.getAllByText("Collecting readings…")).toHaveLength(4);
  expect(screen.getByRole("meter", { name: "Memory in use" })).toBeVisible();
  expect(screen.queryByText("No battery")).toBeNull();
  expect(screen.getByText("Updated just now")).toBeVisible();
  expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
    "http://127.0.0.1:4000/api/host/resources?detail=vitals",
  );
});

it("draws the last minutes on a named scale from the second sample on", () => {
  const at = (minutes: number) => new Date(Date.UTC(2026, 10, 9, 12, minutes)).toISOString();
  const { container } = render(
    <VitalsView
      history={[
        snapshot({ cpuPercent: 20, sampledAt: at(0) }),
        snapshot({
          network: { inBytesPerSecond: 2_400_000, outBytesPerSecond: 300_000 },
          sampledAt: at(2),
        }),
        snapshot({
          network: { inBytesPerSecond: 1_000_000, outBytesPerSecond: 200_000 },
          sampledAt: at(4),
        }),
      ].map((sample) => sample as unknown as HostResourceSnapshot)}
      labelled
      machine="This server"
      waitingTitle="Reading this server"
    />,
  );
  expect(screen.getByRole("img", { name: "CPU in use, 54%" })).toBeVisible();
  expect(screen.getByRole("img", { name: "Network: Up 200 KB/s, Down 1 MB/s" })).toBeVisible();
  // The rates share one scale, topped by a round figure above the highest reading.
  expect(screen.getByText("5 MB/s")).toBeVisible();
  expect(screen.getAllByText("4 min ago")).toHaveLength(2);
  // Without a reading there is no chart, and nothing is drawn as zero.
  expect(container.querySelectorAll(".vitals__chart")).toHaveLength(2);
  // Three samples in, the disk this machine never reported is not still on its way.
  expect(screen.queryByText("Collecting readings…")).toBeNull();
  expect(screen.getAllByText("Not reported")).toHaveLength(1);
});

it("keeps collecting for a reading that came late, since its figure is there", () => {
  render(
    <VitalsView
      history={[snapshot(), snapshot(), snapshot({ gpu: { percent: 42 } })].map(
        (sample) => sample as unknown as HostResourceSnapshot,
      )}
      labelled
      machine="This server"
      waitingTitle="Reading this server"
    />,
  );
  expect(screen.getByText("42%")).toBeVisible();
  expect(screen.getAllByText("Collecting readings…")).toHaveLength(1);
  // Network and Disk activity.
  expect(screen.getAllByText("Not reported")).toHaveLength(2);
});

it("shows the battery level and charging state when the host has a battery", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(snapshot({ energy: { batteryPercent: 81, charging: true } }))),
  );
  render(
    <VitalsModule serverUrl="http://127.0.0.1:4000" subject={{ mode: "code", threadId: "t" }} />,
  );
  await waitFor(() => expect(screen.getByText("Battery")).toBeVisible());
  expect(screen.getByText("81%")).toBeVisible();
  expect(screen.getByText("charging")).toBeVisible();
});

it("says in words when memory is nearly full, and never says it of a full battery", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json(
        snapshot({
          memory: { usedBytes: 15_200_000_000, totalBytes: 16_000_000_000 },
          energy: { batteryPercent: 100, charging: false },
        }),
      ),
    ),
  );
  render(
    <VitalsModule serverUrl="http://127.0.0.1:4000" subject={{ mode: "code", threadId: "t" }} />,
  );
  await waitFor(() => expect(screen.getByText("800 MB free · nearly full")).toBeVisible());
  expect(screen.getAllByText(/nearly full/)).toHaveLength(1);
  expect(screen.getByText("100%")).toBeVisible();
});

it("reads a thread's server over its Project's route and tells a refused window plainly", async () => {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL) => new Response("{}", { status: 403 }));
  vi.stubGlobal("fetch", fetchMock);
  render(
    <ServerCodeProjectsContext.Provider
      value={{
        catalog: "ready",
        projects: [{ projectId: "p1" as never, name: "Box", location: "box:/srv" }],
        folderProjects: [],
        refresh: () => undefined,
      }}
    >
      <VitalsModule
        serverUrl="http://127.0.0.1:4000"
        subject={{ mode: "code", threadId: "t", projectId: "p1" as never }}
      />
    </ServerCodeProjectsContext.Provider>,
  );
  await waitFor(() =>
    expect(screen.getByText("This window may not read this computer's load.")).toBeVisible(),
  );
  expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
    "http://127.0.0.1:4000/api/server-projects/resources?projectId=p1",
  );
});

it("says a server that is not Linux does not report load and stops asking", async () => {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL) => new Response("{}", { status: 501 }));
  vi.stubGlobal("fetch", fetchMock);
  render(
    <ServerCodeProjectsContext.Provider
      value={{
        catalog: "ready",
        projects: [{ projectId: "p1" as never, name: "Box", location: "box:/srv" }],
        folderProjects: [],
        refresh: () => undefined,
      }}
    >
      <VitalsModule
        serverUrl="http://127.0.0.1:4000"
        subject={{ mode: "code", threadId: "t", projectId: "p1" as never }}
      />
    </ServerCodeProjectsContext.Provider>,
  );
  await waitFor(() =>
    expect(
      screen.getByText("This server does not report its load. Vitals needs a Linux server."),
    ).toBeVisible(),
  );
});

it("reads no host while the server Project catalog has not answered, instead of showing this computer's load", async () => {
  const fetchMock = vi.fn(async (_input: RequestInfo | URL) => Response.json(snapshot()));
  vi.stubGlobal("fetch", fetchMock);
  render(
    <ServerCodeProjectsContext.Provider
      value={{ catalog: "failed", projects: [], folderProjects: [], refresh: () => undefined }}
    >
      <VitalsModule
        serverUrl="http://127.0.0.1:4000"
        subject={{ mode: "code", threadId: "t", projectId: "p1" as never }}
      />
    </ServerCodeProjectsContext.Provider>,
  );
  expect(
    await screen.findByText(
      "Could not read server Projects, so where this thread runs is unknown.",
    ),
  ).toBeVisible();
  expect(fetchMock).not.toHaveBeenCalled();
});

it("keeps the charts' readings when the tool is left and opened again", async () => {
  const at = (secondsAgo: number) => new Date(Date.now() - secondsAgo * 1_000).toISOString();
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(snapshot({ sampledAt: at(20) }))),
  );
  const tool = () => (
    <VitalsModule serverUrl="http://127.0.0.1:4000" subject={{ mode: "code", threadId: "t" }} />
  );
  const first = render(tool());
  await waitFor(() => expect(screen.getByText("54%")).toBeVisible());
  first.unmount();

  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json(snapshot({ cpuPercent: 31, sampledAt: at(0) }))),
  );
  render(tool());
  // What was read before is there at once, and the next reading joins it.
  expect(screen.getByText("54%")).toBeVisible();
  await waitFor(() => expect(screen.getByRole("img", { name: "CPU in use, 31%" })).toBeVisible());
});
