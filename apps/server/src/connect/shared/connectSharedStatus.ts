// What a window is told about the artifacts that people share with each other
// on this computer. It only reads what was worked out already. docs/design/
// connect-shared-artifacts.md, "What a person sees", owns the rules.

import type {
  ConnectSharedHostAsked,
  ConnectSharedHostAsker,
  ConnectSharedHostOther,
  ConnectSharedHostOwn,
  ConnectSharedHostRefusalKind,
  ConnectSharedHostStanding,
  ConnectSharedHostStatus,
  ConnectSharedHostWork,
} from "@octant/contracts/connect-shared-host";
import type {
  ConnectShareHead,
  ConnectSharedNotTakenWhy,
  ConnectShares,
} from "@octant/contracts/connect-shared-store";
import type { UtcTimestamp } from "@octant/contracts/events";
import { ConnectName, type ConnectEntryId } from "@octant/contracts/octant-connect";
import { ProjectId } from "@octant/contracts/projects";
import { ThreadId } from "@octant/contracts/thread-id";
import { ThreadRoute } from "@octant/contracts/thread-route";
import { SHARED_OWNER, sharedBookUse } from "@octant/domain/connect-shared-book";
import { Schema } from "effect";
import { inspectWorkMedia, SYNC_STATUS_VERIFY_BUDGET_BYTES } from "./connectSharedAssets";
import { SHARED_END_COUNTS_MS, type SharedComputer } from "./connectSharedComputer";
import type { SharedGuest } from "./connectSharedGuest";
import type { SharedHomeLook } from "./connectSharedHome";
import type { SharedInvitations } from "./connectSharedInvitations";
import { SharedPeople } from "./connectSharedPeople";
import type { KeptShare, SharedStore } from "./connectSharedStore";
import type { SharedStop, SharedSync, SharedTrouble } from "./connectSharedSync";

const isName = Schema.is(ConnectName);
const isThreadId = Schema.is(ThreadId);
const isProjectId = Schema.is(ProjectId);
const isThreadRoute = Schema.is(ThreadRoute);

export interface SharedStatusGiven {
  readonly address: string | undefined;
  readonly why: ConnectSharedHostRefusalKind | undefined;
  readonly lookedAt: number | undefined;
  /** What the service said last, also to a computer that keeps nothing of a share. */
  readonly state: ConnectShares | undefined;
  /** What this person called themselves to others the last time. */
  readonly name: string | undefined;
  readonly now: number;
  readonly open:
    | {
        readonly store: SharedStore;
        readonly computer: SharedComputer;
        readonly guest: SharedGuest;
        readonly sync: SharedSync;
        readonly invitations: SharedInvitations;
        readonly people: SharedPeople;
        /** What came of keeping each of this person's own in step. */
        readonly looks: ReadonlyMap<string, SharedHomeLook>;
        /** What an artifact of this person's own is called here. */
        readonly titleOf: (canvasId: string) => string | undefined;
        /** Thread and Project holding a local artifact on this computer, when present. */
        readonly locationOf?: (canvasId: string) =>
          | {
              readonly threadId: string;
              readonly projectId: string | null;
              readonly mode: string;
            }
          | undefined;
      }
    | undefined;
  readonly entryOf: (member: string) => ConnectEntryId | undefined;
}
type Open = NonNullable<SharedStatusGiven["open"]>;

const TROUBLES: Readonly<Record<SharedTrouble, ConnectSharedHostRefusalKind>> = {
  later: "share-later",
  wrong: "share-wrong",
  other: "share-wrong",
  over: "share-over",
  gone: "share-over",
};
const NOT_TAKEN: Readonly<Record<ConnectSharedNotTakenWhy, ConnectSharedHostRefusalKind>> = {
  off: "shares-off",
  full: "shares-full",
  people: "shares-people",
  "too-many": "shares-limit",
  "not-next": "shares-wait",
  "key-due": "shares-wait",
  "no-file": "shares-wait",
  "no-seal": "shares-wait",
  broken: "shares-wait",
  held: "share-held",
  over: "share-over",
  "no-card": "not-met",
  "no-answer": "invitation-over",
  "is-in": "is-in",
};

/** Why something did not get there, as a window is told. */
export function sharedRefusalOf(stop: SharedStop): ConnectSharedHostRefusalKind {
  switch (stop.status) {
    case "refused":
      return stop.kind;
    case "not-taken":
      return NOT_TAKEN[stop.why];
    case "trouble":
      return TROUBLES[stop.trouble];
  }
}

