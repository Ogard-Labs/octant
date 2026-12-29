import { connectAddressName, connectLinksWords } from "@octant/client-runtime/connect-words";
import type { CanvasClient } from "@octant/client-runtime/canvas-client";
import type { CanvasPublicLinkSettings } from "@octant/contracts/canvas-public-share";
import type { ConnectHostStatus } from "@octant/contracts/octant-connect";
import { useEffect, useState } from "react";
import { useSettingsDisplay } from "../privacy/displayMask";
import { SettingRow, SettingsState } from "../settings/primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantStatusChip } from "../ui/base/OctantStatusChip";

/**
 * Offers the share service beside Octant Connect as where public links go. The
 * person takes it: it never replaces an address by itself, and taking it
 * publishes nothing and leaves the Public links switch as it was.
 */
export function ConnectShareAddress(props: {
  readonly client: Pick<CanvasClient, "publicLinkSettings" | "setPublicLinkSettings"> | undefined;
  readonly shareAddress: string;
  /** What the account's links may be there. */
  readonly links: NonNullable<ConnectHostStatus["signedIn"]>["links"];
  readonly focused: boolean;
}) {
  const read = props.client?.publicLinkSettings;
  const write = props.client?.setPublicLinkSettings;
  const [settings, setSettings] = useState<CanvasPublicLinkSettings>();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    let closed = false;
    void read?.().then(
      (next) => {
        if (!closed) setSettings(next);
      },
      () => undefined,
    );
    return () => {
      closed = true;
    };
  }, [read]);
  const display = useSettingsDisplay();
  const nameOf = (address: string) => display.text(connectAddressName(address), "host");
  if (read === undefined || write === undefined || settings === undefined) return null;
  const inUse = sameOrigin(settings.serviceUrl, props.shareAddress);
  const accept = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      const result = await write({
        schemaVersion: 1,
        kind: "set-canvas-public-link-settings",
        enabled: settings.enabled,
        serviceUrl: props.shareAddress,
        expectedVersion: settings.version,
      });
      if (result.kind === "canvas-public-link-settings") setSettings(result.settings);
      else {
        setProblem(result.message);
        setSettings(await read());
      }
    } catch {
      setProblem("The share address could not be saved.");
    } finally {
      setBusy(false);
    }
  };
  const where = inUse
    ? `Links you publish go to ${nameOf(props.shareAddress)}.`
    : settings.serviceUrl === ""
      ? `Publish artifact links to ${nameOf(props.shareAddress)}, which runs beside Octant Connect.`
      : `Publish artifact links to ${nameOf(props.shareAddress)} instead of ${nameOf(settings.serviceUrl)}.`;
  const limits = connectLinksWords(props.links);
  return (
    <>
      <SettingRow
        description={limits === undefined ? where : `${where} ${limits}`}
        focused={props.focused}
        label="Public links"
        more="Links already published stay where they are. Turn public links on or off under Public links."
        scope="host"
        settingId="connect-share"
      >
        {inUse ? (
          <OctantStatusChip tone="positive">In use</OctantStatusChip>
        ) : (
          <OctantButton
            disabled={busy}
            onClick={() => void accept()}
            size="sm"
            type="button"
            variant="secondary"
          >
            Use this address
          </OctantButton>
        )}
      </SettingRow>
      {problem === undefined ? null : <SettingsState kind="error">{problem}</SettingsState>}
    </>
  );
}

function sameOrigin(left: string, right: string): boolean {
  try {
    return new URL(left).origin === new URL(right).origin;
  } catch {
    return false;
  }
}
