import { lazy, Suspense, useState } from "react";
import { DEFAULT_THEME_SETTINGS } from "@octant/contracts/theme";
import { AppUpdateSettings } from "../settings/AppUpdateSettings";
import { SettingsSection } from "../settings/primitives";
import { FilesClosePrompt } from "../checkout/FilesClosePrompt";
import { confirmFilesClose } from "../checkout/filesCloseGuard";
import type { PairedDesktopBridge } from "../shell/hostBridge";
import { useDesktopFilesClose } from "../checkout/useDesktopFilesClose";
import { ThemeSettingsProvider } from "../theme/ThemeSettingsProvider";
import { ThemeTypographyProvider } from "../theme/TypographyProvider";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { PairedComputersSettingsSection } from "./PairedComputersSettingsSection";
import {
  HostFederationStackContext,
  useHostFederationLifecycle,
} from "./useHostFederationLifecycle";
import "../styles/settings.css";

const RemoteShellView = lazy(async () => ({
  default: (await import("../remote/RemoteShellView")).RemoteShellView,
}));

/** This shell has no loopback client. The selected computer's authenticated
 * bridge remains responsible for every request, including after reconnect. */
export default function PairedDesktop({ bridge }: { readonly bridge: PairedDesktopBridge }) {
  useDesktopFilesClose(bridge);
  const stack = useHostFederationLifecycle(bridge, true);
  const [selected, setSelected] = useState<string>();
  const host = selected === undefined ? undefined : stack?.transports.get(selected);
  const back = () => {
    void confirmFilesClose().then((accepted) => {
      if (accepted) setSelected(undefined);
    });
  };
  return (
    <ThemeSettingsProvider rememberMode={false} settings={DEFAULT_THEME_SETTINGS}>
      <ThemeTypographyProvider typography={DEFAULT_THEME_SETTINGS.typography}>
        <HostFederationStackContext.Provider value={stack}>
          {host?.bridge && host.origin ? (
            <main className="paired-desktop">
              <header className="paired-desktop__switch">
                <OctantButton size="sm" variant="secondary" type="button" onClick={back}>
                  Computers
                </OctantButton>
                <strong>{host.displayName}</strong>
              </header>
              <Suspense fallback={<OctantEmpty state="loading" title="Opening workspace" />}>
                <RemoteShellView
                  key={host.hostId}
                  pairedDesktop
                  bridge={host.bridge}
                  origin={host.origin}
                  onReset={back}
                />
              </Suspense>
            </main>
          ) : (
            <main className="settings-view settings-view--paired">
              <div className="settings-view__content-inner">
                <PairedComputersSettingsSection bridge={bridge} onOpenComputer={setSelected} />
                <SettingsSection title="Updates on this computer">
                  <AppUpdateSettings pairedClient={bridge} />
                </SettingsSection>
              </div>
            </main>
          )}
          <FilesClosePrompt />
        </HostFederationStackContext.Provider>
      </ThemeTypographyProvider>
    </ThemeSettingsProvider>
  );
}
