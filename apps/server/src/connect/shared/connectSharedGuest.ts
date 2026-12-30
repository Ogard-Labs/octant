// The other person's side of a shared artifact: reading it and its version
// history, fetching what it shows on demand, editing when allowed, putting
// concurrent changes together by block, keeping what was written here for 30
// days after a share ends or moves on, and keeping a standalone copy.
// docs/design/connect-shared-artifacts.md, "What a person sees", "Editing"
// and "What a computer keeps", owns the rules.

import { randomUUID } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import {
  CANVAS_SCHEMA_VERSION,
  decodeCanvasActor,
  decodeCanvasId,
  decodeCanvasVersion,
  decodeCanvasVersionId,
  decodeUtcTimestamp,
  isCanvasShareSafeText,
  type CanvasBlock,
  type CanvasDefinition,
  type CanvasDesignAssetsOutcome,
  type CanvasDesignRunOutcome,
  type CanvasDesignSystem,
  type CanvasDiagramLayoutReviseResult,
  type CanvasId,
  type CanvasReviseResult,
  type CanvasSpreadsheetImportResult,
  type CanvasVersion,
  type CanvasVersionId,
  type CanvasVersionRestoreResult,
  type CanvasVideoTicketOutcome,
  type ThreadId,
  type UtcTimestamp,
  type WindowId,
} from "@octant/contracts";
import type { CanvasLookFontsOutcome } from "@octant/contracts/canvas-look-fonts";
import { CONNECT_SHARED_MOST, type ConnectSharedFile } from "@octant/contracts/connect-shared";
import type {
  ConnectSharedHostBoth,
  ConnectSharedHostRefusalKind,
  ConnectSharedHostStanding,
  ConnectSharedPageDesignAssetsRequest,
  ConnectSharedPageDesignRunRequest,
  ConnectSharedPageEditCommand,
  ConnectSharedPageGetAnswer,
  ConnectSharedPageHistoryAnswer,
  ConnectSharedPageHistoryAuthor,
  ConnectSharedPageLookFontsRequest,
  ConnectSharedPageMeta,
  ConnectSharedPagePassedOver,
  ConnectSharedPageTarget,
  ConnectSharedPageVideoTicketRequest,
} from "@octant/contracts/connect-shared-host";
import {
  decodeConnectSharedArtifact,
  type ConnectSharedArtifact,
  type ConnectSharedShown,
} from "@octant/contracts/connect-shared-version";
import {
  admitCanvasDeckProposal,
  admitCanvasDiagramLayoutRevision,
  admitCanvasDocumentRevision,
  admitCanvasPlanTaskRevision,
  admitCanvasRevise,
  admitCanvasVersionRestore,
  canvasLookChoiceOf,
  canvasLookDesignSystem,
  CanvasRevisionPolicyRejected,
  listCanvasVersionHistory,
  parseCanvasSpreadsheetCsv,
  parseCanvasSpreadsheetXlsx,
  SPREADSHEET_IMPORT_MAX_BYTES,
} from "@octant/domain";
import { admitCanvasDesignSystemApply } from "@octant/domain/canvas-design-system-policy";
import {
  canvasEnclosures,
  isCanvasFontNameOf,
  type CanvasEnclosure,
} from "@octant/domain/canvas-enclosures";
import {
  connectSharedReply,
  readConnectSharedArtifact,
} from "@octant/domain/connect-shared-artifact";
import {
  SHARED_OWNER,
  sharedBookUse,
  type SharedBook,
  type SharedVersion,
} from "@octant/domain/connect-shared-book";
import { sharedIdOf } from "@octant/domain/connect-shared-forms";
import { mergeConnectShared, sameConnectShared } from "@octant/domain/connect-shared-merge";
import type { CanvasDesignRunTickets } from "../../canvas/canvasDesignPage";
import type { CanvasEnclosureStore } from "../../canvas/canvasEnclosureStore";
import type { CanvasFontCatalogService } from "../../canvas/canvasFontCatalogService";
import type { ClientPrincipal } from "../../clientPrincipal";
import {
  copySharedEnclosuresToLocal,
  inspectUncachedMediaAsync,
  inspectWorkMediaAsync,
  isSharedShownCachedLocallyAsync,
  issueSharedDesignRunTicket,
  missingMediaDigestOf,
  readSharedVideoFile,
  resolveSharedDesignAssets,
  resolveSharedLookFonts,
  sanitizeDefinitionForMissingMedia,
  SHARED_MEDIA_FREE_RESERVE_BYTES,
  verifyAndCacheSharedShown,
  type SharedAssetSource,
  type SharedEnclosureCopyOutcome,
} from "./connectSharedAssets";
import type { ConnectSharedClient } from "./connectSharedClient";
import { SHARED_END_COUNTS_MS, type SharedComputer } from "./connectSharedComputer";
import { sharedDigestOf } from "./connectSharedKeys";
import type { SharedPeople } from "./connectSharedPeople";
import { sendSharedVersion, type SharedShowing } from "./connectSharedSending";
import { sharedRefusalOf } from "./connectSharedStatus";
import type {
  KeptShare,
  SharedBoth,
  SharedGuestDraft,
  SharedGuestKept,
  SharedKeptShown,
  SharedKeptWork,
  SharedStore,
} from "./connectSharedStore";
import type { SharedStop, SharedSync } from "./connectSharedSync";
import type { SharedVersionText } from "./connectSharedVersions";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
/** Same sending cadence as the owner's computer: 10s quiet, 2m max, 1m pace. */
const QUIET_MS = 10 * SECOND;
const LATEST_MS = 2 * MINUTE;
const PACE_MS = MINUTE;
const RESTS_MS = 10 * MINUTE;
const TRIED_AT_MOST = 3;
const NEARLY_FULL = 0.9;
const TITLE_MOST = 500;
/** Automatic background media preservation budget per locally authored guest snapshot (8 MB). */
const GUEST_AUTO_PIN_MAX_BYTES = 8 * 1024 * 1024;
const GUEST_ACTOR = decodeCanvasActor({
  kind: "local-user",
  actorId: "00000000-0000-4000-8000-000000000000",
});

export interface SharedGuestVideoTicketRequest {
  readonly file: () => Promise<{ readonly path: string; readonly size: number } | undefined>;
  readonly windowId: WindowId;
  readonly principal: ClientPrincipal;
  readonly sessionNow?: () => number;
}

export interface SharedGuestCopyCreated {
  readonly canvasId: CanvasId;
  readonly versionId: CanvasVersionId;
  readonly threadId: ThreadId;
  readonly title: string;
}

export interface SharedGuestOptions {
  readonly store: SharedStore;
  readonly computer: SharedComputer;
  readonly client: Pick<ConnectSharedClient, "file" | "sendFile">;
  readonly sync: SharedSync;
  readonly people: SharedPeople;
  readonly now: () => number;
  readonly goesAt: () => number;
  readonly fontCatalog?: CanvasFontCatalogService | undefined;
  readonly designRunTickets?: CanvasDesignRunTickets | undefined;
  readonly issueVideoClipTicket?:
    | ((
        input: SharedGuestVideoTicketRequest,
      ) => { readonly url: string; readonly expiresAt: string } | undefined)
    | undefined;
  readonly enclosures?: CanvasEnclosureStore | undefined;
  readonly createCopy?:
    | ((input: {
        readonly title: string;
        readonly definition: CanvasDefinition;
        readonly occurredAt: UtcTimestamp;
        readonly copyEnclosures?: (
          targetCanvasId: string,
          targetVersionId: string,
        ) => Promise<SharedEnclosureCopyOutcome>;
      }) => Promise<SharedGuestCopyCreated | undefined>)
    | undefined;
}

export type SharedGuestTendOutcome =
  | { readonly state: "idle" }
  | { readonly state: "sent" }
  | { readonly state: "merged-aside" }
  | { readonly state: "waiting"; readonly next: number }
  | { readonly state: "stopped"; readonly stop: SharedStop; readonly next?: number }
  | { readonly state: "refused"; readonly why: ConnectSharedHostRefusalKind };

export type SharedGuestEditResult =
  | CanvasDiagramLayoutReviseResult
  | CanvasVersionRestoreResult
  | CanvasReviseResult
  | CanvasSpreadsheetImportResult;

/** Deterministic synthetic Canvas ID for a shared artifact on its own page. */
export const sharedCanvasIdOf = (share: string): CanvasId =>
  sharedIdOf(sharedDigestOf(`octant/share-canvas/v1|${share}`)) as CanvasId;

/** Deterministic synthetic version ID for one entry of a share's book. */
export const sharedEntryVersionId = (entry: string): CanvasVersionId =>
  sharedIdOf(entry) as CanvasVersionId;

/** Deterministic synthetic version ID for one local unsent edit revision. */
export const sharedDraftVersionId = (share: string, revision: number): CanvasVersionId =>
  sharedIdOf(
    sharedDigestOf(`octant/share-draft/v1|${share}|${String(revision)}`),
  ) as CanvasVersionId;

/** Deterministic synthetic version ID for a 30-day kept work item. */
export const sharedWorkVersionId = (workId: string): CanvasVersionId =>
  sharedIdOf(sharedDigestOf(`octant/share-work/v1|${workId}`)) as CanvasVersionId;

function compactGuestKept(next: SharedGuestKept): SharedGuestKept | undefined {
  return next.draft === undefined &&
    next.lastSent === undefined &&
    next.both === undefined &&
    next.floor === undefined &&
    next.carriedFrom === undefined
    ? undefined
    : next;
}

interface ResolvedContent {
  readonly share: string;
  readonly canvasId: CanvasId;
  readonly versionId: CanvasVersionId;
  readonly sequence: number;
  readonly createdAt: UtcTimestamp;
  readonly artifact: ConnectSharedArtifact;
  readonly definition: CanvasDefinition;
  readonly source: SharedAssetSource;
  readonly meta: ConnectSharedPageMeta;
}

export class SharedGuest {
  readonly #options: SharedGuestOptions;
  readonly #rests = new Map<
    string,
    { readonly until: number; readonly why: ConnectSharedHostRefusalKind }
  >();
  readonly #problems = new Map<string, ConnectSharedHostRefusalKind>();

  constructor(options: SharedGuestOptions) {
    this.#options = options;
  }

  /** Last sending problem for a guest share, if any. */
  problemOf(share: string): ConnectSharedHostRefusalKind | undefined {
    return this.#problems.get(share);
  }

  /** Piece digests that must not be swept because an open draft or lastSent still refers to them. */
  shownDigests(share: string): ReadonlySet<string> {
    const kept = this.#options.computer.share(share);
    const guest = kept?.guest;
    if (guest === undefined) return new Set();
    const digests = new Set<string>();
    for (const shown of [...(guest.draft?.shows ?? []), ...(guest.lastSent?.shows ?? [])]) {
      for (const file of shown.files) digests.add(file.digest);
    }
    return digests;
  }

