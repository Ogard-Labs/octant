// Octant Connect on the computer that signs in to it. Signing in here lists
// this computer and lets the person's own devices through; which devices are
// theirs is what they accepted, on this computer or another one already in
// (connectCircleKeeper). A Connect service can turn none of it on and add
// nobody. Rules: docs/design/octant-connect.md.

import { randomUUID } from "node:crypto";
import type { Duplex } from "node:stream";
import {
  decodeUtcTimestamp,
  type ConnectAbout,
  type ConnectAccount,
  type ConnectEntryId,
  type ConnectHostAccountAnswer,
  type ConnectHostAnswer,
  type ConnectHostCommand,
  type ConnectHostLookAnswer,
  type ConnectHostOpenAnswer,
  type ConnectHostRefusalKind,
  type ConnectHostSignIn,
  type ConnectHostStatus,
  type ConnectName,
  type ConnectOpenRequest,
  type ConnectOwnEntryUpdate,
  type ConnectPlatform,
  type ConnectProfileCopy,
  type ConnectProviderStarted,
  type ConnectReach,
  type ConnectRegistration,
  type ConnectRole,
  type ConnectSignedIn,
  type ShellSettings,
  type UserProfile,
} from "@octant/contracts";
import {
  CONNECT_CODE_TRIES,
  CONNECT_REACH_MAX_DEVICES,
  CONNECT_ROUTES,
  decodeConnectAccount,
  decodeConnectDone,
  decodeConnectEmailSignInStarted,
  decodeConnectProfileCopy,
  decodeConnectProviderStarted,
  decodeConnectSharePass,
  decodeConnectSignedIn,
} from "@octant/contracts/octant-connect";
import {
  CONNECT_CIRCLE_ROUTES,
  decodeConnectCircleLast,
  type ConnectHostAddAnswer,
  type ConnectHostAddRequest,
} from "@octant/contracts/octant-connect-circle";
import {
  connectEmailKey,
  connectNameFrom,
  connectPageIsOwn,
  connectRoleMay,
  connectThreadSettingsPart,
  sameThreadSettingsPart,
  decideConnectProfileStep,
  readConnectTypedCode,
  type ConnectReply,
} from "@octant/domain";
import { sniffBinaryImageMediaType } from "../fileImagePreview";
import type { ProviderCredentialStore } from "../providers/credentialBrokerClient";
import type { RequestTransportFacts } from "../server";
import { ConnectCircleKeeper, type ConnectComputerIdentity } from "./connectCircleKeeper";
import { ConnectClient, type ConnectFetch } from "./connectClient";
import { ConnectContact, type ConnectWebSocketConstructor } from "./connectContact";
import {
  ConnectIntroductions,
  connectAcceptedEntries,
  type ConnectDevicesPort,
  type ConnectListenerFacts,
} from "./connectIntroductions";
import { ConnectThreadSettingsSync, type ThreadSettingsPort } from "./connectThreadSettings";
import { ConnectKey } from "./connectKey";
import { SIGNED_OUT, type ConnectHostState, type ConnectStatePort } from "./connectState";

export interface ConnectHostServiceOptions {
  readonly state: ConnectStatePort;
  /** The credential broker's place for Connect keys; absent on a host without protected storage. */
  readonly keys: ProviderCredentialStore | undefined;
  /** Asked only once the person signs in, since it makes the identity when there is none. */
  readonly computer: () => ConnectComputerIdentity;
  readonly displayName: () => string;
  readonly platform: ConnectPlatform;
  readonly devices: ConnectDevicesPort;
  readonly listener: {
    /** Turns the private listener on when it is off, since a device comes in on it. */
    readonly ensureOn: () => Promise<void>;
    readonly facts: () => ConnectListenerFacts | undefined;
  };
  readonly remoteAccess: () => ConnectHostStatus["remoteAccess"];
  readonly serve: (stream: Duplex, facts: RequestTransportFacts) => boolean;
  readonly threadSettings?: ThreadSettingsPort;
  readonly profile: {
    readonly read: () => UserProfile;
    /** False when the profile, or its picture, cannot be used here. */
    readonly write: (profile: UserProfile) => boolean;
  };
  readonly fetch?: ConnectFetch;
  readonly WebSocket?: ConnectWebSocketConstructor;
  readonly now?: () => number;
  readonly timing?: {
    readonly retryMs?: number;
    readonly silenceMs?: number;
    readonly profileLookMs?: number;
  };
}

/** How often the profile is read again; Connect does not say when it changed. */
const CONNECT_PROFILE_LOOK_MS = 10 * 60_000;
const CONNECT_PROFILE_RETRY_MS = 60_000;
/** How often a computer whose sign-in ended asks who has been taken off since. */
const CONNECT_LAST_LOOK_MS = 10 * 60_000;
/** Connect waits fifteen seconds for the other computer. */
const CONNECT_INTRODUCTION_WAIT_MS = 20_000;

