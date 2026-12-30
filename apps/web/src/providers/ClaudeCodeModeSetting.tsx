import type { ClaudeProviderInstance, ProviderObservedState } from "@octant/contracts";
import { isAtLeastProviderRelease } from "@octant/domain";
import { useRef, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { SettingRow } from "../settings/primitives";

export interface ClaudeCodeModeSettingProps {
  readonly instance: ClaudeProviderInstance;
  readonly observed?: Pick<ProviderObservedState, "detectedVersion">;
  readonly disabled: boolean;
  readonly focused?: boolean;
  /** Experimental names the feature once and shares one warning across account rows. */
  readonly sharedWarningId?: string;
  readonly onChange: (enabled: boolean) => Promise<boolean>;
}

const CLAUDE_CODE_MODE_MIN_VERSION = "2.1.330";
const CLAUDE_CODE_MODE_MIN_RELEASE = [2, 1, 330] as const;

/** What enabling Code Mode changes, said the same way under the switch and in the dialog. */
export const CLAUDE_CODE_MODE_WARNING =
  "Code Mode is experimental and may change or fall back to ordinary tools in any Claude Code release. Generated JavaScript runs in Claude’s own process outside the command sandbox, and resuming a Code Mode session with Code Mode off may fall back permanently to ordinary tools or require Code Mode to stay on in older releases.";

const ENABLES =
  "Lets Claude run several tools at once with a short script, except in Plan and Strict.";

/**
 * The person's setting that opts one Claude Code account into experimental
 * Code Mode. Off unless they enable it, and changeable only by the host's own
 * person (a local window or a device they paired at Full; the server refuses
 * narrower or unproved remote sessions). Enabling asks again in a confirmation
 * dialog repeating the experimental, unsandboxed-REPL, and resume caveats;
 * turning it off takes effect at once.
 */
export function ClaudeCodeModeSetting(props: ClaudeCodeModeSettingProps) {
  const [confirming, setConfirming] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const checked = props.instance.configuration.codeMode === true;
  const unsupportedReason = codeModeUnsupportedReason(props.instance, props.observed);
  const settingId = `provider-${props.instance.id}-claude-code-mode`;
  const warningId = props.sharedWarningId ?? `${settingId}-warning`;
  const row = (
    <>
      <SettingRow
        description={unsupportedReason ?? ENABLES}
        more={
          <>
            {unsupportedReason === undefined ? null : `${ENABLES} `}
            This is Claude Code’s own experimental Code Mode: Claude writes a little JavaScript that
            runs its tools one after another or side by side, instead of asking the model again
            between each. It works in folder threads and needs Claude Code{" "}
            {CLAUDE_CODE_MODE_MIN_VERSION} or later and a supported Claude model. Stays off in text
            conversations, Plan, and Strict, and does not require turning on Claude telemetry.
          </>
        }
        focused={props.focused === true}
        label={
          props.sharedWarningId === undefined
            ? "Enable Claude Code Mode"
            : `Account: ${props.instance.displayName}`
        }
        scope="host"
        settingId={`provider-${props.instance.id}-claude-code-mode`}
      >
        <OctantSwitch
          checked={checked}
          describedBy={`${settingId}-description ${warningId}`}
          disabled={props.disabled || (unsupportedReason !== undefined && !checked)}
          {...(unsupportedReason === undefined ? {} : { disabledReason: unsupportedReason })}
          label={`Enable Claude Code Mode for ${props.instance.displayName}`}
          onCheckedChange={(next) => {
            if (!next) {
              void props.onChange(false);
              return;
            }
            opener.current =
              document.activeElement instanceof HTMLElement ? document.activeElement : null;
            setConfirming(true);
          }}
        />
      </SettingRow>
      <OctantDialogPresence>
        {confirming ? (
          <OctantConfirmDialog
            confirmLabel="Enable Claude Code Mode"
            onCancel={() => setConfirming(false)}
            onConfirm={() => {
              setConfirming(false);
              void props.onChange(true);
            }}
            restoreFocus={opener}
            title={`Enable Claude Code Mode for ${props.instance.displayName}?`}
          >
            {CLAUDE_CODE_MODE_WARNING}
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
    </>
  );
  if (props.sharedWarningId !== undefined) return row;
  return (
    <div className="claude-code-mode-setting">
      {row}
      <OctantAlert id={warningId} role="status" tone="warning">
        {CLAUDE_CODE_MODE_WARNING}
      </OctantAlert>
    </div>
  );
}

function codeModeUnsupportedReason(
  instance: ClaudeProviderInstance,
  observed: Pick<ProviderObservedState, "detectedVersion"> | undefined,
): string | undefined {
  if (instance.configuration.authentication === "gateway") {
    return "Claude Code Mode does not work through a gateway account.";
  }
  const version = observed?.detectedVersion?.trim();
  if (
    version !== undefined &&
    version.length > 0 &&
    !isAtLeastProviderRelease(version, CLAUDE_CODE_MODE_MIN_RELEASE)
  ) {
    return `Claude Code Mode needs Claude Code ${CLAUDE_CODE_MODE_MIN_VERSION} or later (installed: ${version}).`;
  }
  return undefined;
}
