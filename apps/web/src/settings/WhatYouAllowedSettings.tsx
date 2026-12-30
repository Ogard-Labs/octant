import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import { ANY_BROWSER_ORIGIN } from "@octant/contracts/browser-automation";
import type { RememberedBrowserProfileSite, ShellSettings } from "@octant/contracts/shell";
import { browserProfileKey } from "@octant/domain";
import { useState } from "react";
import { RememberedToolApprovalsPanel } from "../extensions/RememberedToolApprovalsPanel";
import { OctantButton } from "../ui/base/OctantButton";
import { SettingRow, SettingsFold, SettingsSection, SettingsState } from "./primitives";

export interface WhatYouAllowedSettingsProps {
  readonly settings: ShellSettings;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => Promise<boolean> | boolean | void;
  /** Absent where this window has no extension catalog. */
  readonly extensionClient: ExtensionClient | undefined;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly focusedSetting?: string | undefined;
  /** Open the page that keeps the approvals of its own tool. */
  readonly onOpenComputerUse: () => void;
  readonly onOpenBrowser: () => void;
}

/** "2 apps and 1 Project"; empty when nothing of either kind is remembered. */
function countWords(
  parts: ReadonlyArray<{ readonly count: number; readonly one: string; readonly many: string }>,
): string {
  return parts
    .filter((part) => part.count > 0)
    .map((part) => (part.count === 1 ? `1 ${part.one}` : `${String(part.count)} ${part.many}`))
    .join(" and ");
}

/**
 * Settings › Permissions opens here: everything an agent may do again without
 * asking, because a person once said so. Websites and tools are listed and
 * taken back in place; Computer use and Browser keep the approvals of their
 * own tools, so a row says how many there are and opens that page. Taking an
 * approval back narrows what an agent may do, so it runs at once.
 */
export function WhatYouAllowedSettings(props: WhatYouAllowedSettingsProps) {
  const { settings } = props;
  const desktop = countWords([
    { count: settings.rememberedComputerUseApps.length, one: "app", many: "apps" },
    {
      count: settings.rememberedDesktopFileTransfers.length,
      one: "Project for desktop files",
      many: "Projects for desktop files",
    },
  ]);
  const transfers = countWords([
    {
      count: settings.rememberedBrowserTransfers.length,
      one: "upload or download",
      many: "uploads and downloads",
    },
  ]);
  return (
    <SettingsSection
      description="What agents may do again without asking, because you chose to always allow it."
      title="What you have allowed"
    >
      <div className="setgroup">
        <RememberedWebsites
          focusedSetting={props.focusedSetting}
          onForget={(origin) =>
            props.onSettingsChange({
              rememberedBrowserOrigins: settings.rememberedBrowserOrigins.filter(
                (entry) => entry !== origin,
              ),
            })
          }
          onForgetProfileSite={(site) =>
            props.onSettingsChange({
              rememberedBrowserProfileSites: settings.rememberedBrowserProfileSites.filter(
                (entry) =>
                  entry.origin !== site.origin ||
                  browserProfileKey(entry.profile) !== browserProfileKey(site.profile),
              ),
            })
          }
          origins={settings.rememberedBrowserOrigins}
          profileSites={settings.rememberedBrowserProfileSites}
          projectNames={props.projectNames}
        />
        {props.extensionClient === undefined ? null : (
          <RememberedToolApprovalsPanel
            client={props.extensionClient}
            focusedSetting={props.focusedSetting}
            projectNames={props.projectNames}
          />
        )}
        <SettingRow
          description={desktop === "" ? "None remembered." : `${desktop} remembered.`}
          label="Apps and desktop files"
          scope="host"
          settingId="allowed-computer-use"
        >
          <OctantButton
            onClick={props.onOpenComputerUse}
            size="sm"
            type="button"
            variant="secondary"
          >
            Open Computer use
          </OctantButton>
        </SettingRow>
        <SettingRow
          description={
            transfers === ""
              ? "No uploads or downloads are remembered."
              : `${transfers} remembered.`
          }
          label="Browser files and automations"
          more="Automations that may use Browser without asking are listed there too."
          scope="host"
          settingId="allowed-browser"
        >
          <OctantButton onClick={props.onOpenBrowser} size="sm" type="button" variant="secondary">
            Open Browser
          </OctantButton>
        </SettingRow>
      </div>
    </SettingsSection>
  );
}

