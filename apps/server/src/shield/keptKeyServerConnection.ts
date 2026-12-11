// Server Project calls, streams, interactive terminals, previews, and member
// installs reach a server over the host's SSH connection, which offers the
// person's own agent by default. A server registered with "A key Octant keeps"
// (`octant-key`) accepts only that key, so every SSH surface routes it through
// a short-lived scoped agent socket backed by the credential broker, never
// writing raw private keys to disk or env and never falling back to the
// person's SSH agent.

import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import type {
  ServerAddress,
  ServerCall,
  ServerCallInput,
  ServerConnection,
  ServerLoginCommand,
  ServerStream,
  ServerStreamInput,
} from "../serverProjects/serverConnection";
import { openKeyAgent } from "./sshKeyAgent";
import type { ServerSshKeys } from "./sshKeyBrokerClient";

export interface KeptKeyRegisteredServer {
  readonly serverId: string;
  readonly alias: string;
  readonly user: string;
  readonly signIn?: string | undefined;
}

export type KeptKeyAgentLease =
  | { readonly kind: "person-agent" }
  | {
      readonly kind: "kept-key";
      readonly socket: string;
      readonly close: () => Promise<void>;
    }
  | { readonly kind: "missing-key"; readonly message: string };

export type FullServerConnection = Pick<
  ServerConnection,
  "run" | "openStream" | "loginCommand" | "pinnedKnownHostsFile" | "refusal" | "subscribeConnected"
>;

/** Must match `ServerConnection.openStream`'s output-release grace so stopped streams never hang. */
const STREAM_RELEASE_GRACE_MS = 4_000;

function missingKeyMessage(server: ServerAddress): string {
  return `Octant holds no key for ${server.alias}, which signs in with a key Octant keeps. Nothing ran.`;
}

function findKeptKeyServer(
  servers: () => ReadonlyArray<KeptKeyRegisteredServer>,
  server: ServerAddress,
): KeptKeyRegisteredServer | undefined {
  const registered = servers().find(
    (entry) => entry.alias === server.alias && entry.user === server.user,
  );
  return registered?.signIn === "octant-key" ? registered : undefined;
}

/**
 * Opens a short-lived Unix agent socket offering only the broker-kept key for
 * an `octant-key` server, inside a private `/tmp/octant-ssh-key-*` directory
 * (under Seatbelt's denied `/tmp/octant-ssh-*` prefix so confined launches can
 * never reach it). Returns `person-agent` for `ssh-agent` servers and fails
 * closed with `missing-key` when no broker or key is available.
 */
