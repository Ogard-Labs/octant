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
  type ConnectAfterSignIn,
  type ConnectHostAccountAnswer,
  type ConnectHostAnswer,
  type ConnectHostCommand,
  type ConnectHostLookAnswer,
  type ConnectHostOpenAnswer,
  type ConnectHostRefusalKind,
  type ConnectHostSignIn,
  type ConnectHostStatus,
  type ConnectLeaveWhen,
  type ConnectLeaving,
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
  type ConnectWayBack,
  type ShellSettings,
  type UserProfile,
} from "@octant/contracts";
import {
  CONNECT_CODE_TRIES,
  CONNECT_REACH_MAX_DEVICES,
  CONNECT_ROUTES,
  decodeConnectAccount,
  decodeConnectAllowance,
  decodeConnectCopyAnswer,
  decodeConnectDone,
  decodeConnectEmailSignInStarted,
  decodeConnectLeavingAnswer,
  decodeConnectNotices,
  decodeConnectPasskeys,
  decodeConnectPasskeysOffered,
  decodeConnectProfileCopy,
  decodeConnectProviderStarted,
  decodeConnectSharePass,
  decodeConnectSignedIn,
} from "@octant/contracts/octant-connect";
import {
  CONNECT_CIRCLE_ROUTES,
  decodeConnectCircleLast,
  type ConnectCircleWrite,
  type ConnectHostAddAnswer,
  type ConnectHostAddRequest,
} from "@octant/contracts/octant-connect-circle";
import {
  connectEmailKey,
  connectNameBeforeAccepted,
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
import {
  ConnectCircleKeeper,
  type ConnectAccepted,
  type ConnectComputerIdentity,
} from "./connectCircleKeeper";
import { ConnectClient, type ConnectBytes, type ConnectFetch } from "./connectClient";
import { ConnectContact, type ConnectWebSocketConstructor } from "./connectContact";
import {
  ConnectIntroductions,
  connectAcceptedEntries,
  type ConnectDevicesPort,
  type ConnectListenerFacts,
} from "./connectIntroductions";
import { ConnectThreadSettingsSync, type ThreadSettingsPort } from "./connectThreadSettings";
import { ConnectKey } from "./connectKey";
import { openConnectReturn, type ConnectReturn, type ConnectReturned } from "./connectReturn";
import { SIGNED_OUT, type ConnectHostState, type ConnectStatePort } from "./connectState";
import type { ConnectLibraryHost, ConnectLibraryService } from "./library/connectLibraryService";
import type { ConnectSharedService } from "./shared/connectSharedService";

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
  /** The artifact library, which goes by this sign-in and its list. */
  readonly library?: Pick<
    ConnectLibraryService,
    "attach" | "leaving" | "listens" | "look" | "soon" | "takingOff"
  >;
  /** Artifacts that people share with each other, which go by the same. */
  readonly shares?: Pick<ConnectSharedService, "attach" | "listens" | "look" | "soon"> &
    Partial<Pick<ConnectSharedService, "leaving" | "takingOff">>;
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
/** A copy of all that is kept has a line for each part of the artifact library. */
const CONNECT_MAX_COPY_BYTES = 32 * 1024 * 1024;
const CONNECT_COPY_WAIT_MS = 60_000;

/** The key made for a sign-in that waits for its code, and the service it was made for. */
interface MadeKey {
  readonly keyRef: string;
  readonly key: ConnectKey;
  readonly role: ConnectRole;
  readonly about: ConnectAbout;
}

interface Pending {
  readonly shown: ConnectHostSignIn;
  /** Absent while adding a way to sign in: the signed-in key asks. */
  readonly made?: MadeKey;
  /** Where the browser hands its answer back; absent when the person types a code. */
  readonly back?: ConnectReturn;
  /** What the person signs in again for. */
  readonly after?: ConnectAfterSignIn | undefined;
  /** No computer was on the list when they began, so any sign-in would do. */
  readonly nobody?: boolean;
}

type BrowserWay = "passkey" | "provider";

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

/** A sign-in that is not in may read none of it, and an older or numeric service has none. */
const WITHOUT_PASSKEYS: ReadonlySet<ConnectHostRefusalKind> = new Set([
  "not-found",
  "not-offered",
  "not-allowed",
]);
/** Where this computer has no say over the person's list until it is settled which one that is. */
const NOT_ON_LIST: ReadonlySet<ConnectHostStatus["standing"]["kind"]> = new Set([
  "waiting",
  "stopped",
  "confirm",
  "replaced",
]);

type SignedInAs = Pick<NonNullable<ConnectHostState["signedIn"]>, "address" | "email">;
const isSameAccount = (one: SignedInAs, other: SignedInAs): boolean =>
  one.address === other.address && connectEmailKey(one.email) === connectEmailKey(other.email);

type Refusal = ConnectHostRefusalKind | undefined;
type Refused = { readonly status: "refused"; readonly kind: ConnectHostRefusalKind };
const refused = (kind: ConnectHostRefusalKind): Refused => ({ status: "refused", kind });
/** For what a service has always known since it knew it at all. */
const olderThanThis = (kind: ConnectHostRefusalKind): ConnectHostRefusalKind =>
  kind === "not-found" ? "service-older" : kind;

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
  /** Why what the person signed in again for was not done, though they may be signed in. */
  #notDone: ConnectHostRefusalKind | undefined;
  #suggestedName: ConnectSignedIn["suggestedName"];
  #choice: { readonly theirs: UserProfile; readonly revision: number } | undefined;
  #profileDueAt = 0;
  /** What the account's links may be, as Connect last said; undefined without a limit. */
  #links: NonNullable<ConnectHostStatus["signedIn"]>["links"];
  #linksDueAt = 0;
  /** The service's terms, and whether the account is about to go, as Connect last said. */
  #notices: Pick<NonNullable<ConnectHostStatus["signedIn"]>, "terms" | "goesAt"> = {};
  #noticesDueAt = 0;
  #lastDueAt = 0;
  /** Something changed in the circle that has not been read yet. */
  #unread = false;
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
      last: () => {
        const address = this.#state.signedIn?.address;
        if (address === undefined) return undefined;
        const at = { address, method: "POST", path: CONNECT_CIRCLE_ROUTES.last } as const;
        const decode = decodeConnectCircleLast;
        return { address, ask: (body) => this.#client.ask({ ...at, body, decode }) };
      },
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
      changed: (circle) => {
        this.#introductions.settle(circle);
        options.library?.soon();
        options.shares?.soon();
      },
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
      // Also with the relay off: Connect then only introduces, and the device comes in directly.
      listener: () => (options.remoteAccess() === "on" ? options.listener.facts() : undefined),
      added: () => this.#state.added ?? [],
      keepAdded: (added) => this.#save({ added }),
      reachChanged: () => this.#contact?.reachChanged(),
      now: this.#now,
    });
    const host: ConnectLibraryHost = {
      account: () => {
        const { signedIn } = this.#state;
        if (signedIn === undefined) return undefined;
        const { address, email, ended } = signedIn;
        return { address, email, ended: ended === true };
      },
      ask: (request) => this.#askForFiles(request),
      circle: async () => (this.#isOnList() ? await this.#circle.held() : undefined),
      circleIsNewer: () => this.#later(() => this.#readCircle()),
      matched: () => this.#state.matched ?? [],
      identity: options.computer,
      entryOf: (member) => [...this.#circle.members].find(([, theirs]) => theirs === member)?.[0],
      ended: () => {
        const { signedIn } = this.#state;
        if (signedIn !== undefined && signedIn.ended !== true) this.#markEnded(signedIn);
      },
      keepsChanged: () => this.#contact?.reachChanged(),
    };
    options.library?.attach(host);
    options.shares?.attach(host);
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
              ...(this.#links === undefined ? {} : { links: this.#links }),
              ...this.#notices,
              ...(signedIn.providerName === undefined
                ? {}
                : { provider: { name: signedIn.providerName } }),
              ...(this.#suggestedName === undefined ? {} : { suggestedName: this.#suggestedName }),
            },
          }),
      standing: this.#circle.standing,
      ...(this.#notDone === undefined ? {} : { notDone: this.#notDone }),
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
    void this.#learnShareAddress().catch(() => undefined);
  }

  stop(): void {
    this.#stopped = true;
    this.#pending?.back?.close();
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
    if (reply.status === "refused") return reply;
    // An older service has never heard of either question, and offers none.
    const [offered, terms] = await Promise.all([
      this.#client.ask({
        address,
        method: "GET",
        path: CONNECT_ROUTES.passkeysOffered,
        decode: decodeConnectPasskeysOffered,
      }),
      this.#client.terms(address),
    ]);
    const passkeys = offered.status === "ok" && offered.value.signIn;
    return {
      status: "ok",
      about: reply.value,
      ...(passkeys ? { passkeys } : {}),
      ...(terms === undefined ? {} : { terms }),
    };
  }

  async account(): Promise<ConnectHostAccountAnswer> {
    return await this.#next(async () => {
      const reply: ConnectReply<ConnectAccount> = await this.#signed({
        method: "GET",
        path: CONNECT_ROUTES.account,
        decode: decodeConnectAccount,
      });
      if (reply.status === "refused") return reply;
      const passkeys = await this.#signed({
        method: "GET",
        path: CONNECT_ROUTES.passkeys,
        decode: decodeConnectPasskeys,
      });
      if (passkeys.status === "refused" && !WITHOUT_PASSKEYS.has(passkeys.kind)) return passkeys;
      const read = await this.#circle.sync();
      if (read === "not-signed-in") return refused(read);
      const circle = await this.#circle.held();
      const { members, service, standing } = this.#circle;
      const entries = connectAcceptedEntries({
        circle,
        keys: members,
        removedHere: (member) => this.#introductions.wasRemovedHere(member),
      });
      const known = new Set(entries.accepted.map(({ entryId }) => entryId));
      const own = this.#state.signedIn?.entryId;
      if (own !== undefined) known.add(own);
      // Only what Connect just said tells who has no sign-in, or is not on the list; a guess would alarm.
      const isIn = circle !== undefined && read === undefined && standing.kind === "in";
      return {
        ...reply.value,
        // Beside the question for a code, where one in a name would be read.
        entries: reply.value.entries.map((entry) =>
          circle === undefined || service === "older" || known.has(entry.entryId)
            ? entry
            : { ...entry, name: connectNameBeforeAccepted(entry) as ConnectName },
        ),
        ...entries,
        leftBehind: isIn ? this.#introductions.leftBehind(circle, new Set(members.values())) : [],
        ...(passkeys.status === "refused"
          ? {}
          : {
              passkeys: passkeys.value.passkeys.map((passkey) =>
                isIn && circle.members.get(passkey.addedBy)?.role !== "computer"
                  ? { ...passkey, notOnList: true as const }
                  : passkey,
              ),
            }),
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

  /**
   * Whoever runs the service may have moved its share service since this
   * computer signed in. Where links go stays the person's choice.
   */
  async #learnShareAddress(): Promise<void> {
    const { signedIn: asked } = this.#state;
    if (asked === undefined || asked.ended === true) return;
    const about = await this.#client.about(asked.address);
    if (about.status === "refused") return;
    const { shareAddress } = about.value;
    await this.#next(async () => {
      const { signedIn } = this.#state;
      if (signedIn?.address !== asked.address || signedIn.shareAddress === shareAddress) return;
      const { shareAddress: _before, ...rest } = signedIn;
      this.#save({
        signedIn: { ...rest, ...(shareAddress === undefined ? {} : { shareAddress }) },
      });
    });
  }

  /** Whether links go to the share service beside Connect, on this account. */
  #sharesAt(serviceUrl: string): boolean {
    const { signedIn } = this.#state;
    if (signedIn?.shareAddress === undefined || signedIn.ended === true || !this.#isIn()) {
      return false;
    }
    return new URL(serviceUrl).origin === new URL(signedIn.shareAddress).origin;
  }

  /** How many days a link may last there; undefined for any other service and without a limit. */
  mostLinkDays(serviceUrl: string): number | undefined {
    if (serviceUrl === "" || !this.#sharesAt(serviceUrl)) return undefined;
    return this.#links?.mostDays;
  }

  /** What was read of one account says nothing about the next. */
  #forgetRead(): void {
    this.#links = undefined;
    this.#linksDueAt = 0;
    this.#notices = {};
    this.#noticesDueAt = 0;
  }

  /** What the account's links may be. An older service does not say, and limits none. */
  async #readLinks(): Promise<void> {
    if (this.#state.signedIn?.shareAddress === undefined || !this.#isIn()) return;
    const every = this.#options.timing?.profileLookMs ?? CONNECT_PROFILE_LOOK_MS;
    this.#linksDueAt = this.#now() + every;
    const reply = await this.#signed({
      method: "GET",
      path: CONNECT_ROUTES.allowance,
      decode: decodeConnectAllowance,
    });
    if (reply.status === "refused" && reply.kind !== "not-found") {
      this.#linksDueAt = this.#now() + Math.min(every, CONNECT_PROFILE_RETRY_MS);
      return;
    }
    const { mostLinkDays: mostDays, mostLinks: most } = reply.status === "ok" ? reply.value : {};
    this.#links =
      most === undefined && mostDays === undefined
        ? undefined
        : {
            ...(most === undefined ? {} : { most }),
            ...(mostDays === undefined ? {} : { mostDays }),
          };
  }

  /**
   * Also while it waits to be accepted, since what it says is for whoever signed in.
   * The answer is whether the service said it now. What was read before stays otherwise.
   */
  async #readNotices(): Promise<boolean> {
    const every = this.#options.timing?.profileLookMs ?? CONNECT_PROFILE_LOOK_MS;
    this.#noticesDueAt = this.#now() + every;
    const reply = await this.#signed({
      method: "GET",
      path: CONNECT_ROUTES.notices,
      decode: decodeConnectNotices,
    });
    if (reply.status === "refused" && reply.kind !== "not-found") {
      this.#noticesDueAt = this.#now() + Math.min(every, CONNECT_PROFILE_RETRY_MS);
      return false;
    }
    const { goesAt, terms } = reply.status === "ok" ? reply.value : {};
    this.#notices = {
      ...(terms === undefined ? {} : { terms }),
      ...(goesAt === undefined ? {} : { goesAt }),
    };
    return reply.status === "ok";
  }

  async #acceptTerms(from: string): Promise<Refusal> {
    const refusal = await this.#asked(CONNECT_ROUTES.terms, { from });
    const isRead = await this.#readNotices();
    if (refusal !== "not-found") return refusal;
    // Others stand there by now, which the person has not seen, or none at all.
    return isRead && this.#notices.terms === undefined ? undefined : "terms-changed";
  }

  /** All that the service keeps, as a file that the person can read. */
  async #takeCopy(): Promise<ConnectHostRefusalKind | { readonly copy: string }> {
    const reply = await this.#signed({
      method: "GET",
      path: CONNECT_ROUTES.copy,
      timeoutMs: CONNECT_COPY_WAIT_MS,
      mostBytes: CONNECT_MAX_COPY_BYTES,
      decode: decodeConnectCopyAnswer,
    });
    if (reply.status === "refused") return olderThanThis(reply.kind);
    return { copy: `${JSON.stringify(reply.value.copy, undefined, 2)}\n` };
  }

  async #lookAtLeaving(): Promise<ConnectHostRefusalKind | { readonly leaving: ConnectLeaving }> {
    const reply = await this.#signed({
      method: "GET",
      path: CONNECT_ROUTES.leave,
      decode: decodeConnectLeavingAnswer,
    });
    return reply.status === "ok" ? { leaving: reply.value.may } : olderThanThis(reply.kind);
  }

  /**
   * At once, it closes the person's list with the account, so that computers
   * that are away learn it too, and forgets this sign-in as when it signs out.
   */
  async #deleteAccount(when: ConnectLeaveWhen, sharesAnyway = false): Promise<Refusal> {
    const ask = async (close?: ConnectCircleWrite) => {
      const reply = await this.#signed({
        method: "POST",
        path: CONNECT_ROUTES.leave,
        body: { when, ...(close === undefined ? {} : { close }) },
        decode: decodeConnectDone,
      });
      return reply.status === "ok" ? undefined : refused(olderThanThis(reply.kind));
    };
    if (when === "later") {
      const refusal = (await ask())?.kind;
      await this.#readNotices();
      return refusal;
    }
    // One that cannot be read here is no list that this computer could close.
    const held = this.#isOnList() ? await this.#circle.held() : undefined;
    // Sign close / left for all shares while this computer's account and list are still live.
    if (held !== undefined && this.#options.shares?.leaving !== undefined) {
      const leftShares = await this.#options.shares.leaving({ all: true });
      if (!sharesAnyway && leftShares.status !== "ready") {
        return leftShares.status === "incomplete" ? "shares-incomplete" : "shares-unchecked";
      }
    }
    const refusal =
      held === undefined ? (await ask())?.kind : await this.#circle.removeEveryone(ask);
    if (refusal !== undefined) return refusal;
    const { signedIn } = this.#state;
    // Nothing is there any more to tell that this computer goes, so it only stops here.
    if (signedIn !== undefined) this.#save({ signedIn: { ...signedIn, ended: true } });
    await this.#options.library?.leaving();
    await this.#forgetSignIn();
    return undefined;
  }

  async #keepAccount(): Promise<Refusal> {
    const reply = await this.#signed({
      method: "DELETE",
      path: CONNECT_ROUTES.leave,
      decode: decodeConnectDone,
    });
    const isRead = await this.#readNotices();
    if (reply.status === "ok") return undefined;
    // Another computer may have stopped it a moment before.
    const isKept = isRead && this.#notices.goesAt === undefined;
    return isKept ? undefined : olderThanThis(reply.kind);
  }

  /** A pass to publish one link on Connect's own share service; undefined for any other service. */
  async sharePassFor(input: {
    readonly serviceUrl: string;
    readonly shareId: string;
  }): Promise<string | undefined> {
    if (!this.#sharesAt(input.serviceUrl)) return undefined;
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
      this.#notDone = undefined;
      const done = await this.#run(command);
      const connect = this.status();
      return typeof done === "string"
        ? { status: "refused", kind: done, connect }
        : { status: "ok", connect, ...done };
    });
  }

  #next<A>(run: () => Promise<A>): Promise<A> {
    const result = this.#turn.then(run).finally(() => {
      // Nothing is left to do of whatever was not done. A sign-in that ended is not in.
      const isIn = this.#circle.standing.kind === "in" && this.#state.signedIn?.ended !== true;
      if (isIn) this.#notDone = undefined;
    });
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

  /** Why it did not run, or what came of it besides the state it left. */
  async #run(
    command: ConnectHostCommand,
  ): Promise<
    | Refusal
    | Extract<ConnectAccepted, { readonly accepted: unknown }>
    | { readonly copy: string }
    | { readonly leaving: ConnectLeaving }
  > {
    switch (command.kind) {
      case "ask-email-code":
      case "ask-provider":
      case "ask-passkey":
        return await this.#ask(command);
      case "link-provider":
        return await this.#askToAdd("provider");
      case "add-passkey":
        return await this.#askToAdd("passkey");
      case "enter-code":
        return await this.#enterCode(command.code);
      case "stop-sign-in":
        await this.#dropPending();
        return undefined;
      case "sign-out":
        return await this.#signOut(command.sharesAnyway === true, command.confirmShares === false);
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
      case "accept": {
        const answer = await this.#circle.accept(command.code);
        return "refusal" in answer ? answer.refusal : answer;
      }
      case "decline":
        return await this.#circle.decline(String(command.joinId));
      case "confirm":
        // Another code there means something stood in between: nothing here is kept.
        if (!command.matches) return await this.#signOut();
        return await this.#circle.confirm(command.code);
      case "start-over":
        return await this.#circle.startOver();
      case "ask-again":
        return await this.#circle.askAgain();
      case "answer-replaced":
        return await this.#circle.answerReplaced(command.mine);
      case "put-list-back":
        return await this.#circle.putListBack();
      case "take-off":
        if (NOT_ON_LIST.has(this.#circle.standing.kind)) return "not-allowed";
        // This computer signs itself out by signing out, never by this.
        if (command.member === this.#options.computer().identityFingerprint) return "not-allowed";
        return await this.#takeOff(
          command.member,
          command.anyway === true,
          command.sharesAnyway === true,
        );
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
        if (command.entryId === signedIn.entryId) {
          return await this.#signOut(command.sharesAnyway === true);
        }
        const read = await this.#circle.sync();
        const signsForAll =
          this.#circle.standing.kind === "in" && (await this.#circle.held()) !== undefined;
        const member = this.#circle.members.get(command.entryId);
        if (signsForAll) {
          // Out of the circle first: signed out but still accepted, it would go
          // on reaching every computer directly.
          const kept =
            member === undefined
              ? read
              : await this.#takeOff(member, command.anyway === true, command.sharesAnyway === true);
          if (kept !== undefined) return kept;
        }
        const refusal = await this.#asked(CONNECT_ROUTES.signOut, {
          kind: "one",
          entryId: command.entryId,
        });
        // It heard that it was taken off, and signed itself out before it was asked to.
        if (refusal === "not-found" && signsForAll && member !== undefined) return undefined;
        if (refusal !== undefined || signsForAll || this.#circle.service === "older") {
          return refusal;
        }
        return "still-accepted";
      }
      case "sign-out-everywhere": {
        if (NOT_ON_LIST.has(this.#circle.standing.kind)) return "not-allowed";
        if (this.#options.shares?.leaving !== undefined) {
          const leftShares = await this.#options.shares.leaving({
            all: true,
            requireConfirmation: command.confirmShares === false,
          });
          if (leftShares.status === "confirmation-required") return "shares-last";
          if (command.sharesAnyway !== true && leftShares.status !== "ready") {
            return leftShares.status === "incomplete" ? "shares-incomplete" : "shares-unchecked";
          }
        }
        const own = this.#options.computer().identityFingerprint;
        const others = (await this.#computersOnList()).filter((member) => member !== own);
        // Nobody is left who could read on, so nothing about it is asked.
        await this.#options.library?.takingOff(others, { anyway: true });
        await this.#options.library?.leaving();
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
      case "remove-passkey":
        return await this.#asked(CONNECT_ROUTES.passkeyRemove, { passkeyId: command.passkeyId });
      case "accept-terms":
        return await this.#acceptTerms(command.from);
      case "take-copy":
        return await this.#takeCopy();
      case "look-at-leaving":
        return await this.#lookAtLeaving();
      case "delete-account":
        return await this.#deleteAccount(command.when, command.sharesAnyway === true);
      case "keep-account":
        return await this.#keepAccount();
    }
  }

  /** On the person's list, or at a service that keeps none: what is only for those in is for it. */
  #isIn(): boolean {
    const { kind } = this.#circle.standing;
    return kind === "in" || kind === "service-older";
  }

  /** Whether what this computer signs counts: it is on the list that stands, and signed in. */
  #isOnList(): boolean {
    return this.#circle.standing.kind === "in" && this.#state.signedIn?.ended !== true;
  }

  async #computersOnList(): Promise<ReadonlyArray<string>> {
    const members = [...((await this.#circle.held())?.members ?? [])];
    return members.flatMap(([member, { role }]) => (role === "computer" ? [member] : []));
  }

  /** The others are first told where that one's part of the artifact library ends. */
  async #takeOff(member: string, libraryAnyway: boolean, sharesAnyway: boolean): Promise<Refusal> {
    if ((await this.#computersOnList()).includes(member)) {
      const unsure = await this.#options.library?.takingOff([member], { anyway: libraryAnyway });
      if (unsure !== undefined) return unsure;
      const lastShare = await this.#options.shares?.takingOff?.([member], {
        anyway: sharesAnyway,
      });
      if (lastShare !== undefined) return lastShare;
    }
    return await this.#circle.remove(member);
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
    command: Extract<
      ConnectHostCommand,
      { readonly kind: "ask-email-code" | "ask-provider" | "ask-passkey" }
    >,
  ): Promise<Refusal> {
    const { address } = command;
    const looked = await this.#client.about(address);
    if (looked.status === "refused") return looked.kind;
    const about = looked.value;
    if (command.kind === "ask-provider" && about.provider === undefined) return "not-offered";
    await this.#dropPending();
    const nobody = this.#nobodyLeft();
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
    const windowless = command.kind !== "ask-passkey" && command.windowless === true;
    const role: ConnectRole = windowless ? "computer" : "desktop";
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
        after: command.then,
        nobody,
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
    if (windowless) {
      // The browser may be on another computer, so the person types what it shows.
      const started = await this.#client.ask({
        address,
        method: "POST",
        path: CONNECT_ROUTES.signInProvider,
        body: { registration },
        decode: decodeConnectProviderStarted,
      });
      if (started.status === "refused") return started.kind;
      return this.#awaitPage(about, "provider", started.value, { made });
    }
    const way = command.kind === "ask-passkey" ? "passkey" : "provider";
    const after = command.kind === "ask-passkey" ? command.then : undefined;
    return await this.#throughBrowser(about, way, { made, after, nobody }, (back) =>
      this.#client.ask({
        address,
        method: "POST",
        path: CONNECT_ROUTES.signInBrowser,
        body: { registration, with: way, back },
        decode: decodeConnectProviderStarted,
      }),
    );
  }

  /** Adds a way to sign in to the account this computer is signed in to. */
  async #askToAdd(add: BrowserWay): Promise<Refusal> {
    const { signedIn } = this.#state;
    if (signedIn === undefined || signedIn.ended === true) return "no-sign-in";
    await this.#dropPending();
    const { address, providerName } = signedIn;
    const provider = providerName === undefined ? {} : { provider: { name: providerName } };
    return await this.#throughBrowser({ address, ...provider }, add, {}, (back) =>
      this.#signed({
        method: "POST",
        path: CONNECT_ROUTES.addBrowser,
        body: { add, back },
        decode: decodeConnectProviderStarted,
      }),
    );
  }

  /** Opens the port the browser comes back to, then asks Connect for the page to open. */
  async #throughBrowser(
    at: Pick<ConnectAbout, "address" | "provider">,
    way: BrowserWay,
    rest: Pick<Pending, "made" | "after" | "nobody">,
    start: (back: ConnectWayBack) => Promise<ConnectReply<ConnectProviderStarted>>,
  ): Promise<Refusal> {
    let back: ConnectReturn;
    try {
      back = await openConnectReturn({
        requestId: () => this.#livePending()?.shown.requestId,
        take: (code) => {
          const requestId = this.#livePending()?.shown.requestId;
          return this.#next(() => this.#cameBack(requestId, code));
        },
      });
    } catch {
      return "unavailable";
    }
    const started = await start({ kind: "loopback", port: back.port });
    let refusal: Refusal;
    if (this.#stopped) {
      // Stopping closed what was open then, and nothing comes by here again.
      refusal = "unavailable";
    } else if (started.status === "refused") {
      // An older service has never heard of the browser handing its answer back.
      refusal = started.kind === "not-found" ? "service-older" : started.kind;
    } else {
      refusal = this.#awaitPage(at, way, started.value, { ...rest, back });
    }
    if (refusal !== undefined) back.close();
    return refusal;
  }

  /** The page to open must be the service's own: it is opened in the person's browser. */
  #awaitPage(
    { address, provider }: Pick<ConnectAbout, "address" | "provider">,
    way: BrowserWay,
    { expiresAt, openUrl, requestId }: ConnectProviderStarted,
    rest: Omit<Pending, "shown">,
  ): Refusal {
    if (!connectPageIsOwn(address, openUrl)) return "not-connect";
    if (way === "provider" && provider === undefined) return "not-offered";
    this.#pending = {
      ...rest,
      shown: {
        address,
        requestId,
        expiresAt,
        triesLeft: CONNECT_CODE_TRIES,
        via:
          way === "provider" && provider !== undefined
            ? { kind: way, name: provider.name, openUrl }
            : { kind: "passkey", openUrl },
        ...(rest.back === undefined ? {} : { returns: true as const }),
        ...(rest.made === undefined ? { linking: true as const } : {}),
      },
    };
    return undefined;
  }

  /**
   * The browser came back. Its answer is good for one try, so whatever comes of
   * it ends the wait, and the page there says whether the signing in worked.
   */
  async #cameBack(requestId: string | undefined, code: string): Promise<ConnectReturned> {
    const pending = this.#livePending();
    if (pending === undefined || pending.shown.requestId !== requestId) return "failed";
    const refusal = await this.#complete(pending, code);
    if (refusal === undefined) return "done";
    await this.#dropPending();
    return refusal === "another-account" ? refusal : "failed";
  }

  async #enterCode(code: string): Promise<Refusal> {
    const pending = this.#livePending();
    // What a browser hands back is not for typing, so nobody can be talked into it.
    if (pending === undefined || pending.shown.returns === true) return "no-sign-in";
    const refusal = await this.#complete(pending, code);
    if (
      refusal === "code-refused" &&
      this.#pending === pending &&
      readConnectTypedCode(code).kind !== "server"
    ) {
      const { shown } = pending;
      this.#pending = {
        ...pending,
        shown: { ...shown, triesLeft: Math.max(0, shown.triesLeft - 1) },
      };
    }
    return refusal ?? this.#notDone;
  }

  /** Why it did not sign in. What the person did it for may still not be done after it. */
  async #complete(pending: Pending, code: string): Promise<Refusal> {
    const { after, made, shown } = pending;
    const body = { requestId: shown.requestId, code };
    if (made === undefined) {
      const refusal = await this.#asked(CONNECT_ROUTES.addBrowserComplete, body);
      if (refusal === undefined) this.#endPending();
      return refusal;
    }
    const reply = await this.#client.ask({
      address: shown.address,
      method: "POST",
      path: CONNECT_ROUTES.signInComplete,
      body,
      key: made.key,
      decode: decodeConnectSignedIn,
    });
    if (reply.status === "refused") return reply.kind;
    const { address } = shown;
    const { email, entryId } = reply.value;
    const { circle, signedIn } = this.#state;
    const keepsList = after !== undefined || (signedIn?.ended === true && circle !== undefined);
    if (keepsList && signedIn !== undefined && !isSameAccount(signedIn, { address, email })) {
      // It was to show whose list this is, or to go on with the one still here.
      // Taking the other account instead would throw that very list away.
      this.#notDone = "another-account";
      await this.#client.ask({
        address,
        method: "POST",
        path: CONNECT_ROUTES.signOut,
        body: { kind: "one", entryId },
        key: made.key,
        decode: decodeConnectDone,
      });
      await this.#dropPending();
      return "another-account";
    }
    await this.#adopt(made, reply.value, pending);
    return undefined;
  }

  /** Signed in from here on, and then does what the person signed in again for. */
  async #adopt(
    made: MadeKey,
    answer: ConnectSignedIn,
    { after, nobody }: Pick<Pending, "after" | "nobody">,
  ): Promise<void> {
    const { about, keyRef, key, role } = made;
    const before = this.#state.signedIn;
    const oldKey = before === undefined ? undefined : await this.#signingKey();
    // Who is accepted was for one service and one account.
    const same =
      before !== undefined &&
      isSameAccount(before, { address: about.address, email: answer.email });
    if (!same && before !== undefined) await this.#leaveCircle(before);
    const { other } = this.#state;
    this.#endContact();
    this.#circle.reset({ justSignedIn: true });
    this.#threadSettings?.reset();
    this.#forgetRead();
    this.#key = { ref: keyRef, key };
    this.#suggestedName =
      this.#options.profile.read().displayName === undefined ? answer.suggestedName : undefined;
    this.#save({
      ...(same ? {} : { profile: undefined, threadSettings: undefined }),
      // They want their own list, so nothing goes on with the other one meanwhile.
      ...(after === "put-list-back" && other !== undefined
        ? { other: { ...other, answer: "keep" as const } }
        : {}),
      reachable: same ? this.#state.reachable : true,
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
    // Not before the new sign-in is there: a window takes one that is gone and
    // left nothing for one that failed.
    this.#endPending();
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
    // Signing in again turns nothing on that the person turned off since.
    if (!same) await this.#options.listener.ensureOn();
    // Told and read at once, so the person sees where this computer stands.
    const refusal = await this.#tellEntry();
    if (refusal === undefined) await this.#circle.sync();
    // It was for the list of the account the person had open, and no other.
    if (same && after !== undefined) {
      this.#notDone = refusal ?? (await this.#goOnWith(after, nobody === true));
    }
    await this.#reconcile();
  }

  async #goOnWith(after: ConnectAfterSignIn, nobodyWasLeft: boolean): Promise<Refusal> {
    // Nothing is left to do when the service has this computer's list already.
    if (this.#circle.standing.kind === "in") return undefined;
    if (after === "put-list-back") return await this.#circle.putListBack();
    const refusal = await this.#circle.startOver();
    // Another computer began a list while they signed in. What stands here now is the way on.
    const isBegun = nobodyWasLeft && !this.#nobodyLeft();
    return refusal === "needs-proof" && isBegun ? undefined : refusal;
  }

  #nobodyLeft(): boolean {
    const { standing } = this.#circle;
    return standing.kind === "waiting" && standing.nobody === true;
  }

  /** What accepting gave here goes with the sign-in; what the person paired with a code stays. */
  async #leaveCircle(
    signedIn: NonNullable<ConnectHostState["signedIn"]>,
    { closeShares = true }: { readonly closeShares?: boolean } = {},
  ): Promise<Refusal> {
    await this.#options.library?.leaving();
    if (closeShares && signedIn.ended !== true) await this.#options.shares?.leaving?.();
    const refusal = signedIn.ended === true ? undefined : await this.#circle.leave();
    this.#save({ circle: undefined, joining: undefined, other: undefined });
    this.#introductions.settle(undefined);
    return refusal;
  }

  async #signOut(sharesAnyway = false, requireSharesConfirmation = false): Promise<Refusal> {
    const { signedIn } = this.#state;
    if (signedIn === undefined) return "no-sign-in";
    // Check and close last-computer shares before forgetting local credentials unless forced.
    if (signedIn.ended !== true && !sharesAnyway && this.#options.shares?.leaving !== undefined) {
      const leftShares = await this.#options.shares.leaving({
        all: false,
        requireConfirmation: requireSharesConfirmation,
      });
      if (leftShares.status === "confirmation-required") return "shares-last";
      if (leftShares.status !== "ready") {
        return leftShares.status === "incomplete" ? "shares-incomplete" : "shares-unchecked";
      }
    }
    // Every open connection ends now, whether or not Connect hears of it.
    this.#endContact();
    const own = this.#options.computer().identityFingerprint;
    const wasIn = (await this.#circle.held())?.members.has(own) === true;
    const replaced = this.#state.other !== undefined;
    const left = await this.#leaveCircle(signedIn, { closeShares: false });
    const refusal =
      signedIn.ended === true
        ? undefined
        : await this.#asked(CONNECT_ROUTES.signOut, { kind: "one", entryId: signedIn.entryId });
    await this.#forgetSignIn();
    const ended = refusal === "not-signed-in" || refusal === "no-sign-in";
    if (refusal !== undefined && !ended) return refusal;
    // It could not write itself off the list it was on: its sign-in had ended,
    // another list stood in that one's place, or the writing failed. The others
    // still accept it unless one of them took it out.
    const notWritten = replaced || left !== undefined || ended || signedIn.ended === true;
    return notWritten && (wasIn || left !== undefined) ? "still-accepted" : undefined;
  }

  async #forgetSignIn(): Promise<void> {
    const { added, signedIn, unusedKeys } = this.#state;
    this.#endContact();
    this.#circle.reset();
    this.#threadSettings?.reset();
    this.#forgetRead();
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

  #endPending(): void {
    this.#pending?.back?.close();
    this.#pending = undefined;
  }

  async #dropPending(): Promise<void> {
    this.#endPending();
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
    readonly mostBytes?: number;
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

  /** The library and shares read the answers themselves: some are files, and some say to wait. */
  async #askForFiles(
    request: Omit<Parameters<ConnectClient["askLibrary"]>[0], "address" | "key">,
  ): Promise<ConnectBytes | ConnectHostRefusalKind> {
    const { signedIn } = this.#state;
    if (signedIn === undefined || signedIn.ended === true) return "no-sign-in";
    const key = await this.#signingKey();
    if (key === undefined) return "no-key-storage";
    const { address } = signedIn;
    return (await this.#client.askLibrary({ ...request, address, key })) ?? "unreachable";
  }

  async #asked(path: string, body: unknown): Promise<Refusal> {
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
  async #readLast(): Promise<void> {
    if (this.#now() < this.#lastDueAt || this.#state.circle === undefined) return;
    this.#lastDueAt = this.#now() + CONNECT_LAST_LOOK_MS;
    await this.#circle.readLast();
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

  async #tellEntry(): Promise<Refusal> {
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
    // A service that has never heard of circles, of a library or of shares would refuse the word.
    const reads = {
      ...(this.#circle.service === "keeps-circles" ? { circle: true as const } : {}),
      ...(this.#options.library?.listens === true ? { library: true as const } : {}),
      ...(this.#options.shares?.listens === true ? { shares: true as const } : {}),
    };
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
    if (this.#livePending() === undefined) this.#endPending();
    await this.#deleteUnusedKeys();
    const { signedIn } = this.#state;
    const circle = await this.#circle.held();
    // Also while a sign-in has ended or waits to be accepted, since what had to
    // go while the listener was off still has to. A kept list that does not
    // read now is not the same as none.
    if (circle !== undefined || this.#state.circle === undefined) {
      this.#introductions.settle(circle);
    }
    if (signedIn === undefined) return;
    if (signedIn.ended === true) return await this.#readLast();
    if (this.#contact === undefined) {
      // It tells Connect the entry and reads the circle itself, before each dial.
      await this.#keepContact();
    } else {
      await this.#tellEntry();
      // Gone by now when that found that the sign-in has ended.
      this.#contact?.reachChanged();
      // Connect says when something changed, but not when a request ran out or
      // this computer may show a code, or answer somebody, again.
      const { asking, owesAnswer, standing } = this.#circle;
      const waits = ["waiting", "stopped", "replaced"].includes(standing.kind);
      if (waits || owesAnswer || asking.length > 0 || this.#unread) await this.#readCircle();
    }
    if (this.#now() >= this.#profileDueAt) await this.#syncProfile();
    if (this.#now() >= this.#linksDueAt) await this.#readLinks();
    if (this.#now() >= this.#noticesDueAt) await this.#readNotices();
    this.#options.library?.look();
    this.#options.shares?.look();
    await this.#threadSettings?.look();
  }

  /** Connect says once that something changed, so a reading that failed is made up for. */
  async #readCircle(): Promise<void> {
    this.#unread = true;
    this.#unread = (await this.#circle.sync()) !== undefined;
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
      circleChanged: () => this.#later(() => this.#readCircle()),
      libraryChanged: () => this.#options.library?.soon(),
      sharesChanged: () => this.#options.shares?.soon(),
      answer: (introduction) => this.#next(() => this.#introductions.answer(introduction)),
      serve: this.#options.serve,
      ...(this.#options.timing === undefined ? {} : { timing: this.#options.timing }),
    });
  }

  // The profile.

  async #syncProfile(retried = false): Promise<Refusal> {
    if (this.#state.profile === undefined) return undefined;
    if (!this.#isIn()) {
      // Due at once when it is let in.
      this.#profileDueAt = 0;
      return undefined;
    }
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

  async #sendProfile(profile: UserProfile, baseRevision: number): Promise<Refusal> {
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

  async #chooseProfile(keep: "this-computer" | "connect"): Promise<Refusal> {
    const choice = this.#choice;
    if (choice === undefined) return "not-found";
    if (keep === "connect") return this.#takeProfile(choice.theirs, choice.revision);
    const refusal = await this.#sendProfile(this.#options.profile.read(), choice.revision);
    // Newer again since the person looked: show them that one.
    return refusal === "profile-changed" ? await this.#syncProfile(true) : refusal;
  }
}
