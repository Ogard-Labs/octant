// Ends the group of computers this computer may still be in, on its own side,
// before any listener opens. Groups are gone, and with them the rules that held
// a device a group introduced back, so the device goes first: every such
// device is revoked here, with its sessions and push registration, and only then
// is the group's state dropped.
//
// Every step may be repeated. The state is dropped last, so a start that stopped
// half way finds the same group again and finishes it. What cannot be finished
// leaves the devices named in `refuses`, which are turned away everywhere until a
// later start succeeds. A computer that never was in a group is only read.
//
// The journal, not the state file, says whether this computer ever was in a
// group: the file may be lost, and a database restored from an older backup
// brings the group's devices back without it. A file that exists but cannot be
// read is left as it is, and nothing is withdrawn on half the facts.

import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { join } from "node:path";
import {
  GROUP_ENDED,
  GROUP_ENDED_AGGREGATE_TYPE,
  decodeGroupEnded,
  type GroupEnded,
  type GroupEndedDevice,
} from "@octant/contracts/access-activity";
import { HUB_MEMBERSHIP_CHANGED } from "@octant/contracts";
import type { StableHostId } from "@octant/contracts/remote-access";
import type { Journal } from "../persistence/journal";
import {
  readIntroducedDeviceIds,
  readStoredApprovalByPerson,
  readStoredDeviceRegistrations,
  type DeviceRegistrationProjectionRow,
} from "../persistence/remoteAccessProjection";
import type { SqliteConnection } from "../persistence/sqlitePort";
import type { PushNotificationTokenStore } from "../remote/pushNotificationTokenStore";
import {
  GROUP_ENDED_REASON,
  RemoteCredentialLifecycleService,
} from "../remoteCredentialLifecycleService";
import { holdsGroup, type HubState, type HubStateStore } from "./hubStateStore";

const HUB_MEMBERSHIP_STREAM = "hub-membership";
const ROSTER_KEY_FILE = join("hub", "roster-signing-key.pem");
const MAX_RECORDED_DEVICES = 1_024;

export interface GroupWithdrawalOptions {
  readonly state: HubStateStore;
  readonly connection: SqliteConnection;
  readonly journal: Journal;
  readonly dataDirectory: string;
  readonly pushTokens: Pick<PushNotificationTokenStore, "clear"> | undefined;
  /** Takes back a device's own new-device alert, if it still has one. */
  readonly dropAlert: (deviceId: string) => void;
  readonly hostId: () => string;
  readonly actorId: string;
  readonly uuid: () => string;
  readonly now: () => number;
  readonly warn?: (message: string) => void;
}

export interface GroupWithdrawal {
  /** `none`: nothing of a group was here. `failed`: tried, and tried again at the next start. */
  readonly status: "none" | "ended" | "failed";
  /** Whether a device must be turned away because its withdrawal could not be completed. */
  readonly refuses: (deviceId: string) => boolean;
}

const NOTHING_REFUSED = () => false;

/** Stands in for a state file that cannot be read: a group, so no public service opens. */
const UNREAD_GROUP: HubState = { hub: { enabled: true, members: [], joinTickets: [] } };

