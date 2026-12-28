import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { useState } from "react";
import { Alert, ScrollView, View } from "react-native";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import type { MobileThreadDetail, MobileThreadViews } from "@octant/contracts";
import { radii, space, typography, useTheme } from "../../design-system";
import { mobileId } from "../runtime/mobileId";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { BottomSheet } from "../ui/BottomSheet";
import { ChoicePill } from "../ui/ChoicePill";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { SegmentedControl } from "../ui/SegmentedControl";
import { TextInput } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import type { MobileProjectRecord } from "./MobileThreadsContext";
import { RowDensityChoice } from "./RowDensityChoice";
import type { MobileThreadArrangement } from "./threadArrangement";
import type { MobileThreadFilter, ThreadRoleFilter } from "./threadFilters";
import { useThreadArrangementChoice } from "./useThreadFolders";
import type { SavedThreadFilter, useThreadViews } from "./useThreadViews";
import {
  CollectionSection,
  filterProjects,
  ThreadCollectionEditor,
} from "./ThreadCollectionEditor";
import type { CollectionMember, ThreadCollection } from "./threadCollections";
import { sayViewsNotSaved, ThreadDetailChoices } from "./ThreadDetailChoices";
import { NotificationProfileEditor } from "./NotificationProfileEditor";
import { t, tShared } from "../language/translate";

function toggle<T>(items: ReadonlyArray<T>, item: T) {
  return items.includes(item) ? items.filter((entry) => entry !== item) : [...items, item];
}

