import {
  BROWSER_PROFILE_EVENT_NAMES,
  AggregateId,
  AggregateVersion,
  CorrelationId,
  EventActor,
  EventId,
  EventName,
  UtcTimestamp,
  decodeBrowserCookiesImported,
  decodeBrowserProfileCleared,
  decodeBrowserProfilesResult,
  MAX_COOKIES_PER_IMPORT_BATCH,
  type CookieImportBrowserId,
  type BrowserProfileClearScope,
  type BrowserProfilePasskeyCleanupStatus,
  type BrowserProfilesCommand,
  type BrowserProfilesResult,
  type BrowserProfileSummary,
  type EventActor as EventActorValue,
  type Project,
  type ProjectId,
  type StoredBrowserProfile,
} from "@octant/contracts";
import { Schema } from "effect";
import { browserProfileKey } from "@octant/domain";
import type { Journal } from "../persistence/journal";
import type { BrowserProfilePasskeyCleanupResult, BrowserRuntimePort } from "./browserRuntimePort";
import { normalizeImportSite } from "./cookieImport/importedCookie";
import type { BrowserCookieReader, CookieReadRefusal } from "./cookieImport/browserCookieReader";

const decodeAggregateId = Schema.decodeUnknownSync(AggregateId);
const decodeAggregateVersion = Schema.decodeUnknownSync(AggregateVersion);
const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeEventActor = Schema.decodeUnknownSync(EventActor);
const decodeEventId = Schema.decodeUnknownSync(EventId);
const decodeEventName = Schema.decodeUnknownSync(EventName);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

export const BROWSER_PROFILE_AGGREGATE = "browser-profile";

/** What a person is told when an import found nothing to import; no reason carries a site or a cookie. */
const IMPORT_REFUSALS: Readonly<Record<CookieReadRefusal | "full-disk-access-required", string>> = {
  "source-not-found": "That browser or profile is not on this Mac.",
  "keychain-refused":
    "macOS did not allow Octant to read the browser's cookie key, so nothing was imported.",
  "full-disk-access-required":
    "Safari cookies need Full Disk Access for Octant in macOS System Settings.",
  "source-unreadable": "Octant could not read that browser's cookies, so nothing was imported.",
};

/**
 * Who is asking. The host's own person manages profiles at a local window or
 * on a device they paired; cookie import touches macOS Keychain on this Mac
 * and stays local-window only.
 */
export type BrowserProfilesCaller = "local-window" | "person-paired-device" | "remote-device";

export interface BrowserProfileServiceOptions {
  readonly runtime: BrowserRuntimePort;
  readonly readProject: (projectId: ProjectId) => Project | undefined;
  readonly journal: Pick<Journal, "append">;
  readonly actor: EventActorValue;
  /**
   * Closes whatever pages of this profile the server itself tracks. The desktop
   * app closes its own views too; this makes the server's records agree at once
   * instead of on the next poll.
   */
  readonly closePages: (profile: StoredBrowserProfile) => Promise<void>;
  /**
   * Cleans up profile-scoped passkey / WebAuthn state when a profile is fully
   * cleared (`scope: "all"`) or its Project is purged. Absent falls back to the
   * runtime's `profiles.clearPasskeys` port.
   */
  readonly cleanupPasskeys?: (
    profile: StoredBrowserProfile,
  ) => Promise<BrowserProfilePasskeyCleanupResult>;
  /** Reads another browser's cookies on the person's pick; absent where the host has none to offer. */
  readonly cookieReader?: BrowserCookieReader;
  readonly uuid: () => string;
  readonly clock: () => string;
}

/**
 * The profiles the host stores, listed and cleared.
 *
 * A profile holds sign-ins, so listing and clearing are the person's: a paired
 * device is refused. The service never reads a cookie; it knows a profile by
 * its name and how much disk it occupies, and the journal records that a profile
 * was cleared and how, nothing more.
 */
export class BrowserProfileService {
  readonly #options: BrowserProfileServiceOptions;

  constructor(options: BrowserProfileServiceOptions) {
    this.#options = options;
  }

