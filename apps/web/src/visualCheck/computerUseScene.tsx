import type { DesktopPaneAnswer, DesktopPaneRequest } from "@octant/contracts/desktop-lease";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import { HostPlatformContext } from "../platform";
import { SettingsView } from "../shell/SettingsView";

const noop = () => {};

/** What the computer says about its disposable desktops, as it is set up fresh. */
const DESKTOPS = {
  request: async (sent: DesktopPaneRequest): Promise<DesktopPaneAnswer> => {
    if (sent.kind === "spend")
      return { status: "spend", summary: { month: "2026-08", spentUsdCents: 0 } };
    if (sent.kind === "recipe-providers") return { status: "recipe-providers", providers: [] };
    return {
      status: "lease-settings",
      settings: { confirmBilledDesktops: true, leasesPerThread: 2, hostLocalLeasesPerHost: 2 },
    };
  },
};

/**
 * Settings › Computer use on a Linux computer, which cannot use its own apps
 * and still holds disposable desktops, with the switch on or off.
 */
export function ComputerUseOnLinuxScene(props: { readonly enabled: boolean }) {
  const settings = defaultShellSettings();
  return (
    <HostPlatformContext.Provider value="linux">
      <SettingsView
        desktopPaneClient={DESKTOPS}
        initialDeepLink={{ section: "computer-use" }}
        nativeBoundsAvailable
        onResetLayout={noop}
        onResetNativeBounds={noop}
        onSearchChange={noop}
        onSettingsChange={noop}
        search=""
        settings={{
          ...settings,
          computerUse: { ...settings.computerUse, enabled: props.enabled },
        }}
        sidebarVibrancySupported
      />
    </HostPlatformContext.Provider>
  );
}
