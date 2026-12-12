import type { BrowserAutomationClient } from "@octant/client-runtime/browser-automation-client";
import type {
  BrowserProfileSummary,
  CookieImportBrowserId,
  CookieImportSource,
} from "@octant/contracts/browser-profiles";
import { useEffect, useState } from "react";
import type { OctantHostBridge } from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import "./browser-cookie-import.css";

export interface BrowserCookieImportDialogProps {
  readonly client: Pick<BrowserAutomationClient, "manageProfiles">;
  readonly profile: BrowserProfileSummary;
  /** Pre-fills "One website only" when opened from an active Browser page. */
  readonly initialSite?: string | undefined;
  /** Native macOS helpers for opening Full Disk Access settings and revealing the app. */
  readonly hostBridge?: Pick<OctantHostBridge, "openFullDiskAccessSettings" | "revealAppInFinder">;
  readonly onClose: (outcome: string | undefined) => void;
}

type Sources =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly sources: ReadonlyArray<CookieImportSource> }
  | { readonly kind: "unavailable"; readonly message: string };

const FIREFOX_FAMILY = new Set<CookieImportBrowserId>(["firefox", "zen", "librewolf"]);

function descriptionFor(
  chosen: CookieImportSource | undefined,
  needsFullDiskAccess: boolean,
): string {
  if (needsFullDiskAccess) {
    return "Octant can copy sites you are already signed in to in Safari into this profile, only on this Mac and only when you ask. macOS requires Full Disk Access before Octant can read Safari’s cookie store.";
  }
  if (chosen?.browser === "safari") {
    return "Octant copies Safari’s cookies into this profile, only now and only on this Mac, and sends them nowhere. To bring only one website’s sign-in, choose “One website only”: Octant then imports just that site’s cookies and its parent domains’.";
  }
  if (chosen !== undefined && FIREFOX_FAMILY.has(chosen.browser)) {
    return "Pick a browser on this Mac and one of its profiles. Octant copies that profile’s cookies into this profile, only now and only on this Mac, and sends them nowhere. To bring only one website’s sign-in, choose “One website only”: Octant then imports just that site’s cookies and its parent domains’.";
  }
  return "Pick a browser on this Mac and one of its profiles. Octant copies that profile’s cookies into this profile, only now and only on this Mac, and sends them nowhere. macOS will ask you to allow access to the browser’s cookie key; if you decline, nothing is imported. To bring only one website’s sign-in, choose “One website only”: Octant then imports just that site’s cookies and its parent domains’.";
}

/**
 * Copies one browser profile's cookies into one Octant profile, on the person's
 * pick. Nothing is read until Import is pressed: the lists show browser and
 * profile names only. Chromium-family browsers trigger macOS's own Keychain
 * prompt; Safari guides the person through optional macOS Full Disk Access.
 */
