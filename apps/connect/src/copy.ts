import { SHARED_OWNER } from "@octant/domain/connect-shared-book";
import { ALLOWANCE_NUMBERS, STANDARD_PLAN, typeMost } from "./allowances.ts";
import type { ConnectStore } from "./store.ts";

const iso = (at: number) => new Date(at).toISOString();
const isSomething = (value: unknown): boolean =>
  typeof value === "object" && value !== null
    ? Object.keys(value).length > 0
    : value !== undefined && value !== null;
/** Leaves out what there is nothing of, so that whoever reads it sees only what is kept. */
const said = (values: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(values).filter(([, value]) => isSomething(value)));
const when = (at: number | undefined) => (at === undefined ? undefined : iso(at));

const NOT_IN_IT = [
  "The files of your artifact library, and what the service notes from their outside to know which computer may delete them. They are locked, so nobody here can read them. Your computers have them and can export them.",
  "The files of what you share and of what is shared with you, the signed book of each, and what stands in invitations. Files and invitations are locked, and a book says only which keys are in, what each may do and when. Your computers have all of it.",
  "Who else is in a share. Octant shows you that on your computer.",
  "Your public links. The service that keeps those knows no accounts. Each link is on the computer that published it.",
  "Which of the people who run the service did what stands under what was done.",
  "Backups, which hold the same as this for as long as the privacy notice says.",
];

/** Whether there is anything at all about an address. */
export const isKept = (store: ConnectStore, email: string): boolean =>
  store.accountId(email) !== undefined ||
  Object.values(store.addressDates(email)).some((at) => at !== undefined) ||
  store.operators.loggedAbout(email).length > 0;

/**
 * All that the service keeps about one address, for its person: nothing of
 * anybody else's, and nothing left out without saying so. It is made to be read
 * as it is, so times are written out and everything has a plain name.
 */
export function copyOf(
  store: ConnectStore,
  email: string,
  { at, where }: { readonly at: number; readonly where: string },
): Record<string, unknown> {
  const accountId = store.accountId(email);
  const { blockedAt, listedAt, signedUpAt, waitsSince } = store.addressDates(email);
  return said({
    about: `What ${where} keeps about ${email}, as it was at ${iso(at)}.`,
    notInIt: NOT_IN_IT,
    address: said({
      email,
      maySignInSince: when(listedAt),
      signedItselfUpAt: when(signedUpAt),
      onTheWaitingListSince: when(waitsSince),
      keptOutSince: when(blockedAt),
    }),
    ...(accountId === undefined ? {} : accountPart(store, accountId)),
    whatWasDoneByWhoeverRunsIt: store.operators
      .loggedAbout(email)
      .map(({ about, at: doneAt, what }) => ({ at: iso(doneAt), what, about })),
  });
}

