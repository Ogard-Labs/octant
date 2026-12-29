import { createHash, randomBytes } from "node:crypto";
import type { EventActor, UtcTimestamp } from "@octant/contracts";
import type { CanvasId, CanvasVersionId } from "@octant/contracts/canvas";
import type { CanvasExportLinkChoice } from "@octant/contracts/canvas-export";
import {
  CANVAS_PUBLIC_LINK_SETTINGS_AGGREGATE_TYPE,
  CANVAS_PUBLIC_LINK_SETTINGS_CHANGED,
  CANVAS_PUBLIC_SHARE_AGGREGATE_TYPE,
  CANVAS_PUBLIC_SHARE_EXPIRED,
  CANVAS_PUBLIC_SHARE_PUBLISHED,
  CANVAS_PUBLIC_SHARE_PUBLICATION_PENDING,
  CANVAS_PUBLIC_SHARE_REVOCATION_AGGREGATE_TYPE,
  CANVAS_PUBLIC_SHARE_REVOCATION_PENDING,
  CANVAS_PUBLIC_SHARE_REVOCATION_SETTLED,
  CANVAS_PUBLIC_SHARE_REVOKED,
  CANVAS_PUBLIC_SHARE_UPDATED,
  CANVAS_PUBLIC_SHARE_WIRE_VERSION,
  CanvasPublicLinkSettingsChanged,
  CanvasPublicSharePublished,
  CanvasPublicShareRecordExpired,
  CanvasPublicShareRecordRevoked,
  CanvasPublicShareRecordUpdated,
  CanvasPublicShareRevocationPending,
  CanvasPublicShareRevocationSettled,
  decodeCanvasPublicLinkSettings,
  decodeCanvasPublicLinkSettingsResult,
  decodeCanvasPublicShareList,
  decodeCanvasPublicShareId,
  decodeCanvasPublicShareRecord,
  decodeCanvasPublicShareRevokeResult,
  type CanvasPublicLinkSettings,
  type CanvasPublicLinkSettingsCommand,
  type CanvasPublicLinkSettingsResult,
  type CanvasPublicShareDocument,
  type CanvasPublicShareId,
  type CanvasPublicShareList,
  type CanvasPublicShareRecord,
  type CanvasPublicShareRevokeResult,
  type CanvasPublicShareServiceUrl,
} from "@octant/contracts/canvas-public-share";
import { Schema } from "effect";
import type { EventRegistry } from "../persistence/eventRegistry";
import type { Journal } from "../persistence/journal";
import { ConcurrencyConflict } from "../persistence/journalErrors";
import { replayAggregateTypesInOrder } from "../persistence/journalHydration";
import type { CanvasPublicShareServicePort } from "./canvasPublicShareServicePort";

/**
 * The host's side of public links (docs/design/canvas-public-links.md).
 *
 * This holds the Settings switch, the record of every link, and the owner
 * secrets' references; the secrets themselves live in the credential broker
 * and never reach the journal, a window, or a log. Nothing here calls the
 * share service on its own initiative except to finish a revoke it already
 * promised: publishing is reached only from the Public link export
 * destination after the person approved a card.
 */

/** The owner secrets, through the credential broker's own namespace for them. */
export interface CanvasPublicShareSecretStore {
  readonly set: (credentialRef: string, secret: string) => Promise<void>;
  readonly resolve: (credentialRef: string) => Promise<string>;
  readonly delete: (credentialRef: string) => Promise<void>;
}

export interface CanvasPublicShareServiceDependencies {
  readonly journal: Pick<Journal, "append" | "replayAggregateType">;
  readonly service: CanvasPublicShareServicePort;
  /** Absent when this host has no credential broker; then nothing is published. */
  readonly secrets: CanvasPublicShareSecretStore | undefined;
  readonly uuid: () => string;
  readonly clock: () => UtcTimestamp;
  readonly actor: EventActor;
  /**
   * Whether the thread owning this Canvas is currently in Plan mode. Plan is
   * read-only outside its own Canvas revisions, so publishing or updating a
   * public link stays refused (revoking an existing link remains permitted).
   */
  readonly planMode?: (canvasId: CanvasId) => boolean;
  /** How many days a link may last at that service; undefined without a limit. */
  readonly mostDays?: (serviceUrl: string) => number | undefined;
}

/** What a publish produced, for the export destination to report. */
export type CanvasPublicSharePublishOutcome =
  | { readonly kind: "published"; readonly record: CanvasPublicShareRecord }
  | {
      readonly kind: "refused";
      readonly code: "not-connected" | "refused" | "unavailable" | "too-large";
      readonly message: string;
    };

