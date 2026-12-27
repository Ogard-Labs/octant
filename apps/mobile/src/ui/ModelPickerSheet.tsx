import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Keyboard, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text, TextInput } from "./Text";
import type { ProviderModelOption, ProviderModelOptionValues } from "@octant/contracts";
import { Icon } from "./Icon";
import { ChoicePill } from "./ChoicePill";
import { hasProviderMark, ProviderMark } from "./ProviderMark";
import {
  chosenReasoningLabel,
  modelSettingValueLabel,
  selectableModelSettings,
} from "../inbox/modelSettings";
import type { ModelPreferences } from "../inbox/useModelPreferences";
import { ToolButton } from "./ToolButton";
import { radii, space, typography, useTheme } from "../../design-system";
import { BottomSheet } from "./BottomSheet";
import { t, tShared } from "../language/translate";

export interface ModelOption {
  readonly id: string;
  readonly label: string;
  readonly detail?: string;
  readonly driverKind?: string;
  readonly providerInstanceId?: string;
  readonly providerLabel?: string;
}

export interface ModelPickerSheetProps {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly options: ReadonlyArray<ModelOption>;
  readonly selectedId?: string | undefined;
  readonly modelPreferences?: ModelPreferences | undefined;
  /** Only a live thread moving between layouts carries the open search. */
  readonly search?: RefObject<ModelSearch | undefined> | undefined;
  /** Only a confirmed change belongs in Recent. */
  readonly onApply?: (() => Promise<boolean>) | undefined;
  readonly applyDisabled?: boolean | undefined;
  readonly settingsOnly?: boolean | undefined;
  readonly handoff?: boolean | undefined;
  readonly onSelect: (id: string) => void;
  /** What the selected model declares, such as reasoning effort. */
  readonly settings?: ReadonlyArray<ProviderModelOption> | undefined;
  /** The chosen value per option id; an absent id is the model's default. */
  readonly values?: ProviderModelOptionValues | undefined;
  /** `undefined` returns the option to its default. */
  readonly onChangeValue?: ((optionId: string, value: string | undefined) => void) | undefined;
}

interface ProviderGroup {
  readonly key: string;
  readonly label: string;
  readonly driverKind?: string;
  readonly options: ReadonlyArray<ModelOption>;
}

const DEFAULT_CHOICE = "default";
type Shelf = "all" | "favorites" | "recent" | `account:${string}`;
export interface ModelSearch {
  readonly query: string;
  readonly filter?: Shelf;
}
const emptySearch: ModelSearch = { query: "" };
const SEARCH_THRESHOLD = 6;
const valueChoice = (value: string) => `value:${value}`;

function groupModelOptions(options: ReadonlyArray<ModelOption>): ReadonlyArray<ProviderGroup> {
  const byKey = new Map<
    string,
    { label: string; driverKind?: string; options: Array<ModelOption> }
  >();
  for (const option of options) {
    const key = option.providerInstanceId ?? option.providerLabel ?? option.detail ?? "";
    const existing = byKey.get(key);
    if (existing !== undefined) {
      existing.options.push(option);
      if (existing.driverKind === undefined && option.driverKind !== undefined) {
        existing.driverKind = option.driverKind;
      }
    } else {
      byKey.set(key, {
        label: option.providerLabel ?? option.detail ?? "",
        ...(option.driverKind === undefined ? {} : { driverKind: option.driverKind }),
        options: [option],
      });
    }
  }
  const groups = [...byKey.entries()];
  return groups.map(([key, group], index) => {
    const sameName = groups.filter(([, entry]) => entry.label === group.label);
    const ordinal = sameName.findIndex(([id]) => id === key) + 1;
    return {
      ...group,
      key,
      label: !group.label
        ? t`Account ${index + 1}`
        : sameName.length > 1
          ? `${group.label} ${ordinal}`
          : group.label,
    };
  });
}

