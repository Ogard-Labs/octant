import type { PermissionMode } from "@octant/contracts/providers";
import { AUTO_UNSUPPORTED_REASON } from "@octant/domain/guardrail-policy";
import { useFullAccessWarning } from "../checkout/FullAccessWarning";
import { PERMISSION_MODE_ICON, PERMISSION_MODE_OPTIONS } from "../checkout/PermissionModePicker";
import { OctantButton } from "../ui/base/OctantButton";
import {
  OctantMenuChoiceItem,
  OctantMenuChoiceList,
  OctantMenuGroupLabel,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRoot,
  OctantMenuTrigger,
} from "../ui/base/OctantMenu";

export interface FirstRunAccessRowProps {
  /** Whether the provider new tasks start with has a reviewer of its own. */
  readonly autoSupported: boolean;
  readonly value: PermissionMode;
  readonly onSelect: (mode: PermissionMode) => void;
}

/** The level and what it means as one sentence: "Ask first: you approve…". */
export function accessMeaning(mode: PermissionMode): string {
  const option = PERMISSION_MODE_OPTIONS.find((candidate) => candidate.id === mode);
  if (option === undefined) return "";
  // The level's name takes the sentence's one colon.
  const detail = option.detail.replace(": ", ", ");
  return `${option.label}: ${detail.charAt(0).toLowerCase()}${detail.slice(1)}`;
}

/**
 * The one question first run asks about guardrails: which mode new threads
 * start in. Auto is pre-selected and marked Recommended where the provider
 * has a reviewer; elsewhere Ask first is, and Auto says why it is not
 * offered. Full access is a choice, never the default, and the first pick
 * of it warns.
 *
 * A row like Project and Model, saying the level and what it means. The five
 * choices open from Change in the composer's own Access menu, over the dialog:
 * as a list on the page they ran under the footer, which cut the third in two.
 */
export function FirstRunAccessRow(props: FirstRunAccessRowProps) {
  const warning = useFullAccessWarning("machine");
  return (
    <li className="setrow" data-state="ready">
      <span className="setrow-label">Access</span>
      <p className="setrow-hint">{accessMeaning(props.value)}</p>
      <div className="setrow-control">
        <OctantMenuRoot>
          <OctantMenuTrigger
            aria-label="Change Access"
            render={<OctantButton type="button" variant="secondary" />}
          >
            Change
          </OctantMenuTrigger>
          <OctantMenuPortal>
            <OctantMenuPositioner
              align="end"
              collisionAvoidance={{ side: "flip", align: "shift", fallbackAxisSide: "none" }}
              side="bottom"
              sideOffset={4}
            >
              <OctantMenuPopup className="w-[332px] max-w-(--available-width)">
                <OctantMenuChoiceList
                  onValueChange={(value) => {
                    const next = PERMISSION_MODE_OPTIONS.find((option) => option.id === value);
                    if (next === undefined || next.id === props.value) return;
                    warning.guard(next.id, () => props.onSelect(next.id));
                  }}
                  value={props.value}
                >
                  <OctantMenuGroupLabel>Access for new threads</OctantMenuGroupLabel>
                  {PERMISSION_MODE_OPTIONS.map((option) => {
                    const unsupported = option.id === "auto" && !props.autoSupported;
                    const Icon = PERMISSION_MODE_ICON[option.id];
                    return (
                      <OctantMenuChoiceItem
                        {...(option.id === "auto" && !unsupported ? { badge: "Recommended" } : {})}
                        description={unsupported ? AUTO_UNSUPPORTED_REASON : option.detail}
                        disabled={unsupported}
                        icon={<Icon aria-hidden="true" size={16} />}
                        key={option.id}
                        label={option.label}
                        tone={option.id === "full-access" ? "risk" : "default"}
                        value={option.id}
                      />
                    );
                  })}
                </OctantMenuChoiceList>
              </OctantMenuPopup>
            </OctantMenuPositioner>
          </OctantMenuPortal>
        </OctantMenuRoot>
        {warning.dialog}
      </div>
    </li>
  );
}
