import {
  CONNECT_PROOF_HEADER,
  CONNECT_ROUTES,
  CONNECT_WIRE_VERSION,
  type ConnectAbout,
  type ConnectAccount,
  type ConnectCopyAnswer,
  type ConnectEmailSignInStarted,
  type ConnectLeavingAnswer,
  type ConnectNotices,
  type ConnectPasskeys,
  type ConnectPasskeysOffered,
  type ConnectProfileCopy,
  type ConnectProviderStarted,
  type ConnectRefusalKind,
  type ConnectAllowance,
  type ConnectSharePass,
  type ConnectSignedIn,
  type ConnectSignOutRequest,
  type ConnectTermsAnswer,
  decodeConnectBrowserAddRequest,
  decodeConnectBrowserSignInRequest,
  type ConnectThreadGroup,
  decodeConnectCompleteRequest,
  decodeConnectEmailSignInRequest,
  decodeConnectOwnEntryUpdate,
  decodeConnectPasskeyRemoveRequest,
  decodeConnectProfileCopy,
  decodeConnectProfileWrite,
  decodeConnectThreadGroups,
  decodeConnectThreadSettingsCopy,
  decodeConnectThreadSettingsWrite,
  decodeConnectProviderSignInRequest,
  decodeConnectProviderUnlinkRequest,
  decodeConnectSharePassRequest,
  decodeConnectSignOutRequest,
  decodeConnectTermsAcceptance,
} from "@octant/contracts/octant-connect";
import {
  CONNECT_CIRCLE_ROUTES,
  type ConnectIntroductionAnswer,
  decodeConnectCircleLastRequest,
  decodeConnectCircleWrite,
  decodeConnectComputerClaim,
  decodeConnectIntroductionRequest,
  decodeConnectJoinStep,
  decodeConnectLeaveRequest,
} from "@octant/contracts/octant-connect-circle";
import {
  CONNECT_SHARE_PASS_LIFETIME_MS,
  type ConnectAct,
  connectRoleMay,
  connectThreadSettingsText,
  connectShareMarkPayload,
  connectSharePassPayload,
  connectSignInMay,
  formatConnectSharePass,
} from "@octant/domain/octant-connect-policy";
import { readAddress } from "./address.ts";
import { answer, refusal } from "./answers.ts";
import type { Circles } from "./circles.ts";
import type { ShareServiceConfig } from "./config.ts";
import { copyOf } from "./copy.ts";
import { hmacBase64Url, isP256PublicKey, signatureHolds } from "./keys.ts";
import type { Leaving } from "./leaving.ts";
import { type Clock, type NetworkBucket, networkKey, type NetworkLimits } from "./limits.ts";
import { passkeyHost } from "./passkeys.ts";
import type { Proofs } from "./proofs.ts";
import type { ConnectRelay } from "./relay.ts";
import type { SignIn } from "./signIn.ts";
import type { ConnectStore, StoredEntry } from "./store.ts";

export interface ApiContext {
  readonly address: string;
  readonly mails: boolean;
  readonly share: ShareServiceConfig | undefined;
  readonly store: ConnectStore;
  readonly signIn: SignIn;
  readonly proofs: Proofs;
  readonly relay: ConnectRelay;
  readonly circles: Circles;
  readonly leaving: Leaving;
  readonly network: NetworkLimits;
  readonly clock: Clock;
}

class Refused extends Error {
  readonly kind: ConnectRefusalKind;
  readonly waitMs: number | undefined;
  constructor(kind: ConnectRefusalKind, waitMs?: number) {
    super(kind);
    this.kind = kind;
    this.waitMs = waitMs;
  }
}

const DAY_MS = 24 * 60 * 60 * 1000;
const DONE = { status: "done" } as const;
const BUCKETS: Readonly<Record<string, NetworkBucket>> = {
  [CONNECT_ROUTES.signInEmail]: "sign-in",
  [CONNECT_ROUTES.signInProvider]: "sign-in",
  [CONNECT_ROUTES.signInBrowser]: "sign-in",
  [CONNECT_ROUTES.addBrowser]: "sign-in",
  [CONNECT_ROUTES.signInComplete]: "code",
  [CONNECT_ROUTES.addBrowserComplete]: "code",
};