export async function openKeptKeyAgentForServer(options: {
  readonly server: ServerAddress;
  readonly servers: () => ReadonlyArray<KeptKeyRegisteredServer>;
  readonly keys: Pick<ServerSshKeys, "publicKey" | "signLogin"> | undefined;
  /** A short folder for the socket: a socket path must stay under 104 bytes. */
  readonly socketParent?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<KeptKeyAgentLease> {
  const registered = findKeptKeyServer(options.servers, options.server);
  if (registered === undefined) return { kind: "person-agent" };
  if (options.keys === undefined) {
    return { kind: "missing-key", message: missingKeyMessage(options.server) };
  }
  if (options.signal?.aborted) {
    return { kind: "missing-key", message: missingKeyMessage(options.server) };
  }
  const folder = await mkdtemp(join(options.socketParent ?? "/tmp", "octant-ssh-key-"));
  try {
    if (options.signal?.aborted) {
      await rm(folder, { recursive: true, force: true });
      return { kind: "missing-key", message: missingKeyMessage(options.server) };
    }
    const socket = join(folder, "agent");
    const agent = await openKeyAgent(
      socket,
      registered.serverId,
      `octant ${options.server.alias}`,
      options.keys,
    );
    if (agent === undefined) {
      await rm(folder, { recursive: true, force: true });
      return { kind: "missing-key", message: missingKeyMessage(options.server) };
    }
    let closed: Promise<void> | undefined;
    return {
      kind: "kept-key",
      socket,
      close: () => {
        closed ??= (async () => {
          try {
            await agent.close();
          } finally {
            await rm(folder, { recursive: true, force: true });
          }
        })();
        return closed;
      },
    };
  } catch (error) {
    await rm(folder, { recursive: true, force: true });
    throw error;
  }
}

type BoundedKeptKeyLease =
  | {
      readonly kind: "lease";
      readonly lease: KeptKeyAgentLease;
      readonly remainingTimeoutMs: number;
    }
  | { readonly kind: "cancelled" }
  | { readonly kind: "timed-out" };

async function openBoundedKeptKeyLease(options: {
  readonly server: ServerAddress;
  readonly servers: () => ReadonlyArray<KeptKeyRegisteredServer>;
  readonly keys: Pick<ServerSshKeys, "publicKey" | "signLogin"> | undefined;
  readonly socketParent?: string | undefined;
  readonly signal?: AbortSignal | undefined;
  readonly timeoutMs: number;
}): Promise<BoundedKeptKeyLease> {
  if (options.signal?.aborted) return { kind: "cancelled" };
  const startedAt = Date.now();
  let settled = false;
  const prepAbort = new AbortController();
  const leasePromise = openKeptKeyAgentForServer({
    server: options.server,
    servers: options.servers,
    keys: options.keys,
    socketParent: options.socketParent,
    signal: prepAbort.signal,
  });
  // If cancellation or a deadline settles before broker preparation finishes,
  // close any late-arriving agent socket and absorb late rejections.
  void leasePromise.then(
    (lease) => {
      if (settled && lease.kind === "kept-key") void lease.close().catch(() => undefined);
    },
    () => undefined,
  );

  return await new Promise<BoundedKeptKeyLease>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      if (timer !== undefined) clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
    };
    const finish = (outcome: BoundedKeptKeyLease) => {
      if (settled) return;
      settled = true;
      if (outcome.kind !== "lease") prepAbort.abort();
      cleanup();
      resolve(outcome);
    };
    const onAbort = () => finish({ kind: "cancelled" });
    options.signal?.addEventListener("abort", onAbort, { once: true });
    if (Number.isFinite(options.timeoutMs)) {
      timer = setTimeout(() => finish({ kind: "timed-out" }), Math.max(0, options.timeoutMs));
      timer.unref();
    }
    leasePromise.then(
      (lease) => {
        if (settled) return;
        const elapsed = Date.now() - startedAt;
        if (Number.isFinite(options.timeoutMs) && elapsed >= options.timeoutMs) {
          if (lease.kind === "kept-key") void lease.close().catch(() => undefined);
          finish({ kind: "timed-out" });
          return;
        }
        const remainingTimeoutMs = Number.isFinite(options.timeoutMs)
          ? Math.max(1, options.timeoutMs - elapsed)
          : options.timeoutMs;
        finish({ kind: "lease", lease, remainingTimeoutMs });
      },
      (error: unknown) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(error);
      },
    );
  });
}