/** The key made for a sign-in that waits for its code, and the service it was made for. */
interface MadeKey {
  readonly keyRef: string;
  readonly key: ConnectKey;
  readonly role: ConnectRole;
  readonly about: ConnectAbout;
}

interface Pending {
  readonly shown: ConnectHostSignIn;
  /** Absent while linking a provider: the signed-in key asks. */
  readonly made?: MadeKey;
}

/**
 * Whether a profile's picture is the kind of image it says it is. A copy from
 * Connect is untrusted, however it got there; the contract holds its size and
 * the closed list of kinds.
 */
export function avatarIsItsDeclaredImage({ avatar }: UserProfile): boolean {
  if (avatar.kind !== "image") return true;
  const [head = "", data = ""] = avatar.dataUrl.split(",", 2);
  const kind = sniffBinaryImageMediaType(Buffer.from(data, "base64"), "");
  return kind !== undefined && head === `data:${kind};base64`;
}

type Refused = { readonly status: "refused"; readonly kind: ConnectHostRefusalKind };
const refused = (kind: ConnectHostRefusalKind): Refused => ({ status: "refused", kind });

export class ConnectHostService {
  readonly #options: ConnectHostServiceOptions;
  readonly #client: ConnectClient;
  readonly #circle: ConnectCircleKeeper;
  readonly #threadSettings: ConnectThreadSettingsSync | undefined;
  readonly #introductions: ConnectIntroductions;
  readonly #now: () => number;
  #state: ConnectHostState;
  #key: { readonly ref: string; readonly key: ConnectKey } | undefined;
  #pending: Pending | undefined;
  #contact: ConnectContact | undefined;
  /** The entry Connect last took, as sent, so a look sends only what changed. */
  #toldEntry: string | undefined;
  #problem: ConnectHostRefusalKind | undefined;
  #suggestedName: ConnectSignedIn["suggestedName"];
  #choice: { readonly theirs: UserProfile; readonly revision: number } | undefined;
  #profileDueAt = 0;
  #lastDueAt = 0;
  /** Commands and the regular look run one at a time, so none acts on a state another is changing. */
  #turn: Promise<unknown> = Promise.resolve();
  #stopped = false;

