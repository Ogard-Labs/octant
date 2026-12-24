// How an accepted device gets onto this computer without a pairing code, and
// how a window here gets onto another one. The asking side signs with a key
// the circle names; the computer checks that by its own copy of the circle,
// adds the device, and seals what it needs so Connect reads none of it.
// Rules: docs/design/octant-connect.md, "Accept once".

import type {
  ConnectEntryId,
  ConnectHostAccount,
  ConnectLeftBehind,
  ConnectName,
  ConnectPlatform,
} from "@octant/contracts";
import {
  CONNECT_CIRCLE_ROUTES,
  decodeConnectAddedComputer,
  decodeConnectIntroductionAnswer,
  type ConnectAddedComputer,
  type ConnectHostAddAnswer,
  type ConnectHostAddRequest,
  type ConnectIntroduction,
  type ConnectIntroductionAnswer,
  type ConnectIntroductionRefusal,
} from "@octant/contracts/octant-connect-circle";
import {
  DEFAULT_DEVICE_ACCESS_LEVEL,
  DEVICE_ACCESS_LEVELS,
  type DeviceAccessLevel,
} from "@octant/contracts/remote-access";
import {
  connectAcceptance,
  connectCameAfter,
  connectCircleComputers,
  connectIntroductionIsTimely,
  connectIntroductionText,
  connectMemberLeft,
  connectSealContext,
  connectSealedText,
  type ConnectCircle,
  type ConnectReply,
} from "@octant/domain";
import { publicKeyFingerprint, verifySignature } from "../hub/hubCrypto";
import {
  connectCircleCrypto,
  type ConnectCircleKeeper,
  type ConnectComputerIdentity,
} from "./connectCircleKeeper";
import { makeConnectSealKey, openConnectText, sealConnectText } from "./connectSeal";
import type { ConnectHostAdded } from "./connectState";

export interface ConnectPairedDevice {
  readonly deviceId: string;
  /** What it called itself when it was added. */
  readonly label: string;
  /** SHA-256 of the key it paired with, as Connect and the device name it. */
  readonly fingerprint: string;
  readonly origin: string;
  /** `left`: the device signed itself out, which keeps nobody from adding it again. */
  readonly state: "active" | "revoked" | "left" | "expired";
}

/** This computer's paired devices and the listener they come in on. */
export interface ConnectDevicesPort {
  /** Every device it knows; empty while the listener is off, which says nothing about them. */
  readonly list: () => ReadonlyArray<ConnectPairedDevice>;
  /** What the person lets a device do here, also after it ran out or was taken off. */
  readonly accessLevel: (deviceId: string) => DeviceAccessLevel;
  /** Adds one the person accepted. Throws when its key or name cannot be used. */
  readonly admit: (device: {
    readonly publicKeyPem: string;
    readonly label: string;
    readonly accessLevel: DeviceAccessLevel;
  }) => string;
  /** Tells the person's connected apps and phones that a new device is in, as pairing with a code does. */
  readonly announce: (deviceId: string) => void;
  readonly revoke: (deviceId: string) => void;
}

/** Where this computer answers now. `pin` is absent for a certificate the person pasted. */
export interface ConnectListenerFacts {
  readonly name: string;
  readonly origin: string;
  readonly routes: ReadonlyArray<string>;
  readonly pin?: string;
}

export interface ConnectIntroductionsOptions {
  readonly identity: () => ConnectComputerIdentity;
  readonly keeper: Pick<ConnectCircleKeeper, "held" | "sync">;
  readonly devices: ConnectDevicesPort;
  /** Undefined while remote access is off or paused, so no device gets in. */
  readonly listener: () => ConnectListenerFacts | undefined;
  readonly added: () => ReadonlyArray<ConnectHostAdded>;
  readonly keepAdded: (added: ReadonlyArray<ConnectHostAdded>) => void;
  /** Connect hears of the new device before the device hears of this computer. */
  readonly reachChanged: () => void;
  readonly now: () => number;
}

const refuse = (kind: ConnectIntroductionRefusal) => ({ status: "refused", kind }) as const;

const pem = (publicKey: string): string =>
  `-----BEGIN PUBLIC KEY-----\n${Buffer.from(publicKey, "base64url").toString("base64")}\n-----END PUBLIC KEY-----\n`;

/** Devices of members that are gone, noted for when they are in again. More than one list holds. */
const NOTED_MAX = 200;

export class ConnectIntroductions {
  readonly #options: ConnectIntroductionsOptions;

