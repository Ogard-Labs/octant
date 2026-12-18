import type { DesktopPaneClient } from "@octant/client-runtime/desktop-pane-client";
import {
  DESKTOP_LEASE_COUNT_MAXIMUM,
  type DesktopLeaseSettings as LeaseSettings,
  type DesktopPaneRequest,
} from "@octant/contracts/desktop-lease";
import { useEffect, useState } from "react";
import { CUA_SPACES_URL, isCuaDaemonMissing } from "../desktop/desktopPaneModel";
import { openExternalUrl, type ExternalUrlHost } from "../shell/openExternalUrl";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { ExternalLink } from "../ui/icons";
import { SettingRow, SettingsSection } from "./primitives";

type Loaded =
  | { readonly status: "loading" }
  | { readonly status: "loaded"; readonly settings: LeaseSettings }
  /** The host answers only a person at a local window. */
  | { readonly status: "local-only" }
  | { readonly status: "failed" };

type LeaseSettingsChange = Omit<
  Extract<DesktopPaneRequest, { readonly kind: "set-lease-settings" }>,
  "kind"
>;

const COUNT_OPTIONS = Array.from({ length: DESKTOP_LEASE_COUNT_MAXIMUM }, (_, index) => ({
  id: String(index + 1),
  label: String(index + 1),
}));

/**
 * Settings › Computer use › the host-wide rules for disposable desktops:
 * whether a person confirms each one that bills or runs off this computer,
 * and how many a thread and this host hold at once. The host enforces them,
 * and only a person at a local window may read or change them.
 */
export function DesktopLeaseSettings(props: {
  readonly client: Pick<DesktopPaneClient, "request">;
  readonly externalUrlHost?: ExternalUrlHost | undefined;
  readonly focusedSetting?: string | undefined;
}) {
  const { client } = props;
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const [cuaNeedsDaemon, setCuaNeedsDaemon] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();

  function show(answer: Awaited<ReturnType<DesktopPaneClient["request"]>>): void {
    if (answer.status === "lease-settings") {
      setLoaded({ status: "loaded", settings: answer.settings });
    } else if (answer.status === "refused" && answer.reason === "not-permitted") {
      setLoaded({ status: "local-only" });
    } else {
      setLoaded({ status: "failed" });
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    client.request({ kind: "lease-settings" }, controller.signal).then(
      (answer) => {
        if (!controller.signal.aborted) show(answer);
      },
      () => {
        if (!controller.signal.aborted) setLoaded({ status: "failed" });
      },
    );
    client.request({ kind: "recipe-providers" }, controller.signal).then(
      (answer) => {
        if (controller.signal.aborted) return;
        setCuaNeedsDaemon(
          answer.status === "recipe-providers" && answer.providers.some(isCuaDaemonMissing),
        );
      },
      () => {
        if (!controller.signal.aborted) setCuaNeedsDaemon(false);
      },
    );
    return () => controller.abort();
  }, [client]);

  async function save(change: LeaseSettingsChange): Promise<void> {
    setBusy(true);
    setProblem(undefined);
    try {
      show(await client.request({ kind: "set-lease-settings", ...change }));
    } catch {
      setProblem("This computer didn't take the change. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const settings = loaded.status === "loaded" ? loaded.settings : undefined;
  const disabled = busy || settings === undefined;
  const status =
    loaded.status === "loading"
      ? "Checking this computer's desktop settings…"
      : loaded.status === "local-only"
        ? "Set on the computer Octant runs on."
        : loaded.status === "failed"
          ? "This window can't ask this computer about its desktop settings."
          : undefined;

  return (
    <SettingsSection
      title="Disposable desktops"
      description="Rules for every thread that starts a disposable desktop."
    >
      <div className="setgroup">
        <SettingRow
          settingId="desktop-confirm-billed"
          label="Confirm each billed desktop"
          description="Confirm every desktop that bills you or runs off this computer, and every file sent to one; off, none ask."
          more="On, you confirm every desktop that bills you or runs off this computer before it starts, and every file sent to one. Off, they start and send without asking, inside your monthly cap; a thread in Plan still starts none."
          scope="host"
          focused={props.focusedSetting === "desktop-confirm-billed"}
        >
          <OctantSwitch
            // Shown on until the host answers: that is what it enforces by default.
            checked={settings?.confirmBilledDesktops ?? true}
            disabled={disabled}
            label="Confirm each billed desktop"
            onCheckedChange={(checked) => void save({ confirmBilledDesktops: checked })}
          />
        </SettingRow>
        <SettingRow
          settingId="desktop-leases-per-thread"
          label="Desktops per thread"
          description="How many desktops one thread may hold; lowering it ends none already running."
          scope="host"
          focused={props.focusedSetting === "desktop-leases-per-thread"}
        >
          <OctantSelectField
            aria-label="Desktops per thread"
            className="settings-view__select window-no-drag"
            disabled={disabled}
            onValueChange={(value) => void save({ leasesPerThread: Number(value) })}
            options={COUNT_OPTIONS}
            value={String(settings?.leasesPerThread ?? 2)}
          />
        </SettingRow>
        <SettingRow
          settingId="desktop-leases-on-host"
          label="Desktops on this computer"
          description="How many desktops may run on this computer itself at once, across all threads."
          more="Cloud desktops don't count."
          scope="host"
          focused={props.focusedSetting === "desktop-leases-on-host"}
        >
          <OctantSelectField
            aria-label="Desktops on this computer"
            className="settings-view__select window-no-drag"
            disabled={disabled}
            onValueChange={(value) => void save({ hostLocalLeasesPerHost: Number(value) })}
            options={COUNT_OPTIONS}
            value={String(settings?.hostLocalLeasesPerHost ?? 2)}
          />
        </SettingRow>
        {cuaNeedsDaemon ? (
          <SettingRow
            settingId="desktop-cua-spaces"
            label="Cua Spaces"
            description="Cua Spaces isn't running on this computer; start it and sign in to lease Spaces here."
            scope="host"
            focused={props.focusedSetting === "desktop-cua-spaces"}
          >
            {/* The row's one action, so it is the page's ordinary row button
                at its end, as Check for updates is, with the glyph that says
                it opens outside Octant; as bare link text it read as a stray
                word (review, 2026-12-18). */}
            <OctantButton
              onClick={() => openExternalUrl(props.externalUrlHost, CUA_SPACES_URL)}
              size="sm"
              type="button"
              variant="secondary"
            >
              Get Cua Spaces
              <ExternalLink aria-hidden="true" size={16} />
            </OctantButton>
          </SettingRow>
        ) : null}
      </div>
      {status === undefined ? null : (
        <p className="provider-settings__field-guidance" role="status">
          {status}
        </p>
      )}
      {problem === undefined ? null : <OctantFieldError>{problem}</OctantFieldError>}
    </SettingsSection>
  );
}
