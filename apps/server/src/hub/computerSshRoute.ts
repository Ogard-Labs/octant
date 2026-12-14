import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { isIP } from "node:net";
import type { ComputerEndpoint } from "@octant/contracts";
import { serverSshEnvironment, type ServerConnection } from "../serverProjects/serverConnection";
import { serverStreamSshArguments, SshStdioDuplex } from "../serverProjects/serverPreviewTunnel";
import { openKeptKeyAgentForServer } from "../shield/keptKeyServerConnection";
import type { ShieldServerStore } from "../shield/shieldServerStore";
import { resolvePersonSshAgent } from "../shield/sshHostDiscovery";
import { listenerPinFromDigest } from "./hubCrypto";
import { originIsPrivate } from "./privateListenerReading";
import type { ComputerSshRoute } from "./privateRouteOrder";

// The window can only confirm an offer. It supplies no SSH arguments, destination or port.
export function installedComputerRoute(options: {
  readonly store: Pick<ShieldServerStore, "servers" | "memberComputers">;
  readonly connection: Pick<ServerConnection, "refusal" | "pinnedKnownHostsFile">;
  readonly keys: Parameters<typeof openKeptKeyAgentForServer>[0]["keys"];
  readonly sshPath?: string;
}) {
  function offer(peer: ComputerEndpoint): ComputerSshRoute | undefined {
    const matches = options.store
      .memberComputers()
      .filter(
        ({ direct }) =>
          direct?.hostId === peer.id &&
          direct.fingerprint === peer.fingerprint &&
          direct.pin === listenerPinFromDigest(peer.pin),
      );
    const installed = matches[0];
    if (!installed || matches.length !== 1) return;
    const server = options.store.servers().find((entry) => entry.serverId === installed.serverId);
    if (!server || options.connection.refusal(server) !== undefined) return;
    const ip = isIP(installed.listenAddress);
    if (!ip || installed.listenAddress.includes("%")) return;
    const address = ip === 6 ? "[" + installed.listenAddress + "]" : installed.listenAddress;
    const target = address + ":" + installed.listenPort;
    const origin = new URL("https://" + target).origin;
    if (!originIsPrivate(origin) || ![peer.origin, ...(peer.routes ?? [])].includes(origin)) return;
    const binding = createHash("sha256")
      .update(
        JSON.stringify([
          server.serverId,
          server.alias,
          server.user,
          server.signIn ?? "ssh-agent",
          origin,
          peer.id,
          peer.fingerprint,
          peer.pin,
        ]),
      )
      .digest("hex");
    return {
      binding,
      origin,
      name: server.alias,
      async dial(signal, current) {
        signal.throwIfAborted();
        if (offer(peer)?.binding !== binding) throw new Error("The server changed.");
        const lease = await openKeptKeyAgentForServer({
          server,
          servers: () => options.store.servers(),
          keys: options.keys,
          signal,
        });
        if (lease.kind === "missing-key") throw new Error("The server sign-in is unavailable.");
        const close = () => {
          if (lease.kind === "kept-key") void lease.close().catch(() => undefined);
        };
        try {
          signal.throwIfAborted();
          if (
            !current() ||
            offer(peer)?.binding !== binding ||
            (server.signIn === "octant-key") !== (lease.kind === "kept-key")
          )
            throw new Error("The server changed.");
          const child = spawn(
            options.sshPath ?? "ssh",
            [
              ...serverStreamSshArguments(
                server,
                target,
                undefined,
                options.connection.pinnedKnownHostsFile(server),
                lease.kind === "kept-key" ? lease.socket : undefined,
              ),
            ],
            {
              env: serverSshEnvironment(process.env, resolvePersonSshAgent().socket),
              stdio: ["pipe", "pipe", "pipe"],
            },
          );
          child.stderr.resume();
          const stream = new SshStdioDuplex(child, () => {});
          child.once("error", () => stream.destroy());
          child.once("close", () => {
            close();
            stream.destroy();
          });
          stream.once("close", () => {
            if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
          });
          return stream;
        } catch (error) {
          close();
          throw error;
        }
      },
    };
  }
  return offer;
}