  constructor(options: ConnectIntroductionsOptions) {
    this.#options = options;
  }

  /** A device of the person's asks this computer to add it. */
  async answer(introduction: ConnectIntroduction): Promise<ConnectIntroductionAnswer> {
    const { identity, listener, now } = this.#options;
    const own = identity();
    if (introduction.hostId !== own.hostId) return refuse("invalid");
    if (!connectIntroductionIsTimely(introduction.at, now())) return refuse("clock-differs");
    let circle = await this.#options.keeper.held();
    if (!isIn(circle, introduction)) {
      // Accepted on another computer a moment ago.
      await this.#options.keeper.sync();
      circle = await this.#options.keeper.held();
    }
    const member = isIn(circle, introduction) ? circle.members.get(introduction.by) : undefined;
    if (circle === undefined || member === undefined) return refuse("not-accepted");
    const payload = connectIntroductionText(introduction);
    const { by, devicePublicKey, sealTo, signature } = introduction;
    if (!verifySignature({ payload, signature, publicKey: member.publicKey })) {
      return refuse("invalid");
    }
    const at = listener();
    if (this.wasRemovedHere(by) && !this.#isPairedAs(devicePublicKey, at?.origin)) {
      return refuse("removed-there");
    }
    if (at === undefined) return refuse("not-reachable");
    if (at.pin === undefined) return refuse("own-certificate");
    let deviceId: string;
    let answer: { readonly sealedBy: string; readonly sealed: string };
    const requestDigest = await connectCircleCrypto.digest({ text: payload });
    try {
      deviceId = this.#admit(introduction, {
        key: publicKeyFingerprint(devicePublicKey),
        origin: at.origin,
        // Whoever was in before this computer is no news to its person.
        isNew: connectCameAfter(circle, member.publicKey, own.publicKey),
      });
      const computer: ConnectAddedComputer = {
        hostId: own.hostId,
        name: at.name,
        origin: at.origin,
        routes: at.routes,
        pin: at.pin,
        identityFingerprint: own.identityFingerprint,
        deviceId: deviceId as ConnectAddedComputer["deviceId"],
      };
      const context = connectSealContext(requestDigest);
      answer = sealConnectText({ sealTo, context, text: JSON.stringify(computer) });
    } catch {
      return refuse("invalid");
    }
    this.#options.reachChanged();
    return {
      status: "added",
      ...answer,
      signature: own.sign(connectSealedText({ requestDigest, ...answer })),
    };
  }

  /** The person paired it with a code since, so it is in already and only its member is to be noted. */
  #isPairedAs(devicePublicKey: string, at: string | undefined): boolean {
    const key = publicKeyFingerprint(devicePublicKey);
    return this.#options.devices
      .list()
      .some(
        ({ fingerprint, origin, state }) =>
          state === "active" && fingerprint === key && origin === at,
      );
  }

  /** One device for each member: the one it holds already, or a new one in its place. */
  #admit(
    { by, devicePublicKey, name }: ConnectIntroduction,
    {
      isNew,
      key,
      origin,
    }: { readonly key: string; readonly origin: string; readonly isNew: boolean },
  ): string {
    const { added, devices, keepAdded } = this.#options;
    const before = added().filter((each) => each.member === by);
    const sameKey = devices.list().filter((each) => each.fingerprint === key);
    const known = sameKey.find((each) => each.state === "active" && each.origin === origin);
    if (known !== undefined) {
      if (!before.some(({ deviceId }) => deviceId === known.deviceId)) {
        // Paired with a code before it was accepted, so it now goes when its member does.
        keepAdded([...added(), { member: by, deviceId: known.deviceId, paired: true }]);
      }
      return known.deviceId;
    }
    const deviceId = devices.admit({
      publicKeyPem: pem(devicePublicKey),
      label: name,
      accessLevel: this.#accessLeft(before.at(-1), sameKey),
    });
    const replaced = before.filter(({ paired }) => paired !== true);
    keepAdded([...added().filter((each) => !replaced.includes(each)), { member: by, deviceId }]);
    for (const old of replaced) this.#revoke(old.deviceId);
    if (isNew && before.every(({ letBack }) => letBack === true)) devices.announce(deviceId);
    return deviceId;
  }

  /**
   * What the person last let this member's device do here. The key it asks with
   * says which device it is, where one paired with a code is not the last noted
   * or was never noted. Full for one that was never here.
   */
  #accessLeft(
    last: ConnectHostAdded | undefined,
    sameKey: ReadonlyArray<ConnectPairedDevice>,
  ): DeviceAccessLevel {
    const { devices } = this.#options;
    const isLast =
      sameKey.length === 0 || sameKey.some(({ deviceId }) => deviceId === last?.deviceId);
    if (last !== undefined && isLast) return devices.accessLevel(last.deviceId);
    const levels = sameKey.map(({ deviceId }) => devices.accessLevel(deviceId));
    return (
      DEVICE_ACCESS_LEVELS.findLast((level) => levels.includes(level)) ??
      DEFAULT_DEVICE_ACCESS_LEVEL
    );
  }

  /** The person took this member's device off on this computer, so it stays off here. */
  wasRemovedHere(member: string): boolean {
    const known = new Map(this.#options.devices.list().map((each) => [each.deviceId, each.state]));
    return this.#options
      .added()
      .some(
        (each) =>
          each.member === member && each.letBack !== true && known.get(each.deviceId) === "revoked",
      );
  }

  letBackIn(member: string): void {
    const { added, devices, keepAdded } = this.#options;
    const revoked = new Set(
      devices.list().flatMap((each) => (each.state === "revoked" ? [each.deviceId] : [])),
    );
    // Kept, since the next one gets no more access than the one it stands in for.
    keepAdded(
      added().map((each) =>
        each.member === member && revoked.has(each.deviceId)
          ? { member, deviceId: each.deviceId, letBack: true }
          : each,
      ),
    );
  }

  /**
   * Takes off what this computer added for whoever is no longer in. What the
   * person paired with a code stays when nobody took it off: the device
   * signed itself out, or this computer did and has no circle at all. What the
   * person chose for one is noted, since its member may be in again later, and
   * so is which device stayed, since the person may take that off meanwhile.
   */
  settle(circle: ConnectCircle | undefined): void {
    const { added, devices, keepAdded } = this.#options;
    const before = added();
    const isIn = ({ member }: ConnectHostAdded) => circle?.members.has(member) === true;
    // In again, it goes with its member like any other.
    const here = before.filter(isIn).map(({ stayed: _stayed, ...each }): ConnectHostAdded => each);
    // One phone can have signed in twice, and what the later sign-in holds is still in.
    const held = new Set(here.map(({ deviceId }) => deviceId));
    const gone = before.filter((each) => !isIn(each) && !held.has(each.deviceId));
    const stays = ({ member, paired, stayed }: ConnectHostAdded) =>
      paired === true &&
      (stayed === true || circle === undefined || connectMemberLeft(circle, member));
    const states = new Map(devices.list().map(({ deviceId, state }) => [deviceId, state]));
    const keep = (next: ReadonlyArray<ConnectHostAdded>) => {
      if (JSON.stringify(next) !== JSON.stringify(before)) keepAdded(next);
    };
    if (states.size === 0) {
      // With the listener off no device is known and none gets in, so what goes
      // waits. Who was taken off is known now, whatever is signed later.
      const waiting = gone.map((each): ConnectHostAdded => {
        if (stays(each)) return { ...each, stayed: true };
        const { deviceId, member, paired } = each;
        return paired === true ? { member, deviceId } : each;
      });
      return keep([...here, ...waiting]);
    }
    const noted = gone.flatMap((each): ConnectHostAdded[] => {
      const { deviceId, letBack, member } = each;
      const state = states.get(deviceId);
      if (state === "revoked" && letBack !== true) return [{ member, deviceId }];
      if (state !== undefined && stays(each)) return [{ ...each, stayed: true }];
      return devices.accessLevel(deviceId) === DEFAULT_DEVICE_ACCESS_LEVEL
        ? []
        : [{ member, deviceId, letBack: true }];
    });
    for (const each of gone) if (!stays(each)) this.#revoke(each.deviceId);
    keep([...here, ...noted.slice(-NOTED_MAX)]);
  }

  /** Who is in the circle with no sign-in on the account any more, and what this computer calls it. */
  leftBehind(circle: ConnectCircle, signedIn: ReadonlySet<string>): ConnectLeftBehind[] {
    const { added, devices, identity } = this.#options;
    const own = identity().identityFingerprint;
    const labels = new Map(devices.list().map(({ deviceId, label }) => [deviceId, label]));
    return [...circle.members].flatMap(([key, member]) => {
      const acceptedAt = connectAcceptance(circle, member.publicKey)?.at;
      if (key === own || signedIn.has(key) || acceptedAt === undefined) return [];
      const name = added()
        .filter((each) => each.member === key)
        .map(({ deviceId }) => labels.get(deviceId)?.trim() ?? "")
        .findLast((label) => label !== "");
      return [
        {
          member: key,
          computer: member.role === "computer",
          acceptedAt,
          ...(name === undefined ? {} : { name: name.slice(0, 200) }),
        },
      ];
    });
  }

  #revoke(deviceId: string): void {
    const { devices } = this.#options;
    const active = devices
      .list()
      .some((each) => each.deviceId === deviceId && each.state === "active");
    if (active) devices.revoke(deviceId);
  }

  /** A window here wants another of the person's computers: this computer vouches for it. */
  async add(
    request: ConnectHostAddRequest,
    from: {
      readonly name: ConnectName;
      readonly platform: ConnectPlatform;
      readonly ask: (asked: {
        readonly path: string;
        readonly body: unknown;
        readonly decode: (value: unknown) => ConnectIntroductionAnswer;
      }) => Promise<ConnectReply<ConnectIntroductionAnswer>>;
    },
  ): Promise<ConnectHostAddAnswer> {
    const own = this.#options.identity();
    const circle = await this.#options.keeper.held();
    if (circle === undefined) return refuse("not-accepted");
    const target = connectCircleComputers(circle).find(({ hostId }) => hostId === request.hostId);
    if (target === undefined || target.fingerprint === own.identityFingerprint) {
      return { status: "refused", kind: "not-found" };
    }
    const seal = makeConnectSealKey();
    const unsigned = {
      hostId: request.hostId,
      circleId: circle.id,
      by: own.identityFingerprint,
      devicePublicKey: request.devicePublicKey,
      platform: from.platform,
      name: from.name,
      sealTo: seal.publicKey,
      at: this.#options.now(),
    };
    const payload = connectIntroductionText(unsigned);
    const reply = await from.ask({
      path: CONNECT_CIRCLE_ROUTES.introduction,
      body: {
        identityFingerprint: target.fingerprint,
        introduction: { ...unsigned, signature: own.sign(payload) },
      },
      decode: decodeConnectIntroductionAnswer,
    });
    if (reply.status === "refused") return reply;
    const answer = reply.value;
    if (answer.status === "refused") return answer;
    const requestDigest = await connectCircleCrypto.digest({ text: payload });
    const { sealed, sealedBy, signature } = answer;
    const signed = connectSealedText({ requestDigest, sealedBy, sealed });
    if (!verifySignature({ payload: signed, signature, publicKey: target.key })) {
      return { status: "refused", kind: "not-connect" };
    }
    try {
      const context = connectSealContext(requestDigest);
      const computer = decodeConnectAddedComputer(
        openConnectText({ key: seal, sealedBy, context, sealed }),
      );
      return computer.hostId === target.hostId &&
        computer.identityFingerprint === target.fingerprint
        ? { status: "added", computer }
        : { status: "refused", kind: "not-connect" };
    } catch {
      return { status: "refused", kind: "not-connect" };
    }
  }
}

