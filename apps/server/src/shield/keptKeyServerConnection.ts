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
}): Promise<KeptKeyAgentLease> {
  const registered = findKeptKeyServer(options.servers, options.server);
  if (registered === undefined) return { kind: "person-agent" };
  if (options.keys === undefined) {
    return { kind: "missing-key", message: missingKeyMessage(options.server) };
  }
  const folder = await mkdtemp(join(options.socketParent ?? "/tmp", "octant-ssh-key-"));
  try {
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
    const lease = await openKeptKeyAgentForServer({
      server,
      servers: options.servers,
      keys: options.keys,
      socketParent: options.socketParent,
    });
    if (lease.kind === "person-agent") return options.connection.run(server, input);
    if (lease.kind === "missing-key") {
      return { status: "unreachable", message: lease.message, notStarted: true };
    }
    try {
      return await options.connection.run(server, { ...input, identityAgent: lease.socket });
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
  let stopInner = () => {
    if (stdin.readableLength === 0) abortedBeforeStart = true;
    stdin.end();
  };
  const stop = () => {
    if (stopped) return;
    stopped = true;
    stopInner();
    releaseTimer = setTimeout(() => {
      stdout.destroy();
      stderr.destroy();
    }, STREAM_RELEASE_GRACE_MS);
    releaseTimer.unref();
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
      clearTimeout(releaseTimer);
      stdin.unpipe();
      if (inner !== undefined) {
        inner.stdout.unpipe(stdout);
        inner.stderr.unpipe(stderr);
      }
      if (!stdout.writableEnded && !stdout.destroyed) stdout.end();
      if (!stderr.writableEnded && !stderr.destroyed) stderr.end();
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
