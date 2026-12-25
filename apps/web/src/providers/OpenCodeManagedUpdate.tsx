import { useEffect, useRef, useState } from "react";
import {
  decodeManagedToolsStatus,
  type ManagedToolStatus,
  type ManagedToolsStatus,
} from "@octant/contracts/managed-tooling";
import type { ProviderInstanceId } from "@octant/contracts";
import { getInjectedHostBridge, type OctantHostBridge } from "../shell/hostBridge";
import { SettingRow, SettingsFold, SettingsSection } from "../settings/primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";

type ManagedToolsBridge = Pick<
  OctantHostBridge,
  "getManagedToolsStatus" | "checkManagedToolUpdates"
>;

export interface OpenCodeManagedInstance {
  readonly id: ProviderInstanceId;
  readonly displayName: string;
  readonly binaryPath: string;
}

function usesManagedCopy(binaryPath: string, tool: ManagedToolStatus): boolean {
  if (tool.executablePath !== undefined && binaryPath === tool.executablePath) return true;
  const root = tool.managedDirectory;
  if (root === undefined || root === "") return false;
  const normalized = root.endsWith("/") ? root.slice(0, -1) : root;
  return binaryPath === normalized || binaryPath.startsWith(`${normalized}/`);
}

export function OpenCodeManagedUpdate(props: {
  readonly bridge?: ManagedToolsBridge;
  readonly instances: ReadonlyArray<OpenCodeManagedInstance>;
  readonly onChangeBinary: (instanceId: ProviderInstanceId, binaryPath: string) => Promise<boolean>;
}) {
  const bridge = props.bridge ?? getInjectedHostBridge();
  const [status, setStatus] = useState<ManagedToolsStatus>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [consented, setConsented] = useState<ReadonlySet<string>>(new Set());
  const mounted = useRef(false);
  const revision = useRef(0);

  useEffect(() => {
    mounted.current = true;
    let active = true;
    const read = async () => {
      if (!active) return;
      if (bridge?.getManagedToolsStatus === undefined) return;
      const request = ++revision.current;
      try {
        const next = decodeManagedToolsStatus(await bridge.getManagedToolsStatus());
        if (active && request === revision.current) {
          setStatus(next);
          setError(undefined);
        }
      } catch {
        if (active && request === revision.current)
          setError("OpenCode update status is unavailable.");
      }
    };
    void read();
    return () => {
      active = false;
      mounted.current = false;
      revision.current += 1;
    };
  }, [bridge]);

  const tool = status?.tools.find((entry) => entry.tool === "opencode");
  const missing = tool === undefined || !tool.available || tool.version === "0.0.0";
  const installed = missing ? "Not installed" : tool.version;
  const action = missing ? "Install" : "Update";
  const available =
    tool?.availableVersion ?? (tool?.update === "current" ? tool.version : undefined);
  const updateFailure =
    tool?.update === "failed" ? (tool.message ?? "The OpenCode update failed.") : undefined;
  const outside = (tool === undefined ? [] : props.instances).filter(
    (instance) => tool !== undefined && !usesManagedCopy(instance.binaryPath, tool),
  );

  async function update() {
    const check = bridge?.checkManagedToolUpdates;
    if (check === undefined || busy) return;
    setBusy(true);
    const request = ++revision.current;
    try {
      const next = decodeManagedToolsStatus(await check("opencode"));
      if (mounted.current && request === revision.current) {
        setStatus(next);
        const updated = next.tools.find((entry) => entry.tool === "opencode");
        setError(updated?.update === "failed" ? updated.message : undefined);
      }
    } catch {
      if (mounted.current) setError("OpenCode update could not be completed.");
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  // Only the desktop app can read or change its own copy, so elsewhere there
  // are no versions to fold away, only where to go for them.
  if (bridge?.getManagedToolsStatus === undefined) {
    return (
      <section aria-label="OpenCode update" id="opencode-managed-update">
        <SettingsSection title="OpenCode">
          <div className="setgroup">
            <SettingRow
              description="The Octant desktop app installs and updates it, and never replaces an OpenCode of your own."
              label="Octant's OpenCode copy"
              scope="host"
              settingId="opencode-managed-update"
            >
              {null}
            </SettingRow>
          </div>
        </SettingsSection>
      </section>
    );
  }

  return (
    <section aria-label="OpenCode update" id="opencode-managed-update">
      <SettingsSection
        title="OpenCode"
        description="Octant can install and update its own OpenCode copy. That never replaces an OpenCode you installed somewhere else."
      >
        {/* Its versions, install and switch wait in one fold row, closed:
            standing open they were four rows of a page that ran past 3,800px,
            and the row's end still says which copy is installed. */}
        <div className="setgroup">
          <SettingsFold
            state={status === undefined && error === undefined ? "Checking…" : installed}
            title="Octant's OpenCode copy"
          >
            <SettingRow
              settingId="opencode-managed-update"
              label="Installed version"
              description="The copy in Octant's managed location, not a binary found on your PATH."
              scope="host"
            >
              <span>{status === undefined && error === undefined ? "Checking…" : installed}</span>
            </SettingRow>
            <SettingRow
              settingId="opencode-managed-available"
              label="Available version"
              description="The latest release on the managed tool channel."
              scope="host"
            >
              <span>{available ?? "Not checked yet"}</span>
            </SettingRow>
            <SettingRow
              settingId="opencode-managed-update-action"
              label={action}
              description="Downloads a verified release into Octant's managed location and keeps the previous copy if it does not start."
              scope="host"
            >
              <OctantButton
                type="button"
                size="sm"
                variant="secondary"
                disabled={
                  busy ||
                  bridge?.checkManagedToolUpdates === undefined ||
                  status?.supported !== true
                }
                onClick={() => void update()}
              >
                {busy ? (missing ? "Installing…" : "Updating…") : action}
              </OctantButton>
            </SettingRow>
            {outside.map((instance) => {
              const agreed = consented.has(String(instance.id));
              const managedPath = missing ? undefined : tool.executablePath;
              // The switch changes which OpenCode the provider runs, so it
              // waits for the person's agreement: the box, then the button.
              return (
                <SettingRow
                  key={String(instance.id)}
                  settingId={`opencode-managed-consent-${String(instance.id)}`}
                  label={`Use Octant's copy for ${instance.displayName}`}
                  description="This switches the provider to Octant's copy, without replacing the OpenCode you installed elsewhere."
                  scope="host"
                >
                  <label className="settings-view__actions">
                    <OctantCheckbox
                      aria-label={`Consent to use Octant's OpenCode for ${instance.displayName}`}
                      checked={agreed}
                      disabled={managedPath === undefined || busy}
                      onChange={(event) => {
                        const next = new Set(consented);
                        if (event.currentTarget.checked) next.add(String(instance.id));
                        else next.delete(String(instance.id));
                        setConsented(next);
                      }}
                    />
                    <OctantButton
                      aria-label={`Use Octant's copy for ${instance.displayName}`}
                      type="button"
                      size="sm"
                      variant="secondary"
                      disabled={!agreed || managedPath === undefined || busy}
                      onClick={() => {
                        if (managedPath === undefined) return;
                        void props.onChangeBinary(instance.id, managedPath);
                      }}
                    >
                      Use Octant's copy
                    </OctantButton>
                  </label>
                </SettingRow>
              );
            })}
          </SettingsFold>
        </div>
        {/* The section's own sentence already says an update stays inside
            Octant's location, so this line speaks only when something failed. */}
        {(updateFailure ?? error) === undefined ? null : (
          <p
            className="settings-section-line"
            role={updateFailure === undefined ? "status" : "alert"}
          >
            {updateFailure ?? error}
          </p>
        )}
      </SettingsSection>
    </section>
  );
}