/** Whether who asks is on the very list it names. */
function isIn(
  circle: ConnectCircle | undefined,
  { by, circleId }: ConnectIntroduction,
): circle is ConnectCircle {
  return circle?.id === circleId && circle.members.has(by);
}

/**
 * The entries whose key is in the circle: when each was let in and on which
 * entry's computer, and which of them were taken off here.
 */
export function connectAcceptedEntries(input: {
  readonly circle: ConnectCircle | undefined;
  readonly keys: ReadonlyMap<ConnectEntryId, string>;
  readonly removedHere: (member: string) => boolean;
}): Pick<ConnectHostAccount, "accepted" | "removedHere"> {
  const { circle, keys, removedHere } = input;
  const entryOf = new Map([...keys].map(([entryId, key]) => [key, entryId]));
  const accepted = [...keys].flatMap(([entryId, key]) => {
    const member = circle?.members.get(key);
    if (circle === undefined || member === undefined) return [];
    const acceptance = connectAcceptance(circle, member.publicKey);
    if (acceptance === undefined) return [];
    // The first computer signed itself in; one whose accepter has no sign-in left names nobody.
    const by = entryOf.get(acceptance.by);
    return [{ entryId, at: acceptance.at, ...(by === undefined ? {} : { by }) }];
  });
  return {
    accepted,
    removedHere: accepted.flatMap(({ entryId }) =>
      removedHere(keys.get(entryId) ?? "") ? [entryId] : [],
    ),
  };
}
