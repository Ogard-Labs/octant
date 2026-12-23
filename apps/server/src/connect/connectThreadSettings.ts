// Runs on the host's serialized Connect turn. Connect holds the latest signed
// copy. A host checks it against its own list of accepted computers before
// showing it as a choice or applying it to the journal.
import { decodeUtcTimestamp } from "@octant/contracts";
import {
  CONNECT_ROUTES,
  DEFAULT_CONNECT_THREAD_GROUPS,
  type ConnectThreadGroup,
  type ConnectThreadSettingsPart,
  decodeConnectThreadSettingsCopy,
  type ConnectHostCommand,
  type ConnectHostRefusalKind,
  type ConnectHostStatus,
  type ConnectThreadSettings,
  type ConnectThreadSettingsCopy,
} from "@octant/contracts/octant-connect";
import {
  connectThreadSettingsText,
  connectThreadSettingsPart,
  type ThreadSettingsVersion,
  decideConnectThreadSettingsStep,
  sameThreadSettingsPart,
  type ConnectCircle,
  type ConnectReply,
} from "@octant/domain";
import { verifySignature } from "../hub/hubCrypto";
import type { ConnectComputerIdentity } from "./connectCircleKeeper";
import type { ConnectHostState } from "./connectState";

export interface ThreadSettingsPort {
  readonly read: () => ConnectThreadSettings;
  readonly write: (settings: readonly ConnectThreadSettingsPart[]) => void;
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
    return this.#pending ?? { kind: "in-step", groups: state.groups, at: state.at };
  }

  reset(): void {
    this.#pending = undefined;
    this.#dueAt = 0;
  }

  async enable(enabled: boolean, selected?: readonly ConnectThreadGroup[]): Promise<Refusal> {
    this.reset();
    if (!enabled) {
      this.#options.save(undefined);
      return undefined;
    }
    const held = this.#options.state();
    if (held === undefined && (await this.#options.circle()) === undefined) return "not-allowed";
    const groups = selected ?? held?.groups ?? DEFAULT_CONNECT_THREAD_GROUPS;
    // Persist opt-outs before contacting Connect, even when it is unreachable.
    // Adding a group back compares fresh copies without a stale baseline.
    this.#options.save({
      ...held,
      groups,
      agreed: held?.agreed.filter(({ settings }) => groups.includes(settings.group)) ?? [],
    });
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
    const state = this.#options.state();
    if (refusal !== undefined && state !== undefined) {
      this.#pending = { kind: "paused", groups: state.groups, at: state.at, problem: refusal };
    }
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
    const { groups } = held;
    const read = await ask({
      method: "GET",
      path: `${CONNECT_ROUTES.threadSettings}?groups=${groups.join(",")}`,
      decode: decodeConnectThreadSettingsCopy,
    });
    if (read.status === "refused") {
      if (read.kind === "not-found") return "thread-settings-unsupported";
      return read.kind === "invalid" ? "thread-settings-unverified" : read.kind;
    }
    const { revision, signed, deletedAtRevision = 0 } = read.value;
    // An offline computer may miss the empty copy entirely if another
    // computer starts sharing again. Never carry consent across a deletion.
    if (
      held.seenRevision !== undefined &&
      (signed === undefined
        ? revision !== held.seenRevision
        : deletedAtRevision > held.seenRevision)
    )
      return this.enable(false);
    // Record the read before sending even the very first write. If its
    // receipt is lost, a retry can still distinguish a deletion from a
    // write that never reached Connect.
    if (held.seenRevision !== revision) save({ ...held, seenRevision: revision });
    if (deletedAtRevision > revision) return "thread-settings-unverified";
    for (const part of signed ?? []) {
      const member = circle.members.get(part.by);
      const payload = connectThreadSettingsText(circle.id, part.revision, part.settings);
      if (
        part.revision > revision ||
        part.revision <= deletedAtRevision ||
        !groups.includes(part.settings.group) ||
        member?.role !== "computer" ||
        !verifySignature({ payload, publicKey: member.publicKey, signature: part.signature })
      ) {
        return "thread-settings-unverified";
      }
    }
    // Decide and apply local changes together after the network wait. A
    // disagreement in one group leaves the other groups free to sync.
    const localSettings = local.read();
    const send: ConnectThreadSettingsPart[] = [];
    const take: ThreadSettingsVersion[] = [];
    const mine: ConnectThreadSettingsPart[] = [];
    const conflicts: ThreadSettingsVersion[] = [];
    for (const group of groups) {
      const here = connectThreadSettingsPart(localSettings, group);
      const synced = held.agreed.find((item) => item.settings.group === group);
      const theirs = signed?.find((item) => item.settings.group === group);
      const step = decideConnectThreadSettingsStep({ mine: here, synced, theirs });
      if (step === "stop") return this.enable(false);
      if (step === "send") send.push(here);
      if (step === "take" && theirs) take.push(theirs);
      if (step === "ask" && theirs) {
        mine.push(here);
        conflicts.push(theirs);
      }
    }
    const shown = this.#pending;
    const theirs = conflicts.map((part) => part.settings);
    const resolved =
      shown?.kind === "choose" &&
      choice?.revision === revision &&
      shown.revision === revision &&
      sameParts(choice.mine, mine) &&
      sameParts(shown.mine, mine) &&
      sameParts(shown.theirs, theirs);
    if (resolved) {
      if (choice.keep === "connect") take.push(...conflicts);
      else send.push(...mine);
    }
    this.#pending = undefined;
    let agreed = held.agreed;
    let at = held.at;
    const remember = (items: readonly ThreadSettingsVersion[], seenRevision: number) => {
      const keep = agreed.filter(
        (part) => !items.some((item) => item.settings.group === part.settings.group),
      );
      agreed = [...keep, ...items.map(({ revision, settings }) => ({ revision, settings }))];
      at = decodeUtcTimestamp(new Date(now()).toISOString());
      save({ groups, agreed, at, seenRevision });
    };
    if (take.length > 0) {
      const changed = take
        .map((part) => part.settings)
        .filter(
          (part) =>
            !sameThreadSettingsPart(part, connectThreadSettingsPart(localSettings, part.group)),
        );
      if (changed.length > 0) local.write(changed);
      remember(take, revision);
    }
    if (send.length > 0) {
      const next = revision + 1;
      const batch = send.map((settings) => ({
        revision: next,
        settings,
        by: identity.identityFingerprint,
        signature: identity.sign(connectThreadSettingsText(circle.id, next, settings)),
      }));
      const written = await ask({
        method: "PUT",
        path: CONNECT_ROUTES.threadSettings,
        decode: decodeConnectThreadSettingsCopy,
        body: { baseRevision: revision, signed: batch },
      });
      if (written.status === "refused") return written.kind;
      const receipt = written.value.signed;
      if (
        written.value.revision !== next ||
        receipt?.length !== batch.length ||
        !batch.every((sent) => receipt.some((item) => item.signature === sent.signature))
      )
        return "invalid";
      remember(batch, next);
    }
    if (mine.length > 0 && !resolved) {
      this.#pending = {
        kind: "choose",
        groups,
        at,
        mine,
        theirs,
        revision: send.length > 0 ? revision + 1 : revision,
      };
    }
    return undefined;
  }
}

function sameParts(
  left: readonly ConnectThreadSettingsPart[],
  right: readonly ConnectThreadSettingsPart[],
) {
  return (
    left.length === right.length &&
    left.every((part, index) => {
      const other = right[index];
      return other !== undefined && sameThreadSettingsPart(part, other);
    })
  );
}
