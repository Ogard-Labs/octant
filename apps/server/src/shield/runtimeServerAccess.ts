import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ShieldServer } from "@octant/contracts/shield-servers";
import { openRuntimeServerAgent, type RuntimeAgentServer } from "./runtimeServerAgent";
import {
  knownHostLineFor,
  readKnownHostLines,
  resolveWithPersonConfig,
  sshConfigEntry,
  writeSshWrappers,
  type ResolvedServer,
} from "./serverSshAccess";
import { hostKeyOfKnownHostLine } from "./sshSessionBind";
import type { ServerSshKeys } from "./sshKeyBrokerClient";

/**
 * How a provider runtime's own commands reach the Project's registered
 * servers below Full access. Canonical: docs/design/shield.md § Octant Shield
 * (provider runtimes' own commands).
 *
 * The runtime gets, for the life of its launch, a private folder it reads and
 * cannot write: an SSH config naming each registered server by its alias at
 * the address the person's own `ssh -G` resolves, with the registered user,
 * the host keys the person's known-hosts files record, and forwarding, proxy
 * commands, and local commands off; `ssh`, `scp`, and `rsync` wrappers that
 * use it, first on `PATH`; and an agent socket that signs a login only on a
 * connection bound to one of those servers' host keys. Reaching the address
 * is the runtime's own network: open while Network limits are off.
 */

export interface RuntimeServerAccess {
  /** The private folder: a read root for the launch. */
  readonly folder: string;
  /** The wrappers, to go first on the launch's `PATH`. */
  readonly binDirectory: string;
  /** The launch's `SSH_AUTH_SOCK` when confined. */
  readonly agentSocket: string;
  /**
   * Set in `"full-access"` mode: registered aliases pin `IdentityAgent` in
   * their own `Host` blocks, while `SSH_AUTH_SOCK` stays untouched so
   * unregistered hosts and `git` over SSH still reach the person's agent.
   */
  readonly preservePersonAuthSock?: boolean | undefined;
  readonly close: () => Promise<void>;
}

export interface RuntimeServerAccessOptions {
  readonly personAgentSocket: () => string | undefined;
  readonly keys?: Pick<ServerSshKeys, "publicKey" | "signLogin"> | undefined;
  readonly resolve?: (alias: string) => Promise<ResolvedServer | undefined>;
  readonly knownHostLines?: (
    hostKeyName: string,
    files: ReadonlyArray<string>,
  ) => Promise<ReadonlyArray<string>>;
  readonly socketParent?: string;
  /**
   * `"confined"` (default) restricts SSH config to registered servers alone.
   * `"full-access"` puts registered `Host` blocks first and appends
   * `Host * !<alias>...` + `Include ~/.ssh/config` so unregistered hosts and
   * `git` over SSH continue using the person's config and agent.
   */
  readonly mode?: "confined" | "full-access" | undefined;
}

type AccessServer = Pick<ShieldServer, "serverId" | "alias" | "user" | "signIn">;

/** A name or address `ssh -G` printed that a config line can carry as it is. */
const PLAIN_HOSTNAME = /^[A-Za-z0-9._:-]+$/;

/**
 * Opens the folder for the servers `servers()` names now. The agent reads the
 * list again at each connection, so a server removed while the runtime runs
 * signs nothing more; one added later is reached from the next launch.
 */