const iso = (at: number) => new Date(at).toISOString();

function read<A>(decode: (value: unknown) => A, body: string): A {
  try {
    return decode(JSON.parse(body));
  } catch {
    throw new Refused("invalid");
  }
}

/** A bare read asks only whether a copy exists and which revision a deletion must name. */
function requestedThreadGroups(url: URL): readonly ConnectThreadGroup[] {
  if (url.search === "") return [];
  const groups = url.searchParams.get("groups");
  if (groups === null || url.searchParams.size !== 1) throw new Refused("invalid");
  try {
    return decodeConnectThreadGroups(groups.split(","));
  } catch {
    throw new Refused("invalid");
  }
}

/** Never overwrite a copy from a different format, even when only one group changed. */
function storedThreadSettings(revision: number, settings: string) {
  const copy = read(decodeConnectThreadSettingsCopy, settings);
  const { signed, deletedAtRevision = 0 } = copy;
  if (
    copy.revision !== revision ||
    !signed?.some((part) => part.revision === revision) ||
    signed.some((part) => part.revision <= deletedAtRevision || part.revision > revision)
  ) {
    throw new Refused("invalid");
  }
  return { ...copy, signed };
}

export function about(context: ApiContext): ConnectAbout {
  const provider = context.signIn.providerName;
  return {
    service: "octant-connect",
    wireVersion: CONNECT_WIRE_VERSION,
    address: context.address as ConnectAbout["address"],
    email: context.mails,
    ...(provider === undefined ? {} : { provider: { name: provider } }),
    ...(context.share === undefined ? {} : { shareAddress: context.share.origin }),
  };
}

/** One request to `/v1/`. Undefined when no route has that path. */
export async function handleApi(
  request: Request,
  url: URL,
  context: ApiContext,
  client: string,
): Promise<Response | undefined> {
  if (!url.pathname.startsWith("/v1/")) return undefined;
  const wait = context.network.take(BUCKETS[url.pathname] ?? "read", client);
  if (wait > 0) return refusal("too-many", wait);
  try {
    return await route(request, url, context, networkKey(client));
  } catch (error) {
    if (error instanceof Refused) return refusal(error.kind, error.waitMs);
    throw error;
  }
}

