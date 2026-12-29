import { describe, expect, it } from "vitest";
import type { MobileRemoteTransport, MobileUsageAccount } from "@octant/client-runtime";
import {
  createNativeUsageWidgetPort,
  createUsageWidgetPreference,
  createUsageWidgetPublisher,
  readUsageForWidget,
  usageWidgetHostRead,
  type UsageWidgetHostRead,
  type UsageWidgetPort,
} from "./usageWidget";
import type { UsageWidgetSnapshotV1 } from "./usageWidgetSnapshot";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    values,
    async getItem(key: string) {
      return values.get(key) ?? null;
    },
    async setItem(key: string, value: string) {
      values.set(key, value);
    },
    async deleteItem(key: string) {
      values.delete(key);
    },
  };
}

/** Stands in for the App Group file: what the port wrote, and whether it is there. */
function recordingPort() {
  const calls: Array<
    { readonly kind: "write"; readonly json: string } | { readonly kind: "clear" }
  > = [];
  let file: UsageWidgetSnapshotV1 | undefined;
  const port: UsageWidgetPort = {
    supported: true,
    async write(json) {
      calls.push({ kind: "write", json });
      file = JSON.parse(json) as UsageWidgetSnapshotV1;
      return true;
    },
    async clear() {
      calls.push({ kind: "clear" });
      file = undefined;
      return true;
    },
  };
  return { port, calls, file: () => file };
}

const ACCOUNT: MobileUsageAccount = {
  providerInstanceId: "acct-1",
  state: "windows",
  rows: [{ window: "five-hour", name: "5-hour", usedPercent: 30, level: "ok" }],
};

function hostRead(label: string): UsageWidgetHostRead {
  return [
    {
      label,
      accounts: [ACCOUNT],
      names: new Map([["acct-1", { displayName: "Work", driverKind: "codex" }]]),
    },
  ];
}

function setup() {
  const recorder = recordingPort();
  const storage = memoryStorage();
  let clock = new Date("2026-12-14T12:00:00.000Z");
  const publisher = createUsageWidgetPublisher({
    port: recorder.port,
    preference: createUsageWidgetPreference(storage),
    now: () => clock,
  });
  return {
    ...recorder,
    storage,
    publisher,
    advance(ms: number) {
      clock = new Date(clock.getTime() + ms);
    },
  };
}

describe("usage widget publisher", () => {
  it("is off by default and writes nothing about usage while off", async () => {
    const { publisher, calls, storage } = setup();
    expect(await publisher.isOn()).toBe(false);
    await publisher.publish({ hostIds: ["h1"], reads: new Map([["h1", hostRead("Studio Mac")]]) });
    await publisher.dropHosts(["h1"]);
    expect(calls).toEqual([]);
    expect(storage.values.size).toBe(0);
  });

  it("writes the snapshot from the Usage screen's reads once it is on", async () => {
    const { publisher, file } = setup();
    await publisher.setOn(true);
    await publisher.publish({ hostIds: ["h1"], reads: new Map([["h1", hostRead("Studio Mac")]]) });
    expect(file()).toEqual({
      version: 1,
      updatedAt: "2026-12-14T12:00:00.000Z",
      computers: [
        {
          label: "Studio Mac",
          accounts: [
            {
              provider: "Codex",
              label: "Work",
              windows: [{ name: "5-hour", share: "30% used", fraction: 0.3 }],
            },
          ],
        },
      ],
    });
  });

  it("deletes the snapshot when the person turns it off", async () => {
    const { publisher, calls, file } = setup();
    await publisher.setOn(true);
    await publisher.publish({ hostIds: ["h1"], reads: new Map([["h1", hostRead("Studio Mac")]]) });
    await publisher.setOn(false);
    expect(file()).toBeUndefined();
    expect(calls.at(-1)).toEqual({ kind: "clear" });
    expect(await publisher.isOn()).toBe(false);
  });

  it("drops a removed computer's rows and keeps the others", async () => {
    const { publisher, file } = setup();
    await publisher.setOn(true);
    await publisher.publish({
      hostIds: ["h1", "h2"],
      reads: new Map([
        ["h1", hostRead("Studio Mac")],
        ["h2", hostRead("Linux Box")],
      ]),
    });
    await publisher.dropHosts(["h1"]);
    expect(file()?.computers.map((computer) => computer.label)).toEqual(["Linux Box"]);
  });

  it("deletes the snapshot when a computer is removed before this session read any", async () => {
    const { publisher, calls } = setup();
    await publisher.setOn(true);
    await publisher.dropHosts(["h1"]);
    expect(calls).toEqual([{ kind: "clear" }]);
  });

  it("keeps a computer that could not be read and dates the snapshot by its older read", async () => {
    const { publisher, file, advance } = setup();
    await publisher.setOn(true);
    await publisher.publish({
      hostIds: ["h1", "h2"],
      reads: new Map([
        ["h1", hostRead("Studio Mac")],
        ["h2", hostRead("Linux Box")],
      ]),
    });
    advance(60_000);
    await publisher.publish({
      hostIds: ["h1", "h2"],
      reads: new Map([
        ["h1", hostRead("Studio Mac")],
        ["h2", undefined],
      ]),
    });
    expect(file()?.computers.map((computer) => computer.label)).toEqual([
      "Studio Mac",
      "Linux Box",
    ]);
    expect(file()?.updatedAt).toBe("2026-12-14T12:00:00.000Z");
  });

  it("drops a computer that has left the paired list on the next write", async () => {
    const { publisher, file } = setup();
    await publisher.setOn(true);
    await publisher.publish({
      hostIds: ["h1", "h2"],
      reads: new Map([
        ["h1", hostRead("Studio Mac")],
        ["h2", hostRead("Linux Box")],
      ]),
    });
    await publisher.publish({ hostIds: ["h2"], reads: new Map([["h2", undefined]]) });
    expect(file()?.computers.map((computer) => computer.label)).toEqual(["Linux Box"]);
  });
});