export function BrowserCookieImportDialog(props: BrowserCookieImportDialogProps) {
  const { client } = props;
  const manage = client.manageProfiles;
  const trimmedInitialSite = props.initialSite?.trim() ?? "";
  const [sources, setSources] = useState<Sources>({ kind: "loading" });
  const [browser, setBrowser] = useState("");
  const [sourceProfile, setSourceProfile] = useState("");
  const [scope, setScope] = useState<"profile" | "site">(
    trimmedInitialSite === "" ? "profile" : "site",
  );
  const [site, setSite] = useState(trimmedInitialSite);
  const [fdaRequiredFor, setFdaRequiredFor] = useState<string>();
  const [pending, setPending] = useState(false);

  const openFullDiskAccessSettings =
    props.hostBridge?.openFullDiskAccessSettings ?? window.octantHost?.openFullDiskAccessSettings;
  const revealAppInFinder =
    props.hostBridge?.revealAppInFinder ?? window.octantHost?.revealAppInFinder;

  useEffect(() => {
    let current = true;
    if (manage === undefined) {
      setSources({ kind: "unavailable", message: "Importing is not available here." });
      return undefined;
    }
    manage
      .call(client, { kind: "import-sources" })
      .then((result) => {
        if (!current) return;
        if (result.kind === "browser-cookie-sources") {
          setSources({ kind: "ready", sources: result.sources });
          const first =
            result.sources.find((entry) => entry.access !== "full-disk-access-required") ??
            result.sources[0];
          setBrowser(first?.browser ?? "");
          setSourceProfile(first?.profiles[0]?.id ?? "");
        } else {
          setSources({
            kind: "unavailable",
            message:
              result.kind === "browser-profiles-refused"
                ? result.message
                : "Importing is not available here.",
          });
        }
      })
      .catch(() => {
        if (current) setSources({ kind: "unavailable", message: "Importing is unavailable." });
      });
    return () => {
      current = false;
    };
  }, [client, manage]);

  const chosen =
    sources.kind === "ready" ? sources.sources.find((s) => s.browser === browser) : undefined;
  const needsFullDiskAccess =
    chosen !== undefined &&
    (chosen.access === "full-disk-access-required" || fdaRequiredFor === chosen.browser);
  const ready =
    chosen !== undefined &&
    !needsFullDiskAccess &&
    sourceProfile !== "" &&
    (scope === "profile" || site.trim() !== "");

  async function importCookies(): Promise<void> {
    if (needsFullDiskAccess) {
      if (openFullDiskAccessSettings !== undefined) {
        await openFullDiskAccessSettings().catch(() => undefined);
      }
      return;
    }
    if (manage === undefined || chosen === undefined) return;
    setPending(true);
    let outcome: string;
    try {
      const result = await manage.call(client, {
        kind: "import-cookies",
        profile: props.profile.profile,
        browser: chosen.browser,
        sourceProfile,
        ...(scope === "site" ? { site: site.trim() } : {}),
      });
      if (
        result.kind === "browser-profiles-refused" &&
        result.reason === "full-disk-access-required"
      ) {
        setFdaRequiredFor(chosen.browser);
        setPending(false);
        return;
      }
      outcome =
        result.kind === "browser-cookies-imported"
          ? `Imported ${String(result.imported)} cookies${
              result.siteOnly === true ? " for that site" : ""
            } from ${chosen.label} into ${props.profile.label}${
              result.skipped > 0 ? ` (${String(result.skipped)} left behind)` : ""
            }.`
          : result.kind === "browser-profiles-refused"
            ? result.message
            : "Nothing was imported.";
    } catch {
      outcome = "Nothing was imported.";
    }
    setPending(false);
    props.onClose(outcome);
  }

  return (
    <OctantConfirmDialog
      cancelLabel={needsFullDiskAccess ? "Not now" : "Cancel"}
      confirmDisabled={needsFullDiskAccess ? openFullDiskAccessSettings === undefined : !ready}
      confirmLabel={needsFullDiskAccess ? "Open System Settings" : "Import"}
      details={
        sources.kind === "ready" && sources.sources.length > 0 ? (
          <div className="host-settings__controls">
            <OctantSelectField
              aria-label="Browser to import from"
              onValueChange={(value) => {
                setBrowser(value);
                setFdaRequiredFor(undefined);
                setSourceProfile(
                  sources.sources.find((source) => source.browser === value)?.profiles[0]?.id ?? "",
                );
              }}
              options={sources.sources.map((source) => ({
                id: source.browser,
                label: source.label,
              }))}
              value={browser}
            />
            {needsFullDiskAccess ? (
              <div className="browser-cookie-import__fda">
                <ol className="browser-cookie-import__steps">
                  <li>
                    Open <strong>System Settings</strong> › Privacy &amp; Security › Full Disk
                    Access.
                  </li>
                  <li>
                    Switch on <strong>Octant</strong>. If it is not listed, reveal it in Finder and
                    drag it in.
                    {revealAppInFinder === undefined ? null : (
                      <div className="browser-cookie-import__step-action">
                        <OctantButton
                          onClick={() => void revealAppInFinder().catch(() => undefined)}
                          size="sm"
                          type="button"
                          variant="secondary"
                        >
                          Show app in Finder
                        </OctantButton>
                      </div>
                    )}
                  </li>
                  <li>Quit and reopen Octant, then import from Safari again.</li>
                </ol>
                <p className="browser-cookie-import__footnote">
                  Full Disk Access is a broad macOS permission that reaches beyond Safari. It is
                  optional, and Octant reads Safari’s cookies only when you ask.
                </p>
              </div>
            ) : (
              <>
                <OctantSelectField
                  aria-label="Profile to import from"
                  onValueChange={setSourceProfile}
                  options={(chosen?.profiles ?? []).map((profile) => ({
                    id: profile.id,
                    label: profile.label,
                  }))}
                  value={sourceProfile}
                />
                <OctantSelectField
                  aria-label="What to import"
                  onValueChange={(value) => setScope(value === "site" ? "site" : "profile")}
                  options={[
                    { id: "profile", label: "All cookies in this profile" },
                    { id: "site", label: "One website only" },
                  ]}
                  value={scope}
                />
                {scope === "site" ? (
                  <OctantInput
                    aria-label="Website to import cookies for"
                    autoComplete="off"
                    onChange={(event) => setSite(event.target.value)}
                    placeholder="github.com"
                    spellCheck={false}
                    value={site}
                  />
                ) : null}
              </>
            )}
          </div>
        ) : (
          <p>
            {sources.kind === "loading"
              ? "Looking for browsers on this Mac…"
              : sources.kind === "unavailable"
                ? sources.message
                : "No other browser with cookies was found on this Mac."}
          </p>
        )
      }
      onCancel={() => props.onClose(undefined)}
      onConfirm={() => void importCookies()}
      pending={pending}
      title={`Import cookies into ${props.profile.label}`}
    >
      {descriptionFor(chosen, needsFullDiskAccess)}
    </OctantConfirmDialog>
  );
}
