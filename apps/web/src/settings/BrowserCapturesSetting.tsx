import {
  DEFAULT_BROWSER_CAPTURES_PER_THREAD,
  MAX_BROWSER_CAPTURES_PER_THREAD,
} from "@octant/contracts";
import type { ShellSettings } from "@octant/contracts/shell";
import { useState } from "react";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantNumberStepper } from "../ui/base/OctantNumberStepper";
import { SettingRow } from "./primitives";

/**
 * How many captures each thread keeps. A lower number deletes what is past it
 * for good, so it asks first, and it is read when the field is left: saved per
 * keystroke, typing 300 over 200 passed through 3.
 */
export function BrowserCapturesSetting(props: {
  readonly focused: boolean;
  readonly kept: number;
  readonly onSettingsChange: (patch: Partial<ShellSettings>) => unknown;
}) {
  const [asked, setAsked] = useState<number>();
  // A refused question leaves the typed number in the field; a new field
  // shows what is kept again.
  const [fieldRevision, setFieldRevision] = useState(0);
  const save = (kept: number) => void props.onSettingsChange({ browserCapturesPerThread: kept });
  return (
    <SettingRow
      atDefault={props.kept === DEFAULT_BROWSER_CAPTURES_PER_THREAD}
      defaultValue={String(DEFAULT_BROWSER_CAPTURES_PER_THREAD)}
      description="Choosing fewer deletes the oldest screenshots and recordings for good."
      focused={props.focused}
      label="Captures kept per thread"
      scope="host"
      settingId="browser-captures-per-thread"
    >
      <OctantNumberStepper
        commitOnly
        field
        key={fieldRevision}
        label="Captures kept per thread"
        max={MAX_BROWSER_CAPTURES_PER_THREAD}
        min={1}
        onChange={(value) => {
          if (value < props.kept) setAsked(value);
          else if (value > props.kept) save(value);
        }}
        value={props.kept}
      />
      <OctantDialogPresence>
        {asked === undefined ? null : (
          <OctantConfirmDialog
            confirmLabel="Delete older captures"
            destructive
            onCancel={() => {
              setAsked(undefined);
              setFieldRevision((revision) => revision + 1);
            }}
            onConfirm={() => {
              setAsked(undefined);
              save(asked);
            }}
            title={
              asked === 1
                ? "Keep only the newest capture in each thread?"
                : `Keep only the newest ${String(asked)} captures in each thread?`
            }
          >
            Older screenshots and recordings in every thread are deleted for good.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
    </SettingRow>
  );
}