  async labelOfStoredProfile(profile: StoredBrowserProfile): Promise<string | undefined> {
    const store = this.#options.runtime.profiles;
    if (store === undefined) return undefined;
    try {
      if ((await this.#options.runtime.nativeAvailable?.()) !== true) return undefined;
      const stored = await store.list(false);
      // Settings displays Personal before its store exists. That placeholder
      // never admits a session permission to a missing native profile.
      if (!stored.some((entry) => browserProfileKey(entry.profile) === browserProfileKey(profile)))
        return undefined;
      const summaries = this.#summaries(stored);
      return summaries.kind === "browser-profiles"
        ? summaries.profiles.find(
            (entry) => browserProfileKey(entry.profile) === browserProfileKey(profile),
          )?.label
        : undefined;
    } catch {
      return undefined;
    }
  }

  async execute(
    caller: BrowserProfilesCaller,
    command: BrowserProfilesCommand,
    /** Who asked, as the route resolved them; absent, the host's own person. */
    actor?: EventActorValue,
  ): Promise<BrowserProfilesResult> {
    if (caller === "remote-device") {
      return refused("profile-not-local", "Browser profiles are managed only on this Mac.");
    }
    if (
      caller !== "local-window" &&
      (command.kind === "import-sources" || command.kind === "import-cookies")
    ) {
      return refused(
        "profile-not-local",
        "Cookie import requires the Keychain prompt on this Mac.",
      );
    }
    const store = this.#options.runtime.profiles;
    if (store === undefined || (await this.#options.runtime.nativeAvailable?.()) !== true) {
      return refused(
        "profile-unavailable",
        "Browser profiles are kept by the Octant app, which is not running.",
      );
    }
    if (command.kind === "list") return this.#list(store, command.includeSizes);
    if (command.kind === "create-account") {
      if (store.createAccount === undefined)
        return refused(
          "profile-unavailable",
          "This native Browser cannot create account profiles.",
        );
      const result = await store.createAccount(command.label);
      return result.status === "created"
        ? { kind: "browser-account-profile-created", profile: result.profile, label: result.label }
        : refused(
            "profile-unavailable",
            result.reason === "limit-reached"
              ? "This host already has 64 named account profiles."
              : "The named account profile could not be created.",
          );
    }
    if (command.kind === "import-sources") {
      return this.#importSources(store);
    }
    if (command.kind === "import-cookies") {
      return this.#importCookies(
        store,
        command.profile,
        command.browser,
        command.sourceProfile,
        command.site,
        actor,
      );
    }
    return this.#clear(store, command.profile, command.scope, actor);
  }

  async #importSources(
    store: NonNullable<BrowserRuntimePort["profiles"]>,
  ): Promise<BrowserProfilesResult> {
    let safariAccess: "available" | "full-disk-access-required" | "unavailable" = "unavailable";
    if (store.safariCookieAccess !== undefined) {
      try {
        safariAccess = await store.safariCookieAccess();
      } catch {
        safariAccess = "unavailable";
      }
    }
    const safariSource =
      safariAccess === "unavailable"
        ? []
        : [
            {
              browser: "safari" as const,
              label: "Safari",
              profiles: [{ id: "default", label: "Default" }],
              ...(safariAccess === "full-disk-access-required"
                ? { access: "full-disk-access-required" as const }
                : {}),
            },
          ];
    return decodeBrowserProfilesResult({
      kind: "browser-cookie-sources",
      sources: [...safariSource, ...(this.#options.cookieReader?.listSources() ?? [])],
    });
  }

  /**
   * Copies one browser profile's cookies into one Octant profile, only because
   * the person picked both. The cookies move from the source database to the
   * desktop app's store and stop there: nothing here returns, journals, or logs
   * a cookie, a site, or a value, and a failure at any step reports a fixed
   * sentence.
   */
  async #importCookies(
    store: NonNullable<BrowserRuntimePort["profiles"]>,
    profile: StoredBrowserProfile,
    browser: CookieImportBrowserId,
    sourceProfile: string,
    siteInput: string | undefined,
    actor: EventActorValue | undefined,
  ): Promise<BrowserProfilesResult> {
    const site = siteInput === undefined ? undefined : normalizeImportSite(siteInput);
    if (siteInput !== undefined && site === undefined) {
      return refused("invalid", "Enter a website like example.com.");
    }
    const siteOnly = site !== undefined;
    if (browser === "safari") {
      if (sourceProfile !== "default" || store.importSafariCookies === undefined) {
        return refused("source-not-found", IMPORT_REFUSALS["source-not-found"]);
      }
      let result: Awaited<ReturnType<NonNullable<typeof store.importSafariCookies>>>;
      try {
        result = await store.importSafariCookies(profile, site);
      } catch {
        return refused("profile-unavailable", "The cookies could not be added to this profile.");
      }
      if (result.status === "refused") {
        return refused(result.reason, IMPORT_REFUSALS[result.reason]);
      }
      this.#journalImported(
        profile,
        browser,
        sourceProfile,
        result.imported,
        result.skipped,
        siteOnly,
        actor,
      );
      return decodeBrowserProfilesResult({
        kind: "browser-cookies-imported",
        profile,
        browser,
        sourceProfile,
        imported: result.imported,
        skipped: result.skipped,
        ...(siteOnly ? { siteOnly } : {}),
      });
    }
    const reader = this.#options.cookieReader;
    if (reader === undefined) {
      return refused("source-not-found", "This Mac has no other browser to import cookies from.");
    }
    const read = await reader.read(browser, sourceProfile, site);
    if (read.status === "refused") return refused(read.reason, IMPORT_REFUSALS[read.reason]);
    let imported = 0;
    let skipped = read.skipped;
    try {
      for (let start = 0; start < read.cookies.length; start += MAX_COOKIES_PER_IMPORT_BATCH) {
        const batch = await store.importCookies(
          profile,
          read.cookies.slice(start, start + MAX_COOKIES_PER_IMPORT_BATCH),
        );
        imported += batch.imported;
        skipped += batch.skipped;
      }
    } catch {
      // Whatever arrived before the failure is in the profile and is recorded.
      if (imported > 0)
        this.#journalImported(profile, browser, sourceProfile, imported, skipped, siteOnly, actor);
      return refused("profile-unavailable", "The cookies could not be added to this profile.");
    }
    this.#journalImported(profile, browser, sourceProfile, imported, skipped, siteOnly, actor);
    return decodeBrowserProfilesResult({
      kind: "browser-cookies-imported",
      profile,
      browser,
      sourceProfile,
      imported,
      skipped,
      ...(siteOnly ? { siteOnly } : {}),
    });
  }

  #journalImported(
    profile: StoredBrowserProfile,
    browser: CookieImportBrowserId,
    sourceProfile: string,
    imported: number,
    skipped: number,
    siteOnly: boolean,
    actor: EventActorValue | undefined,
  ): void {
    this.#append(
      BROWSER_PROFILE_EVENT_NAMES.cookiesImported,
      decodeBrowserCookiesImported({
        kind: "browser-cookies-imported",
        profile,
        browser,
        sourceProfile,
        imported,
        skipped,
        ...(siteOnly ? { siteOnly } : {}),
      }),
      actor,
    );
  }

  async #list(
    store: NonNullable<BrowserRuntimePort["profiles"]>,
    includeSizes?: boolean,
  ): Promise<BrowserProfilesResult> {
    let stored;
    try {
      stored = await (includeSizes === undefined ? store.list() : store.list(includeSizes));
    } catch {
      return refused("profile-unavailable", "The Browser profiles could not be read.");
    }
    return this.#summaries(stored);
  }

  #summaries(
    stored: Awaited<ReturnType<NonNullable<BrowserRuntimePort["profiles"]>["list"]>>,
  ): BrowserProfilesResult {
    const summaries: BrowserProfileSummary[] = [];
    // The Personal profile is always listed, so a person can see it exists
    // before they have signed in to anything.
    const personal = stored.find((entry) => entry.profile.kind === "personal");
    summaries.push({
      profile: { kind: "personal" },
      label: "Personal",
      sizeBytes: personal?.sizeBytes ?? 0,
    });
    for (const entry of stored) {
      if (entry.profile.kind === "account") {
        if (entry.label === undefined)
          return refused(
            "profile-unavailable",
            "A named account profile has no readable local label.",
          );
        summaries.push({ profile: entry.profile, label: entry.label, sizeBytes: entry.sizeBytes });
        continue;
      }
      if (entry.profile.kind !== "project") continue;
      summaries.push({
        profile: entry.profile,
        label: this.#projectLabel(entry.profile.projectId),
        sizeBytes: entry.sizeBytes,
      });
    }
    return decodeBrowserProfilesResult({ kind: "browser-profiles", profiles: summaries });
  }

  async #clear(
    store: NonNullable<BrowserRuntimePort["profiles"]>,
    profile: StoredBrowserProfile,
    scope: BrowserProfileClearScope,
    actor: EventActorValue | undefined,
  ): Promise<BrowserProfilesResult> {
    try {
      await this.#options.closePages(profile);
      await store.clear(profile, scope);
    } catch {
      return refused("profile-unavailable", "The profile could not be cleared.");
    }
    const passkeyCleanup =
      scope === "all" ? await this.#cleanupPasskeys(store, profile) : undefined;
    this.#journalCleared(profile, scope, actor, passkeyCleanup);
    return decodeBrowserProfilesResult({
      kind: "browser-profile-cleared",
      profile,
      scope,
      ...(passkeyCleanup === undefined ? {} : { passkeyCleanup }),
    });
  }

  /**
   * Removes a Project's profile store with the Project's other data, when the
   * person's confirmed purge erases that Project. It closes the profile's pages,
   * clears everything the desktop app kept, cleans up any profile-scoped
   * passkey state, and journals the clear like a sign out. Without the desktop
   * app running there is nothing to clear here; the store stays and Settings
   * lists it as a Project that no longer exists, where the person can sign out
   * of it.
   */
  async eraseProject(projectId: ProjectId): Promise<void> {
    const store = this.#options.runtime.profiles;
    if (store === undefined || (await this.#options.runtime.nativeAvailable?.()) !== true) return;
    const profile: StoredBrowserProfile = { kind: "project", projectId };
    try {
      await this.#options.closePages(profile);
      await store.clear(profile, "all");
    } catch {
      // The purge itself is done; a store that would not clear stays listed.
      return;
    }
    const passkeyCleanup = await this.#cleanupPasskeys(store, profile);
    try {
      this.#journalCleared(profile, "all", undefined, passkeyCleanup);
    } catch {
      // The purge itself is done; journal failure does not fail Project erasure.
    }
  }

  async #cleanupPasskeys(
    store: NonNullable<BrowserRuntimePort["profiles"]>,
    profile: StoredBrowserProfile,
  ): Promise<BrowserProfilePasskeyCleanupStatus | undefined> {
    const clean = this.#options.cleanupPasskeys ?? store.clearPasskeys;
    if (clean === undefined) return undefined;
    try {
      const outcome = await clean(profile);
      return outcome.status;
    } catch {
      // Profile storage was already removed; record the passkey cleanup failure
      // honestly rather than pretending cleanup completed or failing silently.
      return "partial-failure";
    }
  }

  #projectLabel(projectId: ProjectId): string {
    const project = this.#options.readProject(projectId);
    return project === undefined ? "A Project that no longer exists" : project.name;
  }

  #journalCleared(
    profile: StoredBrowserProfile,
    scope: BrowserProfileClearScope,
    actor?: EventActorValue,
    passkeyCleanup?: BrowserProfilePasskeyCleanupStatus,
  ): void {
    this.#append(
      BROWSER_PROFILE_EVENT_NAMES.cleared,
      decodeBrowserProfileCleared({
        kind: "browser-profile-cleared",
        profile,
        scope,
        ...(passkeyCleanup === undefined ? {} : { passkeyCleanup }),
      }),
      actor,
    );
  }

  // A purge's erase names the service's own actor; a person's change names
  // who asked.
  #append(eventName: string, payload: unknown, actor: EventActorValue = this.#options.actor): void {
    this.#options.journal.append({
      aggregate: {
        aggregateType: BROWSER_PROFILE_AGGREGATE,
        aggregateId: decodeAggregateId(this.#options.uuid()),
      },
      expectedVersion: decodeAggregateVersion(0),
      events: [
        {
          eventId: decodeEventId(this.#options.uuid()),
          eventName: decodeEventName(eventName),
          eventVersion: 1,
          correlationId: decodeCorrelationId(this.#options.uuid()),
          actor: decodeEventActor(actor),
          occurredAt: decodeTimestamp(this.#options.clock()),
          payload,
        },
      ],
    });
  }
}

function refused(
  reason: Extract<BrowserProfilesResult, { kind: "browser-profiles-refused" }>["reason"],
  message: string,
): BrowserProfilesResult {
  return { kind: "browser-profiles-refused", reason, message };
}
