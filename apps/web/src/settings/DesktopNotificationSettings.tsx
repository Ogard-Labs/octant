import { useEffect, useState } from "react";
import {
  modeShowsBanners,
  useDesktopNotificationMode,
  useInAppNotices,
  writeDesktopNotificationMode,
  writeInAppNotices,
  type DesktopNotificationMode,
} from "../notifications/desktopNotificationMode";
import { browserRefusesBanners } from "../notifications/browserAttentionNotification";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { SettingRow, SettingsSection, SettingsStateWord } from "./primitives";

const MODE_OPTIONS: ReadonlyArray<{
  readonly id: DesktopNotificationMode;
  readonly label: string;
}> = [
  { id: "banner", label: "Banner" },
  { id: "sound", label: "Sound" },
  { id: "banner-and-sound", label: "Banner and sound" },
  { id: "off", label: "Off" },
];

function isMode(value: string): value is DesktopNotificationMode {
  return MODE_OPTIONS.some((option) => option.id === value);
}

/** What the browser says of its notification permission; absent where it has none. */
function browserPermission(): NotificationPermission | undefined {
  try {
    return typeof Notification === "undefined" ? undefined : Notification.permission;
  } catch {
    return undefined;
  }
}

/**
 * How every banner reaches the person on this device, and whether an event
 * shows a notice in the window while it is in front. Both are kept on this
 * device only. In a browser, a mode with banners asks the browser's
 * permission from the person's own click.
 */
export function DesktopNotificationSettings(props: {
  /** The desktop app's bridge shows banners itself; a browser uses its own. */
  readonly desktopApp: boolean;
  readonly focusedSetting?: string | undefined;
}) {
  const mode = useDesktopNotificationMode(props.desktopApp);
  const inAppNotices = useInAppNotices();
  const [permission, setPermission] = useState(browserPermission);
  // Probed once, when the row is drawn; a later look reads only what a banner
  // attempt has since recorded.
  const [refused, setRefused] = useState(
    () => !props.desktopApp && browserRefusesBanners({ probe: true }),
  );
  // The person may allow or block notifications in the browser's own site
  // settings; the row says what the browser says when they come back.
  useEffect(() => {
    if (props.desktopApp) return;
    const reread = () => {
      setPermission(browserPermission());
      setRefused(browserRefusesBanners());
    };
    window.addEventListener("focus", reread);
    return () => window.removeEventListener("focus", reread);
  }, [props.desktopApp]);
  const canNotify = props.desktopApp || permission !== undefined;
  const choose = (next: DesktopNotificationMode) => {
    writeDesktopNotificationMode(next);
    if (props.desktopApp || !modeShowsBanners(next) || permission !== "default") return;
    try {
      void Notification.requestPermission()
        .then(setPermission)
        .catch(() => setPermission(browserPermission()));
    } catch {
      setPermission(browserPermission());
    }
  };
  const blocked =
    !props.desktopApp && !refused && permission === "denied" && modeShowsBanners(mode);
  return (
    <SettingsSection title="Desktop notifications">
      <div className="setgroup">
        <SettingRow
          description="How you hear when a thread finishes, fails, needs you or reaches a usage limit."
          more="Follow-ups that are due count too. With sound chosen, it also plays while the window is in front: one sound for a finished turn, another for anything that needs you. The Inbox and the waiting count stay as they are."
          focused={props.focusedSetting === "desktop-notifications"}
          // Named for what it chooses: under the section's own title the row
          // read "Desktop notifications" twice.
          label="Banners and sound"
          scope="app"
          settingId="desktop-notifications"
        >
          {canNotify ? (
            <OctantSelectField
              aria-label="Desktop notifications"
              id="desktop-notifications"
              onValueChange={(value) => {
                if (isMode(value)) choose(value);
              }}
              options={MODE_OPTIONS}
              value={mode}
            />
          ) : (
            <SettingsStateWord tone="off">Not in this browser</SettingsStateWord>
          )}
        </SettingRow>
        {refused && canNotify ? (
          <p className="settings-section-line" role="status">
            This browser cannot show Octant&apos;s banners, so Banner shows nothing here. Sound
            still works.
          </p>
        ) : null}
        {blocked ? (
          <p className="settings-section-line" role="status">
            This browser blocks notifications for this page, so it shows no banners. Sound still
            works.
          </p>
        ) : null}
        <SettingRow
          description="Shows a notice in this window for a thread you are not looking at."
          more="Only while the window is in front. With another app in front, Banners and sound decides what you get."
          focused={props.focusedSetting === "desktop-notifications-in-app"}
          label="Show notices in the app"
          scope="app"
          settingId="desktop-notifications-in-app"
        >
          <OctantSwitch
            checked={inAppNotices}
            label="Show notices in the app"
            onCheckedChange={writeInAppNotices}
          />
        </SettingRow>
      </div>
    </SettingsSection>
  );
}
