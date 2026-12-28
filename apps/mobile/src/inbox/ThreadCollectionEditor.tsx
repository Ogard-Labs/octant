import { THREAD_SCOPE_LABELS } from "@octant/domain/thread-scope-labels";
import { useState } from "react";
import { Alert, ScrollView, View } from "react-native";
import { radii, space, typography, useTheme } from "../../design-system";
import { mobileId } from "../runtime/mobileId";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { TextInput } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import { memberView, type CollectionMember, type ThreadCollection } from "./threadCollections";
import type { useThreadViews } from "./useThreadViews";
import { t, tShared } from "../language/translate";
import type { SavedThreadFilter } from "./useThreadViews";

/** Older saved views can still limit the threads included in a collection. */
function filterScope(filter: SavedThreadFilter): string {
  const projects = filterProjects(filter);
  if (filter.mode === "all") return projects;
  const scope =
    filter.mode === "coordinators" ? t("Coordinators") : tShared(THREAD_SCOPE_LABELS[filter.mode]);
  return `${projects} · ${scope}`;
}

/** How many projects a saved filter covers. */
export function filterProjects(filter: SavedThreadFilter): string {
  const count = filter.projectIds.length;
  if (count === 0) return t("All projects");
  return count === 1 ? t`${count} project` : t`${count} projects`;
}

type Views = ReturnType<typeof useThreadViews>;
const same = (a: CollectionMember, b: CollectionMember) =>
  a.hostId === b.hostId && a.filterId === b.filterId;
export function ThreadCollectionEditor(props: {
  readonly shared: Views;
  readonly initial: ThreadCollection | undefined;
  readonly pending: boolean;
  readonly onClose: () => void;
  readonly onSave: (collection: ThreadCollection) => void;
}) {
  const { shared, initial, onClose, pending } = props;
  const { colors } = useTheme();
  const [name, setName] = useState(initial?.name ?? "");
  const [members, setMembers] = useState<ReadonlyArray<CollectionMember>>(initial?.members ?? []);
  const label = name.trim();
  const duplicate = shared.collections.some(
    (c) =>
      c.id !== initial?.id && c.name.normalize().toLowerCase() === label.normalize().toLowerCase(),
  );
  const missing = members.filter((m) => !memberView(m, shared.byHost));
  const remove = (target: CollectionMember) => setMembers(members.filter((m) => !same(m, target)));
  return (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ gap: space.sm, padding: space.md }}
    >
      <View
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          justifyContent: "space-between",
          gap: space.sm,
        }}
      >
        <ToolButton
          label={t("Cancel")}
          disabled={pending}
          testID="mobile-collection-cancel"
          onPress={onClose}
        />
        <ToolButton
          label={pending ? t("Saving…") : t("Save and apply")}
          primary
          disabled={pending || !label || duplicate || !members.length || missing.length > 0}
          testID="mobile-collection-save"
          onPress={() =>
            props.onSave({ id: initial?.id ?? "collection:" + mobileId(), name: label, members })
          }
        />
      </View>
      <TextInput
        accessibilityLabel={t("Collection name")}
        testID="mobile-collection-name"
        value={name}
        maxLength={80}
        editable={!pending}
        placeholder={t("Collection name")}
        placeholderTextColor={colors.textTertiary}
        onChangeText={setName}
        style={{
          color: colors.textPrimary,
          fontSize: typography.body.fontSize,
          backgroundColor: colors.control,
          borderRadius: radii.md,
          padding: space.md,
        }}
      />
      <ListNote
        text={
          duplicate
            ? t("Choose a different collection name.")
            : t(
                "Select saved project filters from any computer. A thread that matches several filters appears once.",
              )
        }
        last
      />
      {missing.length ? (
        <ListSection
          title={t("Unavailable")}
          footer={t("Reconnect or remove these filters before saving.")}
        >
          {missing.map((m, i) => (
            <ListRow
              key={m.hostId + ":" + m.filterId}
              label={
                shared.sources.find((s) => s.transport.hostId === m.hostId)?.label ??
                t("Unavailable computer")
              }
              detail={t("Remove unavailable filter")}
              disabled={pending}
              last={i === missing.length - 1}
              onPress={() => remove(m)}
            />
          ))}
        </ListSection>
      ) : null}
      {shared.sources.map(({ transport, label: computer, views }) => {
        const filters = views?.filters ?? [];
        return (
          <ListSection key={transport.hostId} title={computer}>
            {filters.length ? (
              filters.map((filter, i) => {
                const member = { hostId: transport.hostId, filterId: filter.id ?? "" };
                const selected = members.some((m) => same(m, member));
                const title = formatScreenshotSafeLabel(filter.name);
                return (
                  <ListRow
                    key={filter.id ?? filter.name}
                    label={title}
                    accessibilityLabel={
                      selected ? t`${title}, selected` : t`${title}, not selected`
                    }
                    disabled={pending || !filter.id}
                    accessory={selected ? "check" : "none"}
                    detail={filter.id ? filterScope(filter) : t("Edit and save this filter first.")}
                    onPress={() => (selected ? remove(member) : setMembers([...members, member]))}
                    last={i === filters.length - 1}
                    testID={`mobile-collection-member-${member.hostId}-${member.filterId}`}
                  />
                );
              })
            ) : (
              <ListNote text={t("Save a project filter on this computer first.")} last />
            )}
          </ListSection>
        );
      })}
    </ScrollView>
  );
}

