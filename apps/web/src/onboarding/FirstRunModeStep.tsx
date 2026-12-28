import type { PermissionMode } from "@octant/contracts/providers";
import { AUTO_UNSUPPORTED_REASON } from "@octant/domain/guardrail-policy";
import { useId } from "react";
import { useFullAccessWarning } from "../checkout/FullAccessWarning";
import { PERMISSION_MODE_ICON, PERMISSION_MODE_OPTIONS } from "../checkout/PermissionModePicker";
import { OctantBadge } from "../ui/base/OctantBadge";
import { OctantRadioGroup, OctantRadioGroupItem } from "../ui/base/OctantRadioGroup";
import { Check } from "../ui/icons";

export interface FirstRunModeStepProps {
  /** Whether the provider new tasks start with has a reviewer of its own. */
  readonly autoSupported: boolean;
  readonly value: PermissionMode;
  readonly onSelect: (mode: PermissionMode) => void;
}

/**
 * The one question first run asks about guardrails: which mode new threads
 * start in. Auto is pre-selected and marked Recommended where the provider
 * has a reviewer; elsewhere Ask first is, and Auto says why it is not
 * offered. Full access is a choice, never the default, and the first pick
 * of it warns. The rows are the Access menu's: its icon, its words and a check
 * on the one chosen, so the control in the composer is already familiar.
 */
export function FirstRunModeStep(props: FirstRunModeStepProps) {
  const name = useId();
  const warning = useFullAccessWarning("machine");
  return (
    <section aria-label="Access" className="settings-card-section settings-card-section--open">
      <h2>Access</h2>
      <p className="first-run__intro">
        Choose when Octant asks for permission. You can switch access in the composer or change the
        default in Settings › Threads › Access.
      </p>
      <OctantRadioGroup<PermissionMode>
        aria-label="Access for new threads"
        className="setgroup first-run__modes"
        onValueChange={(mode) => warning.guard(mode, () => props.onSelect(mode))}
        value={props.value}
      >
        {PERMISSION_MODE_OPTIONS.map((option) => {
          const unsupported = option.id === "auto" && !props.autoSupported;
          const id = `${name}-${option.id}`;
          const Icon = PERMISSION_MODE_ICON[option.id];
          return (
            <OctantRadioGroupItem<PermissionMode>
              aria-describedby={`${id}-detail`}
              aria-labelledby={`${id}-label`}
              className="first-run__mode"
              data-mode={option.id}
              disabled={unsupported}
              key={option.id}
              value={option.id}
            >
              <Icon aria-hidden="true" className="first-run__mode-icon" size={16} />
              <span className="first-run__mode-text">
                <span className="first-run__mode-label" id={`${id}-label`}>
                  {option.label}
                  {option.id === "auto" && !unsupported ? (
                    <OctantBadge>Recommended</OctantBadge>
                  ) : null}
                </span>
                <span className="first-run__mode-detail" id={`${id}-detail`}>
                  {unsupported ? AUTO_UNSUPPORTED_REASON : option.detail}
                </span>
              </span>
              {props.value === option.id ? (
                <Check aria-hidden="true" className="first-run__mode-check" size={16} />
              ) : null}
            </OctantRadioGroupItem>
          );
        })}
      </OctantRadioGroup>
      {warning.dialog}
    </section>
  );
}