export function endLeftoverGroup(options: GroupWithdrawalOptions): GroupWithdrawal {
  let withdrawing: ReadonlySet<string> | undefined;
  const state = options.state.read();
  try {
    const wasGrouped = wasInGroup(options.connection);
    const registrations = readStoredDeviceRegistrations(options.connection);
    if (state === "unreadable") {
      // No group here: the file is read as empty, as it is anywhere else.
      if (!wasGrouped) return { status: "none", refuses: NOTHING_REFUSED };
      options.state.holdFile(UNREAD_GROUP);
      const refused = groupDeviceIds(options.connection, {}, registrations, true);
      (options.warn ?? console.warn)(
        `Octant cannot read ${join(options.dataDirectory, "hub", "hub-state.json")}, so it could not finish ending the old group of computers. The devices the group let in are refused, and changes to webhook addresses, read-only links and the public entrance last only until Octant stops. Make the file readable or move it away, then start Octant again.`,
      );
      return { status: "failed", refuses: (deviceId) => refused.has(deviceId) };
    }
    const grouped = holdsGroup(state);
    const groupDevices = groupDeviceIds(
      options.connection,
      state,
      registrations,
      grouped || wasGrouped,
    );
    withdrawing = groupDevices;
    const residue = !grouped && holdsPublicResidue(state) && wasGrouped;
    const unnamed = withdrawnButUnnamed(options.connection, registrations);
    const active = registrations.filter(
      (row) => row.state === "active" && groupDevices.has(row.device_id),
    );
    // A crash may fall between a revoke and what goes with it, so a device
    // already revoked here is looked at again; for a finished one nothing is left.
    for (const row of registrations) {
      if (row.state === "active" || row.revoked_reason !== GROUP_ENDED_REASON) continue;
      clearWhatGoesWithDevice(options, row);
    }
    if (
      !grouped &&
      !residue &&
      active.length === 0 &&
      unnamed.length === 0 &&
      state.pendingDeviceRevocations === undefined
    ) {
      return { status: "none", refuses: NOTHING_REFUSED };
    }

    const lifecycle = new RemoteCredentialLifecycleService({
      connection: options.connection,
      journal: options.journal,
      actorId: options.actorId,
      uuid: options.uuid,
      clock: () => timestamp(options),
    });
    // One device that cannot be withdrawn must not keep the others in.
    let failure: unknown;
    for (const row of active) {
      try {
        lifecycle.revokeDevice({
          commandId: options.uuid(),
          hostId: row.host_id as StableHostId,
          deviceId: row.device_id,
          reasonCode: GROUP_ENDED_REASON,
        });
        clearWhatGoesWithDevice(options, row);
      } catch (error) {
        failure ??= error;
      }
    }
    if (failure !== undefined) throw failure;

    const entranceClosed = grouped && state.publicEntrance?.enabled === true;
    const withdrawn = [
      ...unnamed,
      ...active.map((row): GroupEndedDevice => ({
        deviceId: row.device_id,
        label: nameOf(row),
      })),
    ];
    const stoodInGroup = state.link !== undefined || state.hub?.enabled === true || entranceClosed;
    if (stoodInGroup || withdrawn.length > 0) {
      recordGroupEnded(options, {
        endedAt: timestamp(options),
        stateDigest: digestOf(state),
        devices: withdrawn.slice(0, MAX_RECORDED_DEVICES),
        entranceClosed,
      });
    }
    // The key signed the group's member list. Windows keeps it in its own
    // protected store, which offers no removal; nothing reads it any more.
    rmSync(join(options.dataDirectory, ROSTER_KEY_FILE), { force: true });
    // Read again: taking back an alert above changed the file.
    options.state.save(withoutGroup(options.state.load(), grouped || residue));
    return { status: "ended", refuses: NOTHING_REFUSED };
  } catch {
    (options.warn ?? console.warn)(
      "Octant could not finish ending the old group of computers. The devices it let in are refused until the next start finishes it.",
    );
    if (state === "unreadable") options.state.holdFile(UNREAD_GROUP);
    const failed = withdrawing;
    // Without even the list, no device can be told apart from one of the group's.
    return {
      status: "failed",
      refuses: failed === undefined ? () => true : (deviceId) => failed.has(deviceId),
    };
  }
}

/**
 * Every device that has access here only because of the group. The state names
 * the ones it still knows; the journal names the rest, so a state file that was
 * lost hides none. A device paired directly, or accepted through Octant
 * Connect, has a registration of its own and is in neither.
 */