async function route(
  request: Request,
  url: URL,
  context: ApiContext,
  /** The network it came from, as limits count one. */
  from: string,
): Promise<Response | undefined> {
  const { circles, signIn, store } = context;
  const { method } = request;
  const path = `${url.pathname}${url.search}`;
  const body = method === "GET" || method === "DELETE" ? "" : await request.text();
  const at = `${method} ${url.pathname}`;

  /** How it stands to the person's list is worked out anew for each request. */
  const may = (entry: StoredEntry, act: ConnectAct) =>
    connectSignInMay({
      role: entry.role,
      standing: circles.standing(entry),
      proven: signIn.proves(entry.entryId),
      act,
    });
  /** The entry whose key signed this request, once it may do `act`. */
  const signedBy = (act?: ConnectAct): StoredEntry => {
    const checked = context.proofs.check(
      { proof: request.headers.get(CONNECT_PROOF_HEADER), method, path, body },
      (fingerprint) => store.entryByKey(fingerprint)?.publicKey,
    );
    if (checked.status === "refused") throw new Refused(checked.kind);
    const entry = store.entryByKey(checked.keyFingerprint);
    if (entry === undefined) throw new Refused("not-signed-in");
    if (act !== undefined && !may(entry, act)) throw new Refused("not-allowed");
    store.used(entry);
    return entry;
  };
  const offered = (way: "passkey" | "provider") => {
    const held = way === "provider" ? signIn.providerName : passkeyHost(context.address);
    if (held === undefined) throw new Refused("not-offered");
  };
  /** Whoever asks about the account's end, once it is known what the lists and the library say. */
  const leaves = async (): Promise<StoredEntry> => {
    const entry = signedBy();
    const wait = context.leaving.take(entry);
    if (wait > 0) throw new Refused("too-many", wait);
    await context.relay.spend(entry.accountId, context.leaving.effort(entry));
    const still = store.entry(entry.entryId);
    if (still === undefined) throw new Refused("not-signed-in");
    return still;
  };
  /** The list as this sign-in may see it once its request is done. */
  const listFor = ({ entryId }: StoredEntry): Response => {
    const state = circles.state(entryId);
    if (state === undefined) throw new Refused("not-signed-in");
    return answer(state);
  };

  switch (at) {
    case `GET ${CONNECT_ROUTES.about}`:
      return answer(about(context));

    case `GET ${CONNECT_ROUTES.terms}`: {
      const terms = store.terms.current();
      return answer({
        status: "ok",
        ...(terms === undefined ? {} : { terms }),
      } satisfies ConnectTermsAnswer);
    }

    case `POST ${CONNECT_ROUTES.terms}`: {
      const { accountId } = signedBy();
      const { from: day } = read(decodeConnectTermsAcceptance, body);
      // Others may stand by now, which nobody has read who names these.
      if (store.terms.current()?.from !== day) throw new Refused("not-found");
      store.terms.accept(accountId, day, "octant");
      return answer(DONE);
    }

    case `GET ${CONNECT_ROUTES.notices}`:
      return answer(noticesOf(store, signedBy()));

    case `GET ${CONNECT_ROUTES.copy}`: {
      const { accountId, email } = signedBy("take-copy");
      const copy = copyOf(store, email, {
        at: context.clock(),
        where: `the Octant Connect at ${new URL(context.address).host}`,
      });
      await context.relay.spend(accountId, JSON.stringify(copy).length);
      return answer({ status: "ok", copy } satisfies ConnectCopyAnswer);
    }

    case `GET ${CONNECT_ROUTES.leave}`:
      return answer({
        status: "ok",
        may: context.leaving.may(await leaves()),
      } satisfies ConnectLeavingAnswer);

    case `POST ${CONNECT_ROUTES.leave}`: {
      const asked = read(decodeConnectLeaveRequest, body);
      const refused = await context.leaving.leave(await leaves(), asked);
      if (refused !== undefined) throw new Refused(refused);
      return answer(DONE);
    }

    case `DELETE ${CONNECT_ROUTES.leave}`: {
      const refused = context.leaving.keep(await leaves());
      if (refused !== undefined) throw new Refused(refused);
      return answer(DONE);
    }

    case `POST ${CONNECT_ROUTES.signInEmail}`: {
      const asked = read(decodeConnectEmailSignInRequest, body);
      if (!isP256PublicKey(asked.registration.publicKey)) throw new Refused("invalid");
      const email = readAddress(asked.email);
      if (email === undefined) throw new Refused("invalid");
      const started = signIn.startEmail(asked.registration, email, from);
      // The mail leaves after the answer, so its time says nothing about the address.
      setTimeout(started.after, 0);
      return answer({
        status: "started",
        requestId: started.requestId as ConnectEmailSignInStarted["requestId"],
        expiresAt: iso(started.expiresAt) as ConnectEmailSignInStarted["expiresAt"],
        delivery: started.delivery,
      } satisfies ConnectEmailSignInStarted);
    }

    case `POST ${CONNECT_ROUTES.signInProvider}`: {
      // A code to type is for the command line alone. Older windows and phones still ask for one.
      const { registration } = read(decodeConnectProviderSignInRequest, body);
      if (registration.role !== "computer") throw new Refused("not-offered");
      offered("provider");
      if (!isP256PublicKey(registration.publicKey)) throw new Refused("invalid");
      return answer(browserStarted(signIn.startProvider(registration)));
    }

    case `POST ${CONNECT_ROUTES.signInBrowser}`: {
      const asked = read(decodeConnectBrowserSignInRequest, body);
      offered(asked.with);
      if (!isP256PublicKey(asked.registration.publicKey)) throw new Refused("invalid");
      return answer(
        browserStarted(signIn.startBrowser(asked.registration, asked.with, asked.back)),
      );
    }

    case `POST ${CONNECT_ROUTES.signInComplete}`: {
      const asked = read(decodeConnectCompleteRequest, body);
      const key = signIn.keyOf(asked.requestId);
      const checked = context.proofs.check(
        { proof: request.headers.get(CONNECT_PROOF_HEADER), method, path, body },
        () => key,
      );
      // A request that is gone answers as one that is there. A flood ends the
      // requests of strangers first, so which of the two it is would tell who is listed.
      if (checked.status === "refused") {
        throw new Refused(checked.kind === "clock-differs" ? checked.kind : "code-refused");
      }
      const result = signIn.complete(asked.requestId, asked.code);
      if (result.status === "refused") throw new Refused(result.kind);
      return answer({
        status: "signed-in",
        entryId: result.entry.entryId as ConnectSignedIn["entryId"],
        email: result.entry.email,
        ...(result.suggestedName === undefined ? {} : { suggestedName: result.suggestedName }),
      } satisfies ConnectSignedIn);
    }

    case `GET ${CONNECT_ROUTES.account}`: {
      const entry = signedBy("read-account");
      return answer(accountOf(context, entry));
    }

    case `PUT ${CONNECT_ROUTES.ownEntry}`: {
      const entry = signedBy();
      const update = read(decodeConnectOwnEntryUpdate, body);
      if (update.computer !== null && !connectRoleMay(entry.role, "be-listed")) {
        throw new Refused("not-allowed");
      }
      store.updateEntry(entry.entryId, update);
      context.relay.sweep();
      return answer(DONE);
    }

    case `POST ${CONNECT_ROUTES.signOut}`: {
      const entry = signedBy();
      const asked = read(decodeConnectSignOutRequest, body);
      const itself = asked.kind === "one" && asked.entryId === entry.entryId;
      if (!itself && (!may(entry, "sign-others-out") || !phoneMayEnd(context, entry, asked))) {
        throw new Refused("not-allowed");
      }
      if (asked.kind === "all") store.signOutAccount(entry);
      else if (!store.signOut(entry.accountId, asked.entryId)) throw new Refused("not-found");
      context.relay.sweep();
      return answer(DONE);
    }

    case `GET ${CONNECT_CIRCLE_ROUTES.circle}`:
      return listFor(signedBy());

    case `POST ${CONNECT_CIRCLE_ROUTES.circle}`: {
      // Who may write what is the circle's own rule: a device only takes itself out.
      const entry = signedBy();
      const refused = await circles.write(entry, read(decodeConnectCircleWrite, body));
      if (refused !== undefined) throw new Refused(refused);
      // Putting a list back can unlink a provider, and with it end what signed in through it.
      context.relay.sweep();
      return listFor(entry);
    }

    case `PUT ${CONNECT_CIRCLE_ROUTES.computer}`: {
      const entry = signedBy("be-listed");
      const refused = circles.prove(entry, read(decodeConnectComputerClaim, body));
      if (refused !== undefined) throw new Refused(refused);
      return listFor(entry);
    }

    case `POST ${CONNECT_CIRCLE_ROUTES.last}`: {
      const asked = read(decodeConnectCircleLastRequest, body);
      const last = circles.last(asked, context.address);
      if (last.status === "refused") throw new Refused(last.kind);
      return answer(last);
    }

    case `POST ${CONNECT_CIRCLE_ROUTES.join}`: {
      const entry = signedBy();
      const refused = await circles.step(entry, read(decodeConnectJoinStep, body));
      if (refused !== undefined) throw new Refused(refused);
      context.relay.sweep();
      return listFor(entry);
    }

    case `POST ${CONNECT_CIRCLE_ROUTES.introduction}`: {
      const entry = signedBy("open-connection");
      const asked = read(decodeConnectIntroductionRequest, body);
      // The computer would answer the same, so it is not asked.
      if (circles.standing(entry) === "waiting") {
        return answer({
          status: "refused",
          kind: "not-accepted",
        } satisfies ConnectIntroductionAnswer);
      }
      return answer(await context.relay.introduce(entry.accountId, asked));
    }

    case `POST ${CONNECT_ROUTES.addBrowser}`: {
      const entry = signedBy("change-ways-in");
      const asked = read(decodeConnectBrowserAddRequest, body);
      offered(asked.add);
      return answer(browserStarted(signIn.startAdd(entry, asked.add, asked.back)));
    }

    case `POST ${CONNECT_ROUTES.addBrowserComplete}`: {
      const entry = signedBy("change-ways-in");
      const asked = read(decodeConnectCompleteRequest, body);
      if (!signIn.completeAdd(asked.requestId, asked.code, entry)) {
        throw new Refused("code-refused");
      }
      return answer(DONE);
    }

    case `POST ${CONNECT_ROUTES.providerLink}`:
      // Its page showed a code to type. Older apps still ask for it.
      throw new Refused("not-offered");

    case `POST ${CONNECT_ROUTES.providerUnlink}`: {
      const entry = signedBy("change-ways-in");
      const asked = read(decodeConnectProviderUnlinkRequest, body);
      if (!store.unlinkProvider(entry.accountId, asked.linkId)) throw new Refused("not-found");
      signIn.tellWaysIn(entry.email, "provider-unlinked");
      context.relay.sweep();
      return answer(DONE);
    }

    case `GET ${CONNECT_ROUTES.passkeys}`: {
      const entry = signedBy("change-ways-in");
      offered("passkey");
      return answer(passkeysOf(store, entry));
    }

    case `POST ${CONNECT_ROUTES.passkeyRemove}`: {
      const entry = signedBy("change-ways-in");
      const asked = read(decodeConnectPasskeyRemoveRequest, body);
      if (!store.removePasskey(entry.accountId, asked.passkeyId)) throw new Refused("not-found");
      signIn.tellWaysIn(entry.email, "passkey-removed");
      return answer(DONE);
    }

    case `GET ${CONNECT_ROUTES.passkeysOffered}`:
      return answer({
        status: "ok",
        signIn: passkeyHost(context.address) !== undefined && store.anyPasskey(),
      } satisfies ConnectPasskeysOffered);

    case `GET ${CONNECT_ROUTES.profile}`:
      return answer(profileOf(store, signedBy("sync-profile")));

    case `PUT ${CONNECT_ROUTES.profile}`: {
      const entry = signedBy("sync-profile");
      const write = read(decodeConnectProfileWrite, body);
      if (!store.writeProfile(entry.accountId, write.baseRevision, write.profile)) {
        throw new Refused("profile-changed");
      }
      return answer(profileOf(store, entry));
    }

    case `DELETE ${CONNECT_ROUTES.profile}`: {
      const entry = signedBy("sync-profile");
      const held = store.profile(entry.accountId);
      if (held.profile !== undefined) {
        store.writeProfile(entry.accountId, held.revision, undefined);
      }
      return answer(profileOf(store, entry));
    }

    case `GET ${CONNECT_ROUTES.threadSettings}`:
    case `PUT ${CONNECT_ROUTES.threadSettings}`:
    case `DELETE ${CONNECT_ROUTES.threadSettings}`: {
      const entry = signedBy("sync-thread-settings");
      const { accountId } = entry;
      const circle = await context.circles.acceptedComputer(entry);
      if (circle === undefined) throw new Refused("not-allowed");
      const held = store.threadSettings(accountId);
      const copy = { status: "ok", revision: held.revision } as const;
      if (method === "GET") {
        const groups = requestedThreadGroups(url);
        if (held.settings === null) return answer(copy);
        if (groups.length === 0) return answer({ ...copy, signed: [] });
        const stored = storedThreadSettings(held.revision, held.settings);
        const signed = groups.flatMap((group) =>
          stored.signed.filter((part) => part.settings.group === group),
        );
        // The reader may still have an older list of accepted computers.
        if (signed.some((part) => circle.members.get(part.by)?.role !== "computer")) {
          throw new Refused("invalid");
        }
        return answer({ ...stored, signed });
      }
      if (method === "DELETE") {
        if (url.search !== `?revision=${held.revision}`)
          throw new Refused("thread-settings-changed");
        if (held.settings === null) return answer(copy);
        if (!store.writeThreadSettings(accountId, held.revision, undefined)) {
          throw new Refused("thread-settings-changed");
        }
        return answer({ status: "ok", revision: held.revision + 1 });
      }
      if (url.search !== "") throw new Refused("invalid");
      const { baseRevision, signed } = read(decodeConnectThreadSettingsWrite, body);
      if (baseRevision !== held.revision) throw new Refused("thread-settings-changed");
      const revision = baseRevision + 1;
      for (const part of signed) {
        if (part.revision !== revision) throw new Refused("invalid");
        const member = circle.members.get(part.by);
        const payload = connectThreadSettingsText(circle.id, revision, part.settings);
        if (
          member === undefined ||
          part.by !== entry.memberKey ||
          !signatureHolds({ payload, signature: part.signature, publicKey: member.publicKey })
        ) {
          throw new Refused("bad-proof");
        }
      }
      const changed = new Set(signed.map((part) => part.settings.group));
      const previous =
        held.settings === null ? undefined : storedThreadSettings(held.revision, held.settings);
      const kept = previous?.signed.filter((part) => !changed.has(part.settings.group)) ?? [];
      // A computer may have missed a deletion and the creation of a fresh copy while offline.
      const deletedAtRevision = previous === undefined ? held.revision : previous.deletedAtRevision;
      const next = {
        status: "ok",
        revision,
        ...(deletedAtRevision ? { deletedAtRevision } : {}),
        signed: [...kept, ...signed],
      } as const;
      if (!store.writeThreadSettings(accountId, baseRevision, next)) {
        throw new Refused("thread-settings-changed");
      }
      return answer({ ...next, signed });
    }

    case `POST ${CONNECT_ROUTES.sharePass}`: {
      const { accountId } = signedBy("ask-share-pass");
      const { share } = context;
      if (share === undefined) throw new Refused("not-offered");
      const { shareId } = read(decodeConnectSharePassRequest, body);
      const { links: mostLinks, "link-days": mostDays } = store.allowances.of(accountId);
      const mark = hmacBase64Url(share.passKey, connectShareMarkPayload(accountId));
      const pass = {
        shareId,
        expiresAt: context.clock() + CONNECT_SHARE_PASS_LIFETIME_MS,
        limits: { mark, mostLinks, mostDays },
      };
      const list = store.standingCircle(accountId)?.id;
      if (list !== undefined) {
        store.departures.noteLink(accountId, list, pass.expiresAt + mostDays * DAY_MS);
      }
      const signature = hmacBase64Url(
        share.passKey,
        connectSharePassPayload({ ...pass, shareOrigin: share.origin }),
      );
      return answer({
        status: "ok",
        shareAddress: share.origin,
        pass: formatConnectSharePass(pass, signature),
      } satisfies ConnectSharePass);
    }

    case `GET ${CONNECT_ROUTES.allowance}`: {
      const { links, "link-days": days } = store.allowances.of(
        signedBy("ask-share-pass").accountId,
      );
      return answer({
        status: "ok",
        ...(Number.isFinite(links) ? { mostLinks: links } : {}),
        ...(Number.isFinite(days) ? { mostLinkDays: days } : {}),
      } satisfies ConnectAllowance);
    }

    default:
      return undefined;
  }
}