export function ModelPickerSheet(props: ModelPickerSheetProps) {
  const { colors } = useTheme();
  const { modelPreferences: preferences, onApply, onChangeValue } = props;
  const [{ query, filter }, setSearch] = useState<ModelSearch>(emptySearch);
  const { visible: open, search } = props;
  useLayoutEffect(() => {
    if (!open) return;
    setSearch(search?.current ?? emptySearch);
  }, [open, search]);
  function changeSearch(next: ModelSearch) {
    setSearch(next);
    if (search) search.current = next;
  }
  const setQuery = (query: string) => changeSearch(filter ? { query, filter } : { query });
  const list = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const groups = useMemo(() => groupModelOptions(props.options), [props.options]);
  const multiple = groups.length > 1;
  const showSearch = multiple || props.options.length > (preferences ? 1 : SEARCH_THRESHOLD);
  const term = query.trim().toLowerCase();
  const chosenGroup = groups.find((group) =>
    group.options.some((model) => model.id === props.selectedId),
  );
  const shelf: Shelf = filter ?? (multiple && chosenGroup ? `account:${chosenGroup.key}` : "all");
  const mixed = term !== "" || shelf === "recent" || shelf === "favorites";
  const settings = selectableModelSettings(props.settings);
  const selected = chosenGroup?.options.find((model) => model.id === props.selectedId);
  const summary =
    onApply && selected && chosenGroup
      ? [
          selected.label,
          chosenGroup.label,
          chosenReasoningLabel(settings, props.values ?? {}, t("Default reasoning")),
        ]
          .filter(Boolean)
          .join(" · ")
      : undefined;
  const hasRail = multiple || preferences !== undefined;
  const showApply = onApply !== undefined;
  const account = groups.find((g) => shelf === "account:" + g.key);
  useLayoutEffect(() => {
    if (!open || (shelf.startsWith("account:") && !account)) {
      setSearch(emptySearch);
      if (search) search.current = undefined;
    }
  }, [open, search, shelf, account]);
  useEffect(() => {
    list.current?.scrollTo({ y: 0, animated: false });
  }, [shelf, term]);

  // Search always covers every account. Resolve stored ids against this computer's
  // current catalog, so a missing model cannot be chosen from an old shortcut.
  const catalog = groups.flatMap((g) => g.options.map((model) => ({ model, group: g })));
  const shortcuts =
    shelf === "favorites"
      ? preferences?.favorites
      : shelf === "recent"
        ? preferences?.recent
        : undefined;
  const visible =
    term !== ""
      ? catalog.filter(({ model, group }) =>
          [model.label, group.label, model.detail, model.id].some((t) =>
            t?.toLowerCase().includes(term),
          ),
        )
      : shortcuts
        ? shortcuts.flatMap((id) => catalog.find((entry) => entry.model.id === id) ?? [])
        : account
          ? catalog.filter((entry) => entry.group === account)
          : catalog;
  const quiet = { color: colors.textSecondary };
  const heading = (text: string, driver?: string) => (
    <View style={styles.heading}>
      {driver ? <ProviderMark driverKind={driver} size={15} /> : null}
      <Text
        accessibilityRole="header"
        style={[styles.caption, quiet, { fontWeight: "600", flexShrink: 1 }]}
      >
        {text}
      </Text>
    </View>
  );
  function tab(target: Shelf, label: string, icon: React.ReactNode, testID: string) {
    const active = term === "" && shelf === target;
    return (
      <Pressable
        key={target}
        accessibilityRole="tab"
        accessibilityLabel={label}
        accessibilityState={{ selected: active }}
        testID={testID}
        onPress={() => {
          Keyboard.dismiss();
          changeSearch({ query: "", filter: target });
        }}
        style={styles.tab}
      >
        <View style={[styles.face, active ? { backgroundColor: colors.selection } : null]}>
          {icon}
        </View>
      </Pressable>
    );
  }
  return (
    <BottomSheet
      onClose={props.onClose}
      title={t("Model")}
      visible={props.visible}
      size={
        multiple || showApply || props.options.length > 3 || settings.length > 0 ? "full" : "half"
      }
    >
      {props.options.length === 0 ? (
        <Text style={[styles.empty, quiet]} testID="mobile-model-empty">
          {t("Connect a computer to see its models. The phone never stores provider secrets.")}
        </Text>
      ) : (
        <>
          <View style={styles.body}>
            {hasRail ? (
              <View style={[styles.rail, { borderRightColor: colors.hairline }]}>
                <ScrollView
                  testID="mobile-model-provider-rail"
                  keyboardShouldPersistTaps="handled"
                  showsVerticalScrollIndicator={false}
                >
                  {preferences ? (
                    <>
                      {tab(
                        "favorites",
                        t("Favorites"),
                        <Icon name="star" size={18} color={colors.textSecondary} />,
                        "mobile-model-favorites",
                      )}
                      {tab(
                        "recent",
                        t("Recent"),
                        <Icon name="time-outline" size={20} color={colors.textSecondary} />,
                        "mobile-model-recent",
                      )}
                    </>
                  ) : null}
                  {multiple
                    ? tab(
                        "all",
                        t("All models"),
                        <Icon name="layers-outline" size={19} color={colors.textSecondary} />,
                        "mobile-model-provider-all",
                      )
                    : null}
                  {groups.map((g) => {
                    const same = groups.filter((a) => a.driverKind === g.driverKind);
                    const marked = g.driverKind && hasProviderMark(g.driverKind);
                    const target: Shelf = multiple ? `account:${g.key}` : "all";
                    return tab(
                      target,
                      g.label,
                      <>
                        {g.driverKind && marked ? (
                          <ProviderMark driverKind={g.driverKind} size={21} />
                        ) : (
                          <Text style={[styles.caption, quiet]}>
                            {g.label.slice(0, 2).toUpperCase()}
                          </Text>
                        )}
                        {same.length > 1 ? (
                          <Text
                            style={[
                              styles.badge,
                              {
                                backgroundColor: colors.surfaceElevatedSolid,
                                color: colors.textPrimary,
                              },
                            ]}
                          >
                            {same.indexOf(g) + 1}
                          </Text>
                        ) : null}
                      </>,
                      `mobile-model-provider-${g.key}`,
                    );
                  })}
                </ScrollView>
              </View>
            ) : null}
            <ScrollView
              ref={list}
              style={styles.list}
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              testID="mobile-model-list"
            >
              {mixed
                ? heading(
                    term
                      ? t("Search results")
                      : shelf === "favorites"
                        ? t("Favorites")
                        : t("Recent"),
                  )
                : null}
              {visible.length === 0 ? (
                <Text style={[styles.empty, quiet]} testID="mobile-model-no-matches">
                  {term
                    ? t("No models match.")
                    : shelf === "favorites"
                      ? t("Tap the star beside a model to save it here.")
                      : t("Models you choose will appear here.")}
                </Text>
              ) : null}
              {visible.map(({ model, group }, index) => {
                const chosen = model.id === props.selectedId;
                const favorite = preferences?.favorites.includes(model.id) === true;
                const subtitle = mixed
                  ? group.label
                  : model.providerLabel && model.detail !== model.providerLabel
                    ? model.detail
                    : undefined;
                const name = `${model.label}, ${group.label}`;
                return (
                  <View
                    key={model.id}
                    onLayout={
                      chosen && !mixed && index > 3
                        ? (event) =>
                            list.current?.scrollTo({
                              y: event.nativeEvent.layout.y,
                              animated: false,
                            })
                        : undefined
                    }
                  >
                    {!mixed && visible[index - 1]?.group !== group
                      ? heading(group.label, group.driverKind)
                      : null}
                    <View
                      style={[styles.row, chosen ? { backgroundColor: colors.selection } : null]}
                    >
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={name}
                        accessibilityState={{ selected: chosen }}
                        onPress={() => {
                          Keyboard.dismiss();
                          if (!onApply) preferences?.record(model.id);
                          props.onSelect(model.id);
                        }}
                        style={styles.choice}
                        testID={`mobile-model-option-${model.id}`}
                      >
                        {mixed && group.driverKind ? (
                          <ProviderMark driverKind={group.driverKind} size={17} />
                        ) : null}
                        <View style={styles.words}>
                          <Text
                            style={[
                              styles.label,
                              {
                                color: chosen ? colors.textStrong : colors.textPrimary,
                                fontWeight: chosen ? "600" : "500",
                              },
                            ]}
                          >
                            {model.label}
                          </Text>
                          {subtitle ? (
                            <Text style={[styles.caption, quiet]}>{subtitle}</Text>
                          ) : null}
                        </View>
                        {chosen ? <Icon color={colors.accent} name="checkmark" size={18} /> : null}
                      </Pressable>
                      {preferences ? (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={
                            favorite
                              ? t`Remove ${name} from favorites`
                              : t`Add ${name} to favorites`
                          }
                          accessibilityState={{ selected: favorite }}
                          onPress={() => preferences.toggle(model.id)}
                          testID={`mobile-model-star-${model.id}`}
                          style={styles.tab}
                        >
                          <Icon
                            name={favorite ? "star" : "star-outline"}
                            size={17}
                            color={favorite ? colors.textStrong : colors.textSecondary}
                          />
                        </Pressable>
                      ) : null}
                    </View>
                    {chosen && settings.length > 0 && onChangeValue ? (
                      <View style={[styles.options, { backgroundColor: colors.control }]}>
                        {settings.map((option) => {
                          const current = props.values?.[option.id];
                          return (
                            <ChoicePill
                              key={option.id}
                              look="setting"
                              onSelect={(id) =>
                                onChangeValue(
                                  option.id,
                                  id === DEFAULT_CHOICE ? undefined : id.slice("value:".length),
                                )
                              }
                              options={[
                                { id: DEFAULT_CHOICE, label: t("Default") },
                                ...option.values.map((value) => ({
                                  id: valueChoice(value),
                                  label: modelSettingValueLabel(value),
                                })),
                              ]}
                              selected={
                                current !== undefined && option.values.includes(current)
                                  ? valueChoice(current)
                                  : DEFAULT_CHOICE
                              }
                              testID={`mobile-model-setting-${option.id}`}
                              title={option.displayName}
                            />
                          );
                        })}
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </ScrollView>
          </View>
          {props.handoff && chosenGroup ? (
            <Text
              style={[styles.notice, quiet]}
              testID="mobile-model-handoff"
            >{t`Your next message shares conversation context with ${chosenGroup.label}.`}</Text>
          ) : null}
          {props.settingsOnly && selected ? (
            <Text style={[styles.notice, quiet]}>
              {t(
                "Only this model is available for this thread. You can still change its settings.",
              )}
            </Text>
          ) : null}
          {preferences?.temporary ? (
            <Text style={[styles.notice, quiet]}>
              {t("Favorites and recent models are available for this session only.")}
            </Text>
          ) : null}
          {summary ? (
            <Text
              accessibilityLabel={t`Selected model, ${tShared(summary)}`}
              numberOfLines={2}
              style={[styles.notice, { color: colors.textPrimary, fontWeight: "500" }]}
              testID="mobile-model-selection"
            >
              {tShared(summary)}
            </Text>
          ) : null}
          {showSearch || showApply ? (
            <View style={styles.footer}>
              {showSearch ? (
                <View
                  style={[
                    styles.search,
                    { borderColor: colors.border, backgroundColor: colors.control },
                  ]}
                >
                  <Icon color={colors.textSecondary} name="search" size={18} />
                  <TextInput
                    accessibilityLabel={t("Search models")}
                    autoCapitalize="none"
                    autoCorrect={false}
                    onChangeText={setQuery}
                    placeholder={t("Search models…")}
                    placeholderTextColor={colors.textSecondary}
                    style={[styles.input, { color: colors.textPrimary }]}
                    testID="mobile-model-search"
                    value={query}
                  />
                  {query ? (
                    <Pressable
                      accessibilityLabel={t("Clear search")}
                      accessibilityRole="button"
                      hitSlop={8}
                      onPress={() => setQuery("")}
                    >
                      <Icon color={colors.textSecondary} name="close-circle" size={18} />
                    </Pressable>
                  ) : null}
                </View>
              ) : (
                <View style={styles.words} />
              )}
              {onApply ? (
                <ToolButton
                  label={t("Apply")}
                  primary
                  disabled={!!props.applyDisabled || !selected}
                  onPress={async () => {
                    if (selected && (await onApply())) preferences?.record(selected.id);
                  }}
                  testID="mobile-model-apply"
                />
              ) : null}
            </View>
          ) : null}
        </>
      )}
    </BottomSheet>
  );
}

const target = Platform.OS === "android" ? 48 : 44;
const styles = StyleSheet.create({
  body: { flex: 1, flexDirection: "row", minHeight: 0 },
  rail: { borderRightWidth: StyleSheet.hairlineWidth, paddingHorizontal: 2 },
  tab: { minHeight: target, minWidth: target, alignItems: "center", justifyContent: "center" },
  face: {
    width: 38,
    height: 38,
    borderRadius: radii.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  badge: {
    position: "absolute",
    bottom: 0,
    right: 0,
    ...typography.micro,
    fontWeight: "600",
    minWidth: 15,
    textAlign: "center",
    borderRadius: radii.pill,
  },
  list: { flex: 1 },
  content: { paddingHorizontal: space.sm, paddingBottom: space.lg },
  heading: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: space.sm,
    paddingTop: space.sm,
    paddingBottom: space.xs,
  },
  caption: { ...typography.caption },
  empty: { ...typography.detail, padding: space.md },
  row: { flexDirection: "row", alignItems: "center", borderRadius: radii.sm },
  choice: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    minHeight: target,
    gap: space.sm,
  },
  words: { flex: 1 },
  label: { ...typography.body },
  options: { borderRadius: radii.md, marginTop: space.xs, marginBottom: space.sm },
  notice: { ...typography.caption, paddingHorizontal: space.md },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  search: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: 12,
    minHeight: target,
    borderRadius: radii.pill,
    borderWidth: StyleSheet.hairlineWidth,
  },
  input: { flex: 1, fontSize: typography.detail.fontSize, paddingVertical: space.sm },
});