/** One link's place in the journal, with the secret's reference. */
interface HeldShare {
  readonly record: CanvasPublicShareRecord;
  readonly credentialRef: string;
  readonly version: number;
}

/** Held with the approval in memory. No owner proof or credential reference. */
export interface CanvasPublicShareReview {
  readonly settings: CanvasPublicLinkSettings;
  readonly update: Pick<HeldShare, "record" | "version"> | undefined;
  readonly mostDays?: number;
}

interface PendingRevocation {
  readonly publicShareId: CanvasPublicShareId;
  readonly serviceUrl: CanvasPublicShareServiceUrl;
  readonly credentialRef: string;
}

const staleReview = {
  kind: "refused",
  code: "refused",
  message: "The public link or its settings changed. Review the export again.",
} as const;

const SETTINGS_AGGREGATE_ID = "00000000-0000-4000-8000-0000000000c6";
/** A listing retries pending revocations at most this often. */
const RETRY_INTERVAL_MS = 60_000;
/** Expired links are settled, and owed revokes retried, at start and this often. */
const SWEEP_INTERVAL_MS = 3_600_000;

const decodePublished = Schema.decodeUnknownSync(CanvasPublicSharePublished);
const decodeUpdated = Schema.decodeUnknownSync(CanvasPublicShareRecordUpdated);
const decodeRevoked = Schema.decodeUnknownSync(CanvasPublicShareRecordRevoked);
const decodeExpired = Schema.decodeUnknownSync(CanvasPublicShareRecordExpired);
const decodePending = Schema.decodeUnknownSync(CanvasPublicShareRevocationPending);
const decodeSettled = Schema.decodeUnknownSync(CanvasPublicShareRevocationSettled);
const decodeSettingsChanged = Schema.decodeUnknownSync(CanvasPublicLinkSettingsChanged);

export function registerCanvasPublicShareEvents(registry: EventRegistry): EventRegistry {
  return registry
    .register(CANVAS_PUBLIC_SHARE_PUBLISHED, 1, CanvasPublicSharePublished)
    .register(CANVAS_PUBLIC_SHARE_UPDATED, 1, CanvasPublicShareRecordUpdated)
    .register(CANVAS_PUBLIC_SHARE_REVOKED, 1, CanvasPublicShareRecordRevoked)
    .register(CANVAS_PUBLIC_SHARE_EXPIRED, 1, CanvasPublicShareRecordExpired)
    .register(CANVAS_PUBLIC_SHARE_PUBLICATION_PENDING, 1, CanvasPublicShareRevocationPending)
    .register(CANVAS_PUBLIC_SHARE_REVOCATION_PENDING, 1, CanvasPublicShareRevocationPending)
    .register(CANVAS_PUBLIC_SHARE_REVOCATION_SETTLED, 1, CanvasPublicShareRevocationSettled)
    .register(CANVAS_PUBLIC_LINK_SETTINGS_CHANGED, 1, CanvasPublicLinkSettingsChanged);
}

export class CanvasPublicShareService {
  readonly #dependencies: CanvasPublicShareServiceDependencies;
  #settings: CanvasPublicLinkSettings;
  /** Keyed by credential reference, which is also the record's aggregate id. */
  readonly #shares = new Map<string, HeldShare>();
  /** Keyed by credential reference; outlives the Canvas it came from. */
  readonly #pending = new Map<string, PendingRevocation>();
  /** Retains a resolved publication intent's head for its later real revoke. */
  readonly #pendingVersions = new Map<string, number>();
  readonly #publicationIntents = new Set<string>();
  readonly #publishing = new Set<string>();
  /**
   * Per Canvas, the publish, update, revoke, or expiry in flight. Each awaits
   * the service, so two approved publishes could otherwise both find no active
   * link and both create one.
   */
  readonly #inFlight = new Map<string, Promise<void>>();
  #lastRetryMs = Number.NEGATIVE_INFINITY;
  #retrying: Promise<void> | undefined;