export function CollectionSection(props: {
  readonly activeId?: string | undefined;
  readonly shared: Views;
  readonly pending: boolean;
  readonly onApply: (id: string) => void;
  readonly onEdit: (c: ThreadCollection | "new") => void;
  readonly onRemove: (c: ThreadCollection) => void;
}) {
  const { colors } = useTheme();
  const { shared, pending } = props;
  const hasViews = shared.sources.some((s) => s.views?.filters.some((f) => f.id));
  if (!shared.collections.length && !hasViews && !shared.collectionsFailed)
    return (
      <ListNote
        text={t(
          "Save project filters to combine them in a collection or set notification profiles.",
        )}
        last
      />
    );
  return (
    <ListSection
      title={t("Collections")}
      footer={
        shared.collectionsFailed
          ? t("Couldn’t load saved collections. Reopen the app to try again.")
          : shared.demo
            ? t("Changes stay in this demo.")
            : t(
                "Combine saved filters on this device. Touch and hold a collection to edit or remove it.",
              )
      }
    >
      {[...shared.collections]
        .sort((a, b) => Number(b.id === props.activeId) - Number(a.id === props.activeId))
        .map((c) => {
          const title = formatScreenshotSafeLabel(c.name);
          const computers = new Set(c.members.map((m) => m.hostId)).size;
          const missing = c.members.filter((m) => !memberView(m, shared.byHost)).length;
          return (
            <ListRow
              key={c.id}
              label={title}
              accessory={c.id === props.activeId ? "check" : "chevron"}
              disabled={pending}
              icon="layers-outline"
              detail={[
                computers === 1 ? t`${computers} computer` : t`${computers} computers`,
                c.members.length === 1 ? t`${c.members.length} view` : t`${c.members.length} views`,
                ...(missing ? [t`${missing} unavailable`] : []),
              ].join(" · ")}
              testID={`mobile-collection-${c.id}`}
              onPress={() => props.onApply(c.id)}
              longPressLabel={t("Edit or remove collection")}
              onLongPress={() =>
                Alert.alert(
                  title,
                  t(
                    "Removing this collection leaves its filters and notification profiles unchanged.",
                  ),
                  [
                    { text: t("Cancel"), style: "cancel" },
                    { text: t("Edit"), onPress: () => props.onEdit(c) },
                    { text: t("Remove"), style: "destructive", onPress: () => props.onRemove(c) },
                  ],
                )
              }
            />
          );
        })}
      <ListRow
        label={t("New collection")}
        icon="add-circle-outline"
        testID="mobile-collection-new"
        labelTone={colors.accent}
        disabled={!hasViews || pending || !shared.collectionsReady}
        last
        onPress={() => props.onEdit("new")}
      />
    </ListSection>
  );
}
