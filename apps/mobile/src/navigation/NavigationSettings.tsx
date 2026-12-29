import { useRef, useState } from "react";
import { ScrollView, StyleSheet, View } from "react-native";
import { space, useTheme } from "../../design-system";
import { useAppearance } from "../appearance/AppearanceContext";
import { BottomSheet } from "../ui/BottomSheet";
import { useWideScreenSettings } from "../settings/useWideScreenSettings";
import { Icon } from "../ui/Icon";
import { destinationDrag } from "./destinationDrag";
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

const ROW_HEIGHT = 48;

interface Drag {
  readonly id: Destination;
  readonly from: number;
  readonly to: number;
  readonly offset: number;
  readonly height: number;
}

/** Leave a gap at the drop position without reparenting the active touch target. */
function previewOffset(drag: Drag | undefined, index: number): number {
  if (!drag) return 0;
  if (index === drag.from) return drag.offset;
  if (index > drag.from && index <= drag.to) return -drag.height;
  if (index < drag.from && index >= drag.to) return drag.height;
  return 0;
}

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

  const heights = useRef(new Map<Destination, number>());
  const start = useRef(0);
  const [drag, setDrag] = useState<Drag>();
  const [editing, setEditing] = useState<Destination>();
  const move = (from: number, to: number) => {
    const id = ids[from];
    if (id === undefined || from === to || to < 0 || to >= ids.length) return;
    const next = ids.filter((other) => other !== id);
    next.splice(to, 0, id);
    save(next);
  };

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
          const last = index === visible.length - 1;
          const only = ids.length === 1;
          const active = drag?.id === place.id;
          const expanded = editing === place.id;
          const reorder = t`Reorder ${place.label}, ${index + 1} of ${ids.length}`;
          const toggle = () => setEditing(expanded ? undefined : place.id);
          const up = t`Move ${place.label} up`;
          const down = t`Move ${place.label} down`;
          const preview = (pageY: number) => {
            const sizes = ids.map((id) => heights.current.get(id) ?? ROW_HEIGHT);
            return {
              id: place.id,
              from: index,
              height: sizes[index] ?? ROW_HEIGHT,
              ...destinationDrag(sizes, index, pageY - start.current),
            };
          };
          return (
            <View
              key={place.id}
              style={[
                last
                  ? null
                  : {
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderBottomColor: colors.hairline,
                    },
                drag ? { transform: [{ translateY: previewOffset(drag, index) }] } : null,
                active ? { zIndex: 1, backgroundColor: colors.surfaceElevatedSolid } : null,
              ]}
            >
              <View
                style={styles.row}
                onLayout={({ nativeEvent }) =>
                  heights.current.set(place.id, nativeEvent.layout.height)
                }
              >
                <View style={styles.label}>
                  <ListRow
                    icon={place.icon}
                    label={place.label}
                    accessory="none"
                    accessibilityLabel={only ? place.label : reorder}
                    expanded={expanded}
                    onPress={only ? undefined : toggle}
                    testID={`mobile-${bar}-reorder-${place.id}`}
                    last
                  />
                </View>
                <IconButton
                  accessibilityLabel={t`Hide ${place.label}, ${index + 1} of ${ids.length}`}
                  name="remove-circle-outline"
                  variant="ghost"
                  size={ROW_HEIGHT}
                  iconSize={21}
                  disabled={only}
                  onPress={() => {
                    setEditing(undefined);
                    save(ids.filter((id) => id !== place.id));
                  }}
                  testID={`mobile-${bar}-hide-${place.id}`}
                />
                {only ? null : (
                  <View
                    accessible
                    accessibilityRole="adjustable"
                    accessibilityLabel={reorder}
                    accessibilityValue={{ min: 1, max: ids.length, now: index + 1 }}
                    accessibilityActions={[
                      ...(index === 0 ? [] : [{ name: "decrement", label: up }]),
                      ...(last ? [] : [{ name: "increment", label: down }]),
                    ]}
                    onAccessibilityAction={({ nativeEvent }) => {
                      if (nativeEvent.actionName === "decrement") move(index, index - 1);
                      if (nativeEvent.actionName === "increment") move(index, index + 1);
                    }}
                    onStartShouldSetResponder={() => true}
                    onResponderTerminationRequest={() => false}
                    onResponderGrant={({ nativeEvent }) => {
                      start.current = nativeEvent.pageY;
                      setDrag(preview(nativeEvent.pageY));
                      // Keep the enclosing ScrollView from taking the drag on Android.
                      return true;
                    }}
                    onResponderMove={({ nativeEvent }) => {
                      if (Math.abs(nativeEvent.pageY - start.current) > 5) setEditing(undefined);
                      setDrag(preview(nativeEvent.pageY));
                    }}
                    onResponderTerminate={() => setDrag(undefined)}
                    onResponderRelease={({ nativeEvent }) => {
                      setDrag(undefined);
                      if (Math.abs(nativeEvent.pageY - start.current) <= 5) toggle();
                      else move(index, preview(nativeEvent.pageY).to);
                    }}
                    style={styles.handle}
                    testID={`mobile-${bar}-drag-${place.id}`}
                  >
                    <Icon
                      name="reorder-three-outline"
                      size={23}
                      color={active ? colors.accent : colors.textSecondary}
                    />
                  </View>
                )}
              </View>
              {expanded && !only ? (
                <View style={styles.steps}>
                  <IconButton
                    accessibilityLabel={up}
                    name="arrow-up"
                    variant="ghost"
                    size={ROW_HEIGHT}
                    disabled={index === 0}
                    onPress={() => move(index, index - 1)}
                    testID={`mobile-${bar}-up-${place.id}`}
                  />
                  <IconButton
                    accessibilityLabel={down}
                    name="arrow-down"
                    variant="ghost"
                    size={ROW_HEIGHT}
                    disabled={last}
                    onPress={() => move(index, index + 1)}
                    testID={`mobile-${bar}-down-${place.id}`}
                  />
                </View>
              ) : null}
            </View>
          );
        })}
      </ListSection>
      {hidden.length > 0 ? (
        <ListSection title={t("More")}>
          {hidden.map((place, index) => (
            <View
              style={[
                styles.row,
                index === hidden.length - 1
                  ? null
                  : {
                      borderBottomColor: colors.hairline,
                      borderBottomWidth: StyleSheet.hairlineWidth,
                    },
              ]}
              key={place.id}
            >
              <View style={styles.label}>
                <ListRow icon={place.icon} label={place.label} last />
              </View>
              <IconButton
                accessibilityLabel={t`Show ${place.label}`}
                name="add-circle-outline"
                variant="ghost"
                size={ROW_HEIGHT}
                iconSize={21}
                color={colors.accent}
                onPress={() => (full ? setAdding(place.id) : save([...ids, place.id]))}
                testID={`mobile-${bar}-show-${place.id}`}
              />
            </View>
          ))}
        </ListSection>
      ) : null}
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

export function NavigationSettings(props: { readonly showWide?: boolean }) {
  const { preferences, setNavigation } = useAppearance();
  const { sidebarWidth, ...bars } = preferences.navigation ?? {};
  const wide = useWideScreenSettings();
  const [expanded, setExpanded] = useState(false);
  const showWide =
    wide || props.showWide || expanded || sidebarWidth !== undefined || bars.rail !== undefined;

  const wideSettings = showWide ? (
    <>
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
    </>
  ) : (
    <ListSection>
      <ListRow
        label={t("Wide screens")}
        detail={`${t("Right rail")} · ${t("Sidebar")}`}
        icon="desktop-outline"
        expanded={false}
        last
        onPress={() => setExpanded(true)}
        testID="mobile-navigation-wide"
      />
    </ListSection>
  );
  return (
    <>
      {wide || props.showWide ? wideSettings : null}
      <DestinationList bar="phone" />
      {wide || props.showWide ? null : wideSettings}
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
  handle: { width: ROW_HEIGHT, height: ROW_HEIGHT, alignItems: "center", justifyContent: "center" },
  steps: { flexDirection: "row", justifyContent: "flex-end", paddingRight: space.xs },
});
