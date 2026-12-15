import { useState } from "react";
import { Alert, ScrollView, View } from "react-native";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { MobileThreadDetail, MobileThreadViews } from "@octant/contracts";
import { radii, space, typography, useTheme } from "../../design-system";
import { useAppearance } from "../appearance/AppearanceContext";
import { mobileId } from "../runtime/mobileId";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { BottomSheet } from "../ui/BottomSheet";
import { ChoicePill } from "../ui/ChoicePill";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { SegmentedControl } from "../ui/SegmentedControl";
import { Text, TextInput } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import type { MobileProjectRecord } from "./MobileThreadsContext";
import { MOBILE_THREAD_ARRANGEMENTS, type MobileThreadArrangement } from "./threadArrangement";
import type { MobileThreadFilter } from "./threadFilters";
import type { SavedThreadFilter, useThreadViews } from "./useThreadViews";

const DETAILS: ReadonlyArray<readonly [MobileThreadDetail, string]> = [
  ["project", "Project icon"],
  ["computer", "Computer"],
  ["mode", "Mode"],
  ["provider", "Provider"],
  ["age", "Last updated"],
  ["branch", "Branch"],
  ["pullRequest", "Pull request"],
];

function toggle<T>(items: ReadonlyArray<T>, item: T) {
  return items.includes(item) ? items.filter((entry) => entry !== item) : [...items, item];
}