export function keptKeyServerConnection(options: {
  readonly connection: FullServerConnection;
  readonly servers: () => ReadonlyArray<KeptKeyRegisteredServer>;
  /** Absent when this host has no credential broker, so no kept key can sign. */
  readonly keys: Pick<ServerSshKeys, "publicKey" | "signLogin"> | undefined;
  /** A short folder for the socket: a socket path must stay under 104 bytes. */
  readonly socketParent?: string;
}): FullServerConnection;
export function keptKeyServerConnection(options: {
  readonly connection: {
    readonly run: (server: ServerAddress, input: ServerCallInput) => Promise<ServerCall>;
  };
  readonly servers: () => ReadonlyArray<KeptKeyRegisteredServer>;
  /** Absent when this host has no credential broker, so no kept key can sign. */
  readonly keys: Pick<ServerSshKeys, "publicKey" | "signLogin"> | undefined;
  /** A short folder for the socket: a socket path must stay under 104 bytes. */
  readonly socketParent?: string;
}): { readonly run: (server: ServerAddress, input: ServerCallInput) => Promise<ServerCall> };
export function keptKeyServerConnection(options: {
  readonly connection:
    | FullServerConnection
    | { readonly run: (server: ServerAddress, input: ServerCallInput) => Promise<ServerCall> };
  readonly servers: () => ReadonlyArray<KeptKeyRegisteredServer>;
  readonly keys: Pick<ServerSshKeys, "publicKey" | "signLogin"> | undefined;
  readonly socketParent?: string;
}):
  | FullServerConnection
  | { readonly run: (server: ServerAddress, input: ServerCallInput) => Promise<ServerCall> } {
  const run = async (server: ServerAddress, input: ServerCallInput): Promise<ServerCall> => {
    if (input.identityAgent !== undefined) {
      return options.connection.run(server, input);
    }
    if ("refusal" in options.connection) {
      const refusal = options.connection.refusal(server);
      if (refusal !== undefined) {
        return { status: "unreachable", message: refusal, notStarted: true };
      }
    }
    if (findKeptKeyServer(options.servers, server) === undefined) {
      return options.connection.run(server, input);
    }
    const prepared = await openBoundedKeptKeyLease({
      server,
      servers: options.servers,
      keys: options.keys,
      socketParent: options.socketParent,
      signal: input.signal,
      timeoutMs: input.timeoutMs,
    });
    if (prepared.kind === "cancelled") {
      return { status: "cancelled", output: Buffer.alloc(0), truncated: false };
    }
    if (prepared.kind === "timed-out") {
      return { status: "timed-out", output: Buffer.alloc(0), truncated: false };
    }
    const { lease, remainingTimeoutMs } = prepared;
    if (lease.kind === "person-agent") {
      return options.connection.run(server, { ...input, timeoutMs: remainingTimeoutMs });
    }
    if (lease.kind === "missing-key") {
      return { status: "unreachable", message: lease.message, notStarted: true };
    }
    try {
      return await options.connection.run(server, {
        ...input,
        timeoutMs: remainingTimeoutMs,
        identityAgent: lease.socket,
      });
    } finally {
      await lease.close();
    }
  };

  if (!("openStream" in options.connection)) {
    return { run };
  }
  const full = options.connection;
  return {
    run,
    openStream: (server, input) =>
      openKeptKeyStream({
        connection: full,
        server,
        input,
        servers: options.servers,
        keys: options.keys,
        socketParent: options.socketParent,
      }),
    loginCommand: (server, remoteCommand, loginOptions): ServerLoginCommand => {
      if (
        loginOptions?.identityAgent !== undefined ||
        findKeptKeyServer(options.servers, server) === undefined
      ) {
        return full.loginCommand(server, remoteCommand, loginOptions);
      }
      // Base arguments disable the person's agent so nothing can ever fall back
      // to it if a caller bypassed `prepare()`.
      const base = full.loginCommand(server, remoteCommand, { identityAgent: "none" });
      return {
        ...base,
        prepare: async () => {
          const lease = await openKeptKeyAgentForServer({
            server,
            servers: options.servers,
            keys: options.keys,
            socketParent: options.socketParent,
          });
          if (lease.kind === "missing-key") {
            return { kind: "refused", message: lease.message };
          }
          if (lease.kind === "person-agent") {
            const plain = full.loginCommand(server, remoteCommand);
            return {
              command: plain.command,
              args: plain.args,
              environment: plain.environment,
              close: async () => undefined,
            };
          }
          const signed = full.loginCommand(server, remoteCommand, { identityAgent: lease.socket });
          return {
            command: signed.command,
            args: signed.args,
            environment: signed.environment,
            close: lease.close,
          };
        },
      };
    },
    pinnedKnownHostsFile: (server, keys) => full.pinnedKnownHostsFile(server, keys),
    refusal: (server) => full.refusal(server),
    subscribeConnected: (listener) => full.subscribeConnected(listener),
  };
}

