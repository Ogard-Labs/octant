import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { NextMessageSuggestionsSetting } from "@octant/contracts/shell";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { OctantSwitch } from "../ui/base/OctantSwitch";
import { SettingRow } from "./primitives";

const ALL_MODES: ReadonlyArray<ThreadRoute> = [
  THREAD_ROUTE.text,
  THREAD_ROUTE.folder,
  THREAD_ROUTE.checkout,
];

const MODE_ROWS: Readonly<
  Record<
    ThreadRoute,
    {
      readonly label: string;
      readonly where: string;
      /** Which threads the row is for, where its name does not say. */
      readonly note?: string;
      readonly settingId: string;
    }
  >
> = {
  [THREAD_ROUTE.text]: {
    label: "Suggest my next message",
    where: "in text conversations",
    settingId: "next-message-suggestions-text",
  },
  [THREAD_ROUTE.folder]: {
    label: "Suggest my next message",
    where: "in folder threads",
    settingId: "next-message-suggestions-folder",
  },
  [THREAD_ROUTE.checkout]: {
    label: "In general threads",
    where: "in general threads",
    note: "Every thread except text conversations and folder threads.",
    settingId: "next-message-suggestions-checkout",
  },
};

export interface NextMessageSuggestionsSettingsProps {
  /** The stored setting; absent means on in every kind of thread. */
  readonly value: NextMessageSuggestionsSetting | undefined;
  readonly onChange: (next: NextMessageSuggestionsSetting) => void;
  readonly focusedSetting: string | undefined;
}

const EVERY_MODE: NextMessageSuggestionsSetting = { enabled: true, modes: ALL_MODES };

/**
 * Settings › Threads: the one choice of where suggestions come from, and
 * whether general threads offer them. Each optional scope has its own
 * switch beside its other defaults.
 */
export function NextMessageSuggestionsSettings(props: NextMessageSuggestionsSettingsProps) {
  const setting = props.value ?? EVERY_MODE;
  return (
    <>
      <SettingRow
        description="Suggests what to write next; Prefer provider may add to your plan or API usage."
        more="With In reply, the agent writes the suggestions at the end of its answer, whatever the provider. With Prefer provider, the provider makes them in a request of its own, or the agent writes them where it cannot. Tab or Right Arrow puts one in your draft without sending it, and Escape hides them. Conversations with Tools off get none."
        focused={props.focusedSetting === "next-message-suggestions"}
        label="Suggest my next message"
        scope="app"
        settingId="next-message-suggestions"
      >
        <OctantSelectField
          aria-describedby="next-message-suggestions-description"
          aria-label="Suggest my next message"
          className="settings-view__select window-no-drag"
          options={[
            { id: "off", label: "Off" },
            { id: "reply", label: "In reply" },
            { id: "native", label: "Prefer provider" },
          ]}
          value={!setting.enabled ? "off" : setting.native === true ? "native" : "reply"}
          onValueChange={(source) =>
            props.onChange({
              enabled: source !== "off",
              modes: setting.modes,
              ...(source === "native" ? { native: true } : {}),
            })
          }
        />
      </SettingRow>
      <NextMessageSuggestionsModeSetting {...props} mode={THREAD_ROUTE.checkout} />
    </>
  );
}

/** Whether one kind of thread offers suggestions; its choice is kept while they are off. */
export function NextMessageSuggestionsModeSetting(
  props: NextMessageSuggestionsSettingsProps & { readonly mode: ThreadRoute },
) {
  const setting = props.value ?? EVERY_MODE;
  const row = MODE_ROWS[props.mode];
  const description = setting.enabled ? row.note : "Turn on suggestions first.";
  return (
    <SettingRow
      dependent={setting.enabled ? "active" : "inactive"}
      description={description}
      focused={props.focusedSetting === row.settingId}
      label={row.label}
      scope="app"
      settingId={row.settingId}
    >
      <OctantSwitch
        checked={setting.modes.includes(props.mode)}
        disabled={!setting.enabled}
        {...(description === undefined ? {} : { describedBy: `${row.settingId}-description` })}
        label={`Suggest my next message ${row.where}`}
        onCheckedChange={(on) =>
          props.onChange({
            ...setting,
            modes: ALL_MODES.filter((candidate) =>
              candidate === props.mode ? on : setting.modes.includes(candidate),
            ),
          })
        }
      />
    </SettingRow>
  );
}
