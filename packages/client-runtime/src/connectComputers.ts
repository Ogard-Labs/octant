// The person's computers in one app. Once this app is in, every computer of
// theirs is added to it by that computer itself, without a code: this module
// asks each one, keeps the pairing it answers with, and takes a computer off
// again when it is no longer theirs. Turning one off here is this app's own
// choice and asks nobody. The desktop window and the phone share it; each says
// where its pairings are kept. Rules: docs/design/octant-connect.md, "Accept
// once".

import type { ConnectEntryId, ConnectPlatform } from "@octant/contracts/octant-connect";
import type {
  ConnectAddedComputer,
  ConnectAddRefusal,
  ConnectHostAddAnswer,
  ConnectHostAddRequest,
} from "@octant/contracts/octant-connect-circle";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import { base64UrlEncode } from "./hubLinkSigning";
import type { RemoteDeviceKeyPair, RemoteDeviceKeyStore } from "./remotePairingClient";

/** One of the person's own computers, by the circle, with what Connect says of it now. */
export interface ConnectComputer {
  readonly hostId: string;
  /** Its own sign-in on the account; another could carry its name and host id. */
  readonly entryId: ConnectEntryId;
  readonly identityFingerprint: string;
  readonly name: string;
  readonly platform: ConnectPlatform;
  readonly online: boolean;
  readonly reachable: boolean;
}

/** A computer as this app has it. */
export interface ConnectComputerHere extends ConnectComputer {
  /** `changed`: paired with a code, and not under the key it has now, so the person replaces it. */
  readonly here: "on" | "off" | "adding" | "waiting" | "changed";
  /** Why it could not be added, while it waits, or why this app cannot get to it. */
  readonly refusal?: ConnectAddRefusal;
}

/** This app's own pairing with a computer. */
export interface ConnectHeldPairing {
  readonly origin: string;
  readonly keyId: string;
  /** The computer no longer takes this pairing, so it is asked for another. */
  readonly refused: boolean;
  /** This app is connected to it now, whichever way. */
  readonly connected: boolean;
}
type Held = ConnectHeldPairing & { readonly changed?: true };

export interface ConnectComputersPort {
  readonly storage: {
    readonly getItem: (key: string) => Promise<string | null>;
    readonly setItem: (key: string, value: string) => Promise<void>;
    readonly deleteItem: (key: string) => Promise<void>;
  };
  readonly keys: RemoteDeviceKeyStore;
  /**
   * The person's other computers. Empty once this app is signed out on
   * purpose; undefined while that cannot be told, which changes nothing.
   */
  readonly list: () => Promise<ReadonlyArray<ConnectComputer> | undefined>;
  readonly add: (request: ConnectHostAddRequest) => Promise<ConnectHostAddAnswer>;
  /** Rejects when the pairings cannot be read. */
  readonly held: (hostId: string) => Promise<ConnectHeldPairing | undefined>;
  readonly save: (computer: ConnectAddedComputer, keyId: string) => Promise<void>;
  /** Keeps where a computer this app has already says it answers now, and tries it there. */
  readonly rememberRoutes: (computer: ConnectAddedComputer) => Promise<void>;
  /** Forgets the pairing and its key in this app; the computer is not asked. */
  readonly remove: (hostId: string) => Promise<void>;
  /** Keeps two windows of one app from adding the same computer at once. */
  readonly alone?: <A>(run: () => Promise<A>) => Promise<A>;
}

const STORE_KEY = "octant.connect.computers.v1";

interface Kept {
  /** Turned off in this app. */
  readonly off: ReadonlyArray<string>;
  /** `added`: this app has it through Connect alone. `paired`: the person paired it with a code. */
  readonly known: Readonly<Record<string, "added" | "paired">>;
  /** Which device this app was on each when that was noted. Another one is a new pairing by code. */
  readonly devices: Readonly<Record<string, string>>;
}
const NOTHING: Kept = { off: [], known: {}, devices: {} };

const without = <A>(all: Readonly<Record<string, A>>, hostId: string): Record<string, A> => {
  const { [hostId]: _one, ...others } = all;
  return others;
};

