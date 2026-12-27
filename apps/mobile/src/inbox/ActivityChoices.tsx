import { useAppearance } from "../appearance/AppearanceContext";
import { activitySections, type ActivitySection } from "../appearance/AppearanceStore";
import { ListRow } from "../ui/NativeChrome";
import { activityLabels } from "./computerActivity";
import { t } from "../language/translate";

/** Which parts Activity shows on this device; in Activity itself and in Settings. */
export function ActivityChoices(props: {
  readonly onHide?: ((section: ActivitySection) => void) | undefined;
  readonly last?: boolean;
}) {
  const { preferences, setHiddenActivity } = useAppearance();
  const hidden = preferences.hiddenActivity ?? [];
  return activitySections.map((section, index) => {
    const label = section === "pullRequests" ? t("Pull requests") : activityLabels[section];
    const shown = !hidden.includes(section);
    return (
      <ListRow
        key={section}
        label={label}
        last={props.last === true && index === activitySections.length - 1}
        testID={`mobile-activity-show-${section}`}
        accessibilityLabel={shown ? t`${label}, shown` : t`${label}, hidden`}
        accessory={shown ? "check" : "none"}
        onPress={() => {
          if (shown) props.onHide?.(section);
          setHiddenActivity(
            shown ? [...hidden, section] : hidden.filter((other) => other !== section),
          );
        }}
      />
    );
  });
}