/**
 * A phone cannot take a computer off the list, so once it is on one it ends no
 * sign-in of a computer there either: that would only cut the computer off
 * from the person's own devices. A stolen phone could do that to all of them.
 */
function phoneMayEnd(
  { circles, store }: ApiContext,
  asking: StoredEntry,
  asked: ConnectSignOutRequest,
): boolean {
  if (asking.role !== "device" || circles.standing(asking) !== "in") return true;
  if (asked.kind === "all") return false;
  const other = store
    .entries(asking.accountId)
    .find(({ entryId }) => entryId === (asked.entryId as string));
  return other === undefined || other.role === "device" || circles.standing(other) !== "in";
}

function browserStarted(started: {
  readonly requestId: string;
  readonly expiresAt: number;
  readonly openUrl: string;
}): ConnectProviderStarted {
  return {
    status: "started",
    requestId: started.requestId as ConnectProviderStarted["requestId"],
    expiresAt: iso(started.expiresAt) as ConnectProviderStarted["expiresAt"],
    openUrl: started.openUrl,
  };
}

function accountOf(context: ApiContext, asking: StoredEntry): ConnectAccount {
  const { store, relay } = context;
  return {
    status: "ok",
    email: asking.email,
    entries: store.entries(asking.accountId).map((entry) => ({
      entryId: entry.entryId as ConnectAccount["entries"][number]["entryId"],
      name: entry.name,
      platform: entry.platform,
      role: entry.role,
      current: entry.entryId === asking.entryId,
      signedInAt: iso(entry.signedInAt) as ConnectAccount["entries"][number]["signedInAt"],
      signedInBy: entry.signedInBy,
      lastUsedAt: iso(entry.lastUsedAt) as ConnectAccount["entries"][number]["lastUsedAt"],
      ...(entry.computer === undefined
        ? {}
        : { computer: { ...entry.computer, ...relay.presence(entry.entryId) } }),
    })),
    providerLinks: store.providerLinks(asking.accountId).map((link) => ({
      linkId: link.linkId,
      name: link.name,
      linkedAt: iso(link.linkedAt) as ConnectAccount["providerLinks"][number]["linkedAt"],
    })),
  };
}