const forgotten = (kept: Kept, hostId: string): Kept => ({
  ...kept,
  known: without(kept.known, hostId),
  devices: without(kept.devices, hostId),
});
/** The computer itself said nothing. */
const NO_ANSWER: ReadonlySet<ConnectAddRefusal> = new Set(["offline", "unreachable"]);

/** One for the app. Steps run one after another. */
export class ConnectComputers {
  readonly #port: ConnectComputersPort;
  readonly #listeners = new Set<() => void>();
  #turn: Promise<unknown> = Promise.resolve();
  #shown: ReadonlyArray<ConnectComputerHere> | undefined;
  /** The key each computer had when the person chose to replace it, for this run alone. */
  readonly #replacing = new Map<string, string>();

  constructor(port: ConnectComputersPort) {
    this.#port = port;
  }

  /** Undefined until the list was read once. */
  readonly current = (): ReadonlyArray<ConnectComputerHere> | undefined => this.#shown;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => void this.#listeners.delete(listener);
  };

  /** Adds what is missing and takes off what is no longer the person's. */
  sync(): Promise<void> {
    return this.#next(() => this.#sync());
  }

  /** The person's own choice for this app, for one computer. */
  use(hostId: string, on: boolean): Promise<void> {
    return this.#next(async () => {
      const kept = await this.#read();
      const others = kept.off.filter((each) => each !== hostId);
      if (on) {
        await this.#keep({ ...kept, off: others });
        return await this.#sync();
      }
      // Kept first, so a sync elsewhere does not add it back.
      await this.#keep({ ...forgotten(kept, hostId), off: [...others, hostId] });
      this.#show(hostId, { here: "off" });
      await this.#port.remove(hostId);
    });
  }

  /** The person reinstalled Octant there, so the computer as it is listed now takes the place of the old one. */
  replace(hostId: string): Promise<void> {
    return this.#next(async () => {
      const shown = this.#shown?.find((each) => each.hostId === hostId);
      if (shown?.here === "changed") this.#replacing.set(hostId, shown.identityFingerprint);
      await this.#sync();
    });
  }

  #next(run: () => Promise<void>): Promise<void> {
    const { alone } = this.#port;
    const result = this.#turn.then(() => (alone === undefined ? run() : alone(run)));
    this.#turn = result.catch(() => undefined);
    return result;
  }

  async #sync(): Promise<void> {
    const answer = await this.#port.list();
    if (answer === undefined) return;
    // One host is one computer here, however often it signed in; the newest stands.
    const listed = [...new Map(answer.map((each) => [each.hostId, each])).values()];
    let kept = await this.#read();
    const theirs = new Set(listed.map(({ hostId }) => hostId));
    for (const [hostId, how] of Object.entries(kept.known)) {
      if (theirs.has(hostId)) continue;
      if (how === "added") await this.#port.remove(hostId);
      kept = forgotten(kept, hostId);
      await this.#keep(kept);
    }
    if (listed.length === 0 && kept.off.length > 0) {
      kept = NOTHING;
      await this.#keep(kept);
    }
    const missing: Array<{
      readonly computer: ConnectComputer;
      readonly held: ConnectHeldPairing | undefined;
      readonly lost: boolean;
    }> = [];
    const shown: ConnectComputerHere[] = [];
    for (const computer of listed) {
      const { hostId } = computer;
      let held = await this.#held(computer, kept.known[hostId]);
      if (held === undefined && kept.known[hostId] !== undefined) {
        // The person removed it where this app lists its computers.
        const off = [...kept.off.filter((each) => each !== hostId), hostId];
        kept = { ...forgotten(kept, hostId), off };
        await this.#keep(kept);
      }
      const device = held === undefined ? undefined : await this.#deviceOf(held);
      const noted = kept.devices[hostId];
      if (device !== undefined && kept.known[hostId] !== undefined && device !== noted) {
        // Paired with a code since. The computer has to hear whose device that
        // is, or it stays there when the person takes this app off.
        if (noted === undefined) {
          kept = { ...kept, devices: { ...kept.devices, [hostId]: device } };
        } else {
          kept = forgotten(kept, hostId);
          held = await this.#held(computer, undefined);
        }
        await this.#keep(kept);
      }
      const off = kept.off.includes(hostId) && held === undefined;
      if (held?.changed === true) {
        shown.push({ ...computer, here: "changed" });
        continue;
      }
      const works = held !== undefined && !held.refused;
      // Nothing is carried to one that Connect only introduces. Its addresses may
      // have changed since this app was last there, and it can say so itself.
      const lost =
        kept.known[hostId] === "added" && !computer.reachable && held?.connected === false;
      const asks = !off && (!works || kept.known[hostId] === undefined || lost);
      if (asks && computer.online) missing.push({ computer, held, lost });
      // Asked again each time, so what it said last stands until it says otherwise.
      const earlier = this.#shown?.find((each) => each.hostId === hostId)?.refusal;
      const refusal = !computer.online ? "offline" : earlier === "offline" ? undefined : earlier;
      shown.push({
        ...computer,
        ...(off
          ? { here: "off" }
          : works
            ? {
                here: "on",
                ...(lost && computer.online && refusal !== undefined ? { refusal } : {}),
              }
            : refusal === undefined
              ? { here: "adding" }
              : { here: "waiting", refusal }),
      });
    }
    this.#shown = shown;
    this.#tell();
    // Asked together, since one that is slow to answer must not hold the rest;
    // kept one by one, since each keeps the whole list.
    let keeping: Promise<unknown> = Promise.resolve();
    await Promise.all(
      missing.map(async ({ computer, held, lost }) => {
        const key = await this.#keyFor(held);
        const answer = await this.#port
          .add({
            hostId: computer.hostId as ConnectHostAddRequest["hostId"],
            devicePublicKey: key.publicKey as ConnectHostAddRequest["devicePublicKey"],
          })
          .catch(() => ({ status: "refused", kind: "unreachable" }) as const);
        const works = held !== undefined && !held.refused;
        if (answer.status === "refused") {
          // One paired with a code works as before; Connect only learns of it later.
          if (!works) this.#show(computer.hostId, { here: "waiting", refusal: answer.kind });
          // One this app cannot get to has no other way to say that it is off there.
          else if (lost && !NO_ANSWER.has(answer.kind)) {
            this.#show(computer.hostId, { here: "on", refusal: answer.kind });
          }
          return;
        }
        const save = keeping.then(() => this.#save(answer.computer, key, held));
        keeping = save.catch(() => undefined);
        await save.then(
          () => this.#show(computer.hostId, { here: "on" }),
          () => {
            if (!works) {
              this.#show(computer.hostId, { here: "waiting", refusal: "no-key-storage" });
            }
          },
        );
      }),
    );
  }

  /**
   * A pairing whose key is gone, or that Connect made with a key the computer
   * no longer has, is as good as refused. One the person made with a code is
   * theirs alone to replace: whoever can write the list could otherwise put a
   * computer of their own in its place.
   */
  async #held(
    computer: ConnectComputer,
    known: Kept["known"][string] | undefined,
  ): Promise<Held | undefined> {
    const { hostId, identityFingerprint } = computer;
    const held = await this.#port.held(hostId);
    if (held === undefined) return undefined;
    const record = await this.#port.keys.findByOrigin(held.origin);
    const before = record?.hostKeyFingerprint;
    if (before === identityFingerprint) return held;
    const replaces =
      before === undefined ||
      known === "added" ||
      this.#replacing.get(hostId) === identityFingerprint;
    return replaces ? { ...held, refused: true } : { ...held, changed: true };
  }

  async #deviceOf({ keyId, origin }: ConnectHeldPairing): Promise<string | undefined> {
    const record = await this.#port.keys.findByOrigin(origin);
    return record?.keyId === keyId ? record.deviceId : undefined;
  }

  /** The key it is paired with already, so the computer knows it for the same device; else a new one. */
  async #keyFor(held: ConnectHeldPairing | undefined) {
    const { keys } = this.#port;
    const pair =
      held === undefined || held.refused
        ? undefined
        : await keys.get(held.keyId).catch(() => undefined);
    const made: RemoteDeviceKeyPair =
      pair ??
      (await crypto.subtle.generateKey(
        { name: "ECDSA", namedCurve: "P-256" },
        keys.requiresExtractablePrivateKeys === true,
        ["sign", "verify"],
      ));
    const publicKey = base64UrlEncode(await crypto.subtle.exportKey("spki", made.publicKey));
    return { publicKey, made: pair === undefined ? made : undefined };
  }

  async #save(
    computer: ConnectAddedComputer,
    key: { readonly made: RemoteDeviceKeyPair | undefined },
    held: ConnectHeldPairing | undefined,
  ): Promise<void> {
    const { keys, save } = this.#port;
    const { deviceId, identityFingerprint, origin, pin } = computer;
    const hostId = decodeStableHostId(computer.hostId);
    if (key.made === undefined && held !== undefined) {
      const record = await keys.findByOrigin(held.origin);
      if (record?.keyId === held.keyId && record.deviceId === deviceId && held.origin === origin) {
        await this.#port.rememberRoutes(computer);
        const { known } = await this.#read();
        return await this.#know(computer.hostId, known[computer.hostId] ?? "paired", deviceId);
      }
    }
    const keyId =
      key.made === undefined
        ? held === undefined
          ? undefined
          : // A stored key cannot be read out and stored again, so it is copied inside the store.
            await keys.copyKey(held.keyId, { origin, hostId })
        : await keys.set(key.made, { origin, hostId, deviceId });
    if (keyId === undefined) throw new Error("The device key is gone.");
    try {
      await keys.updateMetadata(keyId, {
        deviceId,
        credentialGeneration: 1,
        hostKeyFingerprint: identityFingerprint,
        listenerTrust: { current: { kind: "pinned", pin } },
      });
      await save(computer, keyId);
    } catch (error) {
      // The computer replaces the device it made when it is asked again.
      await keys.remove(keyId).catch(() => undefined);
      throw error;
    }
    if (held !== undefined) await keys.remove(held.keyId).catch(() => undefined);
    await this.#know(computer.hostId, "added", deviceId);
  }

  async #know(hostId: string, how: "added" | "paired", deviceId: string): Promise<void> {
    const kept = await this.#read();
    await this.#keep({
      off: kept.off.filter((each) => each !== hostId),
      known: { ...kept.known, [hostId]: how },
      devices: { ...kept.devices, [hostId]: deviceId },
    });
  }

  #show(hostId: string, state: Pick<ConnectComputerHere, "here" | "refusal">): void {
    this.#shown = this.#shown?.map((each) => {
      if (each.hostId !== hostId) return each;
      const { here: _here, refusal: _refusal, ...computer } = each;
      return { ...computer, ...state };
    });
    this.#tell();
  }

  #tell(): void {
    for (const listener of this.#listeners) listener();
  }

  /** What does not read back is nothing chosen: every computer is asked again. */
  async #read(): Promise<Kept> {
    const text = await this.#port.storage.getItem(STORE_KEY);
    if (text === null || text === "") return NOTHING;
    try {
      const { devices, known, off } = JSON.parse(text) as Partial<Record<keyof Kept, unknown>>;
      return {
        off: Array.isArray(off) ? off.filter((id): id is string => typeof id === "string") : [],
        known: Object.fromEntries(
          Object.entries(typeof known === "object" && known !== null ? known : {}).filter(
            (entry): entry is [string, "added" | "paired"] =>
              entry[1] === "added" || entry[1] === "paired",
          ),
        ),
        devices: Object.fromEntries(
          Object.entries(typeof devices === "object" && devices !== null ? devices : {}).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        ),
      };
    } catch {
      return NOTHING;
    }
  }

  async #keep(kept: Kept): Promise<void> {
    if (kept.off.length === 0 && Object.keys(kept.known).length === 0) {
      await this.#port.storage.deleteItem(STORE_KEY);
    } else {
      await this.#port.storage.setItem(STORE_KEY, JSON.stringify(kept));
    }
  }
}
