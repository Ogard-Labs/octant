import {
  KEY_PROVIDER_DRIVER_KINDS,
  type ProviderInstanceId,
  type ThreadNativeSetupChoice,
} from "@octant/contracts";
import { useThreadNativeSetupServices } from "./ThreadNativeSetupContext";
export {
  ThreadNativeSetupProvider,
  useThreadNativeSetupServices,
  type ThreadNativeSetupServices,
} from "./ThreadNativeSetupContext";
import { ChevronDown } from "../ui/icons";
import { useEffect, useId, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import {
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRadioGroup,
  OctantMenuRadioItem,
  OctantMenuRoot,
  OctantMenuTrigger,
} from "../ui/base/OctantMenu";
import { useSideWithRoom } from "../ui/base/popupSide";

const OPTIONS: ReadonlyArray<{
  readonly id: ThreadNativeSetupChoice;
  readonly label: string;
  readonly detail: string;
}> = [
  {
    id: "inherit",
    label: "Account default",
    detail: "Follows this account’s switch, the Project’s trust, and the thread’s level.",
  },
  {
    id: "on",
    label: "On",
    detail: "Loads the provider’s own agents, web tools, skills, and tool servers here.",
  },
  {
    id: "off",
    label: "Off",
    detail: "Loads none of the provider’s own setup in this thread, even at Full access.",
  },
];

const DEFAULT_OPTION = OPTIONS[0] ?? {
  id: "inherit" as const,
  label: "Account default",
  detail: "",
};

/**
 * Turns a key provider's own setup on or off for one thread, or leaves it to
 * the account. Shown for a thread whose provider is one of the four key
 * providers; the host takes the change only from its own person, at a window
 * on this host or on a device they paired. The
 * choice takes effect on the thread's next turn.
 */
export function ThreadNativeSetupControl(props: {
  readonly threadId: string;
  readonly providerInstanceId: ProviderInstanceId;
  readonly disabled?: boolean;
}) {
  const services = useThreadNativeSetupServices();
  const idPrefix = useId();
  const popupSide = useSideWithRoom<HTMLButtonElement>("top");
  const [choice, setChoice] = useState<ThreadNativeSetupChoice>("inherit");
  const eligible =
    services?.instances.some(
      (instance) =>
        instance.id === props.providerInstanceId &&
        (KEY_PROVIDER_DRIVER_KINDS as ReadonlyArray<string>).includes(instance.driverKind),
    ) === true;
  useEffect(() => {
    if (services === undefined || !eligible) return;
    let current = true;
    void services
      .read(props.threadId)
      .then((read) => {
        if (current) setChoice(read);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [services, eligible, props.threadId]);
  if (services === undefined || !eligible) return null;
  const selected = OPTIONS.find((option) => option.id === choice) ?? DEFAULT_OPTION;
  return (
    <OctantMenuRoot onOpenChange={popupSide.settle}>
      <OctantMenuTrigger
        ref={popupSide.trigger}
        aria-label="Provider’s own setup"
        aria-description={selected.detail}
        className="checkout-composer-choice__trigger"
        disabled={props.disabled === true}
        render={<OctantButton size="sm" variant="ghost" />}
        title={selected.detail}
      >
        <span>Provider tools</span>
        {choice === "inherit" ? null : <span className="thread-info__value">{selected.label}</span>}
        <ChevronDown aria-hidden="true" size={12} />
      </OctantMenuTrigger>
      <OctantMenuPortal>
        <OctantMenuPositioner align="start" side={popupSide.side}>
          <OctantMenuPopup>
            <OctantMenuRadioGroup
              value={choice}
              onValueChange={(value) => {
                const next = OPTIONS.find((option) => option.id === value);
                if (next === undefined || next.id === choice) return;
                void services
                  .change(props.threadId, props.providerInstanceId, next.id)
                  .then(setChoice)
                  .catch(() => undefined);
              }}
            >
              {OPTIONS.map((option) => (
                <OctantMenuRadioItem
                  aria-describedby={`${idPrefix}-${option.id}-note`}
                  aria-labelledby={`${idPrefix}-${option.id}-label`}
                  closeOnClick
                  key={option.id}
                  value={option.id}
                >
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate" id={`${idPrefix}-${option.id}-label`}>
                      {option.label}
                    </span>
                    <span className="oct-menu-detail" id={`${idPrefix}-${option.id}-note`}>
                      {option.detail}
                    </span>
                  </span>
                </OctantMenuRadioItem>
              ))}
            </OctantMenuRadioGroup>
          </OctantMenuPopup>
        </OctantMenuPositioner>
      </OctantMenuPortal>
    </OctantMenuRoot>
  );
}