function accountPart(store: ConnectStore, accountId: string): Record<string, unknown> {
  const { departures, library, terms } = store;
  const accepted = terms.accepted(accountId);
  const { profile, revision, updatedAt } = store.profile(accountId);
  const { settings } = store.threadSettings(accountId);
  return {
    account: said({
      number: accountId,
      madeAt: when(store.accountMadeAt(accountId)),
      lastUsedOn: when(departures.usedAt(accountId))?.slice(0, 10),
      willBeDeletedAt: when(departures.order(accountId)?.dueAt),
    }),
    plan: planPart(store, accountId),
    terms:
      accepted === undefined
        ? undefined
        : {
            holdFrom: accepted.from,
            acceptedAt: iso(accepted.at),
            by: accepted.by === "sign-in" ? "signing in" : "pressing Accept in Octant",
          },
    signedIn: store
      .entries(accountId)
      .map(({ computer, entryId, name, platform, publicKey, role, signedInAt, ...entry }) =>
        said({
          name,
          platform,
          kind: role,
          signedInAt: iso(signedInAt),
          signedInBy: entry.signedInBy,
          lastUsedAt: iso(entry.lastUsedAt),
          number: entryId,
          publicKey,
          computer,
        }),
      ),
    passkeys: store
      .passkeys(accountId)
      .map(({ addedAt, addedBy, addedOn, credentialId, lastUsedAt, publicKey }) =>
        said({
          addedOn,
          addedAt: iso(addedAt),
          lastUsedAt: when(lastUsedAt),
          addedByKey: addedBy,
          credentialId,
          publicKey,
        }),
      ),
    providers: store.providerLinks(accountId).map(({ issuer, linkedAt, name, subject }) => ({
      name,
      issuer,
      subject,
      linkedAt: iso(linkedAt),
    })),
    profile:
      profile === undefined ? undefined : said({ profile, revision, updatedAt: when(updatedAt) }),
    threadSettings: settings === null ? undefined : JSON.parse(settings),
    /** The lists of the person's own devices, as their computers signed them. */
    lists: store
      .circlesOf(accountId)
      .map(({ closed, entries, id, replacedAt }) =>
        said({ id, replacedAt: when(replacedAt), isEndedForGood: closed, entries }),
      ),
    listsWithPublicLinks: departures
      .allLinkLists(accountId)
      .map(({ list, until }) => ({ list, until: until === undefined ? "none" : iso(until) })),
    library: said({
      parts: library.rows(accountId).map(({ begunAt, bytes, entry, files, list, row, sentAt }) => ({
        part: row,
        list,
        ofComputer: entry,
        files,
        bytes,
        begunAt: iso(begunAt),
        lastAddedAt: iso(sentAt),
      })),
      deletedParts: library
        .overRows(accountId)
        .map(({ entry, row }) => said({ part: row, ofComputer: entry })),
      deletionsAsSigned: library.over(accountId),
      willBeDeletedAt: when(library.order(accountId)?.dueAt),
    }),
    sharing: sharingPart(store, accountId),
    mailed: departures.allTold(accountId).map(({ at, what }) => ({ at: iso(at), about: what })),
  };
}

/** What the service knows of the shares that a person is in, and nothing of whom they share with. */
function sharingPart({ shares }: ConnectStore, accountId: string): Record<string, unknown> {
  return said({
    computers: shares.statements(accountId).map(({ card, statement }) => ({
      ofComputer: statement.entry,
      card,
      signsWith: statement.card.signs,
      receivesWith: statement.card.receives,
    })),
    shares: shares.partsOf(accountId).map((part) => {
      const { bytes, may, outAt, overAt, person, share, shareBytes, since } = part;
      const isOwner = person === SHARED_OWNER;
      return said({
        share,
        youAre: isOwner ? "who shares it" : "somebody it is shared with",
        youMay: isOwner ? undefined : may,
        since: iso(since),
        youWereOutAt: when(outAt),
        endedAt: when(overAt),
        bytes: isOwner ? shareBytes : undefined,
        bytesYouWrote: bytes,
      });
    }),
    sharesYouLeft: shares.leftBy(accountId),
    invitationsYouMade: shares
      .invitations(accountId)
      .map(({ invitation, share, until }) => ({ invitation, share, endsAt: iso(until) })),
    invitationsYouAnswered: shares.answersBy(accountId).map(({ at, invitation, isNo, until }) => ({
      invitation,
      at: iso(at),
      endsAt: iso(until),
      wasNo: isNo,
    })),
  });
}

function planPart({ allowances }: ConnectStore, accountId: string): Record<string, unknown> {
  const held = allowances.heldPlan(accountId);
  const all = allowances.of(accountId);
  return said({
    name: allowances.plan(held?.planId ?? STANDARD_PLAN)?.name,
    until: held?.lastDay,
    numbers: Object.fromEntries(
      ALLOWANCE_NUMBERS.map((number) => [number, typeMost(number, all[number])]),
    ),
    givenToYouAlone: [...allowances.own(accountId)].map(([number, { lastDay, most }]) =>
      said({ number, most: typeMost(number, most), until: lastDay }),
    ),
  });
}
