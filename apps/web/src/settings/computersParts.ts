import type { SettingsOwnPart } from "./SettingsPageTabs";

/** The parts Computers & devices is read in. A window Octant manages lists no activity. */
export const COMPUTERS_PARTS = {
  devices: { id: "devices", label: "Devices" },
  connections: { id: "connections", label: "Connections" },
  sync: { id: "sync", label: "Sync & activity" },
  managedSync: { id: "sync", label: "Sync" },
} as const satisfies Readonly<Record<string, SettingsOwnPart>>;

/**
 * The parts this window's page will have. Its code is loaded as it is opened,
 * and Settings' list names them before that, so no row moves when it arrives.
 */
export function computersPartsAhead(window: {
  readonly managedInOctant: boolean;
  readonly publicLinks: boolean;
}): ReadonlyArray<SettingsOwnPart> {
  const { connections, devices, managedSync, sync } = COMPUTERS_PARTS;
  if (!window.managedInOctant) return [devices, connections, sync];
  return window.publicLinks ? [devices, connections, managedSync] : [devices, managedSync];
}