const NEARLY_FULL = 0.9;
/** The first letters of a title say enough of one that is longer than a window takes. */
const TITLE_MOST = 500;
const titled = (title: string | undefined): { readonly title?: string } =>
  title === undefined || title === "" ? {} : { title: title.slice(0, TITLE_MOST) };
const timeOf = (at: number): UtcTimestamp => new Date(at).toISOString() as UtcTimestamp;

export function sharedHostStatus(given: SharedStatusGiven): ConnectSharedHostStatus {
  const { address, lookedAt, name, open, state, why } = given;
  const all = open === undefined ? [] : sharesOf(open);
  const own = all.filter(({ person }) => person === SHARED_OWNER);
  const others = all.filter(({ person }) => person !== SHARED_OWNER);
  const card = open?.computer.own?.name;
  const { count, most } = state?.people ?? {};
  const strangers = (open?.computer.strangers(open.sync.cards) ?? []).flatMap(
    (member) => given.entryOf(member) ?? [],
  );
  const reportTo = state?.reportTo;
  const work = open === undefined ? [] : workOf(open, given.now);
  return {
    ...(address === undefined ? {} : { address }),
    ...(why === undefined ? {} : { problem: why }),
    ...(lookedAt === undefined ? {} : { lookedAt: timeOf(lookedAt) }),
    ...(state === undefined ? {} : { takes: state.takes, space: state.space }),
    ...(count === undefined ? {} : { people: { count, ...(most === undefined ? {} : { most }) } }),
    ...(isName(name) ? { name } : {}),
    ...(card === undefined ? {} : { card }),
    ...(strangers.length === 0 ? {} : { strangers }),
    ...(reportTo === undefined ? {} : { reportTo }),
    own: open === undefined ? [] : own.flatMap((each) => ownOf(open, each, given)),
    others: open === undefined ? [] : others.flatMap((each) => otherOf(open, each, given)),
    asks: open === undefined ? [] : asksOf(open),
    asked: askedOf(given),
    ...(work.length === 0 ? {} : { work }),
  };
}

/** A share that this person has a part in. */
interface ShareSeen {
  readonly share: ConnectSharedHostOwn["share"];
  readonly person: number;
  /** Nothing before another computer of theirs has let this one in. */
  readonly kept?: KeptShare;
  readonly head?: ConnectShareHead;
}

/** Those that this computer goes by, and those that it is not in yet and another one of theirs is. */
function sharesOf({ computer, sync }: Open): ReadonlyArray<ShareSeen> {
  const met = [...computer.shares.values()].flatMap((kept): ReadonlyArray<ShareSeen> => {
    const person = computer.personIn(kept);
    if (kept.isMet !== true || person === undefined) return [];
    const { share } = kept.book;
    const { head } = sync.there(share);
    // They asked to be out, which the owner has still to sign.
    if (head?.leaving === true) return [];
    return [{ share: share as ShareSeen["share"], person, kept, ...(head && { head }) }];
  });
  const seen = new Set<string>(met.map(({ share }) => share));
  const waiting = (sync.state?.shares ?? []).flatMap((head): ReadonlyArray<ShareSeen> => {
    const { leaving, person, share, stopped, waitsFor = [] } = head;
    // The service's word alone names a share only where it names a computer of theirs with it.
    const isTheirs = waitsFor.some((card) => computer.memberOf(card) !== undefined);
    const isOver = seen.has(share) || stopped === true || leaving === true;
    return isOver || !isTheirs ? [] : [{ share, person, head }];
  });
  return [...met, ...waiting];
}

/** What is wrong with it as a whole, or what this computer has to wait for first. */
function troubleOf(
  { computer, sync }: Open,
  { head, kept, share }: ShareSeen,
  { entryOf }: SharedStatusGiven,
): ConnectSharedHostStanding | undefined {
  if (kept === undefined) {
    const members = new Set((head?.waitsFor ?? []).map((card) => computer.memberOf(card)));
    const computers = [...members].flatMap((member) =>
      member === undefined ? [] : (entryOf(member) ?? []),
    );
    const isKnown = head?.waitsFor?.some(computer.isOwn) === true;
    return { kind: "waits-for", computers, ...(isKnown ? {} : { isStranger: true as const }) };
  }
  const { trouble } = sync.there(share);
  if (trouble === "later") return { kind: "later" };
  if (trouble === "wrong") return { kind: "wrong" };
  // A restored service behind this computer's local book reports `held: true` with `trouble: "other"`.
  if (head?.held === true) return { kind: "held" };
  if (trouble === "other") return { kind: "wrong" };
  if (trouble !== undefined || head?.stopped === true || head?.leaving === true) {
    return { kind: "gone" };
  }
  return undefined;
}