export async function openRuntimeServerAccess(
  servers: () => ReadonlyArray<AccessServer>,
  options: RuntimeServerAccessOptions,
): Promise<RuntimeServerAccess | undefined> {
  const mode = options.mode ?? "confined";
  const now = servers();
  if (now.length === 0) return undefined;
  const resolve = options.resolve ?? resolveWithPersonConfig;
  const knownHostLines = options.knownHostLines ?? readKnownHostLines;
  const preparedEntries = await Promise.all(
    now.map(async (server) => {
      const resolved = await resolve(server.alias).catch(() => undefined);
      // A jump host or proxy program would run a program the runtime chose;
      // that server gets no entry, as it gets no relay for a harness command.
      if (resolved === undefined || resolved.proxied || !PLAIN_HOSTNAME.test(resolved.hostname)) {
        return undefined;
      }
      const lines = await knownHostLines(resolved.hostKeyName, resolved.knownHostsFiles).catch(
        () => [],
      );
      return { server, resolved, lines };
    }),
  );
  const prepared = preparedEntries.filter((entry) => entry !== undefined);
  if (prepared.length === 0) return undefined;
  const octantKeys = new Map<string, Buffer>();
  for (const { server } of prepared) {
    if (server.signIn !== "octant-key" || options.keys === undefined) continue;
    const line = await options.keys.publicKey(String(server.serverId));
    if (line !== undefined) {
      octantKeys.set(String(server.serverId), Buffer.from(line.split(" ")[1] ?? "", "base64"));
    }
  }
  const agentServers = (): ReadonlyArray<RuntimeAgentServer> => {
    // A server keeps signing only while its registration reads as it did
    // when the folder was written: a changed user, alias, or sign-in keeps
    // its id, so the id alone would carry the old authority on.
    const current = servers();
    const unchanged = (server: AccessServer) =>
      current.some(
        (now) =>
          String(now.serverId) === String(server.serverId) &&
          now.alias === server.alias &&
          now.user === server.user &&
          (now.signIn ?? "ssh-agent") === (server.signIn ?? "ssh-agent"),
      );
    return prepared.flatMap(({ server, resolved, lines }) =>
      unchanged(server)
        ? [
            {
              serverId: String(server.serverId),
              user: server.user,
              hostKeys: lines.flatMap((line) => {
                const key = hostKeyOfKnownHostLine(line);
                return key === undefined ? [] : [key];
              }),
              // A server registered to sign in with Octant's key never signs
              // in with the person's agent, here as for a harness command.
              ...(server.signIn === "octant-key"
                ? {
                    octantKey: octantKeys.get(String(server.serverId)) ?? Buffer.alloc(0),
                    octantOnly: true,
                  }
                : resolved.identityAgent === undefined
                  ? {}
                  : { upstreamAgentSocket: resolved.identityAgent }),
            },
          ]
        : [],
    );
  };
  const agent = await openRuntimeServerAgent({
    servers: async () => agentServers(),
    personAgentSocket: options.personAgentSocket,
    signWithOctantKey: async (serverId, data) => options.keys?.signLogin(serverId, data),
    ...(options.socketParent === undefined ? {} : { socketParent: options.socketParent }),
  });
  if (agent === undefined) return undefined;
  try {
    const folder = agent.socketDirectory;
    if (/["'\\$`\s]/.test(folder)) throw new Error("The folder cannot be written into a config.");
    const binDirectory = join(folder, "bin");
    await mkdir(binDirectory, { mode: 0o700 });
    const knownHosts = prepared.flatMap(({ server, lines }) =>
      lines.flatMap((line) => {
        const rewritten = knownHostLineFor(server.alias, line);
        return rewritten === undefined ? [] : [rewritten];
      }),
    );
    await writeFile(join(folder, "known_hosts"), `${knownHosts.join("\n")}\n`, { mode: 0o600 });
    const entries = prepared.map(({ server, resolved }) =>
      sshConfigEntry(server, resolved.hostname, resolved.port, folder, agent.socketPath),
    );
    if (mode === "full-access") {
      // Unregistered hosts and `git` over SSH fall through to the person's own
      // config and the system SSH config (`ssh -F` skips `/etc/ssh/ssh_config`
      // unless included explicitly); negating registered aliases keeps user and
      // system directives (such as `IdentityFile`) from leaking into registered
      // server entries.
      const exclusions = prepared.map(({ server }) => `!${server.alias}`).join(" ");
      entries.push(`Host * ${exclusions}\n  Include ~/.ssh/config\n  Include /etc/ssh/ssh_config`);
    }
    await writeFile(join(folder, "config"), `${entries.join("\n")}\n`, { mode: 0o600 });
    await writeSshWrappers(binDirectory, join(folder, "config"));
    return {
      folder,
      binDirectory,
      agentSocket: agent.socketPath,
      ...(mode === "full-access" ? { preservePersonAuthSock: true } : {}),
      close: agent.close,
    };
  } catch {
    await agent.close();
    return undefined;
  }
}
