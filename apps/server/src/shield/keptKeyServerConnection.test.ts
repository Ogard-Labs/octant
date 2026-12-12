import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import type {
  ServerAddress,
  ServerCall,
  ServerCallInput,
  ServerStream,
  ServerStreamInput,
} from "../serverProjects/serverConnection";
import { keptKeyServerConnection, type FullServerConnection } from "./keptKeyServerConnection";

const ran: ServerCall = {
  status: "ran",
  exitCode: 0,
  output: Buffer.from("ok"),
  truncated: false,
  errorOutput: "",
};
const call: ServerCallInput = { script: "true", timeoutMs: 1_000, maxOutputBytes: 1_024 };
const servers = [
  {
    serverId: "11111111-1111-4111-8111-111111111111",
    alias: "devbox",
    user: "me",
    signIn: "octant-key",
  },
  { serverId: "22222222-2222-4222-8222-222222222222", alias: "web-1", user: "me", signIn: "agent" },
];
const keys = {
  publicKey: vi.fn(async () => "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIA== octant"),
  signLogin: vi.fn(async () => undefined),
};

describe("kept-key server connection", () => {
  it("sign in to a server registered with a kept key through that key alone, not the person's agent", async () => {
    const seen: ServerCallInput[] = [];
    const open: boolean[] = [];
    const run = vi.fn(async (_server: unknown, input: ServerCallInput) => {
      seen.push(input);
      // The key's socket is open while the call runs.
      open.push(input.identityAgent === undefined ? false : existsSync(input.identityAgent));
      return ran;
    });
    const connection = keptKeyServerConnection({
      connection: { run },
      servers: () => servers,
      keys,
    });

    expect(await connection.run({ alias: "devbox", user: "me" }, call)).toBe(ran);
    expect(keys.publicKey).toHaveBeenCalledWith(servers[0]?.serverId);
    const socket = seen[0]?.identityAgent;
    expect(socket).toBeDefined();
    expect(socket).toContain("/octant-ssh-key-");
    expect(open[0]).toBe(true);
    expect(existsSync(socket ?? "")).toBe(false);

    await connection.run({ alias: "web-1", user: "me" }, call);
    expect(seen[1]?.identityAgent).toBeUndefined();
  });

  it("refuses a kept-key server when Octant holds no key for it, without trying the person's agent", async () => {
    const run = vi.fn(async () => ran);
    const connection = keptKeyServerConnection({
      connection: { run },
      servers: () => servers,
      keys: undefined,
    });

    expect(await connection.run({ alias: "devbox", user: "me" }, call)).toMatchObject({
      status: "unreachable",
      notStarted: true,
    });
    expect(run).not.toHaveBeenCalled();
  });

  it("routes long-running streams and interactive logins for octant-key servers through a scoped IdentityAgent socket and cleans it up", async () => {
    const streamInputs: ServerStreamInput[] = [];
    const streamOpenAtCall: boolean[] = [];
    const loginOptionsSeen: Array<string | undefined> = [];
    const raw: FullServerConnection = {
      run: vi.fn(async () => ran),
      openStream: vi.fn((_server: ServerAddress, input: ServerStreamInput): ServerStream => {
        streamInputs.push(input);
        streamOpenAtCall.push(
          input.identityAgent === undefined ? false : existsSync(input.identityAgent),
        );
        const stdin = new PassThrough();
        const stdout = new PassThrough();
        const stderr = new PassThrough();
        let finishExit: ((value: { readonly exitCode: number | null }) => void) | undefined;
        const exited = new Promise<{ readonly exitCode: number | null }>((resolve) => {
          finishExit = resolve;
        });
        stdin.on("data", (chunk: Buffer) => stdout.write(`echo:${chunk.toString("utf8")}`));
        stdin.on("end", () => {
          stdout.end();
          stderr.end();
          finishExit?.({ exitCode: 0 });
        });
        return {
          status: "open",
          stdin,
          stdout,
          stderr,
          pid: undefined,
          stop: () => {
            stdin.end();
          },
          exited,
        };
      }),
      loginCommand: vi.fn((_server, _remote, opts) => {
        loginOptionsSeen.push(opts?.identityAgent);
        return {
          command: "ssh",
          args:
            opts?.identityAgent === undefined ? [] : ["-o", `IdentityAgent=${opts.identityAgent}`],
          environment: {},
        };
      }),
      pinnedKnownHostsFile: vi.fn(() => undefined),
      refusal: vi.fn(() => undefined),
      subscribeConnected: vi.fn(() => () => undefined),
    };

    const connection = keptKeyServerConnection({
      connection: raw,
      servers: () => servers,
      keys,
    });

    // Stream for octant-key server carries stdin/stdout and closes the scoped socket on exit.
    const stream = connection.openStream({ alias: "devbox", user: "me" }, { script: "exec cat" });
    expect(stream.status).toBe("open");
    if (stream.status !== "open") return;
    const chunks: Buffer[] = [];
    stream.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    stream.stdin.write("hello");
    stream.stdin.end();
    expect(await stream.exited).toEqual({ exitCode: 0 });
    expect(Buffer.concat(chunks).toString("utf8")).toBe("echo:hello");
    const streamSocket = streamInputs[0]?.identityAgent;
    expect(streamSocket).toContain("/octant-ssh-key-");
    expect(streamOpenAtCall[0]).toBe(true);
    expect(existsSync(streamSocket ?? "")).toBe(false);

    // Interactive login disables person agent on base args and opens a scoped socket only in prepare().
    const login = connection.loginCommand({ alias: "devbox", user: "me" }, "exec sh -l");
    expect(login.args).toContain("IdentityAgent=none");
    expect(login.prepare).toBeDefined();
    const prepared = await login.prepare?.();
    expect(prepared).toBeDefined();
    if (prepared === undefined || "kind" in prepared) throw new Error("Expected prepared login");
    const loginSocket = loginOptionsSeen.at(-1);
    expect(loginSocket).toContain("/octant-ssh-key-");
    expect(existsSync(loginSocket ?? "")).toBe(true);
    await prepared.close();
    expect(existsSync(loginSocket ?? "")).toBe(false);

    // Without a broker, stream and prepared login fail closed without invoking raw SSH.
    const brokerless = keptKeyServerConnection({
      connection: raw,
      servers: () => servers,
      keys: undefined,
    });
    expect(
      brokerless.openStream({ alias: "devbox", user: "me" }, { script: "exec cat" }),
    ).toMatchObject({ status: "unreachable" });
    const refusedLogin = brokerless.loginCommand({ alias: "devbox", user: "me" }, "exec sh -l");
    expect(await refusedLogin.prepare?.()).toMatchObject({ kind: "refused" });
  });

  it("drains buffered stream stdout completely when the consumer is backpressured past child exit", async () => {
    const payload = Buffer.alloc(196_608, 0x61);
    const raw: FullServerConnection = {
      run: vi.fn(async () => ran),
      openStream: vi.fn((): ServerStream => {
        const stdin = new PassThrough();
        const stdout = new PassThrough();
        const stderr = new PassThrough();
        // Emit a large burst and exit immediately while the outer consumer has
        // not started reading yet (backpressured across Transform/PassThrough).
        stdout.end(payload);
        stderr.end();
        return {
          status: "open",
          stdin,
          stdout,
          stderr,
          pid: undefined,
          stop: () => undefined,
          exited: Promise.resolve({ exitCode: 0 }),
        };
      }),
      loginCommand: vi.fn(() => ({ command: "ssh", args: [], environment: {} })),
      pinnedKnownHostsFile: vi.fn(() => undefined),
      refusal: vi.fn(() => undefined),
      subscribeConnected: vi.fn(() => () => undefined),
    };

    const connection = keptKeyServerConnection({
      connection: raw,
      servers: () => servers,
      keys,
    });

    const stream = connection.openStream({ alias: "devbox", user: "me" }, { script: "exec cat" });
    expect(stream.status).toBe("open");
    if (stream.status !== "open") return;

    expect(await stream.exited).toEqual({ exitCode: 0 });
    await new Promise((resolve) => setTimeout(resolve, 40));

    const received = await new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      stream.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
      stream.stdout.once("end", () => resolve(Buffer.concat(chunks)));
      stream.stdout.once("error", reject);
    });
    expect(received.byteLength).toBe(payload.byteLength);
    expect(received.equals(payload)).toBe(true);
  });

  it("honors caller cancellation and timeout deadlines during kept-key preparation and cleans up late leases", async () => {
    // Keep socketParent short so the Unix domain socket path stays under 104 bytes on macOS.
    const socketParent = mkdtempSync(join("/tmp", "octant-kks-"));
    try {
      let notifyPublicKeyStarted: (() => void) | undefined;
      const publicKeyStarted = new Promise<void>((resolve) => {
        notifyPublicKeyStarted = resolve;
      });
      let releasePublicKey: ((value: string) => void) | undefined;
      const stalledKeys = {
        publicKey: vi.fn(
          () =>
            new Promise<string>((resolve) => {
              releasePublicKey = resolve;
              notifyPublicKeyStarted?.();
            }),
        ),
        signLogin: vi.fn(async () => undefined),
      };
      const run = vi.fn(async () => ran);
      const connection = keptKeyServerConnection({
        connection: { run },
        servers: () => servers,
        keys: stalledKeys,
        socketParent,
      });

      // Cancellation while waiting on the credential broker settles immediately.
      const abortController = new AbortController();
      const cancelledCall = connection.run(
        { alias: "devbox", user: "me" },
        { ...call, timeoutMs: 10_000, signal: abortController.signal },
      );
      await publicKeyStarted;
      abortController.abort();
      expect(await cancelledCall).toEqual({
        status: "cancelled",
        output: Buffer.alloc(0),
        truncated: false,
      });
      expect(run).not.toHaveBeenCalled();

      // A late broker response after cancellation must close and remove the agent socket directory.
      releasePublicKey?.("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIA== octant");
      await expect.poll(() => readdirSync(socketParent), { timeout: 1_000 }).toEqual([]);

      // Timeout while waiting on the credential broker settles with timed-out and cleans up late leases.
      let notifyTimedOutStarted: (() => void) | undefined;
      const timedOutStarted = new Promise<void>((resolve) => {
        notifyTimedOutStarted = resolve;
      });
      let releaseTimedOutKey: ((value: string) => void) | undefined;
      const timedOutKeys = {
        publicKey: vi.fn(
          () =>
            new Promise<string>((resolve) => {
              releaseTimedOutKey = resolve;
              notifyTimedOutStarted?.();
            }),
        ),
        signLogin: vi.fn(async () => undefined),
      };
      const timedOutConnection = keptKeyServerConnection({
        connection: { run },
        servers: () => servers,
        keys: timedOutKeys,
        socketParent,
      });
      // Start the deadline clock after the directory exists and the broker is waiting.
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      try {
        const timedOutCall = timedOutConnection.run(
          { alias: "devbox", user: "me" },
          { ...call, timeoutMs: 40 },
        );
        await timedOutStarted;
        vi.advanceTimersByTime(40);
        expect(await timedOutCall).toEqual({
          status: "timed-out",
          output: Buffer.alloc(0),
          truncated: false,
        });
      } finally {
        vi.useRealTimers();
      }
      expect(run).not.toHaveBeenCalled();
      releaseTimedOutKey?.("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIA== octant");
      await expect.poll(() => readdirSync(socketParent), { timeout: 1_000 }).toEqual([]);
    } finally {
      rmSync(socketParent, { recursive: true, force: true });
    }
  }, 3_000);
});