function openKeptKeyStream(options: {
  readonly connection: Pick<ServerConnection, "openStream" | "refusal">;
  readonly server: ServerAddress;
  readonly input: ServerStreamInput;
  readonly servers: () => ReadonlyArray<KeptKeyRegisteredServer>;
  readonly keys: Pick<ServerSshKeys, "publicKey" | "signLogin"> | undefined;
  readonly socketParent?: string | undefined;
}): ServerStream {
  if (options.input.identityAgent !== undefined) {
    return options.connection.openStream(options.server, options.input);
  }
  const registered = findKeptKeyServer(options.servers, options.server);
  if (registered === undefined) {
    return options.connection.openStream(options.server, options.input);
  }
  const refusal = options.connection.refusal(options.server);
  if (refusal !== undefined) return { status: "unreachable", message: refusal };
  if (options.keys === undefined) {
    return { status: "unreachable", message: missingKeyMessage(options.server) };
  }
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  stdin.on("error", () => undefined);
  let stopped = false;
  let abortedBeforeStart = false;
  let inner: Extract<ServerStream, { readonly status: "open" }> | undefined;
  let releaseTimer: ReturnType<typeof setTimeout> | undefined;
  const clearReleaseTimerIfDrained = () => {
    if ((stdout.writableEnded || stdout.destroyed) && (stderr.writableEnded || stderr.destroyed)) {
      clearTimeout(releaseTimer);
      releaseTimer = undefined;
    }
  };
  stdout.once("finish", clearReleaseTimerIfDrained);
  stdout.once("close", clearReleaseTimerIfDrained);
  stderr.once("finish", clearReleaseTimerIfDrained);
  stderr.once("close", clearReleaseTimerIfDrained);
  let stopInner = () => {
    if (stdin.readableLength === 0) abortedBeforeStart = true;
    stdin.end();
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    stopInner();
    releaseTimer = setTimeout(() => {
      if (inner !== undefined) {
        inner.stdout.unpipe(stdout);
        inner.stderr.unpipe(stderr);
      }
      stdout.destroy();
      stderr.destroy();
    }, STREAM_RELEASE_GRACE_MS);
    releaseTimer.unref();
    clearReleaseTimerIfDrained();
  };
  const exited = (async (): Promise<{ readonly exitCode: number | null }> => {
    let lease: Extract<KeptKeyAgentLease, { readonly kind: "kept-key" }> | undefined;
    try {
      const opened = await openKeptKeyAgentForServer({
        server: options.server,
        servers: options.servers,
        keys: options.keys,
        socketParent: options.socketParent,
      });
      if (opened.kind === "kept-key") lease = opened;
      if (abortedBeforeStart) {
        stdout.end();
        stderr.end();
        return { exitCode: null };
      }
      if (opened.kind === "missing-key") {
        stderr.end(`${opened.message}\n`);
        stdout.end();
        return { exitCode: 255 };
      }
      const stream = options.connection.openStream(
        options.server,
        opened.kind === "kept-key"
          ? { ...options.input, identityAgent: opened.socket }
          : options.input,
      );
      if (stream.status !== "open") {
        stderr.end(`${stream.message}\n`);
        stdout.end();
        return { exitCode: 255 };
      }
      inner = stream;
      stopInner = () => {
        stream.stop();
      };
      stdin.pipe(stream.stdin);
      stream.stdout.pipe(stdout);
      stream.stderr.pipe(stderr);
      // Preserve the pipes after child exit so buffered bytes drain cleanly to
      // backpressured consumers; end the outer stream only if the inner stream
      // closes abruptly without emitting `end`.
      stream.stdout.once("close", () => {
        if (!stream.stdout.readableEnded && !stdout.writableEnded && !stdout.destroyed) {
          stdout.end();
        }
      });
      stream.stderr.once("close", () => {
        if (!stream.stderr.readableEnded && !stderr.writableEnded && !stderr.destroyed) {
          stderr.end();
        }
      });
      if (stopped) {
        if (stdin.readableEnded) stream.stop();
        else stdin.once("end", () => stream.stop());
      }
      return await stream.exited;
    } catch {
      stdout.end();
      stderr.end();
      return { exitCode: null };
    } finally {
      stdin.unpipe();
      if (inner === undefined) {
        clearTimeout(releaseTimer);
        releaseTimer = undefined;
        if (!stdout.writableEnded && !stdout.destroyed) stdout.end();
        if (!stderr.writableEnded && !stderr.destroyed) stderr.end();
      } else {
        clearReleaseTimerIfDrained();
      }
      await lease?.close();
    }
  })();
  return {
    status: "open",
    stdin,
    stdout,
    stderr,
    pid: undefined,
    stop,
    exited,
  };
}
