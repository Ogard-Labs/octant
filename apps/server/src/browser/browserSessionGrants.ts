import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createHash } from "node:crypto";
import {
  BROWSER_ROUTINE_SESSION_DEFAULT_MINUTES,
  BROWSER_ROUTINE_SESSION_MAX_MINUTES,
  BROWSER_SESSION_PERMISSION_LIMIT,
} from "@octant/contracts/browser-session-grants";
import {
  decodeUtcTimestamp,
  sameToolActionAuthority,
  type EventActor,
  type StoredBrowserProfile,
  type WindowId,
} from "@octant/contracts";
import type {
  BrowserSessionGrant,
  BrowserSessionGrantee,
  BrowserSessionGrantsCommand,
  BrowserSessionGrantsResult,
  BrowserSessionTarget,
} from "@octant/contracts/browser-session-grants";
import { browserProfileKey } from "@octant/domain";
import type {
  PersistentBrowserOwnerId,
  PersistentBrowserOwnerStatus,
} from "@octant/contracts/persistent-browser-owner";
import {
  decodeBrowserSessionGrantId,
  decodeBrowserSessionReviewId,
} from "@octant/contracts/browser-session-grants";

export interface CurrentBrowserSessionTarget {
  readonly target: BrowserSessionTarget;
  /** A changed routine/workspace/session must receive another explicit review. */
  readonly revision: string;
  readonly notAfter?: number;
}

interface SavedPermission {
  readonly grant: BrowserSessionGrant;
  readonly revision: string;
  readonly windowId: WindowId;
  readonly executionOwnerId?: PersistentBrowserOwnerId;
}

interface BrowserSessionGrantsOptions {
  /** Reads a native generation only during local review; never supplied by a client. */
  readonly persistentOwnerStatus?: () => Promise<PersistentBrowserOwnerStatus>;
  readonly now: () => number;
  readonly uuid: () => string;
  readonly isLocalWindow: (windowId: WindowId) => boolean;
  readonly localWindows?: () => ReadonlyArray<WindowId>;
  readonly canReview: (windowId: WindowId, target: BrowserSessionTarget) => boolean;
  readonly targets: () => ReadonlyArray<CurrentBrowserSessionTarget>;
  readonly current: (grantee: BrowserSessionGrantee) => CurrentBrowserSessionTarget | undefined;
  readonly profileLabel: (profile: StoredBrowserProfile) => Promise<string | undefined>;
  readonly record: (
    event: {
      readonly kind: "granted" | "revoked" | "expired" | "changed" | "held" | "resumed";
      readonly grant: BrowserSessionGrant;
      readonly windowId?: WindowId;
    },
    actor?: EventActor,
  ) => void;
  /**
   * Grants the journal proves were live at the last clean close. Absent, or
   * throwing, restores nothing.
   */
  readonly held?: () => ReadonlyArray<{
    readonly grant: BrowserSessionGrant;
    readonly windowId: WindowId;
  }>;
  readonly onRevoked: (grantId: string) => void;
}

const MAX_PERMISSIONS = BROWSER_SESSION_PERMISSION_LIMIT;
const MAX_TIMER_MS = 2_147_483_647;
const recipientDigest = (revision: string) =>
  `sha256:${createHash("sha256").update(revision).digest("hex")}`;
const REVIEW_MS = 2 * 60_000;

function refused(
  reason: Extract<
    BrowserSessionGrantsResult,
    { readonly kind: "browser-session-refused" }
  >["reason"],
  message: string,
): BrowserSessionGrantsResult {
  return { kind: "browser-session-refused", reason, message };
}

function sameTarget(a: BrowserSessionTarget, b: BrowserSessionTarget): boolean {
  return (
    JSON.stringify(a.grantee) === JSON.stringify(b.grantee) &&
    a.modelId === b.modelId &&
    sameToolActionAuthority(a.authority, b.authority)
  );
}

function httpsOrigins(values: ReadonlyArray<string>): ReadonlyArray<string> | undefined {
  const origins = new Set<string>();
  for (const value of values) {
    try {
      const url = new URL(value);
      if (
        url.protocol !== "https:" ||
        url.username !== "" ||
        url.password !== "" ||
        url.origin !== value
      )
        return undefined;
      origins.add(url.origin);
    } catch {
      return undefined;
    }
  }
  return origins.size > 0 && origins.size <= 16 ? [...origins].sort() : undefined;
}