describe("usage widget host reads", () => {
  it("keeps no rows for a computer that stops sharing usage with this phone", async () => {
    const { publisher, file } = setup();
    await publisher.setOn(true);
    await publisher.publish({
      hostIds: ["h1", "h2"],
      reads: new Map([
        ["h1", hostRead("Studio Mac")],
        ["h2", hostRead("Linux Box")],
      ]),
    });
    await publisher.publish({
      hostIds: ["h1", "h2"],
      reads: new Map([
        ["h1", usageWidgetHostRead("Studio Mac", { usage: { status: "refused" } })],
        ["h2", hostRead("Linux Box")],
      ]),
    });
    expect(file()?.computers.map((computer) => computer.label)).toEqual(["Linux Box"]);
  });

  it("keeps the last rows of a computer out of reach", () => {
    expect(
      usageWidgetHostRead("Studio Mac", {
        usage: { status: "unavailable", message: "The computer could not be reached." },
      }),
    ).toBeUndefined();
  });

  it("dates the snapshot by when the computer last read its figures", async () => {
    const { publisher, file } = setup();
    await publisher.setOn(true);
    const read = usageWidgetHostRead("Studio Mac", {
      usage: {
        status: "read",
        accounts: [ACCOUNT],
        names: new Map(),
        refreshedAt: "2026-12-14T11:40:00.000Z",
      },
    });
    await publisher.publish({ hostIds: ["h1"], reads: new Map([["h1", read]]) });
    expect(file()?.updatedAt).toBe("2026-12-14T11:40:00.000Z");
  });
});

describe("usage widget port", () => {
  const native = {
    isUsageWidgetSupported: () => true,
    writeUsageWidgetSnapshot: async () => true,
    clearUsageWidgetSnapshot: async () => true,
  };

  it("requires a native platform and a bridge that can clear private data", () => {
    expect(createNativeUsageWidgetPort(native, "web").supported).toBe(false);
    const incomplete = {
      isUsageWidgetSupported: native.isUsageWidgetSupported,
      writeUsageWidgetSnapshot: native.writeUsageWidgetSnapshot,
    };
    expect(createNativeUsageWidgetPort(incomplete, "android").supported).toBe(false);
  });

  it("is unavailable in an iOS build without the widget's App Group or module", () => {
    expect(
      createNativeUsageWidgetPort({ ...native, isUsageWidgetSupported: () => false }, "ios")
        .supported,
    ).toBe(false);
    expect(createNativeUsageWidgetPort(null, "ios").supported).toBe(false);
    expect(
      createNativeUsageWidgetPort(
        {
          isUsageWidgetSupported: () => {
            throw new Error("older module");
          },
        },
        "ios",
      ).supported,
    ).toBe(false);
  });

  it.each(["ios", "android"])(
    "publishes and clears through the %s widget bridge",
    async (platform) => {
      const port = createNativeUsageWidgetPort(native, platform);
      expect(port.supported).toBe(true);
      expect(await port.write("{}")).toBe(true);
      expect(await port.clear()).toBe(true);
    },
  );
});

describe("readUsageForWidget", () => {
  it("only reads, never asking a computer to refresh its usage", async () => {
    const requests: Array<{ readonly method: string; readonly path: string }> = [];
    const transport: MobileRemoteTransport = {
      hostId: "h1",
      authenticatedFetch: async (request) => {
        requests.push({ method: request.method ?? "GET", path: request.path });
        if (request.path === "/api/provider-usage-limits") {
          return Response.json({
            updatedAt: "2026-12-14T12:00:00.000Z",
            entries: [],
          });
        }
        return Response.json({}, { status: 404 });
      },
    } as MobileRemoteTransport;

    await readUsageForWidget({
      hosts: [{ hostId: "h1", label: "Studio Mac" }],
      transportForHost: () => transport,
    });

    expect(requests.length).toBeGreaterThan(0);
    expect(requests.some((request) => request.path.includes("/refresh"))).toBe(false);
    expect(requests.every((request) => request.method === "GET")).toBe(true);
  });
});