export function ThreadViewsSheet(props: {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly shared: ReturnType<typeof useThreadViews>;
  readonly arrangement: MobileThreadArrangement;
  readonly onSelectArrangement: (value: MobileThreadArrangement) => void;
  readonly mode: MobileThreadFilter["mode"];
  readonly hostId: string;
  readonly projects: ReadonlyArray<MobileProjectRecord>;
  readonly project: MobileThreadFilter["project"];
  readonly onApply: (hostId: string, filter: SavedThreadFilter) => void;
}) {
  const { colors } = useTheme();
  const { preferences, setThreadDensity } = useAppearance();
  const { sources, loading, demo, save, reload } = props.shared;
  const [chosen, setChosen] = useState<string>();
  const target = chosen ?? (props.project === "all" ? props.hostId : props.project.hostId);
  const source = target === "all" ? sources[0] : sources.find((s) => s.transport.hostId === target);
  const hostId = source?.transport.hostId;
  const [pending, setPending] = useState(false);
  const [edit, setEdit] = useState<{
    readonly kind: "details" | "filter";
    readonly filter?: SavedThreadFilter;
    readonly previous: MobileThreadViews;
    readonly transport: MobileRemoteTransport;
  }>();
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<ReadonlyArray<string>>([]);
  const [hidden, setHidden] = useState<ReadonlyArray<MobileThreadDetail>>([]);
  const layout = props.arrangement === "projects" ? "projects" : "activity";
  const views = source?.views;
  const editing = edit?.transport === source?.transport && views !== undefined ? edit : undefined;
  const mode = editing?.filter?.mode ?? props.mode;
  const projects = props.projects.filter(
    (p) =>
      p.hostId === hostId &&
      ((mode !== "code" && mode !== "work") || p.mode === undefined || p.mode === mode),
  );
  const label = name.trim();
  const duplicate = editing?.previous.filters.some(
    (filter) =>
      filter !== editing.filter &&
      filter.name.normalize().toLowerCase() === label.normalize().toLowerCase(),
  );
  const commit = async (
    previous: MobileThreadViews,
    next: MobileThreadViews,
    apply?: SavedThreadFilter,
  ) => {
    if (!source || pending) return;
    setPending(true);
    try {
      await save(source.transport, previous, next);
      setEdit(undefined);
      if (apply) props.onApply(source.transport.hostId, apply);
    } catch (error) {
      const category = error instanceof Error && "category" in error ? error.category : undefined;
      if (category === "stale") setEdit(undefined);
      Alert.alert(
        "Couldn’t save thread view",
        category === "stale"
          ? "Another device changed these settings. Review the latest choices and try again."
          : category === "incompatible"
            ? "Update Octant on the computer to sync thread views."
            : "Check your connection and access to this computer, then try again.",
      );
    } finally {
      setPending(false);
    }
  };
  return (
    <BottomSheet
      visible={props.visible}
      onClose={props.onClose}
      onGone={() => {
        setEdit(undefined);
        setChosen(undefined);
      }}
      title={
        editing?.kind === "filter"
          ? editing.filter
            ? "Edit project filter"
            : "New project filter"
          : editing
            ? "Thread details"
            : "Thread views"
      }
      size="full"
      dismissible={!pending}
      testID="mobile-thread-views"
    >
      <ScrollView
        key={editing?.kind ?? "views"}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{ padding: space.md, gap: space.sm }}
      >
        {editing === undefined ? (
          <>
            <SegmentedControl
              options={MOBILE_THREAD_ARRANGEMENTS}
              selected={props.arrangement}
              onSelect={props.onSelectArrangement}
              optionTestID={(id) => `mobile-home-arrangement-${id}`}
            />
            <ListNote
              last
              text="Widgets use this order and put urgent threads first. Choose a saved filter when you edit a widget."
            />
            <ListSection>
              <View
                style={{
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                  flexWrap: "wrap",
                  paddingHorizontal: space.md,
                  paddingVertical: space.sm,
                  gap: space.sm,
                }}
              >
                <Text style={{ color: colors.textPrimary, fontSize: typography.rowLabel.fontSize }}>
                  Row density
                </Text>
                <ChoicePill
                  testID="mobile-thread-density"
                  title="Row density on this device"
                  options={[
                    { id: "compact", label: "Compact" },
                    { id: "comfortable", label: "Comfortable" },
                    { id: "spacious", label: "Spacious" },
                  ]}
                  selected={preferences.threadDensity}
                  onSelect={setThreadDensity}
                />
              </View>
            </ListSection>
            {sources.length > 1 || (source === undefined && sources.length > 0) ? (
              <View style={{ alignSelf: "flex-start" }}>
                <ChoicePill
                  testID="mobile-view-computer"
                  title="Computer"
                  options={[
                    ...(source ? [] : [{ id: target, label: "Choose computer" }]),
                    ...sources.map((s) => ({ id: s.transport.hostId, label: s.label })),
                  ]}
                  selected={hostId ?? target}
                  onSelect={setChosen}
                />
              </View>
            ) : null}
            {source === undefined ? (
              <ListNote
                text="Connect to a computer you manage to share project filters and thread details."
                last
              />
            ) : views === undefined ? (
              <ListRow
                last
                label={loading ? "Loading views…" : "Reload views"}
                disabled={loading}
                onPress={() => void reload()}
              />
            ) : (
              <>
                <ListSection
                  title={sources.length > 1 ? undefined : source.label}
                  footer={
                    demo
                      ? "Changes stay in this demo."
                      : "Saved on this computer for your paired devices."
                  }
                >
                  <ListRow
                    testID="mobile-thread-details-edit"
                    icon="options-outline"
                    label="Thread details"
                    detail={layout === "projects" ? "Projects" : "Status & Activity"}
                    accessory="chevron"
                    last
                    onPress={() => {
                      setHidden(views.hidden[layout]);
                      setEdit({
                        kind: "details",
                        previous: views,
                        transport: source.transport,
                      });
                    }}
                  />
                </ListSection>
                <ListSection
                  title="Saved project filters"
                  footer={
                    views.filters.length
                      ? "Touch and hold to edit or remove a view on all paired devices."
                      : undefined
                  }
                >
                  {views.filters.map((filter) => (
                    <ListRow
                      key={filter.id ?? filter.name}
                      label={formatScreenshotSafeLabel(filter.name)}
                      icon="bookmark-outline"
                      detail={`${filter.projectIds.length || "All"} ${filter.projectIds.length === 1 ? "project" : "projects"} · ${filter.mode === "all" ? "All modes" : filter.mode}`}
                      accessory="chevron"
                      onPress={() => props.onApply(source.transport.hostId, filter)}
                      longPressLabel="Edit or remove filter"
                      onLongPress={() =>
                        Alert.alert(
                          formatScreenshotSafeLabel(filter.name),
                          "Changes apply to this computer and its paired devices.",
                          [
                            { text: "Cancel", style: "cancel" },
                            {
                              text: "Edit",
                              onPress: () => {
                                setName(filter.name);
                                setSelected(filter.projectIds);
                                setEdit({
                                  kind: "filter",
                                  previous: views,
                                  transport: source.transport,
                                  filter,
                                });
                              },
                            },
                            {
                              text: "Remove",
                              style: "destructive",
                              onPress: () =>
                                void commit(views, {
                                  ...views,
                                  filters: views.filters.filter((f) => f !== filter),
                                }),
                            },
                          ],
                        )
                      }
                    />
                  ))}
                  <ListRow
                    label="New project filter"
                    testID="mobile-thread-filter-new"
                    icon="add-circle-outline"
                    labelTone={colors.accent}
                    last
                    onPress={() => {
                      setName("");
                      setSelected(
                        props.project !== "all" && props.project.hostId === hostId
                          ? [props.project.projectId]
                          : [],
                      );
                      setEdit({ kind: "filter", previous: views, transport: source.transport });
                    }}
                  />
                </ListSection>
              </>
            )}
          </>
        ) : (
          <>
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                gap: space.sm,
                flexWrap: "wrap",
                marginHorizontal: space.md,
                marginBottom: space.sm,
              }}
            >
              <ToolButton
                label="Cancel"
                testID="mobile-thread-view-cancel"
                disabled={pending}
                onPress={() => setEdit(undefined)}
              />
              <ToolButton
                label={
                  pending
                    ? "Saving…"
                    : editing.kind === "details"
                      ? "Save details"
                      : "Save and apply"
                }
                primary
                disabled={pending || (editing.kind === "filter" && (!label || duplicate === true))}
                testID="mobile-thread-view-save"
                onPress={() => {
                  const previous = editing.previous;
                  if (editing.kind === "details")
                    void commit(previous, {
                      ...previous,
                      hidden: { ...previous.hidden, [layout]: hidden },
                    });
                  else {
                    const filter = {
                      id: editing.filter?.id ?? mobileId(),
                      name: label,
                      mode,
                      projectIds: selected,
                    };
                    const filters = editing.filter
                      ? previous.filters.map((f) => (f === editing.filter ? filter : f))
                      : [...previous.filters, filter];
                    void commit(previous, { ...previous, filters }, filter);
                  }
                }}
              />
            </View>
            {editing.kind === "details" ? (
              <ListSection
                title={layout === "projects" ? "Projects" : "Status & Activity"}
                footer="The title and thread status stay visible. Widget privacy is set separately."
              >
                {DETAILS.map(([field, title], i) => (
                  <ListRow
                    key={field}
                    label={title}
                    testID={`mobile-thread-detail-${field}`}
                    last={i === DETAILS.length - 1}
                    accessibilityLabel={`${title}, ${hidden.includes(field) ? "hidden" : "shown"}`}
                    accessory={hidden.includes(field) ? "none" : "check"}
                    disabled={pending}
                    onPress={() => setHidden(toggle(hidden, field))}
                  />
                ))}
              </ListSection>
            ) : (
              <>
                <TextInput
                  accessibilityLabel="Filter name"
                  testID="mobile-thread-filter-name"
                  value={name}
                  maxLength={80}
                  editable={!pending}
                  placeholder="Filter name"
                  placeholderTextColor={colors.textTertiary}
                  onChangeText={setName}
                  style={{
                    color: colors.textPrimary,
                    fontSize: typography.body.fontSize,
                    backgroundColor: colors.control,
                    marginHorizontal: space.md,
                    borderRadius: radii.md,
                    padding: space.md,
                  }}
                />
                {duplicate ? <ListNote text="Choose a different filter name." last /> : null}
                <ListSection
                  title={`Projects · ${mode === "all" ? "All modes" : mode}`}
                  footer={
                    selected.length && mode !== "coordinators"
                      ? "This view also appears in the matching sidebar on your computer."
                      : "Saves this mode and selection on your paired devices."
                  }
                >
                  <ListRow
                    label="All projects"
                    accessibilityLabel={
                      selected.length === 0 ? "All projects, selected" : "All projects"
                    }
                    accessory={selected.length === 0 ? "check" : "none"}
                    disabled={pending}
                    onPress={() => setSelected([])}
                    last={!projects.length}
                  />
                  {projects.map((project, i) => (
                    <ListRow
                      key={project.projectId}
                      label={formatScreenshotSafeLabel(project.name)}
                      accessibilityLabel={`${formatScreenshotSafeLabel(project.name)}, ${selected.includes(project.projectId) ? "selected" : "not selected"}`}
                      testID={`mobile-thread-view-project-${project.projectId}`}
                      accessory={selected.includes(project.projectId) ? "check" : "none"}
                      disabled={pending}
                      last={i === projects.length - 1}
                      onPress={() => setSelected(toggle(selected, project.projectId))}
                    />
                  ))}
                </ListSection>
              </>
            )}
          </>
        )}
      </ScrollView>
    </BottomSheet>
  );
}