/** Something that this computer does for the others in it was not taken. */
function waitingOf({ sync }: Open, share: string): ConnectSharedHostStanding | undefined {
  const stop = sync.waits(share);
  return stop === undefined ? undefined : { kind: "refused", why: sharedRefusalOf(stop) };
}

function ownOf(
  open: Open,
  seen: ShareSeen,
  given: SharedStatusGiven,
): ReadonlyArray<ConnectSharedHostOwn> {
  const { computer, looks, titleOf } = open;
  const { kept, share } = seen;
  const look: SharedHomeLook | undefined =
    kept?.home === undefined ? { state: { kind: "elsewhere" } } : looks.get(share);
  const standing = troubleOf(open, seen, given) ??
    (look === undefined ? undefined : homeStandingOf(open, look, given)) ??
    waitingOf(open, share) ?? { kind: "in-step" };
  if (kept === undefined) return [{ share, people: 0, standing }];
  const { canvasId, both } = kept.home ?? {};
  const location = canvasId === undefined ? undefined : open.locationOf?.(canvasId);
  const text = textOf(computer, kept);
  const title = (canvasId === undefined ? undefined : titleOf(canvasId)) ?? text?.artifact.title;
  const lacks = lacksOf(look);
  return [
    {
      share,
      ...(canvasId === undefined
        ? {}
        : { canvasId: canvasId as NonNullable<ConnectSharedHostOwn["canvasId"]> }),
      ...(location === undefined
        ? {}
        : {
            ...(isThreadId(location.threadId) ? { threadId: location.threadId } : {}),
            ...(location.projectId !== null && isProjectId(location.projectId)
              ? { projectId: location.projectId }
              : {}),
            ...(isThreadRoute(location.mode) ? { threadMode: location.mode } : {}),
          }),
      ...titled(title),
      people: SharedPeople.count(kept),
      ...changedAt(kept),
      standing,
      ...(lacks === undefined ? {} : { lacks }),
      ...(both === undefined ? {} : { both: both as NonNullable<ConnectSharedHostOwn["both"]> }),
      ...(sharedBookUse(kept.book, SHARED_OWNER) >= NEARLY_FULL
        ? { isNearlyFull: true as const }
        : {}),
    },
  ];
}

/** Nothing where it is as it should be. */
function homeStandingOf(
  { computer }: Open,
  { state }: SharedHomeLook,
  { entryOf }: SharedStatusGiven,
): ConnectSharedHostStanding | undefined {
  switch (state.kind) {
    case "in-step":
      return undefined;
    case "stays":
      return { kind: state.why };
    case "behind": {
      const on = entryOf(computer.memberOf(state.card) ?? "");
      return { kind: "behind", ...(on === undefined ? {} : { on }) };
    }
    case "held-back": {
      const { blockId, reason } = state;
      return { kind: "held-back", reason, ...(blockId === undefined ? {} : { blockId }) };
    }
    case "stopped":
      return { kind: "refused", why: sharedRefusalOf(state.stop) };
    default:
      return { kind: state.kind };
  }
}

function lacksOf(look: SharedHomeLook | undefined): ConnectSharedHostOwn["lacks"] {
  const { coming = [], missing = 0, tooLarge = 0 } = look?.lacks ?? {};
  if (coming.length + missing + tooLarge === 0) return undefined;
  const bytes = coming.reduce((sum, thing) => sum + thing.bytes, 0);
  return {
    ...(coming.length === 0 ? {} : { coming: { things: coming.length, bytes } }),
    ...(missing === 0 ? {} : { missing }),
    ...(tooLarge === 0 ? {} : { tooLarge }),
  };
}