function groupDeviceIds(
  connection: SqliteConnection,
  state: HubState,
  registrations: ReadonlyArray<DeviceRegistrationProjectionRow>,
  everGrouped: boolean,
): ReadonlySet<string> {
  const ids = new Set<string>([
    ...(state.hub?.members ?? []).flatMap((member) => [
      ...(member.deviceId === undefined ? [] : [member.deviceId]),
      ...(member.windowDeviceId === undefined ? [] : [member.windowDeviceId]),
    ]),
    ...(state.link?.guestDevices ?? []).map((entry) => entry.deviceId),
    ...(state.link?.standIn?.added ?? []).map((entry) => entry.deviceId),
    ...(state.pendingDeviceRevocations ?? []),
    ...readIntroducedDeviceIds(connection),
    ...joinedDeviceIds(connection),
  ]);
  if (everGrouped) {
    // A device with no record of who let it in cannot be told from the group's.
    for (const row of registrations) {
      if (row.state !== "active" || ids.has(row.device_id)) continue;
      if (!readStoredApprovalByPerson(connection, row.device_id)) ids.add(row.device_id);
    }
  }
  return ids;
}

/** Devices that came in with a group's join code, which the journal names as the joiner itself. */
function joinedDeviceIds(connection: SqliteConnection): ReadonlyArray<string> {
  return (
    connection
      .prepare(
        `SELECT DISTINCT json_extract(payload_json, '$.actingPrincipal.deviceId') AS deviceId
         FROM event_journal
         WHERE stream = ? AND event_name = ?
           AND json_extract(payload_json, '$.change') = 'member-added'
           AND json_extract(payload_json, '$.actingPrincipal.kind') = 'remote-device'`,
      )
      .all(HUB_MEMBERSHIP_STREAM, HUB_MEMBERSHIP_CHANGED) as ReadonlyArray<{
      readonly deviceId: unknown;
    }>
  ).flatMap(({ deviceId }) => (typeof deviceId === "string" ? [deviceId] : []));
}

/** Whether the journal shows this computer was ever in a group, whatever is left of it. */
export function wasInGroup(connection: SqliteConnection): boolean {
  return (
    readIntroducedDeviceIds(connection).length > 0 ||
    connection
      .prepare(
        `SELECT 1 FROM event_journal WHERE stream = ? AND event_name = ?
         AND json_extract(payload_json, '$.change') IN
           ('hub-role-enabled', 'joined-hub', 'member-added', 'roster-accepted', 'guest-admitted',
            'stand-in-started', 'hub-promoted', 'new-hub-accepted') LIMIT 1`,
      )
      .get(HUB_MEMBERSHIP_STREAM, HUB_MEMBERSHIP_CHANGED) !== undefined
  );
}

/** What a group's entrance left behind; a computer serving its own names itself. */
function holdsPublicResidue(state: HubState): boolean {
  return (
    state.publicEntrance?.localHostId === undefined &&
    (state.publicEntrance?.enabled === true ||
      state.webhookHub !== undefined ||
      state.visitorHub !== undefined ||
      state.visitors !== undefined ||
      state.relayHub !== undefined ||
      state.relays !== undefined)
  );
}

function clearWhatGoesWithDevice(
  options: GroupWithdrawalOptions,
  row: DeviceRegistrationProjectionRow,
): void {
  options.pushTokens?.clear({
    hostId: row.host_id,
    deviceId: row.device_id,
    reason: "device-revoked",
    now: timestamp(options),
  });
  options.dropAlert(row.device_id);
}

/** Devices a stopped start withdrew before it could write down which. */
function withdrawnButUnnamed(
  connection: SqliteConnection,
  registrations: ReadonlyArray<DeviceRegistrationProjectionRow>,
): ReadonlyArray<GroupEndedDevice> {
  const withdrawn = registrations.filter(
    (row) => row.state !== "active" && row.revoked_reason === GROUP_ENDED_REASON,
  );
  if (withdrawn.length === 0) return [];
  const named = new Set(
    readGroupEndings(connection).flatMap((ended) => ended.devices.map((device) => device.deviceId)),
  );
  return withdrawn
    .filter((row) => !named.has(row.device_id))
    .map((row) => ({ deviceId: row.device_id, label: nameOf(row) }));
}

function readGroupEndings(connection: SqliteConnection): ReadonlyArray<GroupEnded> {
  return (
    connection
      .prepare("SELECT payload_json FROM event_journal WHERE stream = ? AND event_name = ?")
      .all(GROUP_ENDED_AGGREGATE_TYPE, GROUP_ENDED) as ReadonlyArray<{
      readonly payload_json: string;
    }>
  ).map((row) => decodeGroupEnded(JSON.parse(row.payload_json)));
}

