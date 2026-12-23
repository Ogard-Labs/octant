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
  readonly here: "on" | "off" | "adding" | "waiting";
  /** Why it could not be added, while it waits. */
  readonly refusal?: ConnectAddRefusal;
}

/** This app's own pairing with a computer. */
export interface ConnectHeldPairing {
  readonly origin: string;
  readonly keyId: string;
  /** The computer no longer takes this pairing, so it is asked for another. */
  readonly refused: boolean;
}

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
}
const NOTHING: Kept = { off: [], known: {} };

/** One for the app. Steps run one after another. */
export class ConnectComputers {
  readonly #port: ConnectComputersPort;
  readonly #listeners = new Set<() => void>();
  #turn: Promise<unknown> = Promise.resolve();
  #shown: ReadonlyArray<ConnectComputerHere> | undefined;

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
      const { [hostId]: _known, ...known } = kept.known;
      // Kept first, so a sync elsewhere does not add it back.
      await this.#keep({ off: [...others, hostId], known });
      this.#show(hostId, { here: "off" });
      await this.#port.remove(hostId);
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
      const { [hostId]: _gone, ...known } = kept.known;
      kept = { ...kept, known };
      await this.#keep(kept);
    }
    if (listed.length === 0 && kept.off.length > 0) {
      kept = NOTHING;
      await this.#keep(kept);
    }
    const missing: Array<{
      readonly computer: ConnectComputer;
      readonly held: ConnectHeldPairing | undefined;
    }> = [];
    const shown: ConnectComputerHere[] = [];
    for (const computer of listed) {
      const { hostId } = computer;
      const held = await this.#held(computer);
      if (held === undefined && kept.known[hostId] !== undefined) {
        // The person removed it where this app lists its computers.
        const { [hostId]: _removed, ...known } = kept.known;
        kept = { off: [...kept.off.filter((each) => each !== hostId), hostId], known };
        await this.#keep(kept);
      }
      const off = kept.off.includes(hostId) && held === undefined;
      const works = held !== undefined && !held.refused;
      const asks = !off && !(works && kept.known[hostId] !== undefined);
      const answers = computer.online && computer.reachable;
      if (asks && answers) missing.push({ computer, held });
      shown.push({
        ...computer,
        here: off ? "off" : works ? "on" : answers ? "adding" : "waiting",
        ...(off || works || answers
          ? {}
          : { refusal: computer.online ? ("not-reachable" as const) : ("offline" as const) }),
      });
    }
    this.#shown = shown;
    this.#tell();
    // Asked together, since one that is slow to answer must not hold the rest;
    // kept one by one, since each keeps the whole list.
    let keeping: Promise<unknown> = Promise.resolve();
    await Promise.all(
      missing.map(async ({ computer, held }) => {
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

  /** A pairing whose key is gone, or that was made with another computer's key, is as good as refused. */
  async #held(computer: ConnectComputer): Promise<ConnectHeldPairing | undefined> {
    const held = await this.#port.held(computer.hostId);
    if (held === undefined || held.refused) return held;
    const record = await this.#port.keys.findByOrigin(held.origin);
    const same = record?.hostKeyFingerprint === computer.identityFingerprint;
    return same ? held : { ...held, refused: true };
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
        return await this.#know(computer.hostId, "paired");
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
    await this.#know(computer.hostId, "added");
  }

  async #know(hostId: string, how: "added" | "paired"): Promise<void> {
    const kept = await this.#read();
    await this.#keep({
      off: kept.off.filter((each) => each !== hostId),
      known: { ...kept.known, [hostId]: how },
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
      const { known, off } = JSON.parse(text) as { known?: unknown; off?: unknown };
      return {
        off: Array.isArray(off) ? off.filter((id): id is string => typeof id === "string") : [],
        known: Object.fromEntries(
          Object.entries(typeof known === "object" && known !== null ? known : {}).filter(
            (entry): entry is [string, "added" | "paired"] =>
              entry[1] === "added" || entry[1] === "paired",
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