function otherOf(
  open: Open,
  seen: ShareSeen,
  given: SharedStatusGiven,
): ReadonlyArray<ConnectSharedHostOther> {
  const { computer, guest, people } = open;
  const { kept, person, share } = seen;
  const trouble = troubleOf(open, seen, given);
  if (kept === undefined) {
    return trouble === undefined
      ? []
      : [{ share, from: {}, may: "view" as const, standing: trouble }];
  }
  const may = kept.book.people[person]?.may;
  if (may === undefined || may === "own") return [];
  const isLater = computer.standing(kept).standing.kind === "later";
  const problem = guest.problemOf(share);
  const standing = trouble ??
    (computer.hasPresentKey(kept) ? undefined : { kind: "no-key" as const }) ??
    (isLater ? { kind: "later" as const } : undefined) ??
    (problem === undefined ? undefined : { kind: "refused" as const, why: problem }) ??
    waitingOf(open, share) ?? { kind: "in-step" as const };
  const draft = kept.guest?.draft;
  const both = kept.guest?.both;
  const title = draft?.artifact.title ?? textOf(computer, kept)?.artifact.title;
  return [
    {
      share,
      ...titled(title),
      from: people.who(kept, SHARED_OWNER),
      may,
      ...(draft !== undefined ? { changedAt: timeOf(draft.last) } : changedAt(kept)),
      standing,
      ...(draft === undefined ? {} : { unsent: true as const }),
      ...(both === undefined ? {} : { both: both as NonNullable<ConnectSharedHostOther["both"]> }),
      ...(sharedBookUse(kept.book, person) >= NEARLY_FULL ? { isNearlyFull: true as const } : {}),
    },
  ];
}

function workOf(
  { computer, store, sync }: Open,
  now: number,
): ReadonlyArray<ConnectSharedHostWork> {
  const syncBudget = { spent: 0, limit: SYNC_STATUS_VERIFY_BUDGET_BYTES };
  return [...store.works.values()]
    .filter((work) => now - Date.parse(work.keptAt) < SHARED_END_COUNTS_MS)
    .toSorted((one, other) => Date.parse(other.writtenAt) - Date.parse(one.writtenAt))
    .map((work) => {
      const keptShare = computer.share(work.share);
      const { head, trouble } = sync.there(work.share);
      const canFetch =
        keptShare !== undefined &&
        keptShare.end === undefined &&
        trouble === undefined &&
        head?.stopped !== true;
      const missingMedia = inspectWorkMedia({ store, work, canFetch, syncBudget });
      return {
        workId: work.workId,
        share: work.share as ConnectSharedHostWork["share"],
        kind: work.kind,
        title: work.title.slice(0, TITLE_MOST),
        ...(work.from === undefined ? {} : { from: work.from as ConnectSharedHostWork["from"] }),
        writtenAt: work.writtenAt as UtcTimestamp,
        keptUntil: timeOf(Date.parse(work.keptAt) + SHARED_END_COUNTS_MS),
        ...(missingMedia === undefined ? {} : { missingMedia }),
      };
    });
}

function textOf(computer: SharedComputer, kept: KeptShare) {
  const { standing } = computer.standing(kept);
  return standing.kind === "stands" ? standing.text : undefined;
}

function changedAt({ book }: KeptShare): { readonly changedAt?: UtcTimestamp } {
  const last = book.versions.at(-1);
  return last === undefined ? {} : { changedAt: last.at as UtcTimestamp };
}

/** Those who used an invitation, and wait for a yes. */
function asksOf({ computer, invitations, titleOf }: Open): ReadonlyArray<ConnectSharedHostAsker> {
  return invitations.made.flatMap(({ invitation, opened, share }) => {
    const kept = computer.share(share);
    const title =
      (kept?.home === undefined ? undefined : titleOf(kept.home.canvasId)) ??
      (kept === undefined ? undefined : textOf(computer, kept)?.artifact.title);
    return (opened?.answers ?? []).flatMap(({ isNo, mustCompare, ...asker }) => {
      if (isNo || opened === undefined) return [];
      return [
        {
          invitation,
          share,
          ...titled(title),
          ...asker,
          may: opened.may,
          ...(mustCompare ? { mustCompare: true as const } : {}),
        } as ConnectSharedHostAsker,
      ];
    });
  });
}

function askedOf({ now, open, state }: SharedStatusGiven): ReadonlyArray<ConnectSharedHostAsked> {
  const byAnswer = new Map((open?.computer.asked ?? []).map((asked) => [asked.answer, asked]));
  return (state?.answers ?? []).flatMap(({ address, answer, at, invitation, no, until }) => {
    if (Date.parse(until) <= now) return [];
    const asked = byAnswer.get(answer);
    return [
      {
        invitation,
        ...(asked !== undefined && isName(asked.from) ? { name: asked.from } : {}),
        address,
        ...(asked === undefined ? {} : { card: asked.card }),
        at,
        until,
        ...(no === true ? { isNo: true as const } : {}),
      },
    ];
  });
}
