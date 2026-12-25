import { CONNECT_CARRY_WINDOW_BYTES } from "@octant/contracts/octant-connect";
import { describe, expect, it } from "vitest";
import { openConnectTunnel, type ConnectRelayRoute } from "./connectTunnel";

const ADDRESS = "https://connect.example.com";
const HOST = "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a11";
const CONNECTION = "b2a5cb44-7a55-4d1d-9a30-1d8f0f9d5c22";
const OTHER = "11111111-1111-4111-8111-111111111111";

/** A Connect service the test speaks for. */
class ScriptedSocket extends EventTarget {
  static last: ScriptedSocket;
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readyState = 1;
  binaryType = "";
  readonly sent: Array<string | Uint8Array> = [];
  constructor(readonly url: string) {
    super();
    ScriptedSocket.last = this;
  }
  send(data: string | Uint8Array): void {
    this.sent.push(data);
  }
  close(): void {
    this.readyState = 3;
  }
  say(data: unknown): void {
    this.dispatchEvent(
      new MessageEvent("message", {
        data: data instanceof ArrayBuffer ? data : JSON.stringify(data),
      }),
    );
  }
}

const question = {
  kind: "challenge",
  challenge: "c".repeat(43),
  hostId: HOST,
  connectAddress: ADDRESS,
  connectionId: CONNECTION,
};

async function open(change: Partial<ConnectRelayRoute> = {}) {
  const signed: string[] = [];
  const heard: number[] = [];
  let ended = 0;
  const tunnel = openConnectTunnel(
    {
      hostId: HOST,
      open: async () => ({ address: ADDRESS, hello: "hello" }),
      admit: async (payload) => {
        signed.push(payload);
        return { signature: "s".repeat(86), deviceSpki: "k".repeat(122) };
      },
      ...change,
    },
    { data: (bytes) => heard.push(bytes.byteLength), end: () => (ended += 1) },
    ScriptedSocket as never,
  );
  await Promise.resolve();
  await Promise.resolve();
  const socket = ScriptedSocket.last;
  socket.dispatchEvent(new Event("open"));
  return { tunnel, socket, signed, heard, ended: () => ended };
}

async function carrying() {
  const opened = await open();
  opened.socket.say({ kind: "joined", connectionId: CONNECTION });
  opened.socket.say(question);
  await new Promise((resolve) => setTimeout(resolve));
  opened.socket.say({ kind: "open" });
  const tunnel = await opened.tunnel;
  if (tunnel === undefined) throw new Error("It did not open.");
  return { ...opened, tunnel };
}

describe("a device's tunnel through Octant Connect", () => {
  it("says hello, answers its own computer's question, and only then carries", async () => {
    const { tunnel, socket, signed } = await carrying();
    expect(socket.url).toBe("wss://connect.example.com/v1/relay/open");
    expect(signed).toHaveLength(1);
    tunnel.send(new Uint8Array(3));
    expect(socket.sent.map((each) => (typeof each === "string" ? each.slice(0, 16) : 3))).toEqual([
      "hello",
      '{"kind":"answer"',
      3,
    ]);
  });

  it.each([
    ["another computer", { hostId: OTHER }],
    ["another connection", { connectionId: OTHER }],
    ["another service", { connectAddress: "https://other.example.com" }],
  ])("signs nothing when asked in the name of %s", async (_what, change) => {
    const { tunnel, socket, signed } = await open();
    socket.say({ kind: "joined", connectionId: CONNECTION });
    socket.say({ ...question, ...change });
    expect(await tunnel).toBeUndefined();
    expect(signed).toEqual([]);
    expect(socket.readyState).toBe(3);
  });

  it("ends on bytes that come before the computer accepted the key", async () => {
    const { tunnel, socket, heard } = await open();
    socket.say({ kind: "joined", connectionId: CONNECTION });
    socket.say(new ArrayBuffer(8));
    expect(await tunnel).toBeUndefined();
    expect(heard).toEqual([]);
  });

  it("dials nothing while this device is not signed in", async () => {
    const before = ScriptedSocket.last;
    const tunnel = await openConnectTunnel(
      {
        hostId: HOST,
        open: async () => undefined,
        admit: async () => {
          throw new Error("not asked");
        },
      },
      { data: () => undefined, end: () => undefined },
      ScriptedSocket as never,
    );
    expect(tunnel).toBeUndefined();
    expect(ScriptedSocket.last).toBe(before);
  });

  it("closes once a service that does not answer, though the socket says error from inside close", async () => {
    const closed: Array<number | undefined> = [];
    class UnansweredSocket extends ScriptedSocket {
      override readyState = 0;
      override close(code?: number): void {
        closed.push(code);
        // As in Node: still connecting while it tells of the error.
        if (closed.length < 5) this.dispatchEvent(new Event("error"));
        this.readyState = 3;
        this.dispatchEvent(new Event("close"));
      }
    }
    const tunnel = await openConnectTunnel(
      {
        hostId: HOST,
        open: async () => ({ address: ADDRESS, hello: "hello" }),
        admit: async () => {
          throw new Error("not asked");
        },
        timeoutMs: 1,
      },
      { data: () => undefined, end: () => undefined },
      UnansweredSocket as never,
    );
    expect(tunnel).toBeUndefined();
    expect(closed).toEqual([undefined]);
  });

  it("holds what the computer has no room for, and sends it before it closes", async () => {
    const { tunnel, socket, ended } = await carrying();
    const sent = () =>
      socket.sent.reduce((sum, each) => sum + (typeof each === "string" ? 0 : each.byteLength), 0);
    tunnel.send(new Uint8Array(CONNECT_CARRY_WINDOW_BYTES + 100));
    expect(sent()).toBe(CONNECT_CARRY_WINDOW_BYTES);
    tunnel.close();
    expect(socket.readyState).toBe(1);
    socket.say({ kind: "took", bytes: CONNECT_CARRY_WINDOW_BYTES });
    expect(sent()).toBe(CONNECT_CARRY_WINDOW_BYTES + 100);
    expect(socket.readyState).toBe(3);
    expect(ended()).toBe(1);
  });

  it("ends a connection whose other side gives back room nothing was sent for", async () => {
    const { socket, ended } = await carrying();
    socket.say({ kind: "took", bytes: 1 });
    expect(ended()).toBe(1);
    expect(socket.readyState).toBe(3);
  });
});