  constructor(options: ConnectHostServiceOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#client = new ConnectClient({
      fetch: options.fetch ?? ((url, init) => fetch(url, init)),
      now: this.#now,
    });
    this.#state = options.state.load();
    this.#circle = new ConnectCircleKeeper({
      identity: options.computer,
      entryId: () => this.#state.signedIn?.entryId,
      connectKeyFingerprint: async () => (await this.#signingKey())?.fingerprint,
      ask: (request) => this.#signed(request),
      kept: () => this.#state,
      keep: (change) => {
        // Replacing the list of accepted computers requires a fresh choice
        // before this computer shares any settings with the new list.
        if (
          "circle" in change &&
          change.circle?.[0]?.signature !== this.#state.circle?.[0]?.signature
        ) {
          this.#threadSettings?.reset();
          this.#save({ ...change, threadSettings: undefined });
        } else {
          this.#save(change);
        }
      },
      changed: (circle) => this.#introductions.settle(circle),
      takenOut: ({ endsSignIn }) => this.#takenOut(endsSignIn),
      now: this.#now,
    });
    if (options.threadSettings !== undefined) {
      this.#threadSettings = new ConnectThreadSettingsSync({
        local: options.threadSettings,
        state: () => this.#state.threadSettings,
        save: (threadSettings) => this.#save({ threadSettings }),
        ask: (request) => this.#signed(request),
        computer: options.computer,
        circle: () => this.#circle.held(),
        now: this.#now,
      });
    }
    this.#introductions = new ConnectIntroductions({
      identity: options.computer,
      keeper: this.#circle,
      devices: options.devices,
      listener: () => (this.#takesDevices() ? options.listener.facts() : undefined),
      added: () => this.#state.added ?? [],
      keepAdded: (added) => this.#save({ added }),
      reachChanged: () => this.#contact?.reachChanged(),
      now: this.#now,
    });
  }

  status(): ConnectHostStatus {
    const { signedIn, reachable, profile } = this.#state;
    const problem = this.#contact?.problem ?? this.#problem;
    const pending = this.#livePending();
    return {
      ...(pending === undefined ? {} : { signIn: pending.shown }),
      ...(signedIn === undefined
        ? {}
        : {
            signedIn: {
              address: signedIn.address,
              email: signedIn.email,
              entryId: signedIn.entryId,
              name: signedIn.name,
              role: signedIn.role,
              contact:
                signedIn.ended === true
                  ? "ended"
                  : this.#contact?.connected === true
                    ? "connected"
                    : "connecting",
              ...(problem === undefined || signedIn.ended === true ? {} : { problem }),
              ...(signedIn.shareAddress === undefined
                ? {}
                : { shareAddress: signedIn.shareAddress }),
              ...(signedIn.providerName === undefined
                ? {}
                : { provider: { name: signedIn.providerName } }),
              ...(this.#suggestedName === undefined ? {} : { suggestedName: this.#suggestedName }),
            },
          }),
      standing: this.#circle.standing,
      asking: this.#circle.asking,
      reachable,
      remoteAccess: this.#options.remoteAccess(),
      threadSettings: this.#threadSettings?.status(),
      profile:
        profile === undefined
          ? { kind: "off" }
          : this.#choice !== undefined
            ? { kind: "choose", theirs: this.#choice.theirs }
            : {
                kind: "in-step",
                ...(profile.synced === undefined ? {} : { at: profile.synced.at }),
              },
    };
  }

  /** Picks up where the last run left off, and forgets keys no sign-in uses. */
  start(): void {
    this.#later(() => this.#reconcile());
  }

  stop(): void {
    this.#stopped = true;
    this.#contact?.stop();
    this.#contact = undefined;
  }

  /** The regular look: a device that expired, a renamed computer, an old profile copy, a sign-in left waiting. */
  look(): Promise<void> {
    return this.#next(() => this.#reconcile());
  }

  /** A device was paired, revoked or changed its key, or remote access was paused. */
  devicesChanged(mode?: "after-response"): void {
    this.#contact?.reachChanged(mode);
  }

  threadSettingsChanged(change?: {
    readonly previous: ShellSettings;
    readonly settings: ShellSettings;
  }): void {
    const sync = this.#state.threadSettings;
    if (sync === undefined || this.#stopped) return;
    if (
      change &&
      sync.groups.every((group) =>
        sameThreadSettingsPart(
          connectThreadSettingsPart(change.previous, group),
          connectThreadSettingsPart(change.settings, group),
        ),
      )
    )
      return;
    this.#later(async () => this.#threadSettings?.sync());
  }

  /** The person edited their profile here. */
  profileChanged(): void {
    if (this.#state.profile === undefined) return;
    this.#later(() => this.#syncProfile());
  }

  async lookAt(address: string): Promise<ConnectHostLookAnswer> {
    const reply = await this.#client.about(address);
    return reply.status === "ok" ? { status: "ok", about: reply.value } : reply;
  }

  async account(): Promise<ConnectHostAccountAnswer> {
    return await this.#next(async () => {
      const reply: ConnectReply<ConnectAccount> = await this.#signed({
        method: "GET",
        path: CONNECT_ROUTES.account,
        decode: decodeConnectAccount,
      });
      if (reply.status === "refused") return reply;
      const read = await this.#circle.sync();
      if (read === "not-signed-in") return refused(read);
      const circle = await this.#circle.held();
      const { members, standing } = this.#circle;
      return {
        ...reply.value,
        ...connectAcceptedEntries({
          circle,
          keys: members,
          removedHere: (member) => this.#introductions.wasRemovedHere(member),
        }),
        // Only what Connect just said tells who has no sign-in; a guess would alarm.
        leftBehind:
          circle === undefined || read !== undefined || standing.kind !== "in"
            ? []
            : this.#introductions.leftBehind(circle, new Set(members.values())),
      };
    });
  }

  /** Has another of the person's computers add a window here. Not in turn: the other one may take a while. */
  async addComputer(request: ConnectHostAddRequest): Promise<ConnectHostAddAnswer> {
    const { signedIn } = this.#state;
    if (signedIn === undefined || signedIn.ended === true) return refused("no-sign-in");
    if (!connectRoleMay(signedIn.role, "open-connection")) return refused("not-allowed");
    return await this.#introductions.add(request, {
      name: signedIn.name,
      platform: this.#options.platform,
      ask: (asked) =>
        this.#signed({ ...asked, method: "POST", timeoutMs: CONNECT_INTRODUCTION_WAIT_MS }),
    });
  }

  /** Signs the first message of a window's connection to another of the person's computers. */
  async open(request: ConnectOpenRequest): Promise<ConnectHostOpenAnswer> {
    const { signedIn } = this.#state;
    if (signedIn === undefined || signedIn.ended === true) return refused("no-sign-in");
    if (!connectRoleMay(signedIn.role, "open-connection")) return refused("not-allowed");
    const key = await this.#signingKey();
    if (key === undefined) return refused("no-key-storage");
    return {
      status: "ok",
      connectAddress: signedIn.address,
      hello: key.hello(signedIn.address, CONNECT_ROUTES.open, request, this.#now()),
    };
  }

  /** A pass to publish one link on Connect's own share service; undefined for any other service. */
  async sharePassFor(input: {
    readonly serviceUrl: string;
    readonly shareId: string;
  }): Promise<string | undefined> {
    const { signedIn } = this.#state;
    if (signedIn?.shareAddress === undefined || signedIn.ended === true) return undefined;
    if (new URL(input.serviceUrl).origin !== new URL(signedIn.shareAddress).origin) {
      return undefined;
    }
    const reply = await this.#signed({
      method: "POST",
      path: CONNECT_ROUTES.sharePass,
      body: { shareId: input.shareId },
      decode: decodeConnectSharePass,
    });
    return reply.status === "ok" ? reply.value.pass : undefined;
  }

  command(command: ConnectHostCommand): Promise<ConnectHostAnswer> {
    return this.#next(async () => {
      const refusal = await this.#run(command);
      const connect = this.status();
      return refusal === undefined
        ? { status: "ok", connect }
        : { status: "refused", kind: refusal, connect };
    });
  }

  #next<A>(run: () => Promise<A>): Promise<A> {
    const result = this.#turn.then(run);
    this.#turn = result.catch(() => undefined);
    return result;
  }

  /** Nobody waits for it, and the next regular look tries again. */
  #later(run: () => Promise<unknown>): void {
    void this.#next(run).catch(() => undefined);
  }

  #save(change: Partial<ConnectHostState>): void {
    this.#state = { ...this.#state, ...change };
    this.#options.state.save(this.#state);
  }

  async #run(command: ConnectHostCommand): Promise<ConnectHostRefusalKind | undefined> {
    switch (command.kind) {
      case "ask-email-code":
      case "ask-provider":
        return await this.#ask(command);
      case "link-provider":
        return await this.#askToLink();
      case "enter-code":
        return await this.#enterCode(command.code);
      case "stop-sign-in":
        await this.#dropPending();
        return undefined;
      case "sign-out":
        return await this.#signOut();
      default:
    }
    // A local opt-out also works after the service ended this sign-in.
    if (command.kind === "sync-thread-settings" && !command.enabled) {
      return this.#threadSettings?.enable(false);
    }
    const { signedIn } = this.#state;
    if (signedIn === undefined || signedIn.ended === true) return "no-sign-in";
    switch (command.kind) {
      case "rename":
        this.#save({ signedIn: { ...signedIn, name: command.name } });
        return await this.#tellEntry();
      case "reach":
        this.#save({ reachable: command.reachable });
        if (command.reachable) await this.#options.listener.ensureOn();
        this.#contact?.reachChanged();
        await this.#reconcile();
        return undefined;
      case "accept":
        return await this.#circle.accept(String(command.joinId), command.code);
      case "decline":
        return await this.#circle.decline(String(command.joinId));
      case "confirm":
        // Another code there means something stood in between: nothing here is kept.
        if (!command.matches) return await this.#signOut();
        return await this.#circle.confirm(command.code);
      case "start-over":
        return await this.#circle.startOver();
      case "take-off":
        // This computer signs itself out by signing out, never by this.
        if (command.member === this.#options.computer().identityFingerprint) return "not-allowed";
        return await this.#circle.remove(command.member);
      case "let-back-in": {
        const read = await this.#circle.sync();
        const member = this.#circle.members.get(command.entryId);
        if (member === undefined) return read ?? "not-found";
        this.#introductions.letBackIn(member);
        return undefined;
      }
      case "sync-thread-settings":
        return this.#threadSettings === undefined
          ? "not-offered"
          : this.#threadSettings.enable(true, command.groups);
      case "choose-thread-settings":
        return this.#threadSettings === undefined
          ? "not-offered"
          : this.#threadSettings.sync(command);
      case "delete-thread-settings-copy":
        return this.#threadSettings === undefined
          ? "not-offered"
          : this.#threadSettings.deleteCopy();
      case "sync-profile":
        this.#choice = undefined;
        this.#save({ profile: command.enabled ? {} : undefined });
        return command.enabled ? await this.#syncProfile() : undefined;
      case "choose-profile":
        return await this.#chooseProfile(command.keep);
      case "delete-profile-copy": {
        const reply = await this.#signed({
          method: "DELETE",
          path: CONNECT_ROUTES.profile,
          decode: decodeConnectProfileCopy,
        });
        if (reply.status === "refused") return reply.kind;
        this.#choice = undefined;
        this.#save({ profile: undefined });
        return undefined;
      }
      case "sign-out-entry": {
        if (command.entryId === signedIn.entryId) return await this.#signOut();
        const kept = await this.#removeFromCircle(command.entryId);
        // Signed out but still accepted, it would go on reaching every computer directly.
        if (kept !== undefined) return kept;
        return await this.#asked(CONNECT_ROUTES.signOut, {
          kind: "one",
          entryId: command.entryId,
        });
      }
      case "sign-out-everywhere": {
        const kept = await this.#circle.removeEveryone();
        if (kept !== undefined) return kept;
        const refusal = await this.#asked(CONNECT_ROUTES.signOut, { kind: "all" });
        if (refusal === undefined) await this.#forgetSignIn();
        return refusal;
      }
      case "unlink-provider": {
        const refusal = await this.#asked(CONNECT_ROUTES.providerUnlink, {
          linkId: command.linkId,
        });
        // The link may be what this computer came in through.
        this.#toldEntry = undefined;
        await this.#tellEntry();
        return refusal;
      }
    }
  }

  /** Out of the circle first, so each computer takes the device off as well. */
  async #removeFromCircle(entryId: ConnectEntryId): Promise<ConnectHostRefusalKind | undefined> {
    if ((await this.#circle.held()) === undefined) return undefined;
    const read = await this.#circle.sync();
    const member = this.#circle.members.get(entryId);
    return member === undefined ? read : await this.#circle.remove(member);
  }

  /** Whoever took this computer out meant to sign it out, so it does that itself at once. */
  async #takenOut(endsSignIn: boolean): Promise<void> {
    this.#introductions.settle(undefined);
    const { signedIn } = this.#state;
    if (!endsSignIn || signedIn === undefined || signedIn.ended === true) return;
    await this.#asked(CONNECT_ROUTES.signOut, { kind: "one", entryId: signedIn.entryId });
    this.#markEnded(signedIn);
  }

  // Signing in.

  async #ask(
    command: Extract<ConnectHostCommand, { readonly kind: "ask-email-code" | "ask-provider" }>,
  ): Promise<ConnectHostRefusalKind | undefined> {
    const { address } = command;
    const looked = await this.#client.about(address);
    if (looked.status === "refused") return looked.kind;
    const about = looked.value;
    if (command.kind === "ask-provider" && about.provider === undefined) return "not-offered";
    await this.#dropPending();
    const keyRef = randomUUID();
    const { key, secret } = ConnectKey.make();
    // Written down first, so a key is never left in the broker that nothing here names.
    this.#save({ unusedKeys: [...this.#state.unusedKeys, keyRef] });
    try {
      if (this.#options.keys === undefined) return "no-key-storage";
      await this.#options.keys.set(keyRef, secret);
    } catch {
      return "no-key-storage";
    }
    const role: ConnectRole = command.windowless === true ? "computer" : "desktop";
    const registration: ConnectRegistration = {
      publicKey: key.publicKey,
      name: this.#name(),
      platform: this.#options.platform,
      role,
    };
    const made: MadeKey = { keyRef, key, role, about };
    if (command.kind === "ask-email-code") {
      const started = await this.#client.ask({
        address,
        method: "POST",
        path: CONNECT_ROUTES.signInEmail,
        body: { registration, email: command.email },
        decode: decodeConnectEmailSignInStarted,
      });
      if (started.status === "refused") return started.kind;
      const { requestId, expiresAt, delivery } = started.value;
      this.#pending = {
        made,
        shown: {
          address,
          requestId,
          expiresAt,
          triesLeft: CONNECT_CODE_TRIES,
          via: { kind: "email", email: command.email, delivery },
        },
      };
      return undefined;
    }
    const started = await this.#client.ask({
      address,
      method: "POST",
      path: CONNECT_ROUTES.signInProvider,
      body: { registration },
      decode: decodeConnectProviderStarted,
    });
    if (started.status === "refused") return started.kind;
    return this.#awaitProvider(address, about.provider?.name, started.value, made);
  }

  /** The page to open must be the service's own: it is opened in the person's browser. */
  #awaitProvider(
    address: ConnectAbout["address"],
    name: ConnectName | undefined,
    started: ConnectProviderStarted,
    made?: MadeKey,
  ): ConnectHostRefusalKind | undefined {
    if (name === undefined || !connectPageIsOwn(address, started.openUrl)) return "not-connect";
    this.#pending = {
      ...(made === undefined ? {} : { made }),
      shown: {
        address,
        requestId: started.requestId,
        expiresAt: started.expiresAt,
        triesLeft: CONNECT_CODE_TRIES,
        via: { kind: "provider", name, openUrl: started.openUrl },
        ...(made === undefined ? { linking: true as const } : {}),
      },
    };
    return undefined;
  }

  async #askToLink(): Promise<ConnectHostRefusalKind | undefined> {
    const { signedIn } = this.#state;
    if (signedIn === undefined || signedIn.ended === true) return "no-sign-in";
    await this.#dropPending();
    const started = await this.#signed({
      method: "POST",
      path: CONNECT_ROUTES.providerLink,
      decode: decodeConnectProviderStarted,
    });
    if (started.status === "refused") return started.kind;
    return this.#awaitProvider(signedIn.address, signedIn.providerName, started.value);
  }

  async #enterCode(code: string): Promise<ConnectHostRefusalKind | undefined> {
    const pending = this.#livePending();
    if (pending === undefined) return "no-sign-in";
    const body = { requestId: pending.shown.requestId, code };
    const { made } = pending;
    const reply: ConnectReply<ConnectSignedIn | undefined> =
      made === undefined
        ? await this.#signed({
            method: "POST",
            path: CONNECT_ROUTES.providerLinkComplete,
            body,
            decode: (value) => {
              decodeConnectDone(value);
              return undefined;
            },
          })
        : await this.#client.ask({
            address: pending.shown.address,
            method: "POST",
            path: CONNECT_ROUTES.signInComplete,
            body,
            key: made.key,
            decode: decodeConnectSignedIn,
          });
    if (reply.status === "refused") {
      if (reply.kind === "code-refused" && readConnectTypedCode(code).kind !== "server") {
        const { shown } = pending;
        this.#pending = {
          ...pending,
          shown: { ...shown, triesLeft: Math.max(0, shown.triesLeft - 1) },
        };
      }
      return reply.kind;
    }
    this.#pending = undefined;
    if (made !== undefined && reply.value !== undefined) await this.#adopt(made, reply.value);
    return undefined;
  }

  async #adopt(made: MadeKey, answer: ConnectSignedIn): Promise<void> {
    const { about, keyRef, key, role } = made;
    const before = this.#state.signedIn;
    const oldKey = before === undefined ? undefined : await this.#signingKey();
    // Who is accepted was for one service and one account.
    const same =
      before !== undefined &&
      before.address === about.address &&
      connectEmailKey(before.email) === connectEmailKey(answer.email);
    if (!same && before !== undefined) await this.#leaveCircle(before);
    this.#endContact();
    this.#circle.reset({ justSignedIn: true });
    this.#threadSettings?.reset();
    this.#key = { ref: keyRef, key };
    this.#suggestedName =
      this.#options.profile.read().displayName === undefined ? answer.suggestedName : undefined;
    this.#save({
      ...(same ? {} : { profile: undefined, threadSettings: undefined }),
      reachable: true,
      signedIn: {
        address: about.address,
        keyRef,
        entryId: answer.entryId,
        email: answer.email,
        name: same ? before.name : this.#name(),
        role,
        ...(about.shareAddress === undefined ? {} : { shareAddress: about.shareAddress }),
        ...(about.provider === undefined ? {} : { providerName: about.provider.name }),
      },
      unusedKeys: [
        ...this.#state.unusedKeys.filter((ref) => ref !== keyRef),
        ...(before === undefined ? [] : [before.keyRef]),
      ],
    });
    if (before !== undefined && before.ended !== true && oldKey !== undefined) {
      await this.#client.ask({
        address: before.address,
        method: "POST",
        path: CONNECT_ROUTES.signOut,
        body: { kind: "one", entryId: before.entryId },
        key: oldKey,
        decode: decodeConnectDone,
      });
    }
    await this.#options.listener.ensureOn();
    // Told and read at once, so the person sees where this computer stands.
    if ((await this.#tellEntry()) === undefined) await this.#circle.sync();
    await this.#reconcile();
  }

  /** What accepting gave here goes with the sign-in; what the person paired with a code stays. */
  async #leaveCircle(
    signedIn: NonNullable<ConnectHostState["signedIn"]>,
  ): Promise<ConnectHostRefusalKind | undefined> {
    const refusal = signedIn.ended === true ? undefined : await this.#circle.leave();
    this.#save({ circle: undefined, joining: undefined });
    this.#introductions.settle(undefined);
    return refusal;
  }

  async #signOut(): Promise<ConnectHostRefusalKind | undefined> {
    const { signedIn } = this.#state;
    if (signedIn === undefined) return "no-sign-in";
    // Every open connection ends now, whether or not Connect hears of it.
    this.#endContact();
    const own = this.#options.computer().identityFingerprint;
    const wasIn = (await this.#circle.held())?.members.has(own) === true;
    const left = await this.#leaveCircle(signedIn);
    const refusal =
      signedIn.ended === true
        ? undefined
        : await this.#asked(CONNECT_ROUTES.signOut, { kind: "one", entryId: signedIn.entryId });
    await this.#forgetSignIn();
    const ended = refusal === "not-signed-in" || refusal === "no-sign-in";
    if (refusal !== undefined && !ended) return refusal;
    // A sign-in that had ended could not write this computer off the list, and
    // the others still accept it unless one of them took it out.
    if (wasIn && (ended || signedIn.ended === true)) return "not-signed-in";
    return left === "not-signed-in" ? undefined : left;
  }

  async #forgetSignIn(): Promise<void> {
    const { added, signedIn, unusedKeys } = this.#state;
    this.#endContact();
    this.#circle.reset();
    this.#threadSettings?.reset();
    this.#key = undefined;
    this.#choice = undefined;
    this.#suggestedName = undefined;
    this.#state = SIGNED_OUT;
    this.#save({
      // Whatever could not be taken off while the listener was off.
      ...(added === undefined ? {} : { added }),
      unusedKeys: signedIn === undefined ? unusedKeys : [...unusedKeys, signedIn.keyRef],
    });
    this.#introductions.settle(undefined);
    await this.#deleteUnusedKeys();
  }

  #livePending(): Pending | undefined {
    const pending = this.#pending;
    if (pending === undefined) return undefined;
    return Date.parse(pending.shown.expiresAt) > this.#now() ? pending : undefined;
  }

  async #dropPending(): Promise<void> {
    this.#pending = undefined;
    await this.#deleteUnusedKeys();
  }

  async #deleteUnusedKeys(): Promise<void> {
    const waiting = this.#livePending()?.made?.keyRef;
    for (const ref of this.#state.unusedKeys) {
      if (ref === waiting) continue;
      try {
        await this.#options.keys?.delete(ref);
      } catch {
        // A locked or closed store keeps it; the next look asks again.
        continue;
      }
      this.#save({ unusedKeys: this.#state.unusedKeys.filter((each) => each !== ref) });
    }
  }

  #name(): ConnectName {
    return connectNameFrom(this.#options.displayName(), "Computer") as ConnectName;
  }

  // Staying in contact.

  async #signingKey(): Promise<ConnectKey | undefined> {
    const ref = this.#state.signedIn?.keyRef;
    if (ref === undefined) return undefined;
    if (this.#key?.ref === ref) return this.#key.key;
    try {
      const secret = await this.#options.keys?.resolve(ref);
      if (secret === undefined) return undefined;
      this.#key = { ref, key: ConnectKey.read(secret) };
      return this.#key.key;
    } catch {
      return undefined;
    }
  }

  async #signed<A>(request: {
    readonly method: "GET" | "POST" | "PUT" | "DELETE";
    readonly path: string;
    readonly body?: unknown;
    readonly timeoutMs?: number;
    readonly decode: (value: unknown) => A;
  }): Promise<ConnectReply<A>> {
    const { signedIn } = this.#state;
    if (signedIn === undefined || signedIn.ended === true) return refused("no-sign-in");
    const key = await this.#signingKey();
    const reply: ConnectReply<A> =
      key === undefined
        ? refused("no-key-storage")
        : await this.#client.ask({ ...request, address: signedIn.address, key });
    if (reply.status === "refused" && reply.kind === "not-signed-in") this.#markEnded(signedIn);
    return reply;
  }

  async #asked(path: string, body: unknown): Promise<ConnectHostRefusalKind | undefined> {
    const reply = await this.#signed({ method: "POST", path, body, decode: decodeConnectDone });
    return reply.status === "ok" ? undefined : reply.kind;
  }

  /** The choices stay, so signing in again with the same address picks them up. */
  #markEnded(signedIn: NonNullable<ConnectHostState["signedIn"]>): void {
    if (this.#state.signedIn?.entryId !== signedIn.entryId) return;
    this.#endContact();
    this.#save({ signedIn: { ...signedIn, ended: true } });
    this.#lastDueAt = 0;
    this.#later(() => this.#reconcile());
  }

  /** The person may have taken someone off, or this computer itself, as its sign-in ended or later. */
  async #readLast({ address }: NonNullable<ConnectHostState["signedIn"]>): Promise<void> {
    if (this.#now() < this.#lastDueAt || this.#state.circle === undefined) return;
    this.#lastDueAt = this.#now() + CONNECT_LAST_LOOK_MS;
    await this.#circle.readLast({
      address,
      ask: (body) =>
        this.#client.ask({
          address,
          method: "POST",
          path: CONNECT_CIRCLE_ROUTES.last,
          body,
          decode: decodeConnectCircleLast,
        }),
    });
  }

  #endContact(): void {
    this.#contact?.stop();
    this.#contact = undefined;
    this.#toldEntry = undefined;
    this.#problem = undefined;
  }

  #entry(): ConnectOwnEntryUpdate | undefined {
    const { signedIn } = this.#state;
    if (signedIn === undefined) return undefined;
    const { hostId, identityFingerprint } = this.#options.computer();
    return { name: signedIn.name, computer: { hostId, identityFingerprint } };
  }

  async #tellEntry(): Promise<ConnectHostRefusalKind | undefined> {
    const entry = this.#entry();
    if (entry === undefined) return "no-sign-in";
    const text = JSON.stringify(entry);
    if (this.#toldEntry === text) return undefined;
    const reply = await this.#signed({
      method: "PUT",
      path: CONNECT_ROUTES.ownEntry,
      body: entry,
      decode: decodeConnectDone,
    });
    this.#problem = reply.status === "ok" ? undefined : reply.kind;
    if (reply.status === "refused") return reply.kind;
    this.#toldEntry = text;
    return undefined;
  }

  #takesDevices(): boolean {
    return this.#state.reachable && this.#options.remoteAccess() === "on";
  }

  /** Every device paired with this computer: a device is let in by its pairing key, never by Connect's word. */
  #reach(): ConnectReach {
    // A service that has never heard of circles would refuse the word.
    const reads = this.#circle.service === "keeps-circles" ? { circle: true as const } : {};
    if (!this.#takesDevices()) return { reachable: false, fingerprints: [], ...reads };
    const active = this.#options.devices.list().filter(({ state }) => state === "active");
    return {
      reachable: true,
      fingerprints: [...new Set(active.map(({ fingerprint }) => fingerprint))]
        .sort()
        .slice(0, CONNECT_REACH_MAX_DEVICES),
      ...reads,
    };
  }

  async #reconcile(): Promise<void> {
    if (this.#stopped) return;
    if (this.#pending !== undefined && this.#livePending() === undefined) this.#pending = undefined;
    await this.#deleteUnusedKeys();
    const { signedIn } = this.#state;
    if (signedIn === undefined) return this.#introductions.settle(undefined);
    if (signedIn.ended === true) return await this.#readLast(signedIn);
    const circle = await this.#circle.held();
    if (circle !== undefined) this.#introductions.settle(circle);
    if (this.#contact === undefined) {
      // It tells Connect the entry and reads the circle itself, before each dial.
      await this.#keepContact();
    } else {
      await this.#tellEntry();
      this.#contact.reachChanged();
      // Connect says when something changed, but not when a request ran out.
      const { asking, standing } = this.#circle;
      if (asking.length > 0 || standing.kind === "waiting") await this.#circle.sync();
    }
    if (this.#now() >= this.#profileDueAt) await this.#syncProfile();
    await this.#threadSettings?.look();
  }

  async #keepContact(): Promise<void> {
    const { signedIn } = this.#state;
    const key = await this.#signingKey();
    if (signedIn === undefined || this.#stopped) return;
    if (key === undefined) {
      this.#problem = "no-key-storage";
      return;
    }
    const WebSocketImpl = this.#options.WebSocket ?? globalThis.WebSocket;
    this.#contact = new ConnectContact({
      address: signedIn.address,
      key,
      WebSocket: WebSocketImpl,
      now: this.#now,
      hostId: () => String(this.#options.computer().hostId),
      reach: () => this.#reach(),
      introduce: () =>
        this.#next(async () => {
          this.#toldEntry = undefined;
          const told = await this.#tellEntry();
          if (told !== undefined) return told;
          const read = await this.#circle.sync();
          // Once the service has answered about the circle, nothing in it keeps
          // a paired device out.
          const matters = this.#circle.service === "unknown" || read === "not-signed-in";
          return matters ? (read ?? "ok") : "ok";
        }),
      ended: () => this.#markEnded(signedIn),
      circleChanged: () => this.#later(() => this.#circle.sync()),
      answer: (introduction) => this.#next(() => this.#introductions.answer(introduction)),
      serve: this.#options.serve,
      ...(this.#options.timing === undefined ? {} : { timing: this.#options.timing }),
    });
  }

  // The profile.

  async #syncProfile(retried = false): Promise<ConnectHostRefusalKind | undefined> {
    if (this.#state.profile === undefined) return undefined;
    const every = this.#options.timing?.profileLookMs ?? CONNECT_PROFILE_LOOK_MS;
    this.#profileDueAt = this.#now() + every;
    const read = await this.#signed({
      method: "GET",
      path: CONNECT_ROUTES.profile,
      decode: decodeConnectProfileCopy,
    });
    if (read.status === "refused") {
      this.#profileDueAt = this.#now() + Math.min(every, CONNECT_PROFILE_RETRY_MS);
      return read.kind;
    }
    const synced = this.#state.profile?.synced;
    const mine = this.#options.profile.read();
    const step = decideConnectProfileStep({
      mine,
      synced,
      theirs: { revision: read.value.revision, profile: read.value.profile },
    });
    this.#choice = undefined;
    switch (step.kind) {
      case "nothing":
        return undefined;
      case "stop":
        this.#save({ profile: undefined });
        return undefined;
      case "ask":
        this.#choice = { theirs: step.theirs, revision: step.revision };
        return undefined;
      case "take":
        return this.#takeProfile(step.profile, step.revision);
      case "send": {
        const refusal = await this.#sendProfile(mine, step.baseRevision);
        // Another computer wrote in between: read once more and decide again.
        return refusal === "profile-changed" && !retried ? await this.#syncProfile(true) : refusal;
      }
    }
  }

  #takeProfile(profile: UserProfile, revision: number): ConnectHostRefusalKind | undefined {
    if (!this.#options.profile.write(profile)) return "invalid";
    this.#agreed(profile, revision);
    return undefined;
  }

  async #sendProfile(
    profile: UserProfile,
    baseRevision: number,
  ): Promise<ConnectHostRefusalKind | undefined> {
    const reply: ConnectReply<ConnectProfileCopy> = await this.#signed({
      method: "PUT",
      path: CONNECT_ROUTES.profile,
      body: { baseRevision, profile },
      decode: decodeConnectProfileCopy,
    });
    if (reply.status === "refused") return reply.kind;
    this.#agreed(profile, reply.value.revision);
    return undefined;
  }

  #agreed(profile: UserProfile, revision: number): void {
    this.#choice = undefined;
    const at = decodeUtcTimestamp(new Date(this.#now()).toISOString());
    this.#save({ profile: { synced: { revision, profile, at } } });
  }

  async #chooseProfile(
    keep: "this-computer" | "connect",
  ): Promise<ConnectHostRefusalKind | undefined> {
    const choice = this.#choice;
    if (choice === undefined) return "not-found";
    if (keep === "connect") return this.#takeProfile(choice.theirs, choice.revision);
    const refusal = await this.#sendProfile(this.#options.profile.read(), choice.revision);
    // Newer again since the person looked: show them that one.
    return refusal === "profile-changed" ? await this.#syncProfile(true) : refusal;
  }
}
