import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type {
  BrowserProfileSummary,
  CookieImportBrowserId,
} from "@octant/contracts/browser-profiles";
import {
  forgetCookieImport,
  rememberCookieImport,
  rememberedCookieImport,
} from "./cookieImportMemory";

export interface BrowserCookieImportRequest {
  readonly client: Pick<BrowserAutomationClient, "manageProfiles">;
  /** The Octant profile that receives the cookies. */
  readonly into: BrowserProfileSummary;
  readonly browser: CookieImportBrowserId;
  readonly browserLabel: string;
  readonly sourceProfile: string;
  readonly sourceProfileLabel: string;
  /** One website only, when given. It goes to the host and is remembered nowhere. */
  readonly site?: string;
}

export type BrowserCookieImportAttempt =
  /** macOS keeps that browser's cookies behind Full Disk Access; the dialog says how to grant it. */
  | { readonly kind: "full-disk-access-required" }
  /** The import ran, or was refused: `outcome` is the sentence the person reads. */
  | { readonly kind: "finished"; readonly imported: boolean; readonly outcome: string };

const NOTHING_IMPORTED = "Nothing was imported.";

/**
 * Copies one browser profile's cookies into one Octant profile, once, because
 * the person asked for it in this window: from the import dialog, or by
 * repeating the profile's last import. A source that worked is remembered for
 * the next time; one that is no longer on this Mac is forgotten.
 */
export async function importBrowserCookies(
  request: BrowserCookieImportRequest,
): Promise<BrowserCookieImportAttempt> {
  const { client, into } = request;
  const manage = client.manageProfiles;
  if (manage === undefined) return { kind: "finished", imported: false, outcome: NOTHING_IMPORTED };
  try {
    const result = await manage.call(client, {
      kind: "import-cookies",
      profile: into.profile,
      browser: request.browser,
      sourceProfile: request.sourceProfile,
      ...(request.site === undefined ? {} : { site: request.site }),
    });
    if (result.kind === "browser-cookies-imported") {
      rememberCookieImport(into.profile, {
        browser: request.browser,
        browserLabel: request.browserLabel,
        sourceProfile: request.sourceProfile,
        sourceProfileLabel: request.sourceProfileLabel,
        whole: request.site === undefined,
      });
      return {
        kind: "finished",
        imported: true,
        outcome: `Imported ${String(result.imported)} cookies${
          result.siteOnly === true ? " for that site" : ""
        } from ${request.browserLabel} into ${into.label}${
          result.skipped > 0 ? ` (${String(result.skipped)} left behind)` : ""
        }.`,
      };
    }
    if (result.kind !== "browser-profiles-refused") {
      return { kind: "finished", imported: false, outcome: NOTHING_IMPORTED };
    }
    if (result.reason === "full-disk-access-required") {
      return { kind: "full-disk-access-required" };
    }
    const remembered = rememberedCookieImport(into.profile);
    if (
      result.reason === "source-not-found" &&
      remembered?.browser === request.browser &&
      remembered.sourceProfile === request.sourceProfile
    ) {
      forgetCookieImport(into.profile);
    }
    return { kind: "finished", imported: false, outcome: result.message };
  } catch {
    return { kind: "finished", imported: false, outcome: NOTHING_IMPORTED };
  }
}
