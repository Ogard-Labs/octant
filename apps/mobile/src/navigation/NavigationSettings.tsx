import { useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { space, useTheme } from "../../design-system";
import { useAppearance } from "../appearance/AppearanceContext";
import { BottomSheet } from "../ui/BottomSheet";
import { IconButton } from "../ui/IconButton";
import { ListRow, ListSection } from "../ui/NativeChrome";
import {
  DEFAULT_DESTINATIONS,
  hiddenPlaces,
  orderedPlaces,
  PHONE_LIMIT,
  phoneTabs,
  replacePhoneTab,
  type Destination,
} from "./places";
import { t } from "../language/translate";

function DestinationList({ bar }: { readonly bar: "phone" | "rail" }) {
  const { colors } = useTheme();
  const { preferences, setNavigation } = useAppearance();
  const ids = preferences.navigation?.[bar] ?? DEFAULT_DESTINATIONS;
  const phone = bar === "phone";
  const hidden = hiddenPlaces(ids);
  const save = (next: ReadonlyArray<Destination>) =>
    setNavigation({ ...preferences.navigation, [bar]: next });
  const visible = orderedPlaces(ids);
  const [adding, setAdding] = useState<Destination>();
  const replacement = hidden.find(({ id }) => id === adding);
  const full = phone && ids.length >= PHONE_LIMIT;

  return (
    <>
      <ListSection
        title={phone ? t("Phone tabs") : t("Right rail")}
        footer={
          phone
            ? t(
                "Choose up to four tabs. When full, choose a new tab, then pick which one moves to More.",
              )
            : t("The right rail appears on wide screens. Open hidden places from More.")
        }
      >
        {visible.map((place, index) => {
          const move = (offset: number) => {
            const reordered = ids.filter((id) => id !== place.id);
            reordered.splice(index + offset, 0, place.id);
            save(reordered);
          };
          const isLastVisible = index === visible.length - 1 && hidden.length === 0;
          return (
            <View
              key={place.id}
              style={[
                styles.row,
                isLastVisible
                  ? null
                  : {
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderBottomColor: colors.hairline,
                    },
              ]}
            >
              <View style={styles.label}>
                <ListRow
                  accessibilityLabel={t`Hide ${place.label}, ${index + 1} of ${ids.length}`}
                  accessory="none"
                  disabled={ids.length === 1}
                  icon="remove-circle-outline"
                  label={place.label}
                  last
                  onPress={() => save(ids.filter((id) => id !== place.id))}
                  testID={`mobile-${bar}-hide-${place.id}`}
                />
              </View>
              <IconButton
                accessibilityLabel={t`Move ${place.label} up`}
                name="arrow-up"
                variant="ghost"
                size={48}
                disabled={index === 0}
                onPress={() => move(-1)}
                testID={`mobile-${bar}-up-${place.id}`}
              />
              <IconButton
                accessibilityLabel={t`Move ${place.label} down`}
                name="arrow-down"
                variant="ghost"
                size={48}
                disabled={index === ids.length - 1}
                onPress={() => move(1)}
                testID={`mobile-${bar}-down-${place.id}`}
              />
            </View>
          );
        })}
        {hidden.map((place, index) => (
          <ListRow
            key={place.id}
            accessory="none"
            icon="add-circle-outline"
            label={t`Show ${place.label}`}
            last={index === hidden.length - 1}
            onPress={() => (full ? setAdding(place.id) : save([...ids, place.id]))}
            testID={`mobile-${bar}-show-${place.id}`}
          />
        ))}
      </ListSection>
      {full && replacement ? (
        <BottomSheet
          onClose={() => setAdding(undefined)}
          visible
          size="fitted"
          testID="mobile-tab-replacement"
          title={t`Show ${replacement.label}`}
        >
          <ScrollView bounces={false}>
            <ListSection title={t("Choose a tab to move to More")}>
              {visible.map((outgoing, index) => {
                const next = replacePhoneTab(ids, outgoing.id, replacement.id);
                const preview = phoneTabs(next)
                  .map(({ label }) => label)
                  .join(" · ");
                return (
                  <ListRow
                    key={outgoing.id}
                    icon={outgoing.icon}
                    accessory="none"
                    label={t`Replace ${outgoing.label}`}
                    detail={preview}
                    detailLines={4}
                    last={index === visible.length - 1}
                    onPress={() => {
                      setAdding(undefined);
                      save(next);
                    }}
                    testID={`mobile-phone-replace-${outgoing.id}`}
                  />
                );
              })}
            </ListSection>
          </ScrollView>
        </BottomSheet>
      ) : null}
    </>
  );
}

export function NavigationSettings() {
  const { preferences, setNavigation } = useAppearance();
  const { sidebarWidth, ...bars } = preferences.navigation ?? {};
  return (
    <>
      <DestinationList bar="phone" />
      <DestinationList bar="rail" />
      <ListSection
        title={t("Sidebar")}
        footer={t(
          "On a wide screen, drag the handle at the edge of the sidebar to change its width.",
        )}
      >
        <ListRow
          label={t("Use automatic width")}
          accessory={sidebarWidth === undefined ? "check" : "none"}
          detail={sidebarWidth === undefined ? undefined : t`Preferred width: ${sidebarWidth} pt`}
          last
          onPress={() => setNavigation(bars)}
          testID="mobile-sidebar-automatic"
        />
      </ListSection>
      <ListSection>
        <ListRow
          label={t("Reset tabs and rail")}
          accessory="none"
          last
          onPress={() => setNavigation(sidebarWidth === undefined ? {} : { sidebarWidth })}
          testID="mobile-navigation-reset"
        />
      </ListSection>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", paddingRight: space.xs },
  label: { flex: 1 },
});
