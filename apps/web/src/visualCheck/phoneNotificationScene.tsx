import { defaultShellSettings } from "@octant/domain/shell-policy";
import type { OctantHostBridge } from "../shell/hostBridge";
import { SettingsView } from "../shell/SettingsView";

const noop = () => {};

const SENDERS = {
  /** Someone's own Octant Connect sends; the key rows are not needed. */
  service: { route: "service", service: "https://octant.example.com", ios: "not-stored" },
  /** The person's own keys, one of the two stored. */
  "own-keys": { route: "own-key", ios: "stored" },
} as const;

const bridge = (sender: keyof typeof SENDERS): Partial<OctantHostBridge> => ({
  hubAdministrationRequest: async (operation) => ({
    status: 200,
    body:
      operation === "push-sender-status"
        ? {
            pushSender: {
              enabled: true,
              environment: "production",
              android: "not-stored",
              ...SENDERS[sender],
            },
            readiness: {
              audience: "on",
              pilotRequired: false,
              pilotSize: null,
              registrations: { ios: 1, android: 0, lastFailed: 0 },
            },
          }
        : undefined,
  }),
});

const BRIDGES = { service: bridge("service"), "own-keys": bridge("own-keys") };

/** Settings › Notifications on a computer that sends phone notifications one way or the other. */
export function PhoneNotificationScene(props: { readonly sender: keyof typeof SENDERS }) {
  return (
    <SettingsView
      hostBridge={BRIDGES[props.sender] as OctantHostBridge}
      initialDeepLink={{ section: "notifications" }}
      nativeBoundsAvailable
      onResetLayout={noop}
      onResetNativeBounds={noop}
      onSearchChange={noop}
      onSettingsChange={noop}
      search=""
      settings={defaultShellSettings()}
      sidebarVibrancySupported
    />
  );
}