  /**
   * Preserves what was written here when a share ends, loses edit right, moves
   * past the newest 50 versions, or begins anew in a successor book; and drops
   * 30-day kept work whose time is up.
   */
  reconcile(): boolean {
    const { computer, now, people, store, sync } = this.#options;
    const at = now();
    const atIso = new Date(at).toISOString();
    let carriedAny = false;

    // 0. Sweep expired 30-day kept work FIRST so expired drafts can never be carried over.
    for (const work of store.works.values()) {
      if (at - Date.parse(work.keptAt) >= SHARED_END_COUNTS_MS) {
        store.deleteWork(work.workId);
      }
    }

    // 1a. Immediate carry-over when old and successor books coexist on this computer.
    //     Compare active guest state on `oldKept` against newer non-superseded preserved work
    //     (for example, a dirty buffer saved via `preserve-work` while the old share was held).
    for (const oldKept of computer.shares.values()) {
      const nextShare = oldKept.book.closed?.next;
      if (nextShare === undefined) continue;
      const nextKept = computer.share(nextShare);
      const after = nextKept?.book.after;
      if (nextKept === undefined || after?.share !== oldKept.book.share) continue;
      if (nextKept.guest?.carriedFrom === after.share) continue;
      const nextThere = sync.there(nextShare);
      const nextPerson = computer.personIn(nextKept);
      if (
        nextPerson === undefined ||
        nextPerson === SHARED_OWNER ||
        nextKept.end !== undefined ||
        nextThere.head?.stopped === true ||
        nextThere.head?.leaving === true ||
        nextThere.trouble === "over" ||
        nextThere.trouble === "gone" ||
        nextKept.book.people[nextPerson]?.may !== "edit"
      ) {
        continue;
      }
      if (nextKept.guest?.draft !== undefined || nextKept.guest?.lastSent !== undefined) continue;

      const bestWork = this.#bestCarryWork(oldKept.book.share, after.place, at);
      if (bestWork?.kind === "unsent") {
        // Any non-superseded `unsent` kept work was saved after any active draft on `oldKept`,
        // so it takes precedence over `oldKept.guest.draft` (including the manual-only fallback).
        if (
          nextKept.book.versions.length > 0 &&
          computer.standing(nextKept).standing.kind !== "stands"
        ) {
          continue;
        }
        const outcome = this.#carryWorkToNext(bestWork, nextKept, after.place);
        if (outcome === "carried") {
          carriedAny = true;
        } else if (outcome === "manual-only") {
          computer.setGuest(nextShare, {
            ...nextKept.guest,
            carriedFrom: after.share,
          });
        }
        continue;
      }

      if (oldKept.guest === undefined) continue;
      const immediate = this.#carryOverToNext(oldKept, nextKept, after.place);
      if (immediate === "carried") {
        carriedAny = true;
      } else if (immediate === "manual-only") {
        computer.setGuest(nextShare, {
          ...nextKept.guest,
          carriedFrom: after.share,
        });
      }
    }

    // 1b. Delayed-readmission carry-over when the old share ended and promoted work to 30-day
    //     kept work before the guest was re-invited into the successor.
    for (const nextKept of computer.shares.values()) {
      const after = nextKept.book.after;
      if (after === undefined || nextKept.isMet !== true || nextKept.end !== undefined) continue;
      if (nextKept.guest?.carriedFrom === after.share) continue;
      const nextThere = sync.there(nextKept.book.share);
      if (
        nextThere.head?.stopped === true ||
        nextThere.head?.leaving === true ||
        nextThere.trouble === "over" ||
        nextThere.trouble === "gone"
      ) {
        continue;
      }
      const nextPerson = computer.personIn(nextKept);
      if (
        nextPerson === undefined ||
        nextPerson === SHARED_OWNER ||
        nextKept.book.people[nextPerson]?.may !== "edit"
      ) {
        continue;
      }
      if (nextKept.guest?.draft !== undefined || nextKept.guest?.lastSent !== undefined) continue;
      if (
        nextKept.book.versions.length > 0 &&
        computer.standing(nextKept).standing.kind !== "stands"
      ) {
        continue;
      }
      const work = this.#bestCarryWork(after.share, after.place, at);
      if (work !== undefined) {
        const outcome = this.#carryWorkToNext(work, nextKept, after.place);
        if (outcome === "carried") {
          carriedAny = true;
        } else if (outcome === "manual-only") {
          // Leave the work in Kept work for manual recovery and mark carry-over handled so
          // older superseded drafts from the predecessor can never auto-publish instead.
          computer.setGuest(nextKept.book.share, {
            ...nextKept.guest,
            carriedFrom: after.share,
          });
        }
      }
    }

    // 2. Promote draft / lastSent to 30-day kept work when a share ends, leaves, loses edit, or rolls past 50.
    for (const kept of computer.shares.values()) {
      const guest = kept.guest;
      if (guest === undefined) continue;
      const { book, end } = kept;
      const { share } = book;
      const { head, trouble } = sync.there(share);
      const isOver =
        end !== undefined ||
        head?.stopped === true ||
        head?.leaving === true ||
        trouble === "over" ||
        trouble === "gone";
      const person = computer.personIn(kept);
      const may = person === undefined ? undefined : book.people[person]?.may;
      const lostEdit = may !== "edit" && may !== "own";
      const from = people.who(kept, SHARED_OWNER);

      let nextDraft = guest.draft;
      let nextLastSent = guest.lastSent;
      let nextFloor = guest.floor;
      if (nextLastSent !== undefined) {
        const droppedFromFifty =
          !isOver && !book.versions.some((version) => version.entry === nextLastSent?.entry);
        if (isOver || droppedFromFifty) {
          const sentAtMs = Date.parse(nextLastSent.at);
          const supersededByNewer =
            nextLastSent.superseded === true ||
            nextDraft !== undefined ||
            [...store.works.values()].some(
              (work) =>
                work.share === share &&
                work.kind === "unsent" &&
                Date.parse(work.writtenAt) >= sentAtMs,
            );
          this.#saveWork({
            share,
            kind: "sent",
            from,
            writtenAt: nextLastSent.at,
            keptAt: atIso,
            artifact: nextLastSent.artifact,
            shows: nextLastSent.shows,
            sentPlace: nextLastSent.place,
            ...(supersededByNewer ? { superseded: true as const } : {}),
          });
          nextLastSent = undefined;
        }
      }
      if (nextDraft !== undefined && (isOver || lostEdit)) {
        const retiredSequence = nextDraft.sequence;
        // Record `draftSequence` only when no book version already collides with the retired draft's
        // sequence; otherwise a later `preserve-work` with that sequence has ambiguous provenance.
        const hasBookCollision = book.versions.some(
          (version) =>
            this.#sequenceOf(kept, version) === retiredSequence ||
            version.place === retiredSequence,
        );
        this.#supersedeWorks(share);
        this.#saveWork({
          share,
          kind: "unsent",
          from,
          writtenAt: new Date(nextDraft.writtenAt ?? at).toISOString(),
          keptAt: atIso,
          artifact: nextDraft.artifact,
          shows: nextDraft.shows,
          base: nextDraft.base,
          ...(hasBookCollision ? {} : { draftSequence: retiredSequence }),
        });
        // Advance the guest sequence floor past the retired draft so future edits (or restored edit
        // rights) never reuse the retired draft's sequence number on a book version.
        const latest = book.versions.at(-1);
        const latestSequence = latest === undefined ? 0 : this.#sequenceOf(kept, latest);
        const floorSequence =
          Math.max(latestSequence, nextFloor?.sequence ?? 0, retiredSequence) + 1;
        nextFloor = {
          entry: latest?.entry ?? "",
          place: latest?.place ?? 0,
          sequence: floorSequence,
        };
        nextDraft = undefined;
      }
      if (
        nextDraft !== guest.draft ||
        nextLastSent !== guest.lastSent ||
        nextFloor !== guest.floor ||
        (isOver && guest.both !== undefined)
      ) {
        // Keep `floor` (so post-end preserve-work and restored edit rights never collide synthetic
        // sequences with book places) and `carriedFrom` (so superseded predecessor drafts never
        // resurface after unsigned stop/leave).
        const next: SharedGuestKept = {
          ...(nextDraft === undefined ? {} : { draft: nextDraft }),
          ...(nextLastSent === undefined ? {} : { lastSent: nextLastSent }),
          ...(guest.both === undefined || isOver ? {} : { both: guest.both }),
          ...(nextFloor === undefined ? {} : { floor: nextFloor }),
          ...(guest.carriedFrom === undefined ? {} : { carriedFrom: guest.carriedFrom }),
        };
        computer.setGuest(share, compactGuestKept(next));
      }
      if (isOver) {
        this.#rests.delete(share);
        this.#problems.delete(share);
      }
    }
    return carriedAny;
  }

  /** Preserves the standing version for 30 days when an owner closes a share without taking it in. */
  saveCloseUnkept(share: string): void {
    const { computer, now } = this.#options;
    const kept = computer.share(share);
    if (kept === undefined) return;
    const { standing } = computer.standing(kept);
    if (standing.kind !== "stands") return;
    const { text } = standing;
    const shows = keptShowsFrom(kept.book, text.shows.values());
    this.#saveWork({
      share,
      kind: "close-unkept",
      writtenAt: text.at.at,
      keptAt: new Date(now()).toISOString(),
      artifact: text.artifact,
      shows,
    });
  }

  /** Clears the guest's concurrent-merge notice once the person has seen it. */
  markBothSeen(share: string): void {
    const { computer } = this.#options;
    const kept = computer.share(share);
    if (kept?.guest?.both === undefined) return;
    const { both: _both, ...rest } = kept.guest;
    computer.setGuest(share, compactGuestKept(rest));
  }

  /** When this guest's pending draft is due to be sent, if at all. */
  dueAt(share: string): number | undefined {
    const { computer, sync } = this.#options;
    const kept = computer.share(share);
    const draft = kept?.guest?.draft;
    if (kept === undefined || draft === undefined || kept.end !== undefined) return undefined;
    const person = computer.personIn(kept);
    if (person === undefined || kept.book.people[person]?.may !== "edit") return undefined;
    const { head, trouble } = sync.there(share);
    if (
      trouble !== undefined ||
      head?.held === true ||
      head?.stopped === true ||
      head?.leaving === true
    ) {
      return undefined;
    }
    const due = Math.min(draft.last + QUIET_MS, draft.since + LATEST_MS);
    return Math.max(due, this.#pacedAt(kept));
  }

  /** Sends pending guest edits on cadence, merging concurrent changes by block. */
  async tend(share: string, goesOn: () => boolean = () => true): Promise<SharedGuestTendOutcome> {
    const { client, computer, goesAt, now, people, sync } = this.#options;
    for (let attempt = 0; attempt < TRIED_AT_MOST; attempt += 1) {
      const kept = computer.share(share);
      const draft = kept?.guest?.draft;
      if (kept === undefined || draft === undefined || kept.end !== undefined) {
        return { state: "idle" };
      }
      const person = computer.personIn(kept);
      if (person === undefined || kept.book.people[person]?.may !== "edit") {
        return { state: "idle" };
      }
      const { head, trouble } = sync.there(share);
      if (
        trouble !== undefined ||
        head?.held === true ||
        head?.stopped === true ||
        head?.leaving === true
      ) {
        return { state: "idle" };
      }
      const rest = this.#rests.get(share);
      if (rest !== undefined && rest.until > now()) {
        return { state: "waiting", next: rest.until };
      }
      this.#rests.delete(share);

      const due = this.dueAt(share);
      if (due !== undefined && due > goesAt()) {
        return { state: "waiting", next: due };
      }
      if (!computer.hasPresentKey(kept)) return { state: "idle" };
      const { standing } = computer.standing(kept);
      if (standing.kind === "waits") {
        const stop = await sync.fetch(share, standing.at);
        if (stop !== undefined) return this.#stopped(share, stop);
        continue;
      }
      if (standing.kind === "later") {
        this.#problems.set(share, "share-later");
        return { state: "refused", why: "share-later" };
      }

      const stands = standing.kind === "stands" ? standing.text : undefined;
      const currentEntry = stands?.at.entry ?? "";
      let outgoing = draft.artifact;
      let pendingBoth: Omit<SharedBoth, "versionId"> | undefined;

      if (stands !== undefined && currentEntry !== draft.baseEntry) {
        const merged = mergeConnectShared<ConnectSharedArtifact>({
          base: draft.base,
          first: stands.artifact,
          second: draft.artifact,
          digestOf: sharedDigestOf,
          takes: (content) => {
            try {
              const candidate = decodeConnectSharedArtifact(JSON.parse(JSON.stringify(content)));
              return readConnectSharedArtifact(candidate) === undefined ? undefined : candidate;
            } catch {
              return undefined;
            }
          },
        });
        if (merged.kind === "first-stands") {
          const from = people.who(kept, SHARED_OWNER);
          this.#saveWork({
            share,
            kind: "merge-aside",
            from,
            writtenAt: new Date(draft.writtenAt ?? now()).toISOString(),
            keptAt: new Date(now()).toISOString(),
            artifact: draft.artifact,
            shows: draft.shows,
          });
          const { draft: _drop, ...restGuest } = kept.guest ?? {};
          const priorSequence = Math.max(draft.sequence, restGuest.floor?.sequence ?? 0);
          const nextFloorSeq = Math.max(stands.at.place, priorSequence) + 1;
          computer.setGuest(share, {
            ...restGuest,
            floor: { entry: currentEntry, place: stands.at.place, sequence: nextFloorSeq },
            both: {
              versionId: sharedEntryVersionId(currentEntry),
              twice: [],
              aside: [],
              isAside: true,
            },
          });
          this.#problems.delete(share);
          return { state: "merged-aside" };
        }
        outgoing = merged.made;
        if (merged.twice.length > 0 || merged.aside.length > 0) {
          pendingBoth = { twice: merged.twice, aside: merged.aside };
        }
      }

      const documentChanged = !sameConnectShared(outgoing, draft.artifact);

      // If the merged result equals what already stands in the book, drop the draft cleanly.
      if (stands !== undefined && sameConnectShared(stands.artifact, outgoing)) {
        const { draft: _drop, ...restGuest } = kept.guest ?? {};
        const currentPlace = stands.at.place;
        const priorSequence = Math.max(draft.sequence, restGuest.floor?.sequence ?? 0);
        const nextFloorSeq = documentChanged
          ? Math.max(currentPlace, priorSequence) + 1
          : Math.max(currentPlace, priorSequence);
        const floor =
          nextFloorSeq > currentPlace
            ? { entry: currentEntry, place: currentPlace, sequence: nextFloorSeq }
            : restGuest.floor;
        const next: SharedGuestKept = {
          ...restGuest,
          ...(floor === undefined ? {} : { floor }),
          ...(pendingBoth === undefined
            ? {}
            : { both: { versionId: sharedEntryVersionId(currentEntry), ...pendingBoth } }),
        };
        computer.setGuest(share, compactGuestKept(next));
        this.#supersedeWorks(share);
        this.#problems.delete(share);
        return { state: "sent" };
      }

      const shows = this.#guestShowsFor(kept, outgoing, stands, draft.shows);
      const sent = await sendSharedVersion(
        { client, computer, sync },
        share,
        { artifact: outgoing, after: kept.book.versions.at(-1)?.entry, shows },
        goesOn,
      );
      if (sent.status === "behind") continue;
      if (sent.status === "too-large") {
        this.#problems.set(share, "artifact-too-large");
        return { state: "refused", why: "artifact-too-large" };
      }
      if (sent.status !== "sent") return this.#stopped(share, sent);

      const updated = computer.share(share);
      const added = updated?.book.versions.at(-1);
      const addedRead =
        updated === undefined || added === undefined ? undefined : computer.version(updated, added);
      const sentShows =
        updated !== undefined && addedRead?.kind === "good"
          ? keptShowsFrom(updated.book, addedRead.text.shows.values())
          : [];
      const priorSequence = Math.max(draft.sequence, updated?.guest?.floor?.sequence ?? 0);
      const nextFloorSeq =
        added === undefined
          ? 0
          : documentChanged
            ? Math.max(added.place, priorSequence) + 1
            : Math.max(added.place, priorSequence);
      const floor =
        added !== undefined && nextFloorSeq > added.place
          ? { entry: added.entry, place: added.place, sequence: nextFloorSeq }
          : updated?.guest?.floor;
      const carriedFrom = updated?.guest?.carriedFrom ?? kept.guest?.carriedFrom;
      const nextGuest: SharedGuestKept = {
        ...(added === undefined
          ? {}
          : {
              lastSent: {
                entry: added.entry,
                place: added.place,
                at: added.at,
                artifact: outgoing,
                shows: sentShows,
                autoPinnedBytes: 0,
              },
            }),
        ...(floor === undefined ? {} : { floor }),
        ...(pendingBoth === undefined || added === undefined
          ? {}
          : { both: { versionId: sharedEntryVersionId(added.entry), ...pendingBoth } }),
        ...(carriedFrom === undefined ? {} : { carriedFrom }),
      };
      computer.setGuest(share, compactGuestKept(nextGuest));
      this.#supersedeWorks(share);
      this.#problems.delete(share);
      return { state: "sent" };
    }
    return { state: "waiting", next: goesAt() + PACE_MS };
  }

  // Reading and rendering a shared artifact page.

  async get(target: ConnectSharedPageTarget): Promise<ConnectSharedPageGetAnswer> {
    const resolved = await this.#resolveTarget(target);
    if ("unavailable" in resolved) {
      return {
        outcome: {
          kind: "unavailable",
          canvasId: resolved.canvasId,
          reason: resolved.unavailable,
        },
        ...(resolved.meta === undefined ? {} : { meta: resolved.meta }),
      };
    }
    const version = decodeCanvasVersion({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      canvasId: resolved.canvasId,
      versionId: resolved.versionId,
      sequence: resolved.sequence,
      definition: resolved.definition,
      createdBy: GUEST_ACTOR,
      createdAt: resolved.createdAt,
    });
    return {
      outcome: { kind: "ready", version },
      meta: resolved.meta,
    };
  }

  async history(share: string): Promise<ConnectSharedPageHistoryAnswer> {
    const { computer, people, sync } = this.#options;
    const canvasId = sharedCanvasIdOf(share);
    const kept = computer.share(share);
    const empty: ConnectSharedPageHistoryAnswer = {
      outcome: { kind: "unavailable", canvasId, reason: "This shared artifact is unavailable." },
      isCapped: false,
      passedOver: [],
      authors: {},
    };
    if (kept === undefined || kept.isMet !== true || kept.end !== undefined) return empty;
    const person = computer.personIn(kept);
    const book = kept.book;
    if (person === undefined) return empty;

    // Ensure kept version texts are fetched while live so history diffs and titles work.
    const { head, trouble } = sync.there(share);
    const canFetch = kept.end === undefined && trouble === undefined && head?.stopped !== true;
    const versions: CanvasVersion[] = [];
    const passedOver: ConnectSharedPagePassedOver[] = [];
    const authors: Record<string, ConnectSharedPageHistoryAuthor> = {};
    const prompts = new Map<string, string>();
    const standing = computer.standing(kept);
    const fallbackDef =
      standing.standing.kind === "stands"
        ? readConnectSharedArtifact(standing.standing.text.artifact)
        : undefined;

    for (const at of book.versions) {
      if (canFetch && !computer.hasText(share, at) && computer.hasPresentKey(kept)) {
        const stop = await sync.fetch(share, at);
        if (stop !== undefined) break;
      }
    }

    for (const at of book.versions) {
      const versionId = sharedEntryVersionId(at.entry);
      const who = people.who(kept, at.person);
      const isOwn = person !== undefined && at.person === person;
      const read = computer.version(kept, at);
      const label =
        who.name ?? (at.person === SHARED_OWNER ? "Owner" : `Person ${String(at.person)}`);
      if (read?.kind === "broken") {
        passedOver.push({
          place: at.place,
          person: at.person,
          ...(who.name === undefined ? {} : { name: who.name }),
          at: at.at as UtcTimestamp,
        });
        authors[String(versionId)] = {
          person: at.person,
          ...(who.name === undefined ? {} : { name: who.name }),
          ...(isOwn ? { isOwn: true } : {}),
          isUnusable: true,
        };
        continue;
      }
      if (read?.kind === "later") {
        authors[String(versionId)] = {
          person: at.person,
          ...(who.name === undefined ? {} : { name: who.name }),
          ...(isOwn ? { isOwn: true } : {}),
          isLater: true,
        };
        continue;
      }
      const def =
        read?.kind === "good" ? readConnectSharedArtifact(read.text.artifact) : fallbackDef;
      if (def === undefined) continue;
      versions.push(
        decodeCanvasVersion({
          schemaVersion: CANVAS_SCHEMA_VERSION,
          canvasId,
          versionId,
          sequence: this.#sequenceOf(kept, at),
          definition: def,
          createdBy: GUEST_ACTOR,
          createdAt: at.at as UtcTimestamp,
        }),
      );
      authors[String(versionId)] = {
        person: at.person,
        ...(who.name === undefined ? {} : { name: who.name }),
        ...(isOwn ? { isOwn: true } : {}),
      };
      prompts.set(String(versionId), isOwn ? `${label} (you)` : label);
    }

    const draft = kept.guest?.draft;
    if (draft !== undefined) {
      const def = readConnectSharedArtifact(draft.artifact);
      if (def !== undefined) {
        const draftVersionId = sharedDraftVersionId(share, draft.revision);
        const seq = Math.max((versions.at(-1)?.sequence ?? 0) + 1, draft.sequence);
        versions.push(
          decodeCanvasVersion({
            schemaVersion: CANVAS_SCHEMA_VERSION,
            canvasId,
            versionId: draftVersionId,
            sequence: seq,
            definition: def,
            createdBy: GUEST_ACTOR,
            createdAt: new Date(draft.last).toISOString() as UtcTimestamp,
          }),
        );
        const ownWho = person === undefined ? {} : people.who(kept, person);
        authors[String(draftVersionId)] = {
          person: person ?? 0,
          ...(ownWho.name === undefined ? {} : { name: ownWho.name }),
          isOwn: true,
        };
        prompts.set(String(draftVersionId), "Unsent edit (you)");
      }
    }

    if (versions.length === 0) return { ...empty, passedOver, authors };
    const history = listCanvasVersionHistory(canvasId, versions, prompts);
    const isCapped =
      book.versions.length >= CONNECT_SHARED_MOST.versions || (book.versions[0]?.place ?? 1) > 2;
    return {
      outcome: { kind: "ready", history },
      isCapped,
      passedOver,
      authors,
    };
  }

  async designAssets(
    request: ConnectSharedPageDesignAssetsRequest,
  ): Promise<CanvasDesignAssetsOutcome> {
    const resolved = await this.#resolveTarget(request.target);
    if ("unavailable" in resolved) {
      return {
        kind: "unavailable",
        canvasId: resolved.canvasId,
        reason: resolved.unavailable,
      };
    }
    return await resolveSharedDesignAssets({
      deps: { store: this.#options.store, client: this.#options.client },
      source: resolved.source,
      definition: resolved.definition,
      canvasId: resolved.canvasId,
      versionId: resolved.versionId,
      blockId: request.blockId,
      fontCatalog: this.#options.fontCatalog,
    });
  }

  async lookFonts(request: ConnectSharedPageLookFontsRequest): Promise<CanvasLookFontsOutcome> {
    const resolved = await this.#resolveTarget(request.target);
    if ("unavailable" in resolved) {
      return {
        kind: "unavailable",
        canvasId: resolved.canvasId,
        reason: resolved.unavailable,
      };
    }
    return await resolveSharedLookFonts({
      deps: { store: this.#options.store, client: this.#options.client },
      source: resolved.source,
      definition: resolved.definition,
      canvasId: resolved.canvasId,
      versionId: resolved.versionId,
      fontCatalog: this.#options.fontCatalog,
    });
  }

  async designRun(request: ConnectSharedPageDesignRunRequest): Promise<CanvasDesignRunOutcome> {
    const resolved = await this.#resolveTarget(request.target);
    if ("unavailable" in resolved) {
      return {
        kind: "unavailable",
        canvasId: resolved.canvasId,
        reason: resolved.unavailable,
      };
    }
    return await issueSharedDesignRunTicket({
      deps: { store: this.#options.store, client: this.#options.client },
      source: resolved.source,
      definition: resolved.definition,
      canvasId: resolved.canvasId,
      versionId: resolved.versionId,
      blockId: request.blockId,
      frameId: request.frameId,
      frameTheme: request.frameTheme,
      fontCatalog: this.#options.fontCatalog,
      tickets: this.#options.designRunTickets,
    });
  }

  async videoTicket(
    request: ConnectSharedPageVideoTicketRequest,
    holder: {
      readonly windowId: WindowId;
      readonly principal: ClientPrincipal;
      readonly sessionNow?: () => number;
    },
  ): Promise<CanvasVideoTicketOutcome> {
    const resolved = await this.#resolveTarget(request.target);
    if ("unavailable" in resolved) {
      return {
        kind: "unavailable",
        canvasId: resolved.canvasId,
        reason: resolved.unavailable,
      };
    }
    if (this.#options.issueVideoClipTicket === undefined) {
      return {
        kind: "unavailable",
        canvasId: resolved.canvasId,
        reason: "Video playback is unavailable on this host.",
      };
    }
    const videoFile = await readSharedVideoFile({
      deps: { store: this.#options.store, client: this.#options.client },
      source: resolved.source,
      definition: resolved.definition,
      blockId: request.blockId,
    });
    if (videoFile === undefined) {
      return {
        kind: "unavailable",
        canvasId: resolved.canvasId,
        reason: "Video unavailable.",
      };
    }
    const share = resolved.share;
    const ticket = this.#options.issueVideoClipTicket({
      ...holder,
      file: async () => {
        // Re-check that the share (or work item) is still held here before streaming bytes.
        const stillThere =
          resolved.source.workId !== undefined
            ? this.#options.store.work(resolved.source.workId) !== undefined
            : this.#options.computer.share(share)?.end === undefined;
        return stillThere ? videoFile : undefined;
      },
    });
    if (ticket === undefined) {
      return {
        kind: "unavailable",
        canvasId: resolved.canvasId,
        reason: "Video unavailable.",
      };
    }
    return {
      kind: "ready",
      canvasId: resolved.canvasId,
      versionId: resolved.versionId,
      blockId: request.blockId,
      url: ticket.url,
      expiresAt: decodeUtcTimestamp(ticket.expiresAt),
    };
  }

  // Editing as a guest with "edit" right.

  async edit(
    share: string,
    edit: ConnectSharedPageEditCommand,
  ): Promise<{
    readonly result: SharedGuestEditResult;
    readonly dueAt?: number;
    readonly workId?: string;
  }> {
    const { computer, goesAt, now, sync } = this.#options;
    const denied = (
      denialCode: "unauthorized" | "unavailable" | "stale-version" | "malformed-request",
      message: string,
    ): { readonly result: SharedGuestEditResult } => {
      return { result: { kind: "denied", denialCode, message } };
    };

    if (edit.kind === "preserve-work") {
      return this.#preserveWork(share, edit.command);
    }

    const kept = computer.share(share);
    if (kept === undefined || kept.isMet !== true || kept.end !== undefined) {
      return denied("unavailable", "This shared artifact is no longer open.");
    }
    const person = computer.personIn(kept);
    if (person === undefined || kept.book.people[person]?.may !== "edit") {
      return denied("unauthorized", "You can view this shared artifact, but not edit it.");
    }
    const { head, trouble } = sync.there(share);
    if (trouble === "later") {
      return denied("unavailable", "Update Octant before editing this shared artifact.");
    }
    if (trouble !== undefined || head?.stopped === true || head?.leaving === true) {
      return denied("unavailable", "This shared artifact is no longer kept at the service.");
    }
    if (head?.held === true) {
      return denied(
        "unavailable",
        "The owner has to begin this share anew before changes can be saved.",
      );
    }

    const { standing } = computer.standing(kept);
    if (standing.kind === "later") {
      return denied("unavailable", "Update Octant before editing this shared artifact.");
    }
    if (standing.kind !== "stands") {
      return denied("unavailable", "This shared artifact is still loading.");
    }

    const canvasId = sharedCanvasIdOf(share);
    const standsText = standing.text;
    const existingDraft = kept.guest?.draft;
    const beforeArtifact = existingDraft?.artifact ?? standsText.artifact;
    const beforeDef = readConnectSharedArtifact(beforeArtifact);
    if (beforeDef === undefined) {
      return denied("unavailable", "This shared artifact could not be read.");
    }
    const currentVersionId =
      existingDraft !== undefined
        ? sharedDraftVersionId(share, existingDraft.revision)
        : sharedEntryVersionId(standsText.at.entry);
    const currentSequence =
      existingDraft !== undefined ? existingDraft.sequence : this.#sequenceOf(kept, standsText.at);
    const currentVersion = decodeCanvasVersion({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      canvasId,
      versionId: currentVersionId,
      sequence: currentSequence,
      definition: beforeDef,
      createdBy: GUEST_ACTOR,
      createdAt: (existingDraft !== undefined
        ? new Date(existingDraft.last).toISOString()
        : standsText.at.at) as UtcTimestamp,
    });
    const nextRevision = (existingDraft?.revision ?? 0) + 1;
    const nextVersionId = sharedDraftVersionId(share, nextRevision);
    const nowMs = now();
    const nowIso = new Date(nowMs).toISOString() as UtcTimestamp;

    // Gather all known shows from the current draft and the standing/book versions.
    const availableShows = new Map<string, SharedKeptShown>();
    for (const shown of keptShowsFrom(kept.book, standsText.shows.values())) {
      availableShows.set(shown.name, shown);
    }
    for (const shown of existingDraft?.shows ?? []) {
      availableShows.set(shown.name, shown);
    }

    let nextDef: CanvasDefinition;
    let validationBefore = beforeArtifact;
    let validationBeforeDef = beforeDef;
    let extraShows: ReadonlyArray<SharedKeptShown> = [];
    let restoredFrom:
      | { readonly versionId: CanvasVersionId; readonly sequence: number }
      | undefined;
    let importedSpreadsheet:
      | { readonly blockId: CanvasBlock["blockId"]; readonly warnings: ReadonlyArray<string> }
      | undefined;
    let reviseReceipt:
      | Extract<CanvasReviseResult, { readonly kind: "accepted" }>["receipt"]
      | undefined;

    if (edit.kind === "restore") {
      const targetId = String(edit.command.targetVersionId);
      const targetEntry = kept.book.versions.find(
        (at) => String(sharedEntryVersionId(at.entry)) === targetId,
      );
      if (targetEntry === undefined) {
        return denied("unavailable", "That earlier version is no longer kept.");
      }
      if (!computer.hasText(share, targetEntry)) {
        const stop = await sync.fetch(share, targetEntry);
        if (stop !== undefined) {
          return denied("unavailable", "That earlier version could not be fetched.");
        }
      }
      const targetRead = computer.version(kept, targetEntry);
      if (targetRead?.kind !== "good") {
        return denied("unavailable", "That earlier version cannot be used.");
      }
      const targetDef = readConnectSharedArtifact(targetRead.text.artifact);
      if (targetDef === undefined) {
        return denied("unavailable", "That earlier version cannot be used.");
      }
      extraShows = keptShowsFrom(kept.book, targetRead.text.shows.values());
      for (const shown of extraShows) availableShows.set(shown.name, shown);
      const targetVersion = decodeCanvasVersion({
        schemaVersion: CANVAS_SCHEMA_VERSION,
        canvasId,
        versionId: sharedEntryVersionId(targetEntry.entry),
        sequence: this.#sequenceOf(kept, targetEntry),
        definition: targetDef,
        createdBy: GUEST_ACTOR,
        createdAt: targetEntry.at as UtcTimestamp,
      });
      const admitted = admitCanvasVersionRestore({
        command: {
          ...edit.command,
          canvasId,
          actor: GUEST_ACTOR,
          expectedSequence: edit.command.expectedSequence,
          versionId: nextVersionId,
        },
        versions:
          String(targetVersion.versionId) === String(currentVersion.versionId)
            ? [currentVersion]
            : [targetVersion, currentVersion],
        now: nowIso,
      });
      if (admitted.kind === "rejected") {
        return denied(
          admitted.code === "stale-version" ? "stale-version" : "malformed-request",
          admitted.message,
        );
      }
      restoredFrom = { versionId: targetVersion.versionId, sequence: targetVersion.sequence };
      // Restoring an earlier book version preserves the enclosures and links already in that book version.
      validationBefore = targetRead.text.artifact;
      validationBeforeDef = targetDef;
      nextDef = admitted.next.definition;
    } else if (edit.kind === "design-system") {
      // Only built-in looks (or clearing) are allowed on a shared artifact; never a local Project file.
      const location = edit.command.designSystem;
      let designSystem: CanvasDesignSystem | undefined;
      if (location !== null) {
        const look = canvasLookChoiceOf(location);
        if (look === undefined) {
          return denied("unauthorized", "Only built-in looks can be applied to a shared artifact.");
        }
        designSystem = canvasLookDesignSystem(look.look, look.scheme);
      }
      const admitted = admitCanvasDesignSystemApply(
        { ...edit.command, canvasId, actor: GUEST_ACTOR, versionId: nextVersionId },
        currentVersion,
        designSystem,
        nowIso,
      );
      if (admitted.kind === "rejected") {
        return denied(
          admitted.code === "stale-version" ? "stale-version" : "malformed-request",
          admitted.message,
        );
      }
      nextDef = admitted.next.definition;
    } else if (edit.kind === "spreadsheet-import") {
      const rawBytes = Buffer.from(edit.command.base64, "base64");
      if (rawBytes.byteLength === 0 || rawBytes.byteLength > SPREADSHEET_IMPORT_MAX_BYTES) {
        return {
          result: {
            kind: "denied",
            denialCode: "oversized-payload",
            message: "Uploaded spreadsheet exceeds the 5 MiB size limit or is empty.",
          },
        };
      }
      const blockId = `sheet-${randomUUID().slice(0, 8)}`;
      const title = edit.command.title ?? edit.command.fileName.replace(/\.[^.]+$/, "");
      const parsed =
        edit.command.format === "xlsx"
          ? parseCanvasSpreadsheetXlsx(new Uint8Array(rawBytes), {
              blockId,
              title,
              inflateRaw: (compressed, maxOutputLength) =>
                new Uint8Array(inflateRawSync(compressed, { maxOutputLength })),
            })
          : parseCanvasSpreadsheetCsv(rawBytes.toString("utf8"), {
              blockId,
              title,
              format: edit.command.format,
            });
      if (!parsed.ok) {
        return {
          result: {
            kind: "denied",
            denialCode: "malformed-request",
            message: parsed.message,
          },
        };
      }
      const admitted = admitCanvasDocumentRevision(
        {
          kind: "canvas-document-revise",
          canvasId,
          versionId: nextVersionId,
          blocks: [...currentVersion.definition.blocks, parsed.block],
          actor: GUEST_ACTOR,
          expectedSequence: edit.command.expectedSequence,
          schemaVersion: CANVAS_SCHEMA_VERSION,
          issuedAt: nowIso,
        },
        currentVersion,
        nextVersionId,
        nowIso,
      );
      if (admitted.kind === "rejected") {
        return denied(
          admitted.code === "stale-version" ? "stale-version" : "malformed-request",
          admitted.message,
        );
      }
      importedSpreadsheet = { blockId: parsed.block.blockId, warnings: parsed.warnings };
      nextDef = admitted.next.definition;
    } else if (edit.kind === "revise") {
      try {
        const admitted = admitCanvasRevise({
          request: {
            ...edit.command,
            canvasId,
            actor: GUEST_ACTOR,
            expectedSequence: edit.command.expectedSequence,
          },
          current: currentVersion,
          receiptId: randomUUID(),
          nextVersionId,
          now: nowIso,
        });
        reviseReceipt = admitted.receipt;
        nextDef = admitted.next.definition;
      } catch (error) {
        if (error instanceof CanvasRevisionPolicyRejected) {
          return denied(
            error.denialCode === "stale-version" ? "stale-version" : "malformed-request",
            error.message,
          );
        }
        throw error;
      }
    } else {
      const admitted =
        edit.kind === "document"
          ? admitCanvasDocumentRevision(
              { ...edit.command, canvasId, actor: GUEST_ACTOR, versionId: nextVersionId },
              currentVersion,
              nextVersionId,
              nowIso,
            )
          : edit.kind === "layout"
            ? admitCanvasDiagramLayoutRevision(
                { ...edit.command, canvasId, actor: GUEST_ACTOR, versionId: nextVersionId },
                currentVersion,
                nextVersionId,
                nowIso,
              )
            : edit.kind === "plan"
              ? admitCanvasPlanTaskRevision(
                  { ...edit.command, canvasId, actor: GUEST_ACTOR, versionId: nextVersionId },
                  currentVersion,
                  nextVersionId,
                  nowIso,
                )
              : admitCanvasDeckProposal(
                  { ...edit.command, canvasId, actor: GUEST_ACTOR, versionId: nextVersionId },
                  currentVersion,
                  nextVersionId,
                  nowIso,
                );
      if (admitted.kind === "rejected") {
        return denied(
          admitted.code === "stale-version" ? "stale-version" : "malformed-request",
          admitted.message,
        );
      }
      nextDef = admitted.next.definition;
    }

    // Validate the resulting shared artifact against every sharing rule.
    const checked = validateGuestEdit({
      share,
      before: validationBefore,
      beforeDef: validationBeforeDef,
      candidateDef: nextDef,
      availableShows,
    });
    if ("refused" in checked) {
      return denied("malformed-request", checked.refused);
    }

    const goesNow = goesAt();
    const latestBookSequence = kept.book.versions.reduce(
      (max, entry) => Math.max(max, this.#sequenceOf(kept, entry)),
      0,
    );
    const nextSequence =
      Math.max(latestBookSequence, currentVersion.sequence, kept.guest?.floor?.sequence ?? 0) + 1;
    const draft: SharedGuestDraft = {
      snapshotId: existingDraft?.snapshotId ?? randomUUID(),
      revision: nextRevision,
      sequence: nextSequence,
      baseEntry: existingDraft?.baseEntry ?? standsText.at.entry,
      base: existingDraft?.base ?? standsText.artifact,
      artifact: checked.artifact,
      shows: checked.shows,
      since: existingDraft?.since ?? goesNow,
      last: goesNow,
      writtenAt: nowMs,
      autoPinnedBytes: existingDraft?.autoPinnedBytes ?? 0,
    };
    const { both: _clearBoth, lastSent: existingLastSent, ...restGuest } = kept.guest ?? {};
    const carriedFrom = restGuest.carriedFrom ?? kept.book.after?.share;
    computer.setGuest(share, {
      ...restGuest,
      ...(existingLastSent === undefined
        ? {}
        : { lastSent: { ...existingLastSent, superseded: true } }),
      ...(carriedFrom === undefined ? {} : { carriedFrom }),
      draft,
    });
    this.#supersedeWorks(share);
    if (this.#problems.get(share) === "artifact-too-large") {
      this.#problems.delete(share);
      this.#rests.delete(share);
    }

    const nextDue = this.dueAt(share);

    if (edit.kind === "restore" && restoredFrom !== undefined) {
      return {
        result: {
          kind: "accepted",
          canvasId,
          versionId: nextVersionId,
          sequence: nextSequence,
          restoredFromVersionId: restoredFrom.versionId,
          restoredFromSequence: restoredFrom.sequence,
        },
        ...(nextDue === undefined ? {} : { dueAt: nextDue }),
      };
    }
    if (edit.kind === "revise" && reviseReceipt !== undefined) {
      return {
        result: {
          kind: "accepted",
          receipt: { ...reviseReceipt, sequence: nextSequence },
        },
        ...(nextDue === undefined ? {} : { dueAt: nextDue }),
      };
    }
    if (edit.kind === "spreadsheet-import" && importedSpreadsheet !== undefined) {
      return {
        result: {
          kind: "accepted",
          canvasId,
          versionId: nextVersionId,
          sequence: nextSequence,
          blockId: importedSpreadsheet.blockId,
          warnings: importedSpreadsheet.warnings,
        },
        ...(nextDue === undefined ? {} : { dueAt: nextDue }),
      };
    }
    return {
      result: {
        kind: "accepted",
        canvasId,
        versionId: nextVersionId,
        sequence: nextSequence,
      },
      ...(nextDue === undefined ? {} : { dueAt: nextDue }),
    };
  }

  /**
   * Low-priority background fetching of small declared media referenced by
   * locally authored guest drafts/lastSent (each snapshot evaluated with its
   * own 8 MB uncached-download budget, respecting the 1 GiB free-space reserve).
   * Already-cached media is deduplicated and never charged against the budget.
   */
  async pinSmallMedia(
    share: string,
    goesOn: () => boolean = () => true,
  ): Promise<"more" | "nothing" | "waits"> {
    const { client, computer, store, sync } = this.#options;
    const kept = computer.share(share);
    if (kept === undefined || kept.end !== undefined || kept.isMet !== true) return "nothing";
    const { head, trouble } = sync.there(share);
    if (trouble !== undefined || head?.stopped === true || head?.leaving === true) return "nothing";

    const snapshots: ReadonlyArray<
      | {
          readonly kind: "draft";
          readonly snapshotId: string | undefined;
          readonly spent: number;
          readonly shows: ReadonlyArray<SharedKeptShown>;
        }
      | {
          readonly kind: "lastSent";
          readonly entry: string;
          readonly spent: number;
          readonly shows: ReadonlyArray<SharedKeptShown>;
        }
    > = [
      ...(kept.guest?.draft === undefined
        ? []
        : [
            {
              kind: "draft" as const,
              snapshotId: kept.guest.draft.snapshotId,
              spent: kept.guest.draft.autoPinnedBytes ?? 0,
              shows: kept.guest.draft.shows,
            },
          ]),
      ...(kept.guest?.lastSent === undefined
        ? []
        : [
            {
              kind: "lastSent" as const,
              entry: kept.guest.lastSent.entry,
              spent: kept.guest.lastSent.autoPinnedBytes ?? 0,
              shows: kept.guest.lastSent.shows,
            },
          ]),
    ];

    for (const snapshot of snapshots) {
      if (snapshot.shows.length === 0) continue;
      const unique = new Map<string, SharedKeptShown>();
      for (const shown of snapshot.shows) {
        const key = `${shown.sha256}/${String(shown.bytes)}`;
        if (!unique.has(key)) unique.set(key, shown);
      }

      const uncached: SharedKeptShown[] = [];
      for (const shown of unique.values()) {
        if (!(await isSharedShownCachedLocallyAsync(store, share, shown))) {
          uncached.push(shown);
        }
      }
      if (uncached.length === 0) continue;

      uncached.sort((one, other) => one.bytes - other.bytes);
      const source: SharedAssetSource = {
        share,
        canFetch: true,
        shows: new Map(snapshot.shows.map((each) => [each.name, each])),
      };
      let spent = snapshot.spent;
      const recordSpent = (pieceBytes: number): void => {
        spent += pieceBytes;
        const latest = computer.share(share);
        if (
          snapshot.kind === "draft" &&
          latest?.guest?.draft !== undefined &&
          latest.guest.draft.snapshotId === snapshot.snapshotId
        ) {
          computer.setGuest(share, {
            ...latest.guest,
            draft: {
              ...latest.guest.draft,
              snapshotId: latest.guest.draft.snapshotId ?? randomUUID(),
              autoPinnedBytes: (latest.guest.draft.autoPinnedBytes ?? 0) + pieceBytes,
            },
          });
        } else if (
          snapshot.kind === "lastSent" &&
          latest?.guest?.lastSent !== undefined &&
          latest.guest.lastSent.entry === snapshot.entry
        ) {
          computer.setGuest(share, {
            ...latest.guest,
            lastSent: {
              ...latest.guest.lastSent,
              autoPinnedBytes: (latest.guest.lastSent.autoPinnedBytes ?? 0) + pieceBytes,
            },
          });
        }
      };

      for (const shown of uncached) {
        const remaining = GUEST_AUTO_PIN_MAX_BYTES - spent;
        if (remaining <= 0) break;
        const missingLockedBytes = shown.files.reduce(
          (sum, file) =>
            store.shownStat(share, file.digest)?.size === file.bytes ? sum : sum + file.bytes,
          0,
        );
        const estimatedUncached =
          missingLockedBytes === 0 ? 0 : Math.min(shown.bytes, missingLockedBytes);
        if (estimatedUncached > remaining) continue;
        if (!goesOn()) return "waits";
        const outcome = await verifyAndCacheSharedShown({ client, store }, source, shown, {
          freeReserveBytes: SHARED_MEDIA_FREE_RESERVE_BYTES,
          goesOn,
          maxFetchBytes: remaining,
          onPieceFetched: recordSpent,
        });
        if (outcome === "waits") return "waits";
        if (outcome === "ok") return "more";
        if (outcome === "no-room") return "nothing";
      }
    }
    return "nothing";
  }

  /** Explicitly fetches and caches remaining media for an open share or reachable kept work. */
  async cacheMedia(
    target: ConnectSharedPageTarget,
  ): Promise<
    | { readonly status: "done" }
    | { readonly status: "refused"; readonly kind: ConnectSharedHostRefusalKind }
  > {
    const { client, store } = this.#options;
    const resolved = await this.#resolveTarget(target);
    if ("unavailable" in resolved) {
      return { status: "refused", kind: "share-over" };
    }
    if (!resolved.source.canFetch) {
      return { status: "refused", kind: "media-missing" };
    }
    const seen = new Set<string>();
    for (const shown of resolved.source.shows.values()) {
      const key = `${shown.sha256}/${String(shown.bytes)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (
        await isSharedShownCachedLocallyAsync(
          store,
          resolved.source.share,
          shown,
          resolved.source.workId,
        )
      ) {
        continue;
      }
      const outcome = await verifyAndCacheSharedShown({ client, store }, resolved.source, shown, {
        freeReserveBytes: SHARED_MEDIA_FREE_RESERVE_BYTES,
      });
      if (outcome === "no-room") return { status: "refused", kind: "shares-failed" };
      if (outcome !== "ok") return { status: "refused", kind: "media-missing" };
    }
    return { status: "done" };
  }

  // Keeping a standalone copy.

  async keepCopy(
    target: ConnectSharedPageTarget,
  ): Promise<
    | { readonly status: "copied"; readonly copied: SharedGuestCopyCreated }
    | { readonly status: "refused"; readonly kind: ConnectSharedHostRefusalKind }
  > {
    const { createCopy, enclosures, now, store, client } = this.#options;
    if (createCopy === undefined) return { status: "refused", kind: "unavailable" };
    const resolved = await this.#resolveTarget(target);
    if ("unavailable" in resolved) {
      return { status: "refused", kind: "share-over" };
    }
    const at = now();
    // Verify and cache every declared asset piece-by-piece before creating any copy.
    if (enclosures !== undefined && resolved.source.shows.size > 0) {
      for (const shown of resolved.source.shows.values()) {
        const verified = await verifyAndCacheSharedShown(
          { store, client },
          resolved.source,
          shown,
          { freeReserveBytes: SHARED_MEDIA_FREE_RESERVE_BYTES },
        );
        if (verified === "no-room") return { status: "refused", kind: "shares-failed" };
        if (verified !== "ok") {
          return {
            status: "refused",
            kind: target.kind === "work" ? "media-missing" : "unavailable",
          };
        }
      }
    }
    let enclosureResult: SharedEnclosureCopyOutcome | undefined;
    const copyEnclosures = async (
      targetCanvasId: string,
      targetVersionId: string,
    ): Promise<SharedEnclosureCopyOutcome> => {
      if (enclosureResult !== undefined) return enclosureResult;
      if (enclosures === undefined || resolved.source.shows.size === 0) {
        enclosureResult = { status: "ok" };
        return enclosureResult;
      }
      enclosureResult = await copySharedEnclosuresToLocal({
        deps: { store, client },
        source: resolved.source,
        targetCanvasId,
        targetVersionId,
        madeAt: at,
        enclosures,
      });
      return enclosureResult;
    };
    const created = await createCopy({
      title: resolved.artifact.title,
      definition: resolved.definition,
      occurredAt: new Date(at).toISOString() as UtcTimestamp,
      copyEnclosures,
    });
    if (enclosureResult?.status === "failed") {
      return {
        status: "refused",
        kind: enclosureResult.reason === "no-room" ? "shares-failed" : "media-missing",
      };
    }
    if (created === undefined) return { status: "refused", kind: "unavailable" };
    const copied = await copyEnclosures(String(created.canvasId), String(created.versionId));
    if (copied.status === "failed") {
      return {
        status: "refused",
        kind: copied.reason === "no-room" ? "shares-failed" : "media-missing",
      };
    }
    return { status: "copied", copied: created };
  }

  /**
   * Explicitly confirmed recovery for 30-day kept work when some media is no
   * longer available. Validates the host-computed missing-media manifest,
   * replaces missing items with inert placeholders, copies all verified
   * available assets atomically, and keeps the original 30-day work intact.
   */
  async keepWorkWithoutMissingMedia(
    workId: string,
    expectedMissingDigest: string,
  ): Promise<
    | { readonly status: "copied"; readonly copied: SharedGuestCopyCreated }
    | { readonly status: "refused"; readonly kind: ConnectSharedHostRefusalKind }
  > {
    const { client, createCopy, enclosures, now, store } = this.#options;
    if (createCopy === undefined) return { status: "refused", kind: "unavailable" };
    const resolved = await this.#resolveTarget({ kind: "work", workId });
    if ("unavailable" in resolved) {
      return { status: "refused", kind: "share-over" };
    }
    const availableNames = new Set<string>();
    const missing: SharedKeptShown[] = [];
    const missingNames = new Set<string>();
    // Verify each locally cached asset without fetching (never silently omit available verified media).
    const localOnlySource: SharedAssetSource = { ...resolved.source, canFetch: false };
    for (const [name, shown] of resolved.source.shows) {
      const outcome = await verifyAndCacheSharedShown({ store, client }, localOnlySource, shown, {
        freeReserveBytes: 0,
      });
      if (outcome === "ok") {
        availableNames.add(name);
      } else {
        missing.push(shown);
        missingNames.add(name);
      }
    }
    if (missing.length === 0 || missingMediaDigestOf(missing) !== expectedMissingDigest) {
      return { status: "refused", kind: "media-changed" };
    }
    const sanitized = sanitizeDefinitionForMissingMedia(resolved.definition, missingNames);
    if (sanitized === undefined) {
      return { status: "refused", kind: "unavailable" };
    }
    const at = now();
    let enclosureResult: SharedEnclosureCopyOutcome | undefined;
    const copyEnclosures = async (
      targetCanvasId: string,
      targetVersionId: string,
    ): Promise<SharedEnclosureCopyOutcome> => {
      if (enclosureResult !== undefined) return enclosureResult;
      if (enclosures === undefined || availableNames.size === 0) {
        enclosureResult = { status: "ok" };
        return enclosureResult;
      }
      enclosureResult = await copySharedEnclosuresToLocal({
        deps: { store, client },
        source: localOnlySource,
        targetCanvasId,
        targetVersionId,
        madeAt: at,
        enclosures,
        onlyNames: availableNames,
      });
      return enclosureResult;
    };
    const created = await createCopy({
      title: sanitized.title,
      definition: sanitized,
      occurredAt: new Date(at).toISOString() as UtcTimestamp,
      copyEnclosures,
    });
    if (enclosureResult?.status === "failed") {
      return {
        status: "refused",
        kind: enclosureResult.reason === "no-room" ? "shares-failed" : "media-missing",
      };
    }
    if (created === undefined) return { status: "refused", kind: "unavailable" };
    const copied = await copyEnclosures(String(created.canvasId), String(created.versionId));
    if (copied.status === "failed") {
      return {
        status: "refused",
        kind: copied.reason === "no-room" ? "shares-failed" : "media-missing",
      };
    }
    return { status: "copied", copied: created };
  }

  /**
   * Preserves an unsent local editor buffer as 30-day kept work when editing access
   * ends before autosave settles. Never modifies the share book or queues anything to send.
   */
  #preserveWork(
    share: string,
    command: Extract<ConnectSharedPageEditCommand, { readonly kind: "preserve-work" }>["command"],
  ): { readonly result: SharedGuestEditResult; readonly workId?: string } {
    const { computer, now, people, store, sync } = this.#options;
    const denied = (
      denialCode: "unauthorized" | "unavailable" | "stale-version" | "malformed-request",
      message: string,
    ): { readonly result: SharedGuestEditResult } => ({
      result: { kind: "denied", denialCode, message },
    });

    const kept = computer.share(share);
    const existingWork = [...store.works.values()].findLast((entry) => entry.share === share);
    if ((kept === undefined || kept.isMet !== true) && existingWork === undefined) {
      return denied("unavailable", "This shared artifact is no longer on this computer.");
    }

    if (kept !== undefined && kept.isMet === true) {
      const person = computer.personIn(kept);
      const { head, trouble } = sync.there(share);
      const canStillEdit =
        kept.end === undefined &&
        person !== undefined &&
        kept.book.people[person]?.may === "edit" &&
        trouble === undefined &&
        head?.stopped !== true &&
        head?.leaving !== true &&
        head?.held !== true;
      if (canStillEdit) {
        return denied("malformed-request", "This shared artifact can still be edited directly.");
      }
    }

    let beforeArtifact: ConnectSharedArtifact | undefined;
    let baseArtifact: ConnectSharedArtifact | undefined;
    let baseSequence = 1;
    let hasReadableBookVersion = false;
    const availableShows = new Map<string, SharedKeptShown>();
    let from:
      | { readonly name?: string | undefined; readonly address?: string | undefined }
      | undefined;

    const expectedSequence = command.expectedSequence;
    const matchingWorks = [...store.works.values()].filter(
      (entry) =>
        entry.share === share &&
        entry.kind === "unsent" &&
        entry.superseded !== true &&
        entry.draftSequence !== undefined &&
        entry.draftSequence === expectedSequence,
    );
    const matchingWork = matchingWorks.length === 1 ? matchingWorks[0] : undefined;
    const latestMatching = matchingWorks.at(-1);

    if (kept !== undefined && kept.isMet === true) {
      from = people.who(kept, SHARED_OWNER);
      const versions = (kept.end?.before ?? kept.book).versions;
      const standing = computer.standing(kept).standing;
      if (standing.kind === "stands") {
        hasReadableBookVersion = true;
        beforeArtifact = standing.text.artifact;
        baseSequence = this.#sequenceOf(kept, standing.text.at);
        for (const shown of keptShowsFrom(kept.book, standing.text.shows.values())) {
          availableShows.set(shown.name, shown);
        }
      }
      if (kept.guest?.draft !== undefined) {
        beforeArtifact = kept.guest.draft.artifact;
        baseSequence = kept.guest.draft.sequence;
        const collidesWithBook = versions.some(
          (version) =>
            this.#sequenceOf(kept, version) === expectedSequence ||
            version.place === expectedSequence,
        );
        baseArtifact =
          kept.guest.draft.sequence === expectedSequence &&
          matchingWorks.length === 0 &&
          !collidesWithBook
            ? kept.guest.draft.base
            : undefined;
        for (const shown of kept.guest.draft.shows) availableShows.set(shown.name, shown);
      } else if (latestMatching !== undefined) {
        beforeArtifact = latestMatching.artifact;
        baseSequence = expectedSequence;
        const collidesWithBook = versions.some(
          (version) =>
            this.#sequenceOf(kept, version) === expectedSequence ||
            version.place === expectedSequence,
        );
        baseArtifact =
          matchingWork !== undefined && !collidesWithBook ? matchingWork.base : undefined;
        for (const shown of latestMatching.shows) availableShows.set(shown.name, shown);
      } else {
        // Resolve the guest-visible book version via `#sequenceOf`, refusing versions below an
        // established synthetic sequence floor where an earlier shift could make the sequence ambiguous.
        const floor = kept.guest?.floor;
        const matches = versions.filter(
          (version) =>
            (floor === undefined || version.place >= floor.place) &&
            this.#sequenceOf(kept, version) === expectedSequence,
        );
        const exactVersion = matches.length === 1 ? matches[0] : undefined;
        const exactRead =
          exactVersion === undefined ? undefined : computer.version(kept, exactVersion);
        if (exactVersion !== undefined && exactRead?.kind === "good") {
          hasReadableBookVersion = true;
          beforeArtifact = exactRead.text.artifact;
          baseArtifact = exactRead.text.artifact;
          baseSequence = expectedSequence;
          for (const shown of keptShowsFrom(kept.book, exactRead.text.shows.values())) {
            availableShows.set(shown.name, shown);
          }
        } else if (beforeArtifact === undefined && kept.guest?.lastSent !== undefined) {
          beforeArtifact = kept.guest.lastSent.artifact;
          baseSequence = kept.guest.lastSent.place;
          for (const shown of kept.guest.lastSent.shows) availableShows.set(shown.name, shown);
        }
      }
    }
    const nextShareId = kept?.book.closed?.next;
    const nextKept = nextShareId === undefined ? undefined : computer.share(nextShareId);
    const carriedOldDraft =
      nextKept?.guest?.carriedFrom === share &&
      nextKept.guest.draft !== undefined &&
      nextKept.guest.draft.baseEntry === "" &&
      nextKept.guest.draft.revision === 1
        ? nextKept.guest.draft
        : undefined;
    if (carriedOldDraft !== undefined) {
      for (const shown of carriedOldDraft.shows) {
        if (!availableShows.has(shown.name)) availableShows.set(shown.name, shown);
      }
    }

    if (beforeArtifact === undefined && (matchingWork ?? existingWork) !== undefined) {
      const sourceWork = matchingWork ?? existingWork;
      if (sourceWork !== undefined) {
        beforeArtifact = sourceWork.artifact;
        if (sourceWork === matchingWork && kept === undefined) baseArtifact = sourceWork.base;
        from ??= sourceWork.from;
        for (const shown of sourceWork.shows) availableShows.set(shown.name, shown);
      }
    }
    // Establish swept-media fallback eligibility solely from whether the live share's own book
    // version could still be read, independent of unrelated historical Kept work or stale drafts.
    const sweptFallback = !hasReadableBookVersion;
    if (beforeArtifact === undefined && carriedOldDraft !== undefined) {
      beforeArtifact = carriedOldDraft.artifact;
    }
    if (beforeArtifact === undefined && kept !== undefined && kept.isMet === true) {
      // Signed close / end already swept this share's encrypted versions and keys; preserve the
      // guest's local dirty buffer directly into 30-day Kept work with no merge base.
      const fallbackTitle =
        command.title !== undefined && command.title.trim() !== ""
          ? command.title.trim().slice(0, TITLE_MOST)
          : "Shared artifact";
      beforeArtifact = decodeConnectSharedArtifact({
        schemaVersion: CANVAS_SCHEMA_VERSION,
        title: fallbackTitle,
        blocks: [],
      });
    }
    if (beforeArtifact === undefined) {
      return denied("unavailable", "This shared artifact could not be read.");
    }
    const beforeDef = readConnectSharedArtifact(beforeArtifact);
    if (beforeDef === undefined) {
      return denied("unavailable", "This shared artifact could not be read.");
    }

    const canvasId = sharedCanvasIdOf(share);
    const nowIso = new Date(now()).toISOString() as UtcTimestamp;
    const currentVersionId = decodeCanvasVersionId(randomUUID());
    const nextVersionId = decodeCanvasVersionId(randomUUID());
    const currentVersion = decodeCanvasVersion({
      schemaVersion: CANVAS_SCHEMA_VERSION,
      canvasId,
      versionId: currentVersionId,
      sequence: baseSequence,
      definition: beforeDef,
      createdBy: GUEST_ACTOR,
      createdAt: nowIso,
    });
    const admitted = admitCanvasDocumentRevision(
      {
        ...command,
        canvasId,
        actor: GUEST_ACTOR,
        expectedSequence: baseSequence,
        versionId: nextVersionId,
      },
      currentVersion,
      nextVersionId,
      nowIso,
    );
    if (admitted.kind === "rejected") {
      return denied("malformed-request", admitted.message);
    }

    const checked = validateGuestEdit({
      share,
      before: beforeArtifact,
      beforeDef,
      candidateDef: admitted.next.definition,
      availableShows,
      allowUnmatchedExistingMedia: sweptFallback,
    });
    if ("refused" in checked) {
      return denied("malformed-request", checked.refused);
    }

    // If an older autosaved draft had already been auto-carried into a successor before this
    // newer dirty buffer was preserved, withdraw that unsent carried draft so the owner never
    // receives the older text behind the guest's back.
    if (
      nextShareId !== undefined &&
      nextKept?.guest !== undefined &&
      carriedOldDraft !== undefined
    ) {
      const { draft: _dropCarried, ...restNextGuest } = nextKept.guest;
      computer.setGuest(nextShareId, compactGuestKept(restNextGuest));
    }

    // Retire any active draft still sitting on `kept.guest` (for example while the share is held)
    // before superseding older kept works so neither Begin anew nor later close reconciliation can
    // republish the withdrawn draft or supersede this newer preserved buffer. Keep `lastSent` on
    // `kept.guest` with `superseded: true` so its 30-day manual recovery clock still begins when
    // the share closes or drops past 50 versions while never auto-publishing.
    if (kept !== undefined && kept.guest !== undefined) {
      const { draft: activeDraft, lastSent: activeLastSent, ...restGuest } = kept.guest;
      if (
        activeDraft !== undefined ||
        (activeLastSent !== undefined && activeLastSent.superseded !== true)
      ) {
        let nextFloor = restGuest.floor;
        if (activeDraft !== undefined) {
          const latest = kept.book.versions.at(-1);
          const latestSequence = latest === undefined ? 0 : this.#sequenceOf(kept, latest);
          const floorSequence =
            Math.max(latestSequence, nextFloor?.sequence ?? 0, activeDraft.sequence) + 1;
          nextFloor = {
            entry: latest?.entry ?? "",
            place: latest?.place ?? 0,
            sequence: floorSequence,
          };
        }
        computer.setGuest(
          share,
          compactGuestKept({
            ...restGuest,
            ...(activeLastSent === undefined
              ? {}
              : { lastSent: { ...activeLastSent, superseded: true } }),
            ...(nextFloor === undefined ? {} : { floor: nextFloor }),
          }),
        );
      }
    }

    // Permanently supersede older kept works for this share so discarding this newer buffer
    // can never resurrect previously withdrawn drafts during Begin anew.
    this.#supersedeWorks(share);
    const workId = this.#saveWork({
      share,
      kind: "unsent",
      ...(from === undefined ? {} : { from }),
      writtenAt: nowIso,
      keptAt: nowIso,
      artifact: checked.artifact,
      shows: checked.shows,
      ...(baseArtifact === undefined ? {} : { base: baseArtifact }),
    });
    return {
      result: {
        kind: "accepted",
        canvasId,
        versionId: nextVersionId,
        sequence: baseSequence,
      },
      workId,
    };
  }

  // Internal helpers.

  async #resolveTarget(target: ConnectSharedPageTarget): Promise<
    | ResolvedContent
    | {
        readonly canvasId: CanvasId;
        readonly unavailable: string;
        readonly meta?: ConnectSharedPageMeta;
      }
  > {
    const { computer, people, store, sync } = this.#options;
    if (target.kind === "work") {
      const work = store.work(target.workId);
      if (work === undefined) {
        return {
          canvasId: decodeCanvasId(sharedIdOf(sharedDigestOf(`work:${target.workId}`))),
          unavailable: "That kept copy is no longer on this computer.",
        };
      }
      const definition = readConnectSharedArtifact(work.artifact);
      const canvasId = sharedCanvasIdOf(work.share);
      if (definition === undefined) {
        return { canvasId, unavailable: "That kept copy could not be read." };
      }
      const keptUntil = new Date(
        Date.parse(work.keptAt) + SHARED_END_COUNTS_MS,
      ).toISOString() as UtcTimestamp;
      const keptShare = computer.share(work.share);
      const canFetch =
        keptShare !== undefined &&
        keptShare.end === undefined &&
        sync.there(work.share).trouble === undefined &&
        sync.there(work.share).head?.stopped !== true;
      const shows = new Map(work.shows.map((each) => [each.name, each]));
      const missingMedia = await inspectWorkMediaAsync({ store, work, canFetch });
      return {
        share: work.share,
        canvasId,
        versionId: sharedWorkVersionId(work.workId),
        sequence: 1,
        createdAt: work.writtenAt as UtcTimestamp,
        artifact: work.artifact,
        definition,
        source: { share: work.share, workId: work.workId, canFetch, shows },
        meta: {
          share: work.share as ConnectSharedPageMeta["share"],
          workId: work.workId,
          workKind: work.kind,
          keptUntil,
          may: "view",
          standing: { kind: "gone" },
          from: (work.from ?? {}) as ConnectSharedPageMeta["from"],
          title: work.title.slice(0, TITLE_MOST),
          ...(missingMedia === undefined ? {} : { missingMedia }),
          passedOver: [],
        },
      };
    }

    const { share, versionId } = target;
    const canvasId = sharedCanvasIdOf(share);
    const kept = computer.share(share);
    if (kept === undefined || kept.isMet !== true || kept.end !== undefined) {
      return { canvasId, unavailable: "This shared artifact is no longer open." };
    }
    const person = computer.personIn(kept);
    const book = kept.book;
    const may = person === undefined ? "view" : (book.people[person]?.may ?? "view");
    const from = people.who(kept, SHARED_OWNER);
    const { head, trouble } = sync.there(share);
    const canFetch = kept.end === undefined && trouble === undefined && head?.stopped !== true;
    const standing = this.#standingFor(kept, person);
    const reportTo = sync.state?.reportTo;
    const { passedOver, standing: versionStanding } = computer.standing(kept);
    const passedOverList: ConnectSharedPagePassedOver[] = passedOver.map((at) => {
      const who = people.who(kept, at.person);
      return {
        place: at.place,
        person: at.person,
        ...(who.name === undefined ? {} : { name: who.name }),
        at: at.at as UtcTimestamp,
      };
    });
    const isNearlyFull = person !== undefined && sharedBookUse(book, person) >= NEARLY_FULL;
    const isCappedHistory =
      book.versions.length >= CONNECT_SHARED_MOST.versions || (book.versions[0]?.place ?? 1) > 2;
    const sendingProblem = this.#problems.get(share);
    const baseMeta = (extra: Partial<ConnectSharedPageMeta>): ConnectSharedPageMeta => ({
      share: share as ConnectSharedPageMeta["share"],
      may,
      standing,
      from: from as ConnectSharedPageMeta["from"],
      ...(kept.guest?.draft === undefined ? {} : { unsent: true as const }),
      ...(sendingProblem === undefined ? {} : { sendingProblem }),
      ...(kept.guest?.both === undefined ? {} : { both: kept.guest.both as ConnectSharedHostBoth }),
      ...(isNearlyFull ? { isNearlyFull: true as const } : {}),
      ...(isCappedHistory ? { isCappedHistory: true as const } : {}),
      ...(reportTo === undefined ? {} : { reportTo }),
      passedOver: passedOverList,
      ...extra,
    });

    // If asking for the live draft (or no specific versionId when a draft exists):
    const draft = kept.guest?.draft;
    if (
      draft !== undefined &&
      (versionId === undefined ||
        String(versionId) === String(sharedDraftVersionId(share, draft.revision)))
    ) {
      const definition = readConnectSharedArtifact(draft.artifact);
      if (definition !== undefined) {
        const ownWho = person === undefined ? {} : people.who(kept, person);
        const source: SharedAssetSource = {
          share,
          canFetch,
          shows: new Map(draft.shows.map((each) => [each.name, each])),
        };
        const uncachedMedia = await inspectUncachedMediaAsync(store, source);
        return {
          share,
          canvasId,
          versionId: sharedDraftVersionId(share, draft.revision),
          sequence: draft.sequence,
          createdAt: new Date(draft.last).toISOString() as UtcTimestamp,
          artifact: draft.artifact,
          definition,
          source,
          meta: baseMeta({
            title: draft.artifact.title.slice(0, TITLE_MOST),
            ...(uncachedMedia === undefined
              ? {}
              : {
                  uncachedMedia: uncachedMedia as NonNullable<
                    ConnectSharedPageMeta["uncachedMedia"]
                  >,
                }),
            versionAuthor: {
              person: person ?? 0,
              ...(ownWho.name === undefined ? {} : { name: ownWho.name }),
              at: new Date(draft.last).toISOString() as UtcTimestamp,
              isOwn: true,
            },
          }),
        };
      }
    }

    // Specific historical version requested:
    if (versionId !== undefined) {
      const entry = book.versions.find(
        (at) => String(sharedEntryVersionId(at.entry)) === String(versionId),
      );
      if (entry === undefined) {
        return {
          canvasId,
          unavailable: "That version is no longer kept.",
          meta: baseMeta({}),
        };
      }
      if (canFetch && !computer.hasText(share, entry) && computer.hasPresentKey(kept)) {
        await sync.fetch(share, entry);
      }
      const read = computer.version(kept, entry);
      if (read?.kind === "later") {
        return {
          canvasId,
          unavailable: "This version was made with a newer Octant. Update Octant to open it.",
          meta: baseMeta({ standing: { kind: "later" } }),
        };
      }
      if (read?.kind !== "good") {
        return {
          canvasId,
          unavailable: "That version could not be read.",
          meta: baseMeta({}),
        };
      }
      return await this.#resolvedVersion({
        share,
        canvasId,
        book,
        kept,
        person,
        text: read.text,
        canFetch,
        baseMeta,
      });
    }

    // Standing version:
    if (versionStanding.kind === "later") {
      return {
        canvasId,
        unavailable: "This artifact was saved with a newer Octant. Update Octant to open it.",
        meta: baseMeta({ standing: { kind: "later" } }),
      };
    }
    if (versionStanding.kind === "waits") {
      if (canFetch && computer.hasPresentKey(kept)) {
        await sync.fetch(share, versionStanding.at);
        const retry = computer.standing(kept).standing;
        if (retry.kind === "stands") {
          return await this.#resolvedVersion({
            share,
            canvasId,
            book,
            kept,
            person,
            text: retry.text,
            canFetch,
            baseMeta,
          });
        }
      }
      return {
        canvasId,
        unavailable: computer.hasPresentKey(kept)
          ? "Waiting for this artifact from the service."
          : "Waiting for another computer to share the key for this artifact.",
        meta: baseMeta({}),
      };
    }
    if (versionStanding.kind !== "stands") {
      return {
        canvasId,
        unavailable: "This shared artifact has no readable version yet.",
        meta: baseMeta({}),
      };
    }
    return await this.#resolvedVersion({
      share,
      canvasId,
      book,
      kept,
      person,
      text: versionStanding.text,
      canFetch,
      baseMeta,
    });
  }

  async #resolvedVersion(input: {
    readonly share: string;
    readonly canvasId: CanvasId;
    readonly book: SharedBook;
    readonly kept: KeptShare;
    readonly person: number | undefined;
    readonly text: SharedVersionText;
    readonly canFetch: boolean;
    readonly baseMeta: (extra: Partial<ConnectSharedPageMeta>) => ConnectSharedPageMeta;
  }): Promise<
    | ResolvedContent
    | {
        readonly canvasId: CanvasId;
        readonly unavailable: string;
        readonly meta: ConnectSharedPageMeta;
      }
  > {
    const { baseMeta, book, canFetch, canvasId, kept, person, share, text } = input;
    const definition = readConnectSharedArtifact(text.artifact);
    if (definition === undefined) {
      return {
        canvasId,
        unavailable: "This version did not pass Octant's safety check.",
        meta: baseMeta({}),
      };
    }
    const who = this.#options.people.who(kept, text.at.person);
    const shows = new Map(
      keptShowsFrom(book, text.shows.values()).map((each) => [each.name, each]),
    );
    const source: SharedAssetSource = { share, canFetch, shows };
    const uncachedMedia = await inspectUncachedMediaAsync(this.#options.store, source);
    return {
      share,
      canvasId,
      versionId: sharedEntryVersionId(text.at.entry),
      sequence: this.#sequenceOf(kept, text.at),
      createdAt: text.at.at as UtcTimestamp,
      artifact: text.artifact,
      definition,
      source,
      meta: baseMeta({
        title: text.artifact.title.slice(0, TITLE_MOST),
        ...(uncachedMedia === undefined
          ? {}
          : {
              uncachedMedia: uncachedMedia as NonNullable<ConnectSharedPageMeta["uncachedMedia"]>,
            }),
        versionAuthor: {
          person: text.at.person,
          ...(who.name === undefined ? {} : { name: who.name }),
          at: text.at.at as UtcTimestamp,
          ...(person !== undefined && text.at.person === person ? { isOwn: true } : {}),
        },
      }),
    };
  }

  #sequenceOf(kept: KeptShare, at: SharedVersion): number {
    const floor = kept.guest?.floor;
    if (floor === undefined || at.place < floor.place) return at.place;
    const shift = Math.max(0, floor.sequence - floor.place);
    if (at.place === floor.place && at.entry !== floor.entry) {
      return Math.max(at.place, floor.sequence) + 1;
    }
    return at.place + shift;
  }

  #standingFor(kept: KeptShare, person: number | undefined): ConnectSharedHostStanding {
    const { computer, sync } = this.#options;
    const { share } = kept.book;
    const { head, trouble } = sync.there(share);
    if (trouble === "later") return { kind: "later" };
    if (trouble === "wrong") return { kind: "wrong" };
    if (kept.end !== undefined) return { kind: "gone" };
    if (head?.held === true) return { kind: "held" };
    if (trouble === "other") return { kind: "wrong" };
    if (trouble !== undefined || head?.stopped === true || head?.leaving === true) {
      return { kind: "gone" };
    }
    if (!computer.hasPresentKey(kept)) return { kind: "no-key" };
    if (computer.standing(kept).standing.kind === "later") return { kind: "later" };
    const problem = this.#problems.get(share);
    if (problem !== undefined) return { kind: "refused", why: problem };
    const stop = sync.waits(share);
    if (stop !== undefined) return { kind: "refused", why: sharedRefusalOf(stop) };
    if (person === undefined) return { kind: "gone" };
    return { kind: "in-step" };
  }

  #remapCarriedToNext(
    nextKept: KeptShare,
    oldShows: ReadonlyArray<SharedKeptShown>,
    baseArtifact: ConnectSharedArtifact,
    carriedArtifact: ConnectSharedArtifact,
  ): {
    readonly shows: ReadonlyArray<SharedKeptShown>;
    readonly base: ConnectSharedArtifact;
    readonly artifact: ConnectSharedArtifact;
  } {
    const nextStanding = this.#options.computer.standing(nextKept).standing;
    const nextBase = nextStanding.kind === "stands" ? nextStanding.text : undefined;
    if (nextBase === undefined) {
      return { shows: [], base: baseArtifact, artifact: carriedArtifact };
    }
    const byContent = new Map<string, SharedKeptShown>();
    for (const each of keptShowsFrom(nextKept.book, nextBase.shows.values())) {
      byContent.set(`${each.sha256}/${String(each.bytes)}`, each);
    }
    const shows: SharedKeptShown[] = [];
    const renames = new Map<string, string>();
    for (const each of oldShows) {
      const matched = byContent.get(`${each.sha256}/${String(each.bytes)}`);
      if (matched === undefined) continue;
      shows.push(matched);
      const oldColon = each.name.indexOf(":");
      const nextColon = matched.name.indexOf(":");
      if (
        oldColon > 0 &&
        nextColon === oldColon &&
        each.name.slice(0, oldColon) === matched.name.slice(0, nextColon)
      ) {
        const oldPlace = each.name.slice(oldColon + 1);
        const nextPlace = matched.name.slice(nextColon + 1);
        if (oldPlace !== "" && oldPlace !== nextPlace) renames.set(oldPlace, nextPlace);
      }
    }
    if (renames.size === 0) {
      return { shows, base: baseArtifact, artifact: carriedArtifact };
    }
    return {
      shows,
      base: remapArtifactPlaces(baseArtifact, renames),
      artifact: remapArtifactPlaces(carriedArtifact, renames),
    };
  }

  #supersedeWorks(share: string): void {
    const { store } = this.#options;
    for (const work of store.works.values()) {
      if (
        work.share === share &&
        work.superseded !== true &&
        (work.kind === "unsent" || work.kind === "sent")
      ) {
        store.putWork({ ...work, superseded: true });
      }
    }
  }

  #bestCarryWork(
    predecessorShare: string,
    afterPlace: number,
    at: number,
  ): SharedKeptWork | undefined {
    const candidates = [...this.#options.store.works.values()]
      .filter(
        (work) =>
          work.share === predecessorShare &&
          work.superseded !== true &&
          at - Date.parse(work.keptAt) < SHARED_END_COUNTS_MS,
      )
      .reverse()
      .toSorted((a, b) => {
        const byWritten = Date.parse(b.writtenAt) - Date.parse(a.writtenAt);
        if (byWritten !== 0) return byWritten;
        return Date.parse(b.keptAt) - Date.parse(a.keptAt);
      });
    const newestUnsent = candidates.find((each) => each.kind === "unsent");
    return (
      newestUnsent ??
      candidates.find((each) => each.kind === "sent" && (each.sentPlace ?? 0) > afterPlace)
    );
  }

  #carryOverToNext(
    oldKept: KeptShare,
    nextKept: KeptShare,
    afterPlace: number,
  ): "carried" | "waits" | "manual-only" | "none" {
    const { computer, goesAt, now } = this.#options;
    const oldGuest = oldKept.guest;
    if (oldGuest === undefined || nextKept.guest?.draft !== undefined) return "none";
    const nextShare = nextKept.book.share;
    const nowMs = goesAt();
    const wallMs = now();
    const carriedSequence =
      Math.max(nextKept.book.versions.at(-1)?.place ?? 0, nextKept.guest?.floor?.sequence ?? 0) + 1;

    if (oldGuest.draft !== undefined) {
      const { draft } = oldGuest;
      const carried = this.#remapCarriedToNext(nextKept, draft.shows, draft.base, draft.artifact);
      computer.setGuest(nextShare, {
        ...nextKept.guest,
        carriedFrom: oldKept.book.share,
        draft: {
          snapshotId: randomUUID(),
          revision: 1,
          sequence: carriedSequence,
          // Empty baseEntry forces tend() to 3-way merge carried changes onto nextBase.
          baseEntry: "",
          base: carried.base,
          artifact: carried.artifact,
          shows: carried.shows,
          since: nowMs,
          last: nowMs,
          writtenAt: draft.writtenAt ?? wallMs,
          autoPinnedBytes: 0,
        },
      });
      const { draft: _moved, ...rest } = oldGuest;
      computer.setGuest(oldKept.book.share, compactGuestKept(rest));
      return "carried";
    }

    if (
      oldGuest.lastSent !== undefined &&
      oldGuest.lastSent.superseded !== true &&
      oldGuest.lastSent.place > afterPlace
    ) {
      const { lastSent } = oldGuest;
      const forkVersion = (oldKept.end?.before ?? oldKept.book).versions.findLast(
        (v) => v.place <= afterPlace,
      );
      const forkRead =
        forkVersion === undefined ? undefined : computer.version(oldKept, forkVersion);
      if (forkRead?.kind !== "good") {
        if (
          oldKept.end === undefined &&
          forkVersion !== undefined &&
          !computer.hasText(oldKept.book.share, forkVersion)
        ) {
          return "waits";
        }
        return "manual-only";
      }
      const baseArtifact = forkRead.text.artifact;
      const carried = this.#remapCarriedToNext(
        nextKept,
        lastSent.shows,
        baseArtifact,
        lastSent.artifact,
      );
      computer.setGuest(nextShare, {
        ...nextKept.guest,
        carriedFrom: oldKept.book.share,
        draft: {
          snapshotId: randomUUID(),
          revision: 1,
          sequence: carriedSequence,
          // Empty baseEntry forces tend() to 3-way merge carried changes onto nextBase.
          baseEntry: "",
          base: carried.base,
          artifact: carried.artifact,
          shows: carried.shows,
          since: nowMs,
          last: nowMs,
          writtenAt: wallMs,
          autoPinnedBytes: 0,
        },
      });
      const { lastSent: _moved, ...rest } = oldGuest;
      computer.setGuest(oldKept.book.share, compactGuestKept(rest));
      return "carried";
    }
    return "none";
  }

  #carryWorkToNext(
    work: SharedKeptWork,
    nextKept: KeptShare,
    afterPlace: number,
  ): "carried" | "waits" | "manual-only" {
    const { computer, goesAt, now, store } = this.#options;
    if (nextKept.guest?.draft !== undefined) return "waits";
    const nextShare = nextKept.book.share;
    let baseArtifact: ConnectSharedArtifact | undefined;
    if (work.kind === "unsent") {
      baseArtifact = work.base;
      if (baseArtifact === undefined) return "manual-only";
    } else {
      const oldKept = computer.share(work.share);
      const forkVersion =
        oldKept === undefined
          ? undefined
          : (oldKept.end?.before ?? oldKept.book).versions.findLast((v) => v.place <= afterPlace);
      const forkRead =
        oldKept === undefined || forkVersion === undefined
          ? undefined
          : computer.version(oldKept, forkVersion);
      if (forkRead?.kind === "good") {
        baseArtifact = forkRead.text.artifact;
      } else if (
        oldKept !== undefined &&
        oldKept.end === undefined &&
        forkVersion !== undefined &&
        !computer.hasText(work.share, forkVersion)
      ) {
        return "waits";
      } else {
        return "manual-only";
      }
    }
    const carried = this.#remapCarriedToNext(nextKept, work.shows, baseArtifact, work.artifact);
    const nowMs = goesAt();
    const parsedWrittenAt = Date.parse(work.writtenAt);
    const carriedSequence =
      Math.max(nextKept.book.versions.at(-1)?.place ?? 0, nextKept.guest?.floor?.sequence ?? 0) + 1;
    computer.setGuest(nextShare, {
      ...nextKept.guest,
      carriedFrom: work.share,
      draft: {
        snapshotId: randomUUID(),
        revision: 1,
        sequence: carriedSequence,
        // Empty baseEntry forces tend() to 3-way merge carried changes onto nextBase.
        baseEntry: "",
        base: carried.base,
        artifact: carried.artifact,
        shows: carried.shows,
        since: nowMs,
        last: nowMs,
        writtenAt: Number.isFinite(parsedWrittenAt) ? parsedWrittenAt : now(),
        autoPinnedBytes: 0,
      },
    });
    store.deleteWork(work.workId);
    return "carried";
  }

  #saveWork(input: {
    readonly share: string;
    readonly kind: SharedKeptWork["kind"];
    readonly from?: { readonly name?: string | undefined; readonly address?: string | undefined };
    readonly writtenAt: string;
    readonly keptAt: string;
    readonly artifact: ConnectSharedArtifact;
    readonly shows: ReadonlyArray<SharedKeptShown>;
    readonly base?: ConnectSharedArtifact;
    readonly draftSequence?: number;
    readonly sentPlace?: number;
    readonly superseded?: true;
  }): string {
    const { store } = this.#options;
    // Deduplicate if the exact same share/kind/writtenAt/content/supersession was already saved.
    for (const existing of store.works.values()) {
      if (
        existing.share === input.share &&
        existing.kind === input.kind &&
        existing.writtenAt === input.writtenAt &&
        (existing.superseded === true) === (input.superseded === true) &&
        sameConnectShared(existing.artifact, input.artifact)
      ) {
        return existing.workId;
      }
    }
    const workId = randomUUID();
    const digests = input.shows.flatMap((each) => each.files.map((file) => file.digest));
    store.copyShownToWork(input.share, workId, digests);
    store.putWork({
      workId,
      share: input.share,
      kind: input.kind,
      title: input.artifact.title.slice(0, TITLE_MOST),
      ...(input.from === undefined ? {} : { from: input.from }),
      writtenAt: input.writtenAt,
      keptAt: input.keptAt,
      artifact: input.artifact,
      shows: input.shows,
      ...(input.base === undefined ? {} : { base: input.base }),
      ...(input.draftSequence === undefined ? {} : { draftSequence: input.draftSequence }),
      ...(input.sentPlace === undefined ? {} : { sentPlace: input.sentPlace }),
      ...(input.superseded === undefined ? {} : { superseded: input.superseded }),
    });
    return workId;
  }

  #pacedAt({ book }: KeptShare): number {
    const own = this.#options.computer.own?.name;
    const last = book.versions.findLast(({ card }) => card === own);
    return last === undefined ? 0 : Date.parse(last.at) + PACE_MS;
  }

  #stopped(share: string, stop: SharedStop): SharedGuestTendOutcome {
    const why = sharedRefusalOf(stop);
    this.#problems.set(share, why);
    if (stop.status === "refused" && stop.kind !== "not-allowed") {
      return { state: "stopped", stop };
    }
    const until = this.#options.now() + RESTS_MS;
    this.#rests.set(share, { until, why });
    return { state: "stopped", stop, next: until };
  }

  /** Resolves which already-brought things in the book an outgoing guest version shows. */
  #guestShowsFor(
    kept: KeptShare,
    outgoing: ConnectSharedArtifact,
    stands: SharedVersionText | undefined,
    draftShows: ReadonlyArray<SharedKeptShown>,
  ): ReadonlyArray<SharedShowing> {
    const def = readConnectSharedArtifact(outgoing);
    if (def === undefined) return [];
    const byName = new Map<string, ConnectSharedShown>();
    for (const at of kept.book.versions) {
      const read = this.#options.computer.version(kept, at);
      if (read?.kind !== "good") continue;
      for (const shown of read.text.shows.values()) {
        if (kept.book.things[shown.thing] !== undefined) byName.set(shown.name, shown);
      }
    }
    if (stands !== undefined) {
      for (const shown of stands.shows.values()) {
        if (kept.book.things[shown.thing] !== undefined) byName.set(shown.name, shown);
      }
    }
    for (const shown of draftShows) {
      if (shown.secret !== undefined && kept.book.things[shown.thing] !== undefined) {
        byName.set(shown.name, {
          name: shown.name,
          thing: shown.thing,
          sha256: shown.sha256,
          bytes: shown.bytes,
          secret: shown.secret,
        });
      }
    }
    const names = [...byName.keys()];
    const result: SharedShowing[] = [];
    const seen = new Set<string>();
    for (const enclosure of canvasEnclosures(def)) {
      for (const name of namesFor(enclosure, names)) {
        if (seen.has(name)) continue;
        const shown = byName.get(name);
        if (shown === undefined) continue;
        seen.add(name);
        result.push({
          name: shown.name,
          sha256: shown.sha256,
          bytes: shown.bytes,
          secret: shown.secret,
        });
      }
    }
    return result;
  }
}

