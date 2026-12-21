import { describe, expect, it } from "vitest";
import { MAX_TAILNET_COMPUTERS_ASKED, readTailnetComputers } from "./tailnetComputers";

const ME = 1001;
const SOMEONE_ELSE = 2002;
/** Tailscale files every tagged device under one made-up user. */
const TAGGED_DEVICES = 3003;

function peer(address: string, overrides: Record<string, unknown> = {}) {
  return {
    HostName: "studio",
    DNSName: "studio.example.ts.net.",
    OS: "macOS",
    UserID: ME,
    Online: true,
    TailscaleIPs: [address, "fd7a:115c:a1e0::1"],
    ...overrides,
  };
}

function status(peers: ReadonlyArray<unknown>, overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    BackendState: "Running",
    MagicDNSSuffix: "example.ts.net",
    Self: { UserID: ME, TailscaleIPs: ["100.64.0.1"] },
    Peer: Object.fromEntries(peers.map((entry, index) => [`nodekey:${index}`, entry])),
    ...overrides,
  });
}

describe("the computers on a tailnet worth asking", () => {
  it("lists my own online computers first, then this tailnet's tagged servers", () => {
    const text = status([
      peer("100.64.0.9", {
        UserID: TAGGED_DEVICES,
        Tags: ["tag:server"],
        OS: "linux",
        DNSName: "build.example.ts.net.",
      }),
      peer("100.64.0.2"),
      peer("100.64.0.3", { OS: "windows" }),
    ]);

    expect(readTailnetComputers(text)).toEqual({
      status: "connected",
      addresses: ["100.64.0.2", "100.64.0.3", "100.64.0.9"],
      leftOut: 0,
    });
  });

  it.each([
    ["offline", { Online: false }],
    ["someone else's", { UserID: SOMEONE_ELSE }],
    ["shared to someone else", { ShareeNode: true }],
    [
      "a tagged server shared in from another tailnet",
      { UserID: TAGGED_DEVICES, Tags: ["tag:server"], DNSName: "build.other.ts.net." },
    ],
    ["an iPhone", { OS: "iOS" }],
    ["an Android phone", { OS: "android" }],
    ["without an address", { TailscaleIPs: null }],
    ["at a public address", { TailscaleIPs: ["8.8.8.8"] }],
    ["named rather than addressed", { TailscaleIPs: ["studio.example.ts.net"] }],
  ])("leaves out a computer that is %s", (_case, overrides) => {
    expect(readTailnetComputers(status([peer("100.64.0.2", overrides)]))).toEqual({
      status: "connected",
      addresses: [],
      leftOut: 0,
    });
  });

  it("uses the IPv6 address of a computer that has no IPv4 one", () => {
    const text = status([peer("fd7a:115c:a1e0::5", { TailscaleIPs: ["fd7a:115c:a1e0::5"] })]);

    expect(readTailnetComputers(text)).toMatchObject({ addresses: ["fd7a:115c:a1e0::5"] });
  });

  it("asks a bounded number and says how many it left out", () => {
    const peers = Array.from({ length: MAX_TAILNET_COMPUTERS_ASKED + 3 }, (_unused, index) =>
      peer(`100.64.1.${index}`),
    );

    const read = readTailnetComputers(status(peers));

    expect(read).toMatchObject({ status: "connected", leftOut: 3 });
    expect(read.status === "connected" ? read.addresses : []).toHaveLength(
      MAX_TAILNET_COMPUTERS_ASKED,
    );
  });

  it("reads a tailnet with no other computers", () => {
    expect(readTailnetComputers(status([], { Peer: null }))).toEqual({
      status: "connected",
      addresses: [],
      leftOut: 0,
    });
  });

  it.each(["Stopped", "NeedsLogin", "Starting", "NoState"])(
    "says Tailscale is not connected while it is %s",
    (state) => {
      expect(readTailnetComputers(status([], { BackendState: state }))).toEqual({
        status: "not-connected",
      });
    },
  );

  it.each(["", "not json", "[]", "{}", JSON.stringify({ BackendState: "Running" })])(
    "refuses text that is not a status: %j",
    (text) => {
      expect(readTailnetComputers(text)).toEqual({ status: "unreadable" });
    },
  );
});
