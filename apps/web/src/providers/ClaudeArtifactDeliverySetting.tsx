import type { ClaudeProviderInstance, ProviderObservedState } from "@octant/contracts";
import { useRef, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { SettingRow } from "../settings/primitives";

export interface ClaudeArtifactDeliverySettingProps {
  readonly instance: ClaudeProviderInstance;
  readonly observed?: Pick<ProviderObservedState, "capabilities">;
  readonly disabled: boolean;
  readonly onChange: (enabled: boolean) => Promise<boolean>;
}

/** What enabling the setting changes, said the same way under the switch and in the dialog. */
export const CLAUDE_ARTIFACTS_TELEMETRY_WARNING =
  "Claude artifacts need Claude Code’s usage telemetry to Anthropic. Outside Strict it follows your own Claude Code settings, as it does on its own. Under Strict, enabling Claude artifacts turns that telemetry on for threads that use Claude artifacts with this account; error reports and conversation uploads stay off.";

/**
 * The person's setting that makes Claude's own Artifact tool available to
 * this account's folder and checkout threads. Off unless they enable it, and only
 * from a window on this host or a Full person-paired device (the server
 * refuses others). Canvas stays the default: each thread then chooses
 * artifacts for itself. Enabling it is a privacy decision, because a thread
 * that uses artifacts under Strict runs with Claude Code's usage telemetry on,
 * so the warning stays under the switch and enabling asks again in a dialog
 * that repeats it.
 */
/** One sentence, so it can stand as the row's sentence and as the switch's reason. */
const HOST_OPT_OUT =
  "This computer’s own telemetry opt-out keeps Claude Code’s telemetry and Claude artifacts off.";
const HOST_OPT_OUT_VARIABLES =
  "The opt-out is any of CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC, DISABLE_TELEMETRY or DO_NOT_TRACK turned on for this computer.";

/** What the switch does, with the data that leaves this computer in the same sentence. */
const PUBLISHES =
  "Lets threads with folder access publish to your claude.ai account instead of an Octant artifact. Published pages leave this computer.";

export function ClaudeArtifactDeliverySetting(props: ClaudeArtifactDeliverySettingProps) {
  const [confirming, setConfirming] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const checked = props.instance.configuration.artifactDelivery === true;
  const unsupportedReason = artifactsUnsupportedReason(props.instance, props.observed);
  const settingId = `provider-${props.instance.id}-claude-artifacts`;
  const warningId = `${settingId}-telemetry`;
  return (
    <div className="claude-artifacts-setting">
      <SettingRow
        // A switch that cannot be turned on says why in words, not only on
        // hover: the reason is then the row's sentence.
        description={unsupportedReason ?? PUBLISHES}
        more={
          <>
            {unsupportedReason === HOST_OPT_OUT ? `${HOST_OPT_OUT_VARIABLES} ` : null}
            {unsupportedReason === undefined ? null : `${PUBLISHES} `}
            This account’s threads can publish documents, reports, and pages. Octant artifacts stay
            the default; each thread chooses for itself. Claude asks before every publish, and Plan
            never publishes.
          </>
        }
        label="Enable Claude artifacts"
        scope="host"
        settingId={`provider-${props.instance.id}-claude-artifacts`}
      >
        <OctantSwitch
          checked={checked}
          describedBy={`${settingId}-description ${warningId}`}
          disabled={props.disabled || (unsupportedReason !== undefined && !checked)}
          {...(unsupportedReason === undefined ? {} : { disabledReason: unsupportedReason })}
          label={`Enable Claude artifacts for ${props.instance.displayName}`}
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
      {/* A standing notice, not news: it is read with the switch, so it does
          not interrupt as an alert each time Settings opens. */}
      <OctantAlert id={warningId} role="status" tone="warning">
        {CLAUDE_ARTIFACTS_TELEMETRY_WARNING}
      </OctantAlert>
      <OctantDialogPresence>
        {confirming ? (
          <OctantConfirmDialog
            confirmLabel="Enable Claude artifacts"
            onCancel={() => setConfirming(false)}
            onConfirm={() => {
              setConfirming(false);
              void props.onChange(true);
            }}
            restoreFocus={opener}
            title={`Enable Claude artifacts for ${props.instance.displayName}?`}
          >
            {CLAUDE_ARTIFACTS_TELEMETRY_WARNING}
          </OctantConfirmDialog>
        ) : null}
      </OctantDialogPresence>
    </div>
  );
}

function artifactsUnsupportedReason(
  instance: ClaudeProviderInstance,
  observed: Pick<ProviderObservedState, "capabilities"> | undefined,
): string | undefined {
  if (instance.configuration.authentication !== "subscription") {
    return instance.configuration.authentication === "gateway"
      ? "Claude artifacts need a claude.ai sign-in, which a gateway account does not have."
      : "Claude artifacts need a claude.ai sign-in, which an API-key account does not have.";
  }
  if (observed?.capabilities.nativeArtifacts?.unsupportedReason === "host-traffic-disabled") {
    return HOST_OPT_OUT;
  }
  return undefined;
}