function noticesOf(store: ConnectStore, { accountId }: StoredEntry): ConnectNotices {
  type Terms = NonNullable<ConnectNotices["terms"]>;
  const terms = store.terms.current();
  const accepted = store.terms.accepted(accountId);
  const goesAt = store.departures.order(accountId)?.dueAt;
  return {
    status: "ok",
    ...(terms === undefined
      ? {}
      : {
          terms: {
            ...terms,
            ...(accepted?.from === terms.from
              ? { acceptedAt: iso(accepted.at) as NonNullable<Terms["acceptedAt"]> }
              : {}),
          },
        }),
    ...(goesAt === undefined
      ? {}
      : { goesAt: iso(goesAt) as NonNullable<ConnectNotices["goesAt"]> }),
  };
}

function passkeysOf(store: ConnectStore, { accountId }: StoredEntry): ConnectPasskeys {
  type Passkey = ConnectPasskeys["passkeys"][number];
  return {
    status: "ok",
    passkeys: store
      .passkeys(accountId)
      .map(({ addedAt, addedBy, addedOn, lastUsedAt, passkeyId }) => ({
        passkeyId,
        addedOn,
        addedBy,
        addedAt: iso(addedAt) as Passkey["addedAt"],
        ...(lastUsedAt === undefined
          ? {}
          : { lastUsedAt: iso(lastUsedAt) as NonNullable<Passkey["lastUsedAt"]> }),
      })),
  };
}

function profileOf(store: ConnectStore, entry: StoredEntry): ConnectProfileCopy {
  const held = store.profile(entry.accountId);
  return decodeConnectProfileCopy({
    status: "ok",
    revision: held.revision,
    ...(held.profile === undefined ? {} : { profile: held.profile }),
    ...(held.updatedAt === undefined ? {} : { updatedAt: iso(held.updatedAt) }),
  });
}