/** Validates a guest's edit against every sharing invariant before storing it locally. */
function validateGuestEdit(input: {
  readonly share: string;
  readonly before: ConnectSharedArtifact;
  readonly beforeDef: CanvasDefinition;
  readonly candidateDef: CanvasDefinition;
  readonly availableShows: ReadonlyMap<string, SharedKeptShown>;
  readonly allowUnmatchedExistingMedia?: boolean;
}):
  | {
      readonly artifact: ConnectSharedArtifact;
      readonly definition: CanvasDefinition;
      readonly shows: ReadonlyArray<SharedKeptShown>;
    }
  | { readonly refused: string } {
  const { allowUnmatchedExistingMedia, availableShows, before, beforeDef, candidateDef, share } =
    input;
  if (candidateDef.blocks.some((block) => block.kind === "action")) {
    return { refused: "Shared artifacts cannot contain action blocks." };
  }
  const { blocks, designSystem, directions, document, schemaVersion, title } = candidateDef;
  const cleanLook =
    designSystem === undefined ? undefined : (({ source: _source, ...rest }) => rest)(designSystem);
  let raw: ConnectSharedArtifact;
  try {
    raw = decodeConnectSharedArtifact(
      JSON.parse(
        JSON.stringify({
          schemaVersion,
          title,
          ...(cleanLook === undefined ? {} : { designSystem: cleanLook }),
          ...(document === undefined ? {} : { document }),
          ...(directions === undefined ? {} : { directions }),
          blocks,
        }),
      ),
    );
  } catch {
    return { refused: "That edit could not be saved in a shared artifact." };
  }
  const replied = connectSharedReply(raw, before, { share, digestOf: sharedDigestOf });
  if (replied === undefined) {
    return { refused: "That edit could not be saved in a shared artifact." };
  }
  if (hasPrivateText(replied)) {
    return {
      refused:
        "This edit contains text that looks like a private path or secret and cannot be shared.",
    };
  }
  const definition = readConnectSharedArtifact(replied);
  if (definition === undefined) {
    return { refused: "That edit did not pass Octant's safety check." };
  }

  // Only the owner's computers bring new pictures, videos, or project-file fonts.
  const beforeNames = new Set(
    canvasEnclosures(beforeDef).flatMap((enclosure) =>
      enclosure.kind === "google-font" ? [] : [enclosure.name],
    ),
  );
  const allAvailableNames = [...availableShows.keys()];
  const keptShows: SharedKeptShown[] = [];
  const seen = new Set<string>();
  for (const enclosure of canvasEnclosures(definition)) {
    if (enclosure.kind === "google-font") {
      for (const name of namesFor(enclosure, allAvailableNames)) {
        if (seen.has(name)) continue;
        const found = availableShows.get(name);
        if (found !== undefined) {
          seen.add(name);
          keptShows.push(found);
        }
      }
      continue;
    }
    const found = availableShows.get(enclosure.name);
    if (found !== undefined) {
      if (!seen.has(found.name)) {
        seen.add(found.name);
        keptShows.push(found);
      }
      continue;
    }
    if (!beforeNames.has(enclosure.name) && allowUnmatchedExistingMedia !== true) {
      return { refused: "Only the artifact's owner can add new images, videos, or files." };
    }
  }
  return { artifact: replied, definition, shows: keptShows };
}

