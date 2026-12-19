import { useEffect, useRef, useState } from "react";
import {
  decodeManagedToolsStatus,
  type ManagedToolStatus,
  type ManagedToolsStatus,
} from "@octant/contracts/managed-tooling";
import { samePollingData } from "../polling/samePollingData";
import { getInjectedHostBridge, type OctantHostBridge } from "../shell/hostBridge";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { SettingRow, SettingsSection, SettingsState } from "./primitives";

type ManagedToolsBridge = Pick<
  OctantHostBridge,
  "getManagedToolsStatus" | "checkManagedToolUpdates" | "setManagedToolAutomaticUpdates"
>;

const TOOL_LABELS: Readonly<Record<string, string>> = {
  "serve-sim": "iOS Simulator stream",
  "serve-avd": "Android emulator stream",
};

const UPDATE_LABELS: Readonly<Record<ManagedToolStatus["update"], string>> = {
  idle: "Not checked yet",
  checking: "Checking for updates…",
  downloading: "Downloading update…",
  staged: "Update ready when tools are idle",
  current: "Up to date",
  failed: "Update unavailable",
};

/** A tool's name in front of a person; its package id stays in the row's sentence. */
function toolLabel(tool: ManagedToolStatus): string {
  return TOOL_LABELS[tool.tool] ?? tool.tool;
}

function toolDescription(tool: ManagedToolStatus): string {
  const source = tool.installed ? "an installed release" : "the copy bundled with Octant";
  return `From the ${tool.packageName} package, ${source}.`;
}

export function ManagedToolsSettingsView(props: {
  readonly bridge?: ManagedToolsBridge;
  readonly focusedSetting?: string | undefined;
}) {
  const bridge = props.bridge ?? getInjectedHostBridge();
  const [status, setStatus] = useState<ManagedToolsStatus>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  const revision = useRef(0);
  const inFlight = useRef(false);
  const pollInFlight = useRef(false);
  useEffect(() => {
    mounted.current = true;
    let active = true;
    const read = async () => {
      if (
        !active ||
        inFlight.current ||
        pollInFlight.current ||
        document.visibilityState === "hidden"
      ) {
        return;
      }
      if (bridge?.getManagedToolsStatus === undefined) {
        setError("Managed tools require the Octant desktop app.");
        return;
      }
      pollInFlight.current = true;
      const request = ++revision.current;
      try {
        const next = decodeManagedToolsStatus(await bridge.getManagedToolsStatus());
        if (active && request === revision.current) {
          setStatus((current) => (samePollingData(current, next) ? current : next));
          setError(undefined);
        }
      } catch {
        if (active && request === revision.current)
          setError("Managed tool status is unavailable. Try rechecking.");
      } finally {
        pollInFlight.current = false;
      }
    };
    void read();
    const timer = setInterval(() => {
      void read();
    }, 5_000);
    return () => {
      active = false;
      mounted.current = false;
      revision.current += 1;
      clearInterval(timer);
    };
  }, [bridge]);

  async function run(operation: (() => Promise<unknown>) | undefined) {
    if (operation === undefined || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    const request = ++revision.current;
    try {
      const value = await operation();
      const next = decodeManagedToolsStatus(value ?? (await bridge?.getManagedToolsStatus?.()));
      if (mounted.current && request === revision.current) {
        setStatus(next);
        setError(undefined);
      }
    } catch {
      if (mounted.current)
        setError("Managed tools could not complete that request. Recheck status and try again.");
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  const supported = status?.supported === true;
  const tools = (status?.tools ?? []).filter((tool) => tool.tool !== "opencode");
  return (
    <section
      aria-label="Device tools"
      className="settings-section-stack"
      id="settings-device-tools"
    >
      <SettingsSection
        title="Device tools"
        description="Octant ships a verified copy of each tool and can replace it when a newer release is out."
      >
        <div className="setgroup">
          {tools.length === 0 ? (
            <SettingRow
              settingId="managed-tools-empty"
              label="Bundled tools"
              description="No managed tools are available on this computer."
              scope="host"
            >
              <span>Unavailable</span>
            </SettingRow>
          ) : (
            tools.map((tool) => (
              <SettingRow
                key={tool.tool}
                settingId={`managed-tool-${tool.tool}`}
                label={toolLabel(tool)}
                description={toolDescription(tool)}
                scope="host"
              >
                <span>
                  {tool.available ? `${tool.packageName} ${tool.version}` : "Unavailable"}
                </span>
              </SettingRow>
            ))
          )}
        </div>
      </SettingsSection>
      <SettingsSection
        title="Device tool updates"
        description="Which tool versions Octant runs, and when it checks for updates."
      >
        <div className="setgroup">
          <SettingRow
            focused={props.focusedSetting === "managed-tools-automatic-updates"}
            settingId="managed-tools-automatic-updates"
            label="Update device tools automatically"
            description="Check daily and upgrade each tool while it is idle."
            more="Updates are verified against the package registry's published integrity hash before they replace the running copy."
            scope="host"
          >
            <OctantSwitch
              label="Automatically update device tools"
              describedBy="managed-tools-automatic-updates-description"
              checked={status?.automaticUpdates ?? false}
              disabled={busy || !supported || bridge?.setManagedToolAutomaticUpdates === undefined}
              onCheckedChange={(enabled) => {
                const setter = bridge?.setManagedToolAutomaticUpdates;
                void run(setter === undefined ? undefined : () => setter(enabled));
              }}
            />
          </SettingRow>
          <SettingRow
            focused={props.focusedSetting === "managed-tools-update-check"}
            settingId="managed-tools-update-check"
            label="Check device tools for updates"
            description={
              // The answer reads under the row's name, where it has the row's
              // width; beside the button it squeezed the name into two lines.
              <span role="status">
                {status === undefined
                  ? "Checking tools…"
                  : tools.length === 0
                    ? "Checks again without waiting for the daily check."
                    : tools
                        .map((tool) => `${toolLabel(tool)}: ${UPDATE_LABELS[tool.update]}`)
                        .join(" · ")}
              </span>
            }
            scope="host"
          >
            <OctantButton
              type="button"
              size="sm"
              variant="secondary"
              disabled={busy || !supported || bridge?.checkManagedToolUpdates === undefined}
              onClick={() => void run(bridge?.checkManagedToolUpdates)}
            >
              Check device tools
            </OctantButton>
          </SettingRow>
        </div>
        <div aria-live="polite">
          {error !== undefined ? (
            <SettingsState kind="error">{error}</SettingsState>
          ) : status?.message === undefined ? null : (
            <SettingsState kind="empty">{status.message}</SettingsState>
          )}
        </div>
      </SettingsSection>
    </section>
  );
}