export function ThreadViewsSheet(props: {
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly shared: ReturnType<typeof useThreadViews>;
  readonly arrangement: MobileThreadArrangement;
  readonly onSelectArrangement: (value: MobileThreadArrangement) => void;
  readonly role: ThreadRoleFilter;
  readonly hostId: string;
  readonly projects: ReadonlyArray<MobileProjectRecord>;
  readonly project: MobileThreadFilter["project"];
  readonly activeCollection?: string | undefined;
  readonly activeFilter?:
    | { readonly id?: string; readonly name: string; readonly hostId: string }
    | undefined;
  readonly onApplyCollection: (id: string) => void;
  readonly onApply: (hostId: string, filter: SavedThreadFilter) => void;
}) {
  const { colors } = useTheme();
  const { sources, loading, demo, save, reload } = props.shared;
  const arrangementChoice = useThreadArrangementChoice(props.onSelectArrangement);
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [chosen, setChosen] = useState<string>();
  const target = chosen ?? (props.project === "all" ? props.hostId : props.project.hostId);
  const source = target === "all" ? sources[0] : sources.find((s) => s.transport.hostId === target);
  const hostId = source?.transport.hostId;
  const [pending, setPending] = useState(false);
  const [collection, editCollection] = useState<ThreadCollection | "new">();
  const [profile, setProfile] = useState<ReadonlyArray<CollectionMember> | "choose">();
  const profiles = [
    ...props.shared.collections.map((c) => ({
      id: c.id,
      name: c.name,
      detail: t("Collection · applies to its filters"),
      members: c.members,
    })),
    ...sources.flatMap(
      (s) =>
        s.views?.filters.flatMap((f) =>
          f.id
            ? [
                {
                  id: s.transport.hostId + ":" + f.id,
                  name: f.name,
                  detail: s.label,
                  members: [{ hostId: s.transport.hostId, filterId: f.id }],
                },
              ]
            : [],
        ) ?? [],
    ),
  ];
  async function changeCollection(item: ThreadCollection, remove = false) {
    if (pending) return;
    setPending(true);
    try {
      const list = props.shared.collections;
      const next = remove
        ? list.filter((c) => c.id !== item.id)
        : list.some((c) => c.id === item.id)
          ? list.map((c) => (c.id === item.id ? item : c))
          : [...list, item];
      await props.shared.saveCollections(next);
      editCollection(undefined);
      if (!remove) props.onApplyCollection(item.id);
    } catch {
      Alert.alert(t("Couldn’t save collection"), t("Check your paired computers and try again."));
    } finally {
      setPending(false);
    }
  }
  const [edit, setEdit] = useState<{
    readonly kind: "details" | "filter";
    readonly filter?: SavedThreadFilter;
    readonly previous: MobileThreadViews;
    readonly transport: MobileRemoteTransport;
  }>();
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<ReadonlyArray<string>>([]);
  const [hidden, setHidden] = useState<ReadonlyArray<MobileThreadDetail>>([]);
  // The list's row details keep `activity`, the key the computers saved them under.
  const layout = props.arrangement === "projects" ? "projects" : "activity";
  const views = source?.views;
  const editing = edit?.transport === source?.transport && views !== undefined ? edit : undefined;
  const mode = editing?.filter?.mode ?? props.role;
  const projects = props.projects.filter(
    (p) =>
      p.hostId === hostId &&
      ((mode !== THREAD_ROUTE.checkout && mode !== THREAD_ROUTE.folder) ||
        p.mode === undefined ||
        p.mode === mode),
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
      sayViewsNotSaved(error);
    } finally {
      setPending(false);
    }
  };
  function renderPage() {
    if (profile && profile !== "choose")
      return (
        <NotificationProfileEditor
          shared={props.shared}
          members={profile}
          onClose={() => setProfile(undefined)}
        />
      );
    if (collection)
      return (
        <ThreadCollectionEditor
          shared={props.shared}
          initial={collection === "new" ? undefined : collection}
          pending={pending}
          onClose={() => editCollection(undefined)}
          onSave={(item) => void changeCollection(item)}
        />
      );
    return (
      <ScrollView
        key={profile ?? editing?.kind ?? "views"}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={{
          paddingVertical: space.md,
          gap: space.sm,
          width: "100%",
          maxWidth: 720,
          alignSelf: "center",
        }}
      >
        {profile === "choose" ? (
          <>
            <ToolButton
              label={t("Back to views")}
              testID="mobile-profile-back"
              onPress={() => setProfile(undefined)}
            />
            <ListSection
              title={t("Choose a view")}
              footer={t(
                "A collection applies the same delivery choices to each of its saved filters.",
              )}
            >
              {profiles.map((entry, i) => (
                <ListRow
                  key={entry.id}
                  label={formatScreenshotSafeLabel(entry.name)}
                  detail={tShared(entry.detail)}
                  accessory="chevron"
                  testID={"mobile-profile-" + entry.id}
                  last={i === profiles.length - 1}
                  onPress={() => setProfile(entry.members)}
                />
              ))}
            </ListSection>
          </>
        ) : editing === undefined ? (
          <>
            <CollectionSection
              activeId={props.activeCollection}
              shared={props.shared}
              pending={pending}
              onEdit={editCollection}
              onApply={props.onApplyCollection}
              onRemove={(item) => void changeCollection(item, true)}
            />
            {sources.length > 1 || (source === undefined && sources.length > 0) ? (
              <View
                style={{
                  alignSelf: "flex-start",
                  marginHorizontal: space.md,
                  marginBottom: space.sm,
                }}
              >
                <ChoicePill
                  testID="mobile-view-computer"
                  title={t("Computer")}
                  options={[
                    ...(source ? [] : [{ id: target, label: t("Choose computer") }]),
                    ...sources.map((s) => ({ id: s.transport.hostId, label: s.label })),
                  ]}
                  selected={hostId ?? target}
                  onSelect={setChosen}
                />
              </View>
            ) : null}
            {source === undefined ? (
              <ListNote
                text={t(
                  "Connect to a computer you manage to share project filters and thread details.",
                )}
                last
              />
            ) : views === undefined ? (
              <ListRow
                last
                label={loading ? t("Loading views…") : t("Reload views")}
                disabled={loading}
                onPress={() => void reload()}
              />
            ) : (
              <>
                <ListSection
                  title={t("Saved project filters")}
                  footer={
                    views.filters.length
                      ? t("Touch and hold to edit or remove a view on all paired devices.")
                      : undefined
                  }
                >
                  {views.filters.map((filter) => (
                    <ListRow
                      key={filter.id ?? filter.name}
                      label={formatScreenshotSafeLabel(filter.name)}
                      icon="bookmark-outline"
                      detail={
                        filter.mode === "coordinators"
                          ? `${filterProjects(filter)} · ${t("Coordinators")}`
                          : filterProjects(filter)
                      }
                      accessory={
                        props.activeFilter?.hostId === source.transport.hostId &&
                        (props.activeFilter.id
                          ? props.activeFilter.id === filter.id
                          : props.activeFilter.name === filter.name)
                          ? "check"
                          : "chevron"
                      }
                      onPress={() => props.onApply(source.transport.hostId, filter)}
                      longPressLabel={t("Edit or remove filter")}
                      onLongPress={() =>
                        Alert.alert(
                          formatScreenshotSafeLabel(filter.name),
                          t("Changes apply to this computer and its paired devices."),
                          [
                            { text: t("Cancel"), style: "cancel" },
                            {
                              text: t("Edit"),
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
                              text: t("Remove"),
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
                    label={t("New project filter")}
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
            <ListSection>
              <ListRow
                testID="mobile-view-options"
                icon="options-outline"
                label={t("View options")}
                expanded={optionsOpen}
                detail={optionsOpen ? t("Hide options") : t("Order, density, details and widgets")}
                onPress={() => setOptionsOpen((open) => !open)}
                last
              />
            </ListSection>
            {optionsOpen ? (
              <>
                <View style={{ marginHorizontal: space.md }}>
                  <SegmentedControl
                    options={arrangementChoice.options}
                    selected={props.arrangement}
                    onSelect={arrangementChoice.select}
                    optionTestID={(id) => `mobile-home-arrangement-${id}`}
                  />
                </View>
                <ListNote
                  last
                  text={t(
                    "Widgets use this order and put urgent threads first. Choose a filter or collection when you edit a widget.",
                  )}
                />
                <ListSection>
                  <RowDensityChoice />
                </ListSection>

                {source && views ? (
                  <ListSection
                    title={sources.length > 1 ? undefined : source.label}
                    footer={
                      demo
                        ? t("Changes stay in this demo.")
                        : t("Saved on this computer for your paired devices.")
                    }
                  >
                    <ListRow
                      testID="mobile-thread-details-edit"
                      icon="options-outline"
                      label={t("Thread details")}
                      detail={layout === "projects" ? t("Projects") : t("List")}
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
                ) : null}
              </>
            ) : null}
            {profiles.length > 0 ? (
              <ListSection>
                <ListRow
                  testID="mobile-notification-profiles"
                  icon="notifications-outline"
                  label={t("Notification profiles")}
                  accessory="chevron"
                  last
                  onPress={() => setProfile("choose")}
                />
              </ListSection>
            ) : null}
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
                label={t("Cancel")}
                testID="mobile-thread-view-cancel"
                disabled={pending}
                onPress={() => setEdit(undefined)}
              />
              <ToolButton
                label={
                  pending
                    ? t("Saving…")
                    : editing.kind === "details"
                      ? t("Save details")
                      : t("Save and apply")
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
                title={layout === "projects" ? t("Projects") : t("List")}
                footer={t(
                  "The title and thread status stay visible. Widget privacy is set separately.",
                )}
              >
                <ThreadDetailChoices disabled={pending} hidden={hidden} onChange={setHidden} />
              </ListSection>
            ) : (
              <>
                <TextInput
                  accessibilityLabel={t("Filter name")}
                  testID="mobile-thread-filter-name"
                  value={name}
                  maxLength={80}
                  editable={!pending}
                  placeholder={t("Filter name")}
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
                {duplicate ? <ListNote text={t("Choose a different filter name.")} last /> : null}
                <ListSection
                  title={mode === "coordinators" ? t("Projects · Coordinators") : t("Projects")}
                  footer={
                    selected.length && mode !== "coordinators"
                      ? t("This view also appears in the matching sidebar on your computer.")
                      : t("Saves this selection on your paired devices.")
                  }
                >
                  <ListRow
                    label={t("All projects")}
                    accessibilityLabel={
                      selected.length === 0 ? t("All projects, selected") : t("All projects")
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
                      detail={
                        props.projects.some(
                          (other) => other.hostId !== project.hostId && other.name === project.name,
                        )
                          ? source?.label
                          : undefined
                      }
                      accessibilityLabel={
                        selected.includes(project.projectId)
                          ? t`${formatScreenshotSafeLabel(project.name)}, selected`
                          : t`${formatScreenshotSafeLabel(project.name)}, not selected`
                      }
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
    );
  }
  return (
    <BottomSheet
      visible={props.visible}
      onClose={props.onClose}
      onGone={() => {
        setEdit(undefined);
        setChosen(undefined);
        editCollection(undefined);
        setProfile(undefined);
      }}
      title={
        profile
          ? t("Notification profile")
          : collection
            ? collection === "new"
              ? t("New collection")
              : t("Edit collection")
            : editing?.kind === "filter"
              ? editing.filter
                ? t("Edit project filter")
                : t("New project filter")
              : editing
                ? t("Thread details")
                : t("Thread views")
      }
      size="full"
      dismissible={!pending}
      testID="mobile-thread-views"
    >
      {renderPage()}
    </BottomSheet>
  );
}