  constructor(dependencies: CanvasPublicShareServiceDependencies) {
    this.#dependencies = dependencies;
    this.#settings = decodeCanvasPublicLinkSettings({
      kind: "canvas-public-link-settings",
      enabled: false,
      // No service until the person sets one: Octant operates no share service.
      serviceUrl: "",
      version: 0,
    });
    this.#hydrate();
  }

  settings(): CanvasPublicLinkSettings {
    return this.#settings;
  }

  /** Whether the Public link destination may be offered at all. */
  enabled(): boolean {
    return this.#settings.enabled;
  }

  /** Whether this host can keep an owner secret, without which nothing is published. */
  holdsSecrets(): boolean {
    return this.#dependencies.secrets !== undefined;
  }

  /**
   * `actor` is who changed them, as the route resolved it from the
   * authenticated principal: a paired device's change is journaled as that
   * device. Absent means the person at this host.
   */
  changeSettings(
    command: CanvasPublicLinkSettingsCommand,
    actor?: EventActor,
  ): CanvasPublicLinkSettingsResult {
    if (command.expectedVersion !== this.#settings.version) {
      return refusedSettings("stale-version", "Public link settings changed since you read them.");
    }
    const changed = { enabled: command.enabled, serviceUrl: command.serviceUrl };
    try {
      this.#append(
        CANVAS_PUBLIC_LINK_SETTINGS_AGGREGATE_TYPE,
        SETTINGS_AGGREGATE_ID,
        this.#settings.version,
        CANVAS_PUBLIC_LINK_SETTINGS_CHANGED,
        changed,
        actor,
      );
    } catch (error) {
      if (error instanceof ConcurrencyConflict) {
        return refusedSettings(
          "stale-version",
          "Public link settings changed since you read them.",
        );
      }
      throw error;
    }
    this.#settings = decodeCanvasPublicLinkSettings({
      kind: "canvas-public-link-settings",
      ...changed,
      version: this.#settings.version + 1,
      updatedAt: this.#dependencies.clock(),
    });
    return decodeCanvasPublicLinkSettingsResult({
      kind: "canvas-public-link-settings",
      settings: this.#settings,
    });
  }

  /** Capture the exact link revision and service the card will describe. */
  reviewFor(canvasId: CanvasId): CanvasPublicShareReview {
    const active = this.#activeHeld(canvasId);
    const mostDays = this.#dependencies.mostDays?.(this.#settings.serviceUrl);
    return {
      settings: this.#settings,
      update: active === undefined ? undefined : { record: active.record, version: active.version },
      ...(mostDays === undefined ? {} : { mostDays }),
    };
  }

  /** What a window is shown for one Canvas. Revocations still owed are retried. */
  list(canvasId: CanvasId): CanvasPublicShareList {
    void this.retryPendingRevocations();
    const shares = [...this.#shares.values()]
      .filter((held) => String(held.record.canvasId) === String(canvasId))
      .map((held) => this.#withStatus(held))
      .sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))
      .slice(0, 64);
    return decodeCanvasPublicShareList({
      schemaVersion: CANVAS_PUBLIC_SHARE_WIRE_VERSION,
      kind: "canvas-public-share-list",
      canvasId,
      enabled: this.#settings.enabled,
      serviceUrl: this.#settings.serviceUrl,
      shares,
    });
  }

  /**
   * Send an approved document to the service, as a new link or as an update of
   * this Canvas's active one. Called only by the export destination, after the
   * person approved the card that showed this exact document.
   */
  publish(input: {
    readonly canvasId: CanvasId;
    readonly versionId: CanvasVersionId;
    readonly sequence: number;
    readonly document: CanvasPublicShareDocument;
    readonly choice: CanvasExportLinkChoice;
    readonly review: CanvasPublicShareReview;
  }): Promise<CanvasPublicSharePublishOutcome> {
    // Only first publications already in flight together can share a new link.
    // A link that appeared while the card was open needs its own review.
    if (input.review.update === undefined && this.#activeHeld(input.canvasId) !== undefined) {
      return Promise.resolve(staleReview);
    }
    return this.#serialized(input.canvasId, () => this.#publishNow(input));
  }

  #publicationRefusal(
    canvasId: CanvasId,
    settings: CanvasPublicLinkSettings,
  ): Extract<CanvasPublicSharePublishOutcome, { readonly kind: "refused" }> | undefined {
    if (this.#dependencies.planMode?.(canvasId) === true) {
      return {
        kind: "refused",
        code: "refused",
        message: "The artifact of a thread with Plan access cannot be published as a public link.",
      };
    }
    if (
      this.#settings.version !== settings.version ||
      this.#settings.serviceUrl !== settings.serviceUrl
    ) {
      return staleReview;
    }
    if (!this.#settings.enabled) {
      return {
        kind: "refused",
        code: "not-connected",
        message: "Public links are off in Settings.",
      };
    }
    if (this.#settings.serviceUrl === "") {
      return {
        kind: "refused",
        code: "not-connected",
        message: "Set a service address in Settings › Computers & devices › Public links first.",
      };
    }
    return undefined;
  }

  async #publishNow(
    input: Parameters<CanvasPublicShareService["publish"]>[0],
  ): Promise<CanvasPublicSharePublishOutcome> {
    const { settings, update } = input.review;
    const refusal = this.#publicationRefusal(input.canvasId, settings);
    if (refusal !== undefined) return refusal;
    const secrets = this.#dependencies.secrets;
    if (secrets === undefined) {
      return {
        kind: "refused",
        code: "refused",
        message: "This Mac has no credential store to keep a link's owner secret in.",
      };
    }
    const active = this.#activeHeld(input.canvasId);
    // Concurrent first publications still converge on one link. Once a card
    // named an update, only that exact revision may be written, never a create.
    if (
      (active !== undefined && active.record.serviceUrl !== settings.serviceUrl) ||
      (update !== undefined &&
        (active === undefined ||
          active.record.publicShareId !== update.record.publicShareId ||
          active.record.url !== update.record.url ||
          active.version !== update.version))
    ) {
      return staleReview;
    }
    if (active !== undefined) return this.#update(active, input, secrets);

    const { serviceUrl, version: settingsVersion } = settings;
    const credentialRef = this.#dependencies.uuid().toLowerCase();
    const ownerSecret = randomBytes(32).toString("base64url");
    const publicShareId = decodeCanvasPublicShareId(
      createHash("sha256")
        .update("octant-canvas-public-share-id-v1\0" + ownerSecret)
        .digest()
        .subarray(0, 16)
        .toString("base64url"),
    );
    try {
      await secrets.set(credentialRef, ownerSecret);
    } catch {
      await secrets.delete(credentialRef).catch(() => undefined);
      return {
        kind: "refused",
        code: "unavailable",
        message: "The link's owner secret could not be stored. No document was sent.",
      };
    }
    const afterStore = this.#publicationRefusal(input.canvasId, settings);
    if (afterStore !== undefined) {
      await secrets.delete(credentialRef).catch(() => undefined);
      return afterStore;
    }
    const pending: PendingRevocation = { publicShareId, serviceUrl, credentialRef };
    try {
      this.#append(
        CANVAS_PUBLIC_SHARE_REVOCATION_AGGREGATE_TYPE,
        credentialRef,
        0,
        CANVAS_PUBLIC_SHARE_PUBLICATION_PENDING,
        pending,
      );
    } catch {
      await secrets.delete(credentialRef).catch(() => undefined);
      return {
        kind: "refused",
        code: "unavailable",
        message: "This Mac could not record ownership. No document was sent.",
      };
    }
    this.#pending.set(credentialRef, pending);
    this.#pendingVersions.set(credentialRef, 1);
    this.#publicationIntents.add(credentialRef);
    this.#publishing.add(credentialRef);
    let created: Awaited<ReturnType<CanvasPublicShareServicePort["create"]>>;
    try {
      created = await this.#dependencies.service.create({
        serviceUrl,
        shareId: publicShareId,
        ownerSecret,
        document: input.document,
        expiry: input.choice.expiry,
        ...(input.choice.password === undefined ? {} : { password: input.choice.password }),
      });
    } catch {
      created = { kind: "unreachable" };
    }
    this.#publishing.delete(credentialRef);
    if (
      created.kind !== "ok" ||
      String(created.value.shareId) !== String(publicShareId) ||
      String(created.value.ownerSecret) !== ownerSecret ||
      created.value.url !== new URL(`/s/${publicShareId}`, serviceUrl).toString() ||
      this.#settings.version !== settingsVersion ||
      !this.#settings.enabled
    ) {
      const withdrawn = await this.#settle(credentialRef).catch(() => false);
      const failure =
        created.kind !== "ok"
          ? serviceRefusal(created)
          : {
              kind: "refused" as const,
              code: "unavailable" as const,
              message: "This publication's ownership or settings did not match.",
            };
      return {
        ...failure,
        message: withdrawn
          ? `${failure.message.slice(0, 350)} The link is not available.`
          : `${failure.message.slice(0, 350)} This Mac keeps trying to withdraw the link.`,
      };
    }
    const now = this.#dependencies.clock();
    const record = decodeCanvasPublicShareRecord({
      publicShareId: created.value.shareId,
      canvasId: input.canvasId,
      url: created.value.url,
      serviceUrl,
      versionId: input.versionId,
      sequence: input.sequence,
      publishedAt: now,
      updatedAt: now,
      expiresAt: created.value.expiresAt,
      passwordProtected: input.choice.password !== undefined,
      status: "active",
    });
    try {
      this.#append(
        CANVAS_PUBLIC_SHARE_AGGREGATE_TYPE,
        credentialRef,
        0,
        CANVAS_PUBLIC_SHARE_PUBLISHED,
        {
          record,
          credentialRef,
        },
      );
    } catch {
      // A live link the journal does not hold could never be listed or
      // revoked from here (a full disk refuses the append after the service
      // has the payload), so it is withdrawn rather than left unowned.
      const withdrawn = await this.#settle(credentialRef).catch(() => false);
      return {
        kind: "refused",
        code: "unavailable",
        message: withdrawn
          ? "This Mac could not record the link, so the link was withdrawn."
          : "This Mac could not record the link. It keeps trying to withdraw it.",
      };
    }
    this.#shares.set(credentialRef, { record, credentialRef, version: 1 });
    this.#pending.delete(credentialRef);
    this.#publicationIntents.delete(credentialRef);
    return { kind: "published", record };
  }

  /**
   * Withdraw a link. The service deletes its copy and the link answers 410;
   * a service that cannot be reached leaves the revoke owed and retried.
   */
  revoke(
    canvasId: CanvasId,
    publicShareId: CanvasPublicShareId,
    // Who asked: the record that a revoke is owed names them. The host's own
    // later settling of it does not.
    actor?: EventActor,
  ): Promise<CanvasPublicShareRevokeResult> {
    return this.#serialized(canvasId, () => this.#revokeNow(canvasId, publicShareId, actor));
  }

  /**
   * Settle every link past its expiry: delete its owner secret, then record it
   * expired, so the secret does not outlive the link in the credential store.
   * A pass that cannot delete or record leaves the link for the next one.
   */
  async settleExpired(): Promise<void> {
    const secrets = this.#dependencies.secrets;
    if (secrets === undefined) return;
    const due = [...this.#shares.values()].filter((held) => this.#expiredUnsettled(held));
    for (const { credentialRef, record } of due) {
      await this.#serialized(record.canvasId, async () => {
        const held = this.#shares.get(credentialRef);
        if (held === undefined || !this.#expiredUnsettled(held)) return;
        try {
          // Secret first: a record settled before a failed delete would leave
          // the secret behind with nothing left to retry it.
          await secrets.delete(credentialRef);
          const expiredAt = this.#dependencies.clock();
          this.#append(
            CANVAS_PUBLIC_SHARE_AGGREGATE_TYPE,
            credentialRef,
            held.version,
            CANVAS_PUBLIC_SHARE_EXPIRED,
            { publicShareId: held.record.publicShareId, canvasId: held.record.canvasId, expiredAt },
          );
          this.#shares.set(credentialRef, {
            ...held,
            version: held.version + 1,
            record: { ...held.record, status: "expired" },
          });
        } catch {
          // Deleting a deleted secret is harmless, so the next pass retries both.
        }
      });
    }
  }

  /**
   * Settles expired links and retries owed revokes now and hourly. The host
   * calls it once it is serving and calls the returned stop on shutdown.
   */
  start(): () => void {
    const pass = () => {
      void this.settleExpired();
      void this.retryPendingRevocations();
    };
    pass();
    const timer = setInterval(pass, SWEEP_INTERVAL_MS);
    timer.unref();
    return () => clearInterval(timer);
  }

  async #revokeNow(
    canvasId: CanvasId,
    publicShareId: CanvasPublicShareId,
    actor: EventActor | undefined,
  ): Promise<CanvasPublicShareRevokeResult> {
    const held = [...this.#shares.values()].find(
      (candidate) =>
        String(candidate.record.publicShareId) === String(publicShareId) &&
        String(candidate.record.canvasId) === String(canvasId),
    );
    if (held === undefined) {
      return decodeCanvasPublicShareRevokeResult({
        kind: "refused",
        code: "not-found",
        message: "That public link is not on this computer.",
      });
    }
    if (held.record.status === "revoked") {
      return decodeCanvasPublicShareRevokeResult({ kind: "revoked", share: held.record });
    }
    this.#owe(held, actor);
    const settled = await this.#settle(held.credentialRef);
    // The service was just tried; the next listing waits out the interval
    // rather than asking again at once.
    if (!settled) this.#lastRetryMs = Date.parse(this.#dependencies.clock());
    const current = this.#shares.get(held.credentialRef) ?? held;
    if (settled) {
      return decodeCanvasPublicShareRevokeResult({
        kind: "revoked",
        share: this.#withStatus(current),
      });
    }
    return decodeCanvasPublicShareRevokeResult({
      kind: "revoking",
      share: this.#withStatus(current),
      message: "The share service could not be reached. This Mac keeps trying to revoke the link.",
    });
  }

  /**
   * Before a purge erases these Canvases, owe a revoke for each link they hold.
   * The owed revoke names only the link, so it outlives the Canvas; the
   * attempt runs in the background and is retried until the service answers.
   */
  revokeForPurge(canvasIds: ReadonlyArray<string>): void {
    const purged = new Set(canvasIds.map(String));
    for (const held of this.#shares.values()) {
      if (!purged.has(String(held.record.canvasId))) continue;
      if (held.record.status === "revoked") continue;
      this.#owe(held);
    }
    this.#lastRetryMs = Number.NEGATIVE_INFINITY;
    void this.retryPendingRevocations();
  }

  /** Drop purged Canvases' records from memory; the journal rows are erased with them. */
  forget(canvasIds: ReadonlyArray<string>): void {
    const purged = new Set(canvasIds.map(String));
    for (const [key, held] of this.#shares) {
      if (purged.has(String(held.record.canvasId))) this.#shares.delete(key);
    }
  }

  /** Try every revoke still owed. Runs at start, after a purge, and on listings. */
  retryPendingRevocations(): Promise<void> {
    const nowMs = Date.parse(this.#dependencies.clock());
    if (this.#retrying !== undefined) return this.#retrying;
    if (this.#pending.size === 0 || nowMs - this.#lastRetryMs < RETRY_INTERVAL_MS) {
      return Promise.resolve();
    }
    this.#lastRetryMs = nowMs;
    const retrying = (async () => {
      // A Map visits keys added before the walk and skips ones deleted during
      // it, so settling (which deletes) needs no copy of the keys.
      for (const credentialRef of this.#pending.keys()) {
        if (this.#publishing.has(credentialRef)) continue;
        try {
          await this.#settle(credentialRef);
        } catch {
          // A refused journal write keeps the durable intent and owner proof
          // intact. Background recovery retries rather than dropping them.
        }
      }
    })().finally(() => {
      this.#retrying = undefined;
    });
    this.#retrying = retrying;
    return retrying;
  }

  async #update(
    active: HeldShare,
    input: Parameters<CanvasPublicShareService["publish"]>[0],
    secrets: CanvasPublicShareSecretStore,
  ): Promise<CanvasPublicSharePublishOutcome> {
    let ownerSecret: string;
    try {
      ownerSecret = await secrets.resolve(active.credentialRef);
    } catch {
      return {
        kind: "refused",
        code: "unavailable",
        message: "This link's owner secret could not be read, so it cannot be updated.",
      };
    }
    // Settings, expiry and purge can change outside this Canvas's queue.
    const refusal = this.#publicationRefusal(input.canvasId, input.review.settings);
    if (refusal !== undefined) return refusal;
    if (this.#activeHeld(input.canvasId) !== active) return staleReview;
    const updated = await this.#dependencies.service.update({
      serviceUrl: active.record.serviceUrl,
      shareId: active.record.publicShareId,
      ownerSecret,
      document: input.document,
      expiry: input.choice.expiry,
      ...(input.choice.password === undefined ? {} : { password: input.choice.password }),
    });
    if (updated.kind !== "ok") return serviceRefusal(updated);
    if (
      updated.value.shareId !== active.record.publicShareId ||
      updated.value.url !== active.record.url
    ) {
      return {
        kind: "refused",
        code: "unavailable",
        message:
          "The service did not confirm the update for this link. Check the link before trying again.",
      };
    }
    const record = decodeCanvasPublicShareRecord({
      ...active.record,
      versionId: input.versionId,
      sequence: input.sequence,
      updatedAt: this.#dependencies.clock(),
      expiresAt: updated.value.expiresAt,
      passwordProtected: updated.value.passwordProtected,
      status: "active",
    });
    this.#append(
      CANVAS_PUBLIC_SHARE_AGGREGATE_TYPE,
      active.credentialRef,
      active.version,
      CANVAS_PUBLIC_SHARE_UPDATED,
      { record },
    );
    this.#shares.set(active.credentialRef, { ...active, record, version: active.version + 1 });
    return { kind: "published", record };
  }

  /** Run one Canvas's link operation after the one before it has finished. */
  #serialized<T>(canvasId: CanvasId, run: () => Promise<T>): Promise<T> {
    const key = String(canvasId);
    const result = (this.#inFlight.get(key) ?? Promise.resolve()).then(run);
    const done = result.then(
      () => undefined,
      () => undefined,
    );
    this.#inFlight.set(key, done);
    void done.then(() => {
      if (this.#inFlight.get(key) === done) this.#inFlight.delete(key);
    });
    return result;
  }

  /** Past its expiry by the clock, and not yet settled, revoked, or owed a revoke. */
  #expiredUnsettled(held: HeldShare): boolean {
    return held.record.status === "active" && this.#withStatus(held).status === "expired";
  }

  /** Record that a revoke is owed, once, before any attempt is made. */
  #owe(held: HeldShare, actor?: EventActor): void {
    if (this.#pending.has(held.credentialRef)) return;
    const pending: PendingRevocation = {
      publicShareId: held.record.publicShareId,
      serviceUrl: held.record.serviceUrl,
      credentialRef: held.credentialRef,
    };
    this.#append(
      CANVAS_PUBLIC_SHARE_REVOCATION_AGGREGATE_TYPE,
      held.credentialRef,
      this.#pendingVersions.get(held.credentialRef) ?? 0,
      CANVAS_PUBLIC_SHARE_REVOCATION_PENDING,
      pending,
      actor,
    );
    this.#pending.set(held.credentialRef, pending);
    this.#pendingVersions.set(
      held.credentialRef,
      (this.#pendingVersions.get(held.credentialRef) ?? 0) + 1,
    );
  }

  /** Ask the service to delete one owed link. True once it is gone there. */
  async #settle(credentialRef: string): Promise<boolean> {
    const pending = this.#pending.get(credentialRef);
    if (pending === undefined) return true;
    const secrets = this.#dependencies.secrets;
    if (secrets === undefined) return false;
    let ownerSecret: string;
    try {
      ownerSecret = await secrets.resolve(credentialRef);
    } catch {
      return false;
    }
    const outcome = await this.#dependencies.service.revoke({
      serviceUrl: pending.serviceUrl,
      shareId: pending.publicShareId,
      ownerSecret,
    });
    if (!revokeConfirmsGone(outcome, pending.publicShareId)) return false;
    if (!this.#pending.has(credentialRef)) return true;
    const revokedAt = this.#dependencies.clock();
    const held = this.#shares.get(credentialRef);
    if (held !== undefined) {
      this.#append(
        CANVAS_PUBLIC_SHARE_AGGREGATE_TYPE,
        credentialRef,
        held.version,
        CANVAS_PUBLIC_SHARE_REVOKED,
        { publicShareId: held.record.publicShareId, canvasId: held.record.canvasId, revokedAt },
      );
      this.#shares.set(credentialRef, {
        ...held,
        version: held.version + 1,
        record: { ...held.record, status: "revoked", revokedAt },
      });
    }
    const pendingVersion = this.#pendingVersions.get(credentialRef) ?? 1;
    if (pendingVersion > 0) {
      this.#append(
        CANVAS_PUBLIC_SHARE_REVOCATION_AGGREGATE_TYPE,
        credentialRef,
        pendingVersion,
        CANVAS_PUBLIC_SHARE_REVOCATION_SETTLED,
        { publicShareId: pending.publicShareId },
      );
    }
    this.#pending.delete(credentialRef);
    this.#publicationIntents.delete(credentialRef);
    this.#pendingVersions.delete(credentialRef);
    await secrets.delete(credentialRef).catch(() => undefined);
    return true;
  }

  #activeHeld(canvasId: CanvasId): HeldShare | undefined {
    for (const held of this.#shares.values()) {
      if (String(held.record.canvasId) !== String(canvasId)) continue;
      if (this.#withStatus(held).status === "active") return held;
    }
    return undefined;
  }

  /** A record's status now: revoked and owed revokes first, then expiry by the clock. */
  #withStatus(held: HeldShare): CanvasPublicShareRecord {
    if (held.record.status === "revoked" || held.record.status === "expired") return held.record;
    if (this.#pending.has(held.credentialRef)) return { ...held.record, status: "revoking" };
    const expiresAt = held.record.expiresAt;
    if (expiresAt !== null && Date.parse(expiresAt) <= Date.parse(this.#dependencies.clock())) {
      return { ...held.record, status: "expired" };
    }
    return { ...held.record, status: "active" };
  }

  #append(
    aggregateType: string,
    aggregateId: string,
    expectedVersion: number,
    eventName: string,
    payload: unknown,
    actor: EventActor = this.#dependencies.actor,
  ): void {
    this.#dependencies.journal.append({
      aggregate: { aggregateType, aggregateId },
      expectedVersion,
      events: [
        {
          eventId: this.#dependencies.uuid(),
          eventName,
          eventVersion: 1,
          correlationId: this.#dependencies.uuid(),
          actor,
          occurredAt: this.#dependencies.clock(),
          payload,
        },
      ],
    });
  }

  #hydrate(): void {
    for (const envelope of replayAggregateTypesInOrder(this.#dependencies.journal, [
      CANVAS_PUBLIC_LINK_SETTINGS_AGGREGATE_TYPE,
      CANVAS_PUBLIC_SHARE_AGGREGATE_TYPE,
      CANVAS_PUBLIC_SHARE_REVOCATION_AGGREGATE_TYPE,
    ])) {
      try {
        const key = String(envelope.aggregateId);
        switch (envelope.eventName) {
          case CANVAS_PUBLIC_LINK_SETTINGS_CHANGED: {
            const changed = decodeSettingsChanged(envelope.payload);
            this.#settings = decodeCanvasPublicLinkSettings({
              kind: "canvas-public-link-settings",
              enabled: changed.enabled,
              serviceUrl: changed.serviceUrl,
              version: envelope.aggregateVersion,
              updatedAt: envelope.occurredAt,
            });
            break;
          }
          case CANVAS_PUBLIC_SHARE_PUBLISHED: {
            const published = decodePublished(envelope.payload);
            if (this.#publicationIntents.delete(key)) this.#pending.delete(key);
            this.#shares.set(key, {
              record: published.record,
              credentialRef: published.credentialRef,
              version: envelope.aggregateVersion,
            });
            break;
          }
          case CANVAS_PUBLIC_SHARE_UPDATED: {
            const held = this.#shares.get(key);
            if (held === undefined) break;
            const { record } = decodeUpdated(envelope.payload);
            this.#shares.set(key, { ...held, record, version: envelope.aggregateVersion });
            break;
          }
          case CANVAS_PUBLIC_SHARE_REVOKED: {
            const held = this.#shares.get(key);
            if (held === undefined) break;
            const { revokedAt } = decodeRevoked(envelope.payload);
            this.#shares.set(key, {
              ...held,
              record: { ...held.record, status: "revoked", revokedAt },
              version: envelope.aggregateVersion,
            });
            break;
          }
          case CANVAS_PUBLIC_SHARE_EXPIRED: {
            const held = this.#shares.get(key);
            if (held === undefined) break;
            decodeExpired(envelope.payload);
            this.#shares.set(key, {
              ...held,
              record: { ...held.record, status: "expired" },
              version: envelope.aggregateVersion,
            });
            break;
          }
          case CANVAS_PUBLIC_SHARE_PUBLICATION_PENDING: {
            const pending = decodePending(envelope.payload);
            this.#pending.set(key, pending);
            this.#pendingVersions.set(key, envelope.aggregateVersion);
            this.#publicationIntents.add(key);
            break;
          }
          case CANVAS_PUBLIC_SHARE_REVOCATION_PENDING: {
            this.#publicationIntents.delete(key);
            const pending = decodePending(envelope.payload);
            this.#pending.set(key, pending);
            this.#pendingVersions.set(key, envelope.aggregateVersion);
            break;
          }
          case CANVAS_PUBLIC_SHARE_REVOCATION_SETTLED: {
            decodeSettled(envelope.payload);
            this.#pending.delete(key);
            this.#publicationIntents.delete(key);
            this.#pendingVersions.delete(key);
            break;
          }
          default:
            break;
        }
      } catch {
        // The journal stays authoritative; a frame that no longer decodes is
        // not rewritten into a link nobody published.
      }
    }
  }
}