function hasPrivateText(value: unknown): boolean {
  if (typeof value === "string") return !isCanvasShareSafeText(value);
  if (typeof value !== "object" || value === null) return false;
  return Object.values(value).some(hasPrivateText);
}

function keptShowsFrom(
  book: SharedBook,
  shows: Iterable<ConnectSharedShown>,
): ReadonlyArray<SharedKeptShown> {
  const result: SharedKeptShown[] = [];
  for (const shown of shows) {
    const thing = book.things[shown.thing];
    if (thing === undefined) continue;
    result.push({ ...shown, files: thing.files as ReadonlyArray<ConnectSharedFile> });
  }
  return result;
}

const namesFor = (
  enclosure: CanvasEnclosure,
  names: ReadonlyArray<string>,
): ReadonlyArray<string> =>
  enclosure.kind === "google-font"
    ? [...new Set(names)].filter((name) => isCanvasFontNameOf(enclosure, name))
    : [enclosure.name];

/** Rewrites old-share enclosure place identifiers to their new-share equivalents on carry-over. */
function remapArtifactPlaces(
  artifact: ConnectSharedArtifact,
  renames: ReadonlyMap<string, string>,
): ConnectSharedArtifact {
  const visit = (value: unknown): unknown => {
    if (typeof value === "string") return renames.get(value) ?? value;
    if (Array.isArray(value)) return value.map(visit);
    if (typeof value === "object" && value !== null) {
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value)) {
        out[key] = visit(item);
      }
      return out;
    }
    return value;
  };
  try {
    return decodeConnectSharedArtifact(visit(artifact));
  } catch {
    return artifact;
  }
}
