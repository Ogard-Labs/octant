import { ScrollView, useWindowDimensions, View } from "react-native";
import { space } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { useMobileSession } from "../session/MobileSessionContext";
import { BottomSheet } from "../ui/BottomSheet";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { SegmentedControl } from "../ui/SegmentedControl";
import { memberView } from "./threadCollections";
import { useThreadViews } from "./useThreadViews";
import { useTextScale } from "../ui/textSizes";
import { t, tShared } from "../language/translate";

const choices = [
  { id: "personal", label: t("Personal") },
  { id: "work", label: t("Work") },
  { id: "urgent", label: t("Urgent only") },
] as const;

export function FocusProfiles() {
  const { focus, collections, byHost } = useThreadViews();
  const { hosts } = useMobileSession();
  const { width } = useWindowDimensions();
  const fontScale = useTextScale();
  if (!focus.ready) {
    return focus.error ? (
      <ListRow
        label={t("Retry focus profiles")}
        detail={tShared(focus.error)}
        onPress={focus.retry}
        last
      />
    ) : null;
  }
  const name = choices.find((c) => c.id === focus.active)?.label;
  const scope = focus.collection
    ? formatScreenshotSafeLabel(focus.collection.name)
    : focus.collectionId
      ? t("Collection unavailable")
      : t("All projects");
  const partial = focus.collection?.members.some((m) => !memberView(m, byHost));
  const delivery = focus.notifications?.delivery;
  const missing =
    typeof delivery === "object"
      ? delivery.map((id) =>
          formatScreenshotSafeLabel(
            hosts.find((host) => host.hostId === id)?.label ?? t("Unavailable computer"),
          ),
        )
      : [];
  const alertLabel =
    delivery === "updating"
      ? t("Updating alerts…")
      : delivery === "off"
        ? t("Alerts off")
        : delivery === "unconfirmed" || missing.length
          ? t("Alerts unconfirmed")
          : focus.decisionsOnly
            ? t("Decisions only")
            : t("Usual alerts");
  const notice = focus.error ?? (partial ? t("Some project filters are unavailable.") : undefined);
  const status = (
    <>
      {notice ? <ListNote text={tShared(notice)} last /> : null}
      {delivery === "unconfirmed" || missing.length ? (
        <>
          <ListNote
            text={
              missing.length
                ? t`Couldn’t confirm alerts on ${missing.join(", ")}. Earlier settings may still apply.`
                : t("Couldn’t confirm alerts. Check notification access in Settings.")
            }
          />
          <ListRow
            label={t("Retry alerts")}
            onPress={() => void focus.notifications?.retry()}
            last
          />
        </>
      ) : null}
    </>
  );
  return (
    <>
      <ListSection title={t("Focus")} testID="mobile-focus">
        {width / fontScale < 320 ? (
          choices.map(({ id, label }) => (
            <ListRow
              key={id}
              label={label}
              accessory={focus.active === id ? "check" : "none"}
              testID={`mobile-focus-${id}`}
              onPress={() => focus.select(id)}
              disabled={focus.saving}
            />
          ))
        ) : (
          <View style={{ padding: space.sm }} pointerEvents={focus.saving ? "none" : "auto"}>
            <SegmentedControl
              options={choices}
              selected={focus.active}
              onSelect={focus.select}
              testID="mobile-focus-switch"
              optionTestID={(id) => `mobile-focus-${id}`}
            />
          </View>
        )}
        <ListRow
          label={scope}
          detail={alertLabel}
          testID="mobile-focus-edit"
          last
          accessibilityLabel={t`Edit ${name ?? ""} focus, ${scope}, ${alertLabel ?? ""}`}
          onPress={() => focus.setEditing(true)}
        />
        {status}
      </ListSection>
      <BottomSheet
        visible={focus.editing}
        onClose={() => focus.setEditing(false)}
        title={t`${name ?? ""} focus`}
        testID="mobile-focus-sheet"
      >
        <ScrollView>
          <ListSection
            title={t("Projects")}
            footer={t(
              "Create collections in the Threads view menu. Alerts apply across all projects.",
            )}
          >
            <ListRow
              label={t("All projects")}
              testID="mobile-focus-all"
              disabled={focus.saving}
              accessory={focus.collectionId === undefined ? "check" : "none"}
              onPress={() => focus.edit({ collectionId: null })}
              last={!collections.length}
            />
            {collections.map((item, index) => (
              <ListRow
                key={item.id}
                label={formatScreenshotSafeLabel(item.name)}
                testID={`mobile-focus-${item.id}`}
                disabled={focus.saving}
                accessory={focus.collectionId === item.id ? "check" : "none"}
                onPress={() => focus.edit({ collectionId: item.id })}
                last={index === collections.length - 1}
              />
            ))}
          </ListSection>
          <ListSection
            title={t("Thread alerts")}
            footer={t(
              "Choose Decisions only to silence failures and completions. Approvals and questions follow each computer’s notification settings.",
            )}
          >
            {focus.active !== "urgent" ? (
              <ListRow
                label={t("Usual alerts")}
                testID="mobile-focus-usual"
                disabled={focus.saving}
                accessory={focus.decisionsOnly ? "none" : "check"}
                onPress={() => focus.edit({ decisionsOnly: false })}
              />
            ) : null}
            <ListRow
              label={t("Decisions only")}
              testID="mobile-focus-decisions"
              disabled={focus.saving}
              accessory={focus.decisionsOnly ? "check" : "none"}
              last
              onPress={
                focus.active === "urgent" ? undefined : () => focus.edit({ decisionsOnly: true })
              }
            />
            {delivery === undefined ? (
              <ListNote text={t("Changes stay in this demo.")} last />
            ) : delivery === "off" ? (
              <ListNote text={t("Turn on notifications for a computer in Settings first.")} last />
            ) : delivery === "updating" ? (
              <ListNote text={alertLabel} last />
            ) : null}
            {status}
          </ListSection>
        </ScrollView>
      </BottomSheet>
    </>
  );
}
