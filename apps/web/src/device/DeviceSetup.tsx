import { Check, CircleDashed, CircleX, RefreshCw } from "../ui/icons";
import { InfoTip } from "../shell/PaneBar";
import { thisComputerName, useHostPlatform } from "../platform";
import { OctantButton } from "../ui/base/OctantButton";
import type { IconComponent } from "../ui/icons";
import { DeviceCard } from "./DeviceCard";
import type { DeviceSetupCheck } from "./deviceModel";

/**
 * What stands between the host and a running device, one row per check. A row
 * that failed says the one thing to do about it. Octant installs nothing.
 */
export function DeviceSetup(props: {
  readonly title: string;
  readonly icon?: IconComponent;
  readonly checks: ReadonlyArray<DeviceSetupCheck>;
  readonly note?: string;
  readonly checking: boolean;
  readonly onCheckAgain?: () => void;
}) {
  const computer = thisComputerName(useHostPlatform());
  return (
    <DeviceCard
      align="start"
      actions={
        props.onCheckAgain === undefined ? undefined : (
          <OctantButton
            disabled={props.checking}
            onClick={props.onCheckAgain}
            type="button"
            variant="secondary"
          >
            {/* The same Check again as every tool's state: the retry glyph, then the words. */}
            <RefreshCw aria-hidden="true" size={16} />
            {props.checking ? "Checking…" : "Check again"}
          </OctantButton>
        )
      }
      marks={
        <InfoTip
          text={props.note ?? `Octant checks these on ${computer}. Nothing is installed for you.`}
        />
      }
      {...(props.icon === undefined ? {} : { icon: props.icon })}
      title={props.title}
    >
      <ul className="device-checks">
        {props.checks.map((check) => (
          <li data-state={check.state} key={check.id}>
            <span className="device-checks__mark">
              {check.state === "ok" ? (
                <Check aria-hidden="true" size={16} />
              ) : check.state === "missing" ? (
                <CircleX aria-hidden="true" size={16} />
              ) : (
                <CircleDashed aria-hidden="true" size={16} />
              )}
            </span>
            <span className="device-checks__body">
              <span>
                {check.label}
                <span className="sr-only">
                  {check.state === "ok"
                    ? ", done"
                    : check.state === "missing"
                      ? ", missing"
                      : ", not checked yet"}
                </span>
              </span>
              {check.detail === undefined ? null : (
                <span className="device-checks__detail">{check.detail}</span>
              )}
              {check.fix === undefined ? null : (
                <span className="device-checks__fix">{check.fix}</span>
              )}
            </span>
          </li>
        ))}
      </ul>
    </DeviceCard>
  );
}
