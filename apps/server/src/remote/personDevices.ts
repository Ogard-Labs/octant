import type { SqliteConnection } from "../persistence/sqlitePort";
import { readDeviceApprovedByPerson } from "../persistence/remoteAccessProjection";

/**
 * Which paired devices are the host's own person's. One rule answers for
 * every part of the server: the person approved the device's pairing here, or
 * it is an owner device this host honors (hub and spokes, "Owner devices").
 * A part that asked the pairing record alone would judge an owner device as
 * the person on one path and as a guest on another.
 */
export interface PersonDevices {
  /**
   * Whether the device is the person's own on this host. Asked at each use,
   * never kept: an owner's standing ends when the person removes it from the
   * owner list, unticks Owners, or requires an unlock of it.
   */
  readonly isPersonDevice: (deviceId: string) => boolean;
  /** The owner half alone, for a caller that already holds the pairing record's answer. */
  readonly ownerDeviceActsAsPerson: (deviceId: string) => boolean;
  /**
   * Binds the hub side's answer. The hub services are wired after everything
   * that asks, so until they bind no device is an owner device.
   */
  readonly honorOwnerDevices: (judge: (deviceId: string) => boolean) => void;
}

export function createPersonDevices(connection: SqliteConnection): PersonDevices {
  let honored: ((deviceId: string) => boolean) | undefined;
  const ownerDeviceActsAsPerson = (deviceId: string): boolean => honored?.(deviceId) === true;
  return {
    isPersonDevice: (deviceId) =>
      readDeviceApprovedByPerson(connection, deviceId) || ownerDeviceActsAsPerson(deviceId),
    ownerDeviceActsAsPerson,
    honorOwnerDevices: (judge) => {
      honored = judge;
    },
  };
}
