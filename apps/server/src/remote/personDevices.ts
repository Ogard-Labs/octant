import type { SqliteConnection } from "../persistence/sqlitePort";
import { readDeviceApprovedByPerson } from "../persistence/remoteAccessProjection";

/**
 * Which paired devices are the host's own person's. One rule answers for
 * every part of the server: the person approved the device's pairing.
 */
export interface PersonDevices {
  /** Whether the device is the person's own on this host. Asked at each use, never kept. */
  readonly isPersonDevice: (deviceId: string) => boolean;
}

export function createPersonDevices(connection: SqliteConnection): PersonDevices {
  return { isPersonDevice: (deviceId) => readDeviceApprovedByPerson(connection, deviceId) };
}
