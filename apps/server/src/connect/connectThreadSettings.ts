// Runs on the host's serialized Connect turn. Connect holds the latest signed
// copy. A host checks it against its own list of accepted computers before
// showing it as a choice or applying it to the journal.
import { decodeUtcTimestamp } from "@octant/contracts";
import {
  CONNECT_ROUTES,
  decodeConnectThreadSettingsCopy,
  type ConnectHostCommand,
  type ConnectHostRefusalKind,
  type ConnectHostStatus,
  type ConnectThreadSettings,
  type ConnectThreadSettingsCopy,
} from "@octant/contracts/octant-connect";
import {
  connectThreadSettingsText,
  decideConnectThreadSettingsStep,
  sameConnectThreadSettings,
  type ConnectCircle,
  type ConnectReply,
} from "@octant/domain";
import { verifySignature } from "../hub/hubCrypto";
import type { ConnectComputerIdentity } from "./connectCircleKeeper";
import type { ConnectHostState } from "./connectState";

export interface ThreadSettingsPort {
  readonly read: () => ConnectThreadSettings;
  readonly write: (settings: ConnectThreadSettings) => void;
}

type Refusal = ConnectHostRefusalKind | undefined;
type Choice = Extract<ConnectHostCommand, { readonly kind: "choose-thread-settings" }>;
type Status = NonNullable<ConnectHostStatus["threadSettings"]>;
type Stored = ConnectHostState["threadSettings"];

interface Options {
  readonly local: ThreadSettingsPort;
  readonly computer: () => ConnectComputerIdentity;
  readonly circle: () => Promise<ConnectCircle | undefined>;
  readonly state: () => Stored;
  readonly save: (state: Stored) => void;
  readonly now: () => number;
  readonly ask: (request: {
    readonly method: "GET" | "PUT" | "DELETE";
    readonly path: string;
    readonly body?: unknown;
    readonly decode: typeof decodeConnectThreadSettingsCopy;
  }) => Promise<ConnectReply<ConnectThreadSettingsCopy>>;
}

const LOOK_MS = 60_000;

export class ConnectThreadSettingsSync {
  readonly #options: Options;
  #pending: Extract<Status, { kind: "choose" | "paused" }> | undefined;
  #dueAt = 0;

  constructor(options: Options) {
    this.#options = options;
  }

  status(): Status {
    const state = this.#options.state();
    if (state === undefined) return { kind: "off" };
    return this.#pending ?? { kind: "in-step", at: state.synced?.at };
  }

  reset(): void {
    this.#pending = undefined;
    this.#dueAt = 0;
  }

  async enable(enabled: boolean): Promise<Refusal> {
    this.reset();
    if (!enabled) {
      this.#options.save(undefined);
      return undefined;
    }
    if (this.#options.state() === undefined) {
      if ((await this.#options.circle()) === undefined) return "not-allowed";
      this.#options.save({});
    }
    return this.sync();
  }

  async deleteCopy(): Promise<Refusal> {
    const read = await this.#options.ask({
      method: "GET",
      path: CONNECT_ROUTES.threadSettings,
      decode: decodeConnectThreadSettingsCopy,
    });
    if (read.status === "refused")
      return read.kind === "not-found" ? "thread-settings-unsupported" : read.kind;
    // A change between reading and deleting must survive the deletion.
    const result = await this.#options.ask({
      method: "DELETE",
      path: `${CONNECT_ROUTES.threadSettings}?revision=${read.value.revision}`,
      decode: decodeConnectThreadSettingsCopy,
    });
    if (result.status === "refused") return result.kind;
    if (result.value.signed !== undefined) return "thread-settings-changed";
    return this.enable(false);
  }

  async look(): Promise<void> {
    if (this.#options.now() >= this.#dueAt) await this.sync();
  }

  async sync(choice?: Choice): Promise<Refusal> {
    if (this.#options.state() === undefined) return choice === undefined ? undefined : "not-found";
    this.#dueAt = this.#options.now() + LOOK_MS;
    let refusal = await this.#exchange(choice);
    // A concurrent edit won. Read again without applying the person's now
    // stale choice. A second race waits for the next regular look.
    if (refusal === "thread-settings-changed") refusal = await this.#exchange();
    if (refusal !== undefined) this.#pending = { kind: "paused", problem: refusal };
    return refusal;
  }

  async #exchange(choice?: Choice): Promise<Refusal> {
    const { ask, local, save, state, computer, now } = this.#options;
    const held = state();
    const circle = await this.#options.circle();
    const identity = computer();
    if (
      held === undefined ||
      circle?.members.get(identity.identityFingerprint)?.role !== "computer"
    ) {
      return "not-allowed";
    }
    const read = await ask({
      method: "GET",
      path: CONNECT_ROUTES.threadSettings,
      decode: decodeConnectThreadSettingsCopy,
    });
    if (read.status === "refused")
      return read.kind === "not-found" ? "thread-settings-unsupported" : read.kind;
    const { revision, signed } = read.value;
    if (signed !== undefined) {
      // Even an unreadable first copy may be deleted while sync is paused.
      // Remember that one existed so this host cannot publish over its deletion.
      if (held.seen !== true && held.synced === undefined) save({ seen: true });
      const member = circle.members.get(signed.by);
      const payload = connectThreadSettingsText(circle.id, revision, signed.settings);
      if (
        member?.role !== "computer" ||
        !verifySignature({ payload, publicKey: member.publicKey, signature: signed.signature })
      ) {
        return "thread-settings-unverified";
      }
    }
    // Read the local settings after the network wait. No other local work
    // can interleave between deciding to take a copy and journaling it.
    const mine = local.read();
    const step = decideConnectThreadSettingsStep({
      ...held,
      mine,
      theirs: { revision, settings: signed?.settings },
    });
    const shown = this.#pending;
    this.#pending = undefined;
    if (step.kind === "stop") return this.enable(false);
    if (step.kind === "nothing") return undefined;
    if (step.kind === "ask") {
      if (
        shown?.kind !== "choose" ||
        choice?.revision !== revision ||
        shown.revision !== revision ||
        !sameConnectThreadSettings(choice.mine, mine) ||
        !sameConnectThreadSettings(shown.theirs, step.settings)
      ) {
        this.#pending = { kind: "choose", mine, theirs: step.settings, revision };
        return undefined;
      }
    }

    const at = decodeUtcTimestamp(new Date(now()).toISOString());
    if (step.kind === "take" || (step.kind === "ask" && choice?.keep === "connect")) {
      if (!sameConnectThreadSettings(mine, step.settings)) local.write(step.settings);
      save({ synced: { revision, settings: step.settings, at } });
      return undefined;
    }

    const next = revision + 1;
    const signature = identity.sign(connectThreadSettingsText(circle.id, next, mine));
    const written = await ask({
      method: "PUT",
      path: CONNECT_ROUTES.threadSettings,
      decode: decodeConnectThreadSettingsCopy,
      body: {
        baseRevision: revision,
        signed: { settings: mine, by: identity.identityFingerprint, signature },
      },
    });
    if (written.status === "refused") return written.kind;
    if (written.value.revision !== next || written.value.signed?.signature !== signature)
      return "invalid";
    save({ synced: { revision: next, settings: mine, at } });
    return undefined;
  }
}