/**
 * Sites a thread's Browser may open without asking, granted with "Always
 * allow" on its approval prompt. Forgetting an origin makes the next open ask
 * again; browsing contexts already open keep their grant.
 */
function RememberedWebsites(props: {
  readonly origins: ReadonlyArray<string>;
  /** Sites remembered for one signed-in profile; the profile is shown beside each. */
  readonly profileSites: ReadonlyArray<RememberedBrowserProfileSite>;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly onForget: (origin: string) => Promise<boolean> | boolean | void;
  readonly onForgetProfileSite: (
    site: RememberedBrowserProfileSite,
  ) => Promise<boolean> | boolean | void;
  readonly focusedSetting?: string | undefined;
}) {
  const [forgetting, setForgetting] = useState<string>();
  const forget = async (origin: string) => {
    setForgetting(origin);
    try {
      await props.onForget(origin);
    } finally {
      setForgetting(undefined);
    }
  };
  const forgetProfileSite = async (site: RememberedBrowserProfileSite) => {
    const key = `${browserProfileKey(site.profile)}\0${site.origin}`;
    setForgetting(key);
    try {
      await props.onForgetProfileSite(site);
    } finally {
      setForgetting(undefined);
    }
  };
  const count = props.origins.length + props.profileSites.length;
  return (
    // Sites the Browser may open without asking are authority, so any
    // remembered one opens the fold; the closed line still counts them.
    <SettingsFold
      defaultOpen={count > 0}
      state={
        count === 0
          ? "None remembered"
          : count === 1
            ? "1 site always allowed"
            : `${count} sites always allowed`
      }
      // With no site to land on, a link to them lands on the fold.
      {...(count === 0
        ? {
            focused: props.focusedSetting === "browser-site-approvals",
            settingId: "browser-site-approvals",
          }
        : {})}
      title="Remembered websites"
    >
      {/* The closed line already says none are remembered, so an empty list
          is one line on how a site gets there. */}
      {count === 0 ? (
        <SettingsState kind="empty">
          Choose “Always allow” when Browser asks and the site is listed here.
        </SettingsState>
      ) : (
        <p className="oct-meta">
          You chose “Always allow” or “Allow all sites in this profile” when Browser asked. Forget
          one and Browser asks you again next time.
        </p>
      )}
      {count === 0 ? null : (
        <div className="setgroup">
          {props.profileSites.map((site, index) => {
            const key = `${browserProfileKey(site.profile)}\0${site.origin}`;
            const profileName =
              site.profile.kind === "personal"
                ? "Personal profile"
                : site.profile.kind === "account"
                  ? `Account ${String(site.profile.profileId).slice(0, 8)} profile`
                  : `${props.projectNames.get(String(site.profile.projectId)) ?? "Project"} profile`;
            // "Allow all sites in this profile" is stored as the any-site entry.
            const everySite = site.origin === ANY_BROWSER_ORIGIN;
            return (
              <SettingRow
                description={
                  everySite
                    ? `Browser acts as you on every site in the ${profileName}, without asking.`
                    : `Browser acts as you on this site in the ${profileName}, without asking.`
                }
                // Every site shares one setting, so a link lands on the first.
                focused={props.focusedSetting === "browser-site-approvals" && index === 0}
                key={key}
                label={`${everySite ? "All sites" : site.origin} · ${profileName}`}
                scope="host"
                settingId="browser-site-approvals"
              >
                <OctantButton
                  disabled={forgetting === key}
                  onClick={() => void forgetProfileSite(site)}
                  size="sm"
                  type="button"
                  variant="secondary"
                >
                  Forget
                </OctantButton>
              </SettingRow>
            );
          })}
          {props.origins.map((origin, index) => (
            <SettingRow
              description="Browser opens this site without asking."
              focused={
                props.focusedSetting === "browser-site-approvals" &&
                index === 0 &&
                props.profileSites.length === 0
              }
              key={origin}
              label={origin}
              scope="host"
              settingId="browser-site-approvals"
            >
              <OctantButton
                disabled={forgetting === origin}
                onClick={() => void forget(origin)}
                size="sm"
                type="button"
                variant="secondary"
              >
                Forget
              </OctantButton>
            </SettingRow>
          ))}
        </div>
      )}
    </SettingsFold>
  );
}
