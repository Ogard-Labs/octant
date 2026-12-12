import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Text, TextInput } from "./Text";
import type { ProviderModelOption, ProviderModelOptionValues } from "@octant/contracts";
import { Icon } from "./Icon";
import { ChoicePill } from "./ChoicePill";
import { ProviderMark } from "./ProviderMark";
import { modelSettingValueLabel, selectableModelSettings } from "../inbox/modelSettings";
import { mobileSpacing, mobileTypography } from "../theme/tokens";
import { radii, useTheme } from "../../design-system";
import { BottomSheet } from "./BottomSheet";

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
const ALL_PROVIDERS = "__all__";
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
  return [...byKey.entries()].map(([key, group]) => ({
    key,
    label: group.label,
    ...(group.driverKind === undefined ? {} : { driverKind: group.driverKind }),
    options: group.options,
  }));
}

export function ModelPickerSheet(props: ModelPickerSheetProps) {
  const { colors } = useTheme();
  const [query, setQuery] = useState("");
  const [providerFilter, setProviderFilter] = useState<string>(ALL_PROVIDERS);

  useEffect(() => {
    if (!props.visible) {
      setQuery("");
      setProviderFilter(ALL_PROVIDERS);
    }
  }, [props.visible]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        searchRow: {
          flexDirection: "row",
          alignItems: "center",
          gap: mobileSpacing.xs,
          marginHorizontal: mobileSpacing.md,
          marginBottom: mobileSpacing.sm,
          paddingHorizontal: mobileSpacing.sm,
          minHeight: 38,
          borderRadius: radii.sm,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          backgroundColor: colors.control,
        },
        searchInput: {
          flex: 1,
          color: colors.textPrimary,
          fontSize: mobileTypography.detail.fontSize,
          paddingVertical: 6,
        },
        providerRail: {
          paddingHorizontal: mobileSpacing.md,
          paddingBottom: mobileSpacing.sm,
          gap: mobileSpacing.xs,
        },
        providerPill: {
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: mobileSpacing.sm,
          minHeight: 32,
          borderRadius: radii.pill,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          backgroundColor: colors.control,
        },
        providerPillActive: {
          backgroundColor: colors.selection,
          borderColor: colors.hairlineStrong,
        },
        providerPillText: {
          color: colors.textSecondary,
          fontSize: mobileTypography.caption.fontSize,
          fontWeight: "500",
        },
        providerPillTextActive: {
          color: colors.textStrong,
          fontWeight: "600",
        },
        sectionRow: {
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          paddingHorizontal: mobileSpacing.md,
          paddingTop: mobileSpacing.sm,
          paddingBottom: mobileSpacing.xs,
        },
        section: {
          color: colors.textSecondary,
          fontSize: mobileTypography.caption.fontSize,
          fontWeight: "600",
        },
        empty: {
          color: colors.textSecondary,
          paddingHorizontal: mobileSpacing.md,
          paddingBottom: mobileSpacing.lg,
          fontSize: mobileTypography.detail.fontSize,
          lineHeight: 20,
        },
        row: {
          flexDirection: "row",
          alignItems: "center",
          gap: mobileSpacing.sm,
          marginHorizontal: mobileSpacing.sm,
          paddingHorizontal: mobileSpacing.md,
          paddingVertical: 11,
          borderRadius: radii.sm,
        },
        rowSelected: {
          backgroundColor: colors.selection,
        },
        rowText: { flex: 1, gap: 2 },
        label: {
          color: colors.textPrimary,
          fontSize: mobileTypography.body.fontSize,
          fontWeight: "500",
        },
        labelSelected: {
          color: colors.textStrong,
          fontWeight: "600",
        },
        detail: {
          color: colors.textSecondary,
          fontSize: mobileTypography.caption.fontSize,
        },
        settingRow: {
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: mobileSpacing.md,
          marginHorizontal: mobileSpacing.sm,
          paddingHorizontal: mobileSpacing.md,
          paddingVertical: mobileSpacing.sm,
        },
        settingLabel: {
          flexShrink: 1,
          color: colors.textPrimary,
          fontSize: mobileTypography.body.fontSize,
        },
      }),
    [colors],
  );

  const allGroups = useMemo(() => groupModelOptions(props.options), [props.options]);
  const hasMultipleProviders =
    allGroups.length >= 2 && allGroups.every((group) => group.label.length > 0);
  const trimmedQuery = query.trim().toLowerCase();

  const visibleGroups = useMemo(() => {
    return allGroups
      .filter((group) => providerFilter === ALL_PROVIDERS || group.key === providerFilter)
      .map((group) => {
        if (trimmedQuery.length === 0) return group;
        return {
          ...group,
          options: group.options.filter((option) =>
            `${option.label} ${option.providerLabel ?? ""} ${option.detail ?? ""} ${option.id}`
              .toLowerCase()
              .includes(trimmedQuery),
          ),
        };
      })
      .filter((group) => group.options.length > 0);
  }, [allGroups, providerFilter, trimmedQuery]);

  const selected = props.options.find((option) => option.id === props.selectedId);
  const settings = selectableModelSettings(props.settings);
  const showSearch = props.options.length > SEARCH_THRESHOLD;

  return (
    <BottomSheet onClose={props.onClose} title="Model" visible={props.visible}>
      {showSearch ? (
        <View style={styles.searchRow}>
          <Icon color={colors.textTertiary} name="search" size={16} />
          <TextInput
            accessibilityLabel="Search models"
            autoCapitalize="none"
            autoCorrect={false}
            clearButtonMode="while-editing"
            onChangeText={setQuery}
            placeholder="Search models…"
            placeholderTextColor={colors.textTertiary}
            style={styles.searchInput}
            testID="mobile-model-search"
            value={query}
          />
          {query.length > 0 ? (
            <Pressable
              accessibilityLabel="Clear search"
              accessibilityRole="button"
              hitSlop={8}
              onPress={() => setQuery("")}
            >
              <Icon color={colors.textTertiary} name="close" size={16} />
            </Pressable>
          ) : null}
        </View>
      ) : null}
      {hasMultipleProviders ? (
        <ScrollView
          contentContainerStyle={styles.providerRail}
          horizontal
          showsHorizontalScrollIndicator={false}
          testID="mobile-model-provider-rail"
        >
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: providerFilter === ALL_PROVIDERS }}
            onPress={() => setProviderFilter(ALL_PROVIDERS)}
            style={[
              styles.providerPill,
              providerFilter === ALL_PROVIDERS ? styles.providerPillActive : null,
            ]}
            testID="mobile-model-provider-all"
          >
            <Text
              style={[
                styles.providerPillText,
                providerFilter === ALL_PROVIDERS ? styles.providerPillTextActive : null,
              ]}
            >
              All
            </Text>
          </Pressable>
          {allGroups.map((group) => {
            const active = providerFilter === group.key;
            return (
              <Pressable
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                key={group.key}
                onPress={() => setProviderFilter(group.key)}
                style={[styles.providerPill, active ? styles.providerPillActive : null]}
                testID={`mobile-model-provider-${group.key}`}
              >
                {group.driverKind !== undefined ? (
                  <ProviderMark driverKind={group.driverKind} size={14} />
                ) : null}
                <Text
                  style={[styles.providerPillText, active ? styles.providerPillTextActive : null]}
                >
                  {group.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      ) : null}
      {props.options.length === 0 ? (
        <Text style={styles.empty} testID="mobile-model-empty">
          Connect a computer to see its models. The phone never stores provider secrets.
        </Text>
      ) : visibleGroups.length === 0 ? (
        <Text style={styles.empty} testID="mobile-model-no-matches">
          No models match.
        </Text>
      ) : (
        visibleGroups.map((group) => (
          <View key={group.key || "__single__"}>
            {hasMultipleProviders && group.label.length > 0 ? (
              <View style={styles.sectionRow}>
                {group.driverKind !== undefined ? (
                  <ProviderMark driverKind={group.driverKind} size={14} />
                ) : null}
                <Text style={styles.section}>{group.label}</Text>
              </View>
            ) : null}
            {group.options.map((option) => {
              const isSelected = option.id === props.selectedId;
              const showSubtitle =
                option.detail !== undefined &&
                (!hasMultipleProviders || option.detail !== group.label);
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  key={option.id}
                  onPress={() => props.onSelect(option.id)}
                  style={[styles.row, isSelected ? styles.rowSelected : null]}
                  testID={`mobile-model-option-${option.id}`}
                >
                  {!hasMultipleProviders && option.driverKind !== undefined ? (
                    <ProviderMark driverKind={option.driverKind} size={16} />
                  ) : null}
                  <View style={styles.rowText}>
                    <Text style={[styles.label, isSelected ? styles.labelSelected : null]}>
                      {option.label}
                    </Text>
                    {showSubtitle ? <Text style={styles.detail}>{option.detail}</Text> : null}
                  </View>
                  {isSelected ? <Icon color={colors.accent} name="checkmark" size={18} /> : null}
                </Pressable>
              );
            })}
          </View>
        ))
      )}
      {selected !== undefined && settings.length > 0 && props.onChangeValue !== undefined ? (
        <View>
          <View style={styles.sectionRow}>
            <Text style={styles.section}>{selected.label}</Text>
          </View>
          {settings.map((option) => {
            const current = props.values?.[option.id];
            const onChangeValue = props.onChangeValue;
            return (
              <View key={option.id} style={styles.settingRow}>
                <Text style={styles.settingLabel}>{option.displayName}</Text>
                <ChoicePill
                  look="quiet"
                  onSelect={(id) =>
                    onChangeValue?.(
                      option.id,
                      id === DEFAULT_CHOICE ? undefined : id.slice(valueChoice("").length),
                    )
                  }
                  options={[
                    { id: DEFAULT_CHOICE, label: "Default" },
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
              </View>
            );
          })}
        </View>
      ) : null}
    </BottomSheet>
  );
}
