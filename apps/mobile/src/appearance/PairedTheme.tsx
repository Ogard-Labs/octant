import { decodeHostAnswer } from "@octant/contracts";
import { CUSTOM_THEME_PRESET_ID, ThemeBootstrap } from "@octant/contracts/theme";
import { getThemePreset } from "@octant/theme";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { PairedPalette, useTheme } from "../../design-system/theme";
import type { MobileHostRegistration } from "../hosts/HostRegistry";
import { usePolledResource } from "../runtime/usePolledResource";
import { useMobileSession } from "../session/MobileSessionContext";
import { ListRow, ListSection } from "../ui/NativeChrome";
import { useAppearance } from "./AppearanceContext";
import { t } from "../language/translate";

// A computer paired again under its old name or host ID is a new choice.
function pairing(host: MobileHostRegistration) {
  return JSON.stringify([host.hostId, host.hostKeyFingerprint, host.keyId]);
}

const Source = createContext<{
  readonly hosts: ReadonlyArray<MobileHostRegistration>;
  readonly status: string;
}>({ hosts: [], status: "" });

export function PairedTheme(props: { readonly children: ReactNode }) {
  const { preferences, setThemeSource } = useAppearance();
  const { scheme } = useTheme();
  const { hosts, hostsLoaded, hostsError, transports, health } = useMobileSession();
  const source = preferences.themeSource;
  const host = source === undefined ? undefined : hosts.find((entry) => pairing(entry) === source);
  useEffect(() => {
    if (source && !host && hostsLoaded && !hostsError) {
      void setThemeSource(undefined).catch(() => undefined);
    }
  }, [host, hostsLoaded, hostsError, source, setThemeSource]);
  const ready =
    host && health.some((entry) => entry.hostId === host.hostId && entry.kind === "ready");
  const transport = ready ? transports.find((entry) => entry.hostId === host.hostId) : undefined;
  const read = useCallback(async () => {
    if (!transport) return null;
    const response = await transport.authenticatedFetch({
      method: "GET",
      path: "/api/theme/bootstrap",
    });
    if (!response.ok) return null;
    const { settings } = decodeHostAnswer(ThemeBootstrap)(await response.json());
    return { source, settings };
  }, [transport, source]);
  const { value, error } = usePolledResource(read, { enabled: !!transport, intervalMs: 30_000 });
  const settings = transport && !error && value?.source === source ? value?.settings : undefined;
  const id = scheme === "light" ? settings?.lightPresetId : settings?.darkPresetId;
  const preset = getThemePreset(id ?? "system");
  const status = settings
    ? id === CUSTOM_THEME_PRESET_ID
      ? t("Custom")
      : preset?.supportedModes.includes(scheme)
        ? preset.displayName
        : t("Default palette")
    : transport && !error && value === undefined
      ? t("Connecting…")
      : t("Using device colours");

  return (
    <Source.Provider value={{ hosts, status }}>
      <PairedPalette settings={settings}>{props.children}</PairedPalette>
    </Source.Provider>
  );
}

export function ThemeSourceSection() {
  const { hosts, status } = useContext(Source);
  const { preferences, setThemeSource } = useAppearance();
  const source = preferences.themeSource;
  const [expanded, setExpanded] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!hosts.length && !source) return null;
  const select = async (id: string | undefined) => {
    try {
      await setThemeSource(id);
      setExpanded(false);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  };
  const device = t("This device");
  const selected = source
    ? (hosts.find((host) => pairing(host) === source)?.label ?? t("Unavailable"))
    : device;
  return (
    <ListSection
      title={t("Colours")}
      footer={
        failed
          ? t("Couldn’t save the colour source. Try again.")
          : t(
              "Follow a computer’s palette and accent. Light and dark mode, materials and wallpaper stay on this device.",
            )
      }
    >
      <ListRow
        label={t("Follow colours from")}
        detail={source ? status : undefined}
        value={selected}
        accessory="chevron"
        last={!expanded}
        onPress={() => setExpanded(!expanded)}
        testID="mobile-theme-source"
      />
      {expanded
        ? [
            { label: device, id: undefined },
            ...hosts.map((host) => ({ label: host.label, id: pairing(host) })),
          ].map((option, index) => (
            <ListRow
              key={option.id ?? "phone"}
              label={option.label}
              accessory={source === option.id ? "check" : "none"}
              last={index === hosts.length}
              onPress={() => void select(option.id)}
            />
          ))
        : null}
    </ListSection>
  );
}