function refusedSettings(
  reason: "malformed" | "stale-version" | "unauthorized" | "unavailable",
  message: string,
): CanvasPublicLinkSettingsResult {
  return decodeCanvasPublicLinkSettingsResult({
    kind: "canvas-public-link-settings-refused",
    reason,
    message,
  });
}

/**
 * Only a matching-id acknowledgement or explicit gone response settles ownership.
 * Unknown-id and wrong-secret refusals keep the owner proof available for recovery.
 */
function revokeConfirmsGone(
  outcome: Awaited<ReturnType<CanvasPublicShareServicePort["revoke"]>>,
  expectedId: CanvasPublicShareId,
): boolean {
  return (
    (outcome.kind === "ok" && String(outcome.value.shareId) === String(expectedId)) ||
    (outcome.kind === "refused" && outcome.code === "gone")
  );
}

function serviceRefusal(
  outcome: Exclude<
    Awaited<ReturnType<CanvasPublicShareServicePort["create"]>>,
    { readonly kind: "ok" }
  >,
): Extract<CanvasPublicSharePublishOutcome, { readonly kind: "refused" }> {
  if (outcome.kind === "unreachable") {
    return {
      kind: "refused",
      code: "unavailable",
      message: "The share service could not be reached.",
    };
  }
  if (outcome.mostLinks !== undefined) {
    const links = `${String(outcome.mostLinks)} public link${outcome.mostLinks === 1 ? "" : "s"}`;
    return {
      kind: "refused",
      code: "refused",
      message: `Your computers have ${links} together, which is as many as your account may have at once. Revoke one first.`,
    };
  }
  if (outcome.code === "too-large") {
    return {
      kind: "refused",
      code: "too-large",
      message: "The share service refused an artifact this large.",
    };
  }
  if (outcome.code === "rate-limited") {
    return {
      kind: "refused",
      code: "unavailable",
      message: "The share service asked to wait. Try again in a minute.",
    };
  }
  return { kind: "refused", code: "refused", message: "The share service refused this link." };
}