function recordGroupEnded(options: GroupWithdrawalOptions, ended: GroupEnded): void {
  if (
    ended.devices.length === 0 &&
    readGroupEndings(options.connection).some(
      (earlier) => earlier.stateDigest === ended.stateDigest,
    )
  ) {
    return;
  }
  const aggregateId = options.hostId();
  const head = options.connection
    .prepare("SELECT aggregate_version FROM aggregate_heads WHERE stream = ? AND aggregate_id = ?")
    .get(GROUP_ENDED_AGGREGATE_TYPE, aggregateId) as
    | { readonly aggregate_version: number }
    | undefined;
  options.journal.append({
    aggregate: { aggregateType: GROUP_ENDED_AGGREGATE_TYPE, aggregateId },
    expectedVersion: head?.aggregate_version ?? 0,
    events: [
      {
        eventId: options.uuid(),
        eventName: GROUP_ENDED,
        eventVersion: 1,
        correlationId: options.uuid(),
        actor: { kind: "system", actorId: options.actorId },
        occurredAt: ended.endedAt,
        payload: decodeGroupEnded(ended),
      },
    ],
  });
}

/**
 * The state with the group gone. Direct links, device alerts and this
 * computer's own webhook addresses stay. Those addresses answer nobody until
 * the person turns the public entrance on again, since that was the group's.
 * Its own visitor links and the devices let through the relay go with it.
 */
function withoutGroup(state: HubState, closeEntrance: boolean): HubState {
  const {
    hub,
    link: _link,
    pendingDeviceRevocations: _pending,
    ownerUnlockBeforePairedMerge: _mergeUnlock,
    ownerUnlockPerApprovalAnswer: _answerUnlock,
    ...own
  } = state;
  const kept: HubState = {
    ...own,
    ...(hub?.directPush === undefined
      ? {}
      : { hub: { enabled: false, members: [], joinTickets: [], directPush: hub.directPush } }),
  };
  if (!closeEntrance) return kept;
  const { publicEntrance, ...rest } = withoutPublicResidue(kept);
  return {
    ...rest,
    ...(publicEntrance === undefined
      ? {}
      : {
          publicEntrance: {
            enabled: false,
            ...(publicEntrance.port === undefined ? {} : { port: publicEntrance.port }),
            // Kept so the entrance knows which front it still has to turn off.
            ...(publicEntrance.funnel === undefined ? {} : { funnel: publicEntrance.funnel }),
            ...(publicEntrance.fronts === undefined ? {} : { fronts: publicEntrance.fronts }),
            ...(publicEntrance.ownFrontOrigin === undefined
              ? {}
              : { ownFrontOrigin: publicEntrance.ownFrontOrigin }),
          },
        }),
  };
}

/**
 * The state without what an entrance served for a group: other computers'
 * addresses and links, this computer's own visitor links, and which devices the
 * relay let through. The person allowed all of it for the group's entrance, so
 * none of it opens again by itself. This computer's own webhook addresses stay,
 * and are published again once its entrance is on.
 */
export function withoutPublicResidue(state: HubState): HubState {
  const {
    webhookHub: _webhookHub,
    visitorHub: _visitorHub,
    visitors: _visitors,
    relayHub: _relayHub,
    relays: _relays,
    webhooks,
    ...rest
  } = state;
  return {
    ...rest,
    ...(webhooks === undefined ? {} : { webhooks: { ...webhooks, unpublished: true as const } }),
  };
}

function digestOf(state: HubState): string {
  return createHash("sha256")
    .update(JSON.stringify([state.hub ?? null, state.link ?? null]))
    .digest("hex");
}

function nameOf(row: DeviceRegistrationProjectionRow): string {
  const name = String(row.device_label).slice(0, 256);
  return name === "" ? "Unnamed device" : name;
}

function timestamp(options: Pick<GroupWithdrawalOptions, "now">): string {
  return new Date(options.now()).toISOString();
}
