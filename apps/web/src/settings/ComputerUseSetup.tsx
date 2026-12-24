import { useState } from "react";
import type { ComputerUseSettings, ComputerUseStatus } from "@octant/contracts/computer-use-plugin";
import type { ShellSettings } from "@octant/contracts/shell";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { SettingRow, SettingsStateWord } from "./primitives";
import type { useComputerUseSetup, ComputerBridge } from "./useComputerUseSetup";

export interface ComputerUseSetupProps {
  readonly settings: ComputerUseSettings;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => Promise<boolean> | boolean | void;
  readonly bridge: ComputerBridge | undefined;
}

/** On, allowed by macOS and proven by a test that passed; nothing less counts. */
export function computerUseWorks(status: ComputerUseStatus | undefined, enabled: boolean): boolean {
  return (
    enabled &&
    status?.enabled === true &&
    status.verification === "passed" &&
    status.driver === "ready" &&
    status.permissions.accessibility &&
    status.permissions.screenRecording
  );
}

/**
 * The steps that set Computer use up, as rows of the caller's own group: start,
 * the two macOS permissions, and the test that proves it works. Settings and
 * the first run show the same rows.
 */
export function ComputerUseSetup(
  props: ComputerUseSetupProps & {
    readonly setup: ReturnType<typeof useComputerUseSetup>;
  },
) {
  const { status, error, busy, run } = props.setup;
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string>();
  const supported = status?.supported === true;
  const working = computerUseWorks(status, props.settings.enabled);
  const blocked = busy || saving || status?.verification === "running";
  async function save(patch: Partial<ComputerUseSettings>) {
    setSaving(true);
    setSaveError(undefined);
    try {
      const saved = await props.onSettingsChange({ computerUse: { ...props.settings, ...patch } });
      if (saved !== true) {
        setSaveError("Computer use setup was not saved. Try again.");
        return false;
      }
      return true;
    } catch {
      setSaveError("Computer use setup was not saved. Try again.");
      return false;
    } finally {
      setSaving(false);
    }
  }
  async function begin() {
    // Already on, there is nothing to save before macOS asks.
    if (props.settings.enabled || (await save({ enabled: true, setupPending: true })))
      await run(props.bridge?.requestComputerUsePermissions);
  }
  async function test() {
    const next = await run(props.bridge?.testComputerUse);
    if (next?.verification === "passed" && props.settings.setupPending)
      await save({ setupPending: false });
  }
  return (
    <>
      <SettingRow
        settingId="computer-use-setup"
        label="Guided setup"
        description="macOS asks for each permission, and your progress is kept if you relaunch."
        more="If Octant is missing from one of the lists in System Settings, add it with +."
        scope="host"
      >
        <div className="settings-view__actions">
          {props.settings.setupPending ? (
            <OctantButton
              size="sm"
              variant="ghost"
              disabled={blocked}
              onClick={() => void save({ setupPending: false })}
            >
              Skip for now
            </OctantButton>
          ) : null}
          <OctantButton
            size="sm"
            variant="ghost"
            disabled={blocked || props.bridge?.getComputerUseStatus === undefined}
            onClick={() => void run(props.bridge?.getComputerUseStatus)}
          >
            Recheck
          </OctantButton>
          <OctantButton
            size="sm"
            variant="secondary"
            disabled={
              blocked || !supported || props.bridge?.requestComputerUsePermissions === undefined
            }
            onClick={() => void begin()}
          >
            Set up Computer use
          </OctantButton>
        </div>
      </SettingRow>
      {(
        [
          ["accessibility", "Accessibility", "computer-use-accessibility"],
          ["screenRecording", "Screen Recording", "computer-use-screen-recording"],
        ] as const
      ).map(([permission, label, id]) => (
        <SettingRow
          key={permission}
          settingId={id}
          label={label}
          description={
            // The place in System Settings is one unit of the sentence: beside
            // the status and the button it broke as "Privacy &" / "Security".
            <>
              {permission === "accessibility"
                ? "Lets Octant use approved apps. "
                : "Lets Octant see their windows. "}
              <span className="computer-use-setup__path">
                System Settings → Privacy & Security → {label}
              </span>
            </>
          }
          scope="host"
        >
          <div className="settings-view__actions">
            {status === undefined ? (
              <SettingsStateWord tone="off">Not checked</SettingsStateWord>
            ) : status.permissionsUnavailable ? (
              <SettingsStateWord tone="failed">Couldn’t check</SettingsStateWord>
            ) : status.permissions[permission] ? (
              <SettingsStateWord tone="ok">Allowed</SettingsStateWord>
            ) : (
              <SettingsStateWord tone="attention">Not allowed</SettingsStateWord>
            )}
            <OctantButton
              size="sm"
              variant="ghost"
              disabled={
                blocked ||
                !supported ||
                props.bridge?.openComputerUsePermissionSettings === undefined
              }
              onClick={() =>
                void run(async () => {
                  await props.bridge?.openComputerUsePermissionSettings?.(permission);
                })
              }
            >
              Open {label} settings
            </OctantButton>
          </div>
        </SettingRow>
      ))}
      <SettingRow
        settingId="computer-use-test"
        label="Working test"
        description="You approve it, then Octant captures and clicks a window of its own and closes it."
        scope="host"
      >
        <div className="settings-view__actions">
          <span role="status">
            {working ? (
              <SettingsStateWord tone="ok">Verified working</SettingsStateWord>
            ) : status?.verification === "running" ? (
              <SettingsStateWord tone="off">Testing…</SettingsStateWord>
            ) : status?.verification === "failed" ? (
              <SettingsStateWord tone="failed">Test needs attention</SettingsStateWord>
            ) : (
              <SettingsStateWord tone="attention">Not tested</SettingsStateWord>
            )}
          </span>
          <OctantButton
            size="sm"
            variant="secondary"
            disabled={
              blocked ||
              !supported ||
              !props.settings.enabled ||
              !status?.enabled ||
              status.driver !== "ready" ||
              !status.permissions.accessibility ||
              !status.permissions.screenRecording ||
              props.bridge?.testComputerUse === undefined
            }
            onClick={() => void test()}
          >
            {working ? "Test again" : "Test Computer use"}
          </OctantButton>
        </div>
      </SettingRow>
      {/* The setup's answer is a row of its group: as a white card among
            the grey groups it read as a different kind of thing (review,
            2026-12-18). */}
      {saveError || error || status?.verificationMessage || status?.message ? (
        <OctantAlert layout="row" tone={saveError || error ? "danger" : "neutral"}>
          {saveError ?? error ?? status?.verificationMessage ?? status?.message}
        </OctantAlert>
      ) : null}
    </>
  );
}
