import type { MachineConnectionMapInput, MachineRoutesInput } from "@octant/domain";
import { MachineConnectionsMap } from "../host/MachineConnectionsMap";

const LAN = (last: number) => `https://192.168.1.${last}:13774`;
const TAILNET = (last: number) => `https://100.101.102.${last}:13774`;

const computer = (
  id: number,
  displayName: string,
  routes: MachineRoutesInput,
  state: "ready" | "stale" = "ready",
) => ({
  hostId: `computer-${id}`,
  displayName,
  origin: routes.origins?.[0] ?? TAILNET(id),
  state,
  routes,
});

/** Computers reached each way there is, one of them not at all. */
const COMPUTERS: MachineConnectionMapInput = {
  local: {
    hostId: "local",
    displayName: "Ada's laptop",
    role: "standalone",
    listenerOrigin: TAILNET(10),
  },
  registry: [
    computer(11, "Studio", {
      origins: [LAN(11), TAILNET(11)],
      activeOrigin: LAN(11),
      connect: "standby",
    }),
    computer(12, "Workshop", { origins: [LAN(12), TAILNET(12)], activeOrigin: LAN(12) }),
    computer(13, "Build server", { activeOrigin: TAILNET(13), connect: "standby" }),
    computer(14, "Office Mac", {
      origins: [LAN(14), TAILNET(14)],
      relay: "connect",
      connect: "standby",
    }),
    computer(15, "Old laptop", { origins: [TAILNET(15)], connect: "offline" }, "stale"),
  ],
  roster: [],
};

/** The connections map in the column the Settings window gives a page. */
export function ConnectionsMapScene() {
  return (
    <main className="settings-view settings-view--paired">
      <div className="settings-view__content">
        <div className="settings-view__content-inner">
          <MachineConnectionsMap fixture={COMPUTERS} onStartDirectPairing={() => undefined} />
        </div>
      </div>
    </main>
  );
}