/**
 * A routine's or managed child's grant survives a clean host restart; a
 * terminal's ends with the host. Nothing is restored that the journal cannot
 * prove was still live when the earlier host closed.
 */
export class BrowserSessionGrants {
  readonly #options: BrowserSessionGrantsOptions;
  readonly #grants = new Map<string, SavedPermission>();
  readonly #timers = new Map<string, ReturnType<typeof setTimeout>>();
  readonly #reviews = new Map<
    string,
    SavedPermission & { readonly windowId: WindowId; readonly expires: number }
  >();
  #restoreStarted = false;
  #closed = false;

  constructor(options: BrowserSessionGrantsOptions) {
    this.#options = options;
  }

  async execute(
    windowId: WindowId,
    command: BrowserSessionGrantsCommand,
    actor?: EventActor,
  ): Promise<BrowserSessionGrantsResult> {
    if (!this.#options.isLocalWindow(windowId))
      return refused("not-local", "Session permissions are reviewed only on the execution host.");
    this.#prune();
    if (command.kind === "targets")
      return {
        kind: "browser-session-targets",
        targets: this.#options
          .targets()
          .filter((row) => this.#options.canReview(windowId, row.target))
          .slice(0, MAX_PERMISSIONS)
          .map((row) => row.target),
      };
    if (command.kind === "list")
      return {
        kind: "browser-session-grants",
        grants: [...this.#grants.values()]
          .filter((row) => this.#options.canReview(windowId, row.grant.target))
          .map((row) => row.grant),
      };
    if (command.kind === "revoke") {
      const row = this.#grants.get(command.grantId);
      if (row === undefined || !this.#options.canReview(windowId, row.grant.target))
        return refused("stale", "That session permission is no longer available.");
      const recorded = this.#remove(row, "revoked", windowId, actor);
      return recorded
        ? { kind: "browser-session-revoked", grantId: command.grantId }
        : refused(
            "record-failed",
            "Permission was revoked, but its audit record could not be saved.",
          );
    }
    if (command.kind === "review") {
      const current = this.#options.current(command.grantee);
      const origins = httpsOrigins(command.origins);
      if (origins === undefined)
        return refused(
          "invalid",
          "Choose exact HTTPS origins without paths, credentials or query values.",
        );
      if (current === undefined || !this.#options.canReview(windowId, current.target))
        return refused("unavailable", "That caller no longer has eligible live task authority.");
      if (
        command.profile.kind === "project" &&
        String(command.profile.projectId) !== String(current.target.authority.projectId)
      )
        return refused("invalid", "Choose this task's own Project profile.");
      if (current.target.authority.mode === THREAD_ROUTE.text)
        return refused("invalid", "This thread cannot access Browser sessions.");
      const label = await this.#options.profileLabel(command.profile);
      if (label === undefined)
        return refused("unavailable", "That profile is unavailable on this host.");
      const nativeOwner = await this.#options.persistentOwnerStatus?.();
      const refreshed = this.#options.current(command.grantee);
      if (
        !this.#options.isLocalWindow(windowId) ||
        refreshed === undefined ||
        refreshed.revision !== current.revision ||
        !sameTarget(refreshed.target, current.target) ||
        !this.#options.canReview(windowId, refreshed.target)
      )
        return refused("stale", "The caller or local window changed. Review the session again.");
      const now = this.#options.now();
      const duration =
        command.durationMinutes ??
        (command.grantee.kind === "routine" ? BROWSER_ROUTINE_SESSION_DEFAULT_MINUTES : undefined);
      if (
        duration === undefined ||
        !Number.isSafeInteger(duration) ||
        duration < 1 ||
        (command.grantee.kind === "routine"
          ? duration > BROWSER_ROUTINE_SESSION_MAX_MINUTES
          : ![15, 60, 480].includes(duration))
      )
        return refused("invalid", "Choose a duration within this caller's session limit.");
      const expires = Math.min(now + duration * 60_000, current.notAfter ?? Infinity);
      if (expires <= now) return refused("expired", "That caller's session has ended.");
      // A terminal's own grant ends with its window, and this permission with
      // it, so its review never promises to go on without one.
      const executionOwnerId =
        nativeOwner?.status === "ready" && command.grantee.kind !== "terminal"
          ? nativeOwner.ownerId
          : undefined;
      const grant: BrowserSessionGrant = {
        grantId: decodeBrowserSessionGrantId(this.#options.uuid()),
        target: current.target,
        profile: command.profile,
        profileLabel: label,
        origins,
        recipientRevisionDigest: recipientDigest(current.revision),
        grantedAt: decodeUtcTimestamp(new Date(now).toISOString()),
        expiresAt: decodeUtcTimestamp(new Date(expires).toISOString()),
        ...(executionOwnerId === undefined ? {} : { continuesWithoutWindow: true }),
        ...(command.grantee.kind === "terminal" ? {} : { survivesRestart: true }),
      };
      if (this.#reviews.size >= MAX_PERMISSIONS)
        return refused("limit", "Finish or wait for an existing review before opening another.");
      const reviewId = decodeBrowserSessionReviewId(this.#options.uuid());
      this.#reviews.set(reviewId, {
        grant,
        revision: current.revision,
        windowId,
        ...(executionOwnerId === undefined ? {} : { executionOwnerId }),
        expires: now + REVIEW_MS,
      });
      return { kind: "browser-session-review", reviewId, grant };
    }
    const review = this.#reviews.get(command.reviewId);
    if (review === undefined || String(review.windowId) !== String(windowId))
      return refused("stale", "This review belongs to its original window or has ended.");
    if (!this.#current(review) || !this.#options.canReview(windowId, review.grant.target)) {
      this.#reviews.delete(command.reviewId);
      return refused(
        "stale",
        "This review expired or the caller changed. Review its permission again.",
      );
    }
    const label = await this.#options.profileLabel(review.grant.profile);
    const nativeOwner = await this.#options.persistentOwnerStatus?.();
    // Keep the review cancellable across native reads, then consume it once.
    const retained = this.#reviews.get(command.reviewId) === review;
    if (retained) this.#reviews.delete(command.reviewId);
    if (
      !retained ||
      review.expires <= this.#options.now() ||
      label !== review.grant.profileLabel ||
      (review.executionOwnerId !== undefined &&
        (nativeOwner?.status !== "ready" || nativeOwner.ownerId !== review.executionOwnerId)) ||
      !this.#current(review) ||
      !this.#options.isLocalWindow(windowId) ||
      !this.#options.canReview(windowId, review.grant.target)
    )
      return refused(
        "stale",
        "The review expired or its profile, caller or window changed. Review it again.",
      );
    if (this.#grants.size >= MAX_PERMISSIONS)
      return refused("limit", "Revoke an existing session permission first.");
    try {
      const event = { kind: "granted" as const, grant: review.grant, windowId };
      if (actor === undefined) this.#options.record(event);
      else this.#options.record(event, actor);
    } catch {
      return refused("record-failed", "The permission could not be recorded. Nothing was granted.");
    }
    this.#grants.set(review.grant.grantId, review);
    this.#scheduleExpiry(review);
    return { kind: "browser-session-granted", grant: review.grant };
  }

  find(
    grantee: BrowserSessionGrantee,
    profile: StoredBrowserProfile,
    origins: ReadonlyArray<string>,
  ): string | undefined {
    this.#prune();
    return [...this.#grants.values()].find(
      (row) =>
        JSON.stringify(row.grant.target.grantee) === JSON.stringify(grantee) &&
        browserProfileKey(row.grant.profile) === browserProfileKey(profile) &&
        origins.length > 0 &&
        origins.every((origin) => row.grant.origins.includes(origin)),
    )?.grant.grantId;
  }

  isCurrent(
    grantId: string,
    target: BrowserSessionTarget,
    profile: StoredBrowserProfile,
    origins: ReadonlyArray<string>,
  ): boolean {
    this.#prune();
    const row = this.#grants.get(grantId);
    return (
      row !== undefined &&
      sameTarget(row.grant.target, target) &&
      browserProfileKey(row.grant.profile) === browserProfileKey(profile) &&
      origins.length > 0 &&
      origins.every((origin) => row.grant.origins.includes(origin))
    );
  }

  ownerWindowFor(grantId: string): WindowId | undefined {
    this.#prune();
    const row = this.#grants.get(grantId);
    if (row === undefined) return undefined;
    return [row.windowId, ...(this.#options.localWindows?.() ?? [])].find(
      (windowId) =>
        this.#options.isLocalWindow(windowId) &&
        this.#options.canReview(windowId, row.grant.target),
    );
  }

  /** Private host receipt; a new owner never upgrades an earlier permission. */
  executionFor(grantId: string):
    | {
        readonly grant: BrowserSessionGrant;
        readonly ownerId: PersistentBrowserOwnerId;
        readonly reviewerWindowId: WindowId;
      }
    | undefined {
    this.#prune();
    const row = this.#grants.get(grantId);
    return row?.executionOwnerId === undefined
      ? undefined
      : {
          grant: row.grant,
          ownerId: row.executionOwnerId,
          reviewerWindowId: row.windowId,
        };
  }

  invalidateExecutionOwners(current: PersistentBrowserOwnerId | undefined): void {
    for (const row of this.#grants.values())
      if (row.executionOwnerId !== undefined && row.executionOwnerId !== current)
        this.#remove(row, "changed");
    for (const [id, row] of this.#reviews)
      if (row.executionOwnerId !== undefined && row.executionOwnerId !== current)
        this.#reviews.delete(id);
  }

  forTarget(target: BrowserSessionTarget): ReadonlyArray<BrowserSessionGrant> {
    this.#prune();
    return [...this.#grants.values()]
      .filter((row) => sameTarget(row.grant.target, target))
      .map((row) => row.grant);
  }

  revalidate(): void {
    this.#prune();
  }

  invalidateProfile(profile: StoredBrowserProfile): void {
    for (const row of this.#grants.values())
      if (browserProfileKey(row.grant.profile) === browserProfileKey(profile))
        this.#remove(row, "changed");
    for (const [id, row] of this.#reviews)
      if (browserProfileKey(row.grant.profile) === browserProfileKey(profile))
        this.#reviews.delete(id);
  }

  revokeWindow(windowId: WindowId): void {
    for (const [id, row] of this.#reviews)
      if (String(row.windowId) === String(windowId)) this.#reviews.delete(id);
  }

  /**
   * Restores the grants the earlier host attested at its clean close, once per
   * host lifetime. Each is checked against the caller, model, authority,
   * definition revision, profile and expiry as they are now, and consuming the
   * attestation must reach the journal before the grant authorizes anything:
   * otherwise a later unclean end would restore it again unproved.
   */
  async restore(): Promise<void> {
    if (this.#restoreStarted) return;
    this.#restoreStarted = true;
    let held: ReturnType<NonNullable<BrowserSessionGrantsOptions["held"]>>;
    try {
      held = this.#options.held?.() ?? [];
    } catch {
      return;
    }
    for (const { grant, windowId } of held) {
      if (grant.survivesRestart !== true || grant.target.grantee.kind === "terminal") continue;
      let label: string | undefined;
      try {
        label = await this.#options.profileLabel(grant.profile);
      } catch {
        label = undefined;
      }
      let nativeOwner: PersistentBrowserOwnerStatus | undefined;
      if (grant.continuesWithoutWindow === true) {
        try {
          nativeOwner = await this.#options.persistentOwnerStatus?.();
        } catch {
          nativeOwner = undefined;
        }
      }
      if (this.#closed || this.#grants.size >= MAX_PERMISSIONS) return;
      if (this.#grants.has(grant.grantId)) continue;
      const now = this.#options.now();
      const current = this.#options.current(grant.target.grantee);
      const lapse =
        Date.parse(grant.expiresAt) <= now
          ? "expired"
          : label === undefined ||
              current === undefined ||
              !sameTarget(current.target, grant.target) ||
              recipientDigest(current.revision) !== grant.recipientRevisionDigest ||
              (current.notAfter !== undefined && current.notAfter <= now)
            ? "changed"
            : undefined;
      // Only a grant the person already reviewed for background ownership can
      // bind the restarted host's ready native owner; a window-only grant is
      // never upgraded, and if the background owner is off or unavailable now
      // the restored grant stays window-owned.
      const executionOwnerId =
        grant.continuesWithoutWindow === true && nativeOwner?.status === "ready"
          ? nativeOwner.ownerId
          : undefined;
      const { continuesWithoutWindow: _reviewedOwner, ...windowOwned } = grant;
      const restoredGrant: BrowserSessionGrant =
        executionOwnerId === undefined
          ? windowOwned
          : { ...windowOwned, continuesWithoutWindow: true };
      try {
        this.#options.record({
          kind: lapse ?? "resumed",
          grant: lapse === undefined ? restoredGrant : grant,
        });
      } catch {
        continue;
      }
      if (lapse !== undefined || current === undefined) continue;
      const row: SavedPermission = {
        grant: restoredGrant,
        revision: current.revision,
        windowId,
        ...(executionOwnerId === undefined ? {} : { executionOwnerId }),
      };
      this.#grants.set(grant.grantId, row);
      this.#scheduleExpiry(row);
    }
  }

  /**
   * A clean close attests each surviving grant instead of ending it. A grant
   * whose attestation cannot be written is simply not restored.
   */
  close(): void {
    this.#closed = true;
    this.#reviews.clear();
    this.#prune();
    for (const row of this.#grants.values()) {
      if (row.grant.survivesRestart !== true) {
        this.#remove(row, "revoked");
        continue;
      }
      this.#grants.delete(row.grant.grantId);
      clearTimeout(this.#timers.get(row.grant.grantId));
      this.#timers.delete(row.grant.grantId);
      this.#options.onRevoked(row.grant.grantId);
      try {
        this.#options.record({ kind: "held", grant: row.grant });
      } catch {
        // Unattested, so the next host restores nothing for it.
      }
    }
  }

  #scheduleExpiry(row: SavedPermission): void {
    const remaining = Date.parse(row.grant.expiresAt) - this.#options.now();
    if (remaining <= 0) {
      this.#remove(row, "expired");
      return;
    }
    // Native timers clamp a delay over 2^31-1 milliseconds to one millisecond.
    // Long routine grants keep their absolute deadline across bounded chunks.
    const timer = setTimeout(
      () => {
        this.#timers.delete(row.grant.grantId);
        if (!this.#grants.has(row.grant.grantId)) return;
        if (!this.#current(row))
          this.#remove(
            row,
            Date.parse(row.grant.expiresAt) <= this.#options.now() ? "expired" : "changed",
          );
        else this.#scheduleExpiry(row);
      },
      Math.min(remaining, MAX_TIMER_MS),
    );
    timer.unref?.();
    this.#timers.set(row.grant.grantId, timer);
  }

  #current(row: SavedPermission): boolean {
    if (Date.parse(row.grant.expiresAt) <= this.#options.now()) return false;
    const current = this.#options.current(row.grant.target.grantee);
    return (
      current !== undefined &&
      current.revision === row.revision &&
      sameTarget(current.target, row.grant.target) &&
      (current.notAfter === undefined || current.notAfter > this.#options.now())
    );
  }

  #remove(
    row: SavedPermission,
    kind: "revoked" | "expired" | "changed",
    windowId?: WindowId,
    actor?: EventActor,
  ): boolean {
    this.#grants.delete(row.grant.grantId);
    clearTimeout(this.#timers.get(row.grant.grantId));
    this.#timers.delete(row.grant.grantId);
    this.#options.onRevoked(row.grant.grantId);
    try {
      const event = {
        kind,
        grant: row.grant,
        ...(windowId === undefined ? {} : { windowId }),
      };
      if (actor === undefined) this.#options.record(event);
      else this.#options.record(event, actor);
      return true;
    } catch {
      return false;
    }
  }

  #prune(): void {
    for (const [id, review] of this.#reviews)
      if (review.expires <= this.#options.now()) this.#reviews.delete(id);
    for (const row of this.#grants.values())
      if (!this.#current(row))
        this.#remove(
          row,
          Date.parse(row.grant.expiresAt) <= this.#options.now() ? "expired" : "changed",
        );
  }
}
