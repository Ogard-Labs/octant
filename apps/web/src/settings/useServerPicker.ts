import type { ShieldServer } from "@octant/contracts/shield-servers";
import { createContext, useContext } from "react";
import { useDisplayNumbers } from "../privacy/displayMask";

/** The registry, setup guide and Project bindings share one set of labels on this page. */
export const ServerNumbersContext = createContext<ReadonlyMap<string, number> | undefined>(
  undefined,
);

export function useServerPicker(servers: ReadonlyArray<ShieldServer> = []) {
  const registry = useContext(ServerNumbersContext);
  const local = useDisplayNumbers(servers.map((server) => server.serverId));
  // Each picker reads independently. Keep its option values stable even if
  // the registry finishes later or has numbered discovered hosts too.
  const serverName = (id: string, original: string) => {
    if (!local) return original;
    const number = (registry ?? local).get(id);
    return number === undefined ? `Unlisted server ${local.get(id) ?? "••••"}` : `Server ${number}`;
  };
  const optionId = (id: ShieldServer["serverId"]) => (local ? String(local.get(id)) : id);
  return {
    serverName,
    optionId,
    options: servers.map((server) => ({
      id: optionId(server.serverId),
      label: serverName(server.serverId, `${server.user}@${server.alias}`),
    })),
    serverForOption: (value: string) =>
      servers.find((server) => optionId(server.serverId) === value),
  };
}
