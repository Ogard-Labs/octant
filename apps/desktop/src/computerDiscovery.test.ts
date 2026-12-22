import { describe, expect, it, vi } from "vitest";
import type { HostHelloV1 } from "@octant/contracts/remote-access";
import {
  discoverComputers,
  readTailscaleStatus,
  tailscaleCommandPaths,
  type RunTailscale,
} from "./computerDiscovery";

const HOST_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_HOST_ID = "22222222-2222-4222-8222-222222222222";
const ORIGIN = "https://100.64.0.2:8443";

function tailnet(addresses: ReadonlyArray<string>) {
  return async () => ({
    status: "read" as const,
    text: JSON.stringify({
      BackendState: "Running",
      MagicDNSSuffix: "example.ts.net",
      Self: { UserID: 1 },
      Peer: Object.fromEntries(
        addresses.map((address) => [
          address,
          { UserID: 1, Online: true, OS: "macOS", TailscaleIPs: [address] },
        ]),
      ),
    }),
  });
}

function hello(overrides: Partial<Record<keyof HostHelloV1, string>> = {}): HostHelloV1 {
  return {
    hostId: HOST_ID,
    displayName: "Studio Mac",
    remoteOrigin: ORIGIN,
    ...overrides,
  } as unknown as HostHelloV1;
}

/** The answers of the computers that run Octant, by origin. */
function answering(hellos: Readonly<Record<string, HostHelloV1>>) {
  return async (origin: string) => hellos[origin];
}

describe("looking for my computers on Tailscale", () => {
  it("lists the ones that answer, on either usual port, by name", async () => {
    const outcome = await discoverComputers({
      isPaired: () => false,
      readStatus: tailnet(["100.64.0.2", "100.64.0.3", "100.64.0.4"]),
      ask: answering({
        "https://100.64.0.2:8443": hello({ displayName: "Studio Mac" }),
        "https://100.64.0.4:13774": hello({
          displayName: "Build server",
          hostId: OTHER_HOST_ID,
          remoteOrigin: "https://100.64.0.4:13774",
        }),
      }),
    });

    expect(outcome).toEqual({
      status: "searched",
      computers: [
        { origin: "https://100.64.0.4:13774", displayName: "Build server" },
        { origin: "https://100.64.0.2:8443", displayName: "Studio Mac" },
      ],
      asked: 3,
      alreadyPaired: 0,
      leftOut: 0,
    });
  });

  it("does not ask a computer it is paired with, and does not list one paired at another address", async () => {
    const ask = vi.fn(
      answering({ "https://100.64.0.3:8443": hello({ remoteOrigin: "https://100.64.0.3:8443" }) }),
    );

    const outcome = await discoverComputers({
      isPaired: ({ origin, hostId }) => origin === ORIGIN || hostId === HOST_ID,
      readStatus: tailnet(["100.64.0.2", "100.64.0.3"]),
      ask,
    });

    expect(outcome).toEqual({
      status: "searched",
      computers: [],
      asked: 1,
      alreadyPaired: 2,
      leftOut: 0,
    });
    expect(ask.mock.calls.map(([origin]) => origin)).toEqual([
      "https://100.64.0.3:13774",
      "https://100.64.0.3:8443",
    ]);
  });

  it("keeps going when one computer fails", async () => {
    const outcome = await discoverComputers({
      isPaired: () => false,
      readStatus: tailnet(["100.64.0.2", "100.64.0.3"]),
      ask: async (origin) => {
        if (origin.startsWith("https://100.64.0.3")) throw new Error("reset");
        return origin === ORIGIN ? hello() : undefined;
      },
    });

    expect(outcome).toMatchObject({ computers: [{ displayName: "Studio Mac" }], asked: 2 });
  });

  it("asks a bounded number of computers at once", async () => {
    let open = 0;
    let most = 0;
    await discoverComputers({
      isPaired: () => false,
      readStatus: tailnet(Array.from({ length: 50 }, (_unused, index) => `100.64.1.${index}`)),
      ask: async () => {
        open += 1;
        most = Math.max(most, open);
        await new Promise((resolve) => setTimeout(resolve, 1));
        open -= 1;
        return undefined;
      },
    });

    // Sixteen computers, each on both ports.
    expect(most).toBe(32);
  });

  it.each([
    [{ status: "not-installed" }, "no-tailscale"],
    [{ status: "failed" }, "not-connected"],
    [{ status: "read", text: JSON.stringify({ BackendState: "Stopped" }) }, "not-connected"],
    [{ status: "read", text: "tailscale: usage" }, "unreadable"],
  ] as const)("asks no computer when Tailscale gives %j", async (status, reason) => {
    const ask = vi.fn();

    expect(
      await discoverComputers({ isPaired: () => false, readStatus: async () => status, ask }),
    ).toEqual({ status: "unavailable", reason });
    expect(ask).not.toHaveBeenCalled();
  });
});

describe("reading Tailscale's status", () => {
  it("runs only Tailscale's own command, as a command, without this app's environment", async () => {
    const run = vi.fn<RunTailscale>(async () => ({ status: "read", text: "{}" }));

    await readTailscaleStatus({
      platform: "darwin",
      env: { HOME: "/Users/me", PATH: "/usr/bin", OCTANT_SECRET: "s" },
      run,
    });

    expect(run.mock.calls).toEqual([
      [
        "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
        ["status", "--json"],
        { HOME: "/Users/me", PATH: "/usr/bin", TAILSCALE_BE_CLI: "1" },
      ],
    ]);
  });

  it("moves on to the next installation, and says a stopped one is not connected", async () => {
    const answers: Record<string, Awaited<ReturnType<RunTailscale>>> = {
      "/usr/bin/tailscale": { status: "failed" },
    };
    const run: RunTailscale = async (file) => answers[file] ?? { status: "not-installed" };

    expect(await readTailscaleStatus({ platform: "linux", env: {}, run })).toEqual({
      status: "failed",
    });
    answers["/usr/local/bin/tailscale"] = { status: "read", text: "{}" };
    expect(await readTailscaleStatus({ platform: "linux", env: {}, run })).toEqual({
      status: "read",
      text: "{}",
    });
  });

  it("says Tailscale is not installed when none of its places hold it", async () => {
    expect(
      await readTailscaleStatus({
        platform: "win32",
        env: { ProgramFiles: "D:\\Apps" },
        run: async () => ({ status: "not-installed" }),
      }),
    ).toEqual({ status: "not-installed" });
    expect(tailscaleCommandPaths("win32", { ProgramFiles: "D:\\Apps" })).toEqual([
      "D:\\Apps\\Tailscale\\tailscale.exe",
    ]);
  });
});
