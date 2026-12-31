import { Fragment, useState } from "react";
import { StyleSheet, View } from "react-native";
import { Text, TextInput } from "../ui/Text";
import { ToolButton } from "../ui/ToolButton";
import type { MobileInboxRow, MobileRemoteTransport } from "@octant/client-runtime";
import { radii, space, typography, useTheme } from "../../design-system";
import { MOBILE_COPY } from "../copy";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { BottomSheet } from "../ui/BottomSheet";
import { ListNote, ListRow, ListSection } from "../ui/NativeChrome";
import { CustomSnoozeTime } from "./CustomSnoozeTime";
import { rowDetailsLabel } from "./rowDetailsLabel";
import { SNOOZE_COPY } from "./snoozeCopy";
import { threadRowActions } from "./threadRowActions";
import { useRowWatchOnly, useThreadRowAction } from "./useThreadRowAction";
import { t, tShared } from "../language/translate";

/**
 * A thread row's actions in a sheet, for a screen reader and where the system
 * has no row menu. One the host would refuse shows the reason instead.
 */
export function ThreadRowActionsSheet(props: {
  readonly row: MobileInboxRow;
  readonly transport: MobileRemoteTransport | undefined;
  readonly onClose: () => void;
  readonly onChanged: () => void;
  readonly onSelect?: (() => void) | undefined;
  /** Opens or closes the row's details in the list; absent where it has none to add. */
  readonly details?: { readonly shown: boolean; readonly toggle: () => void } | undefined;
  readonly onMoveToFolder?: (() => void) | undefined;
  /** Turns a scratch-folder folder thread into a named folder Project (host-person only). */
  readonly onPromoteScratch?: (() => void) | undefined;
  /** Opens on the new-title field, as the row menu's Rename does. */
  readonly renaming?: boolean | undefined;
  /** Opens on the date and time of a custom snooze, as the row menu's Custom… does. */
  readonly customSnooze?: boolean | undefined;
  /** A swipe on Snooze opens just the time picker. */
  readonly snoozeOnly?: boolean;
}) {
  const { colors } = useTheme();
  const [message, setMessage] = useState<string | undefined>();
  // Asked away once an action is done or the person closes it; the parent
  // lets go once it has gone.
  const [visible, setVisible] = useState(true);
  const [renaming, setRenaming] = useState(props.renaming === true);
  const [choosingTime, setChoosingTime] = useState(props.customSnooze === true);
  const [title, setTitle] = useState(props.row.title);
  const watchOnly = useRowWatchOnly(props.row);
  const { busy, run } = useThreadRowAction({
    row: props.row,
    transport: props.transport,
    onDone: () => {
      props.onChanged();
      setVisible(false);
    },
    onFailed: setMessage,
    onAskTitle: () => setRenaming(true),
    onAskWakeTime: () => setChoosingTime(true),
  });
  const styles = StyleSheet.create({
    message: {
      color: colors.danger,
      fontSize: typography.detail.fontSize,
      paddingHorizontal: space.md,
      paddingBottom: space.sm,
    },
    body: { paddingBottom: space.lg },
    rename: { paddingHorizontal: space.md, gap: space.sm },
    input: {
      minHeight: 44,
      paddingHorizontal: space.sm,
      borderWidth: StyleSheet.hairlineWidth,
      borderRadius: radii.sm,
      fontSize: typography.body.fontSize,
      color: colors.textPrimary,
      borderColor: colors.edge,
      backgroundColor: colors.instrumentWell,
    },
  });
  const offers = threadRowActions(props.row, new Date(), { watchOnly });
  const [first, ...rest] = props.snoozeOnly
    ? offers.filter((offer) => offer.kind === "choice" && offer.id === "snooze")
    : offers;
  const offered = (offer: typeof first, last: boolean) => {
    if (offer === undefined) return null;
    if (offer.kind === "refused")
      return offer.id === "snooze" ? (
        <ListNote last={last} text={tShared(offer.reason)} tone={colors.textSecondary} />
      ) : (
        <ListRow
          detail={tShared(offer.reason)}
          icon={offer.icon}
          label={offer.label}
          last={last}
          testID={`mobile-thread-action-${offer.id}`}
        />
      );
    const actions = offer.kind === "choice" ? offer.actions : [offer.action];
    return actions.map((action, index) => (
      <ListRow
        icon={action.icon}
        key={action.id}
        label={action.label}
        last={last && index === actions.length - 1}
        onPress={
          busy
            ? undefined
            : () => {
                setMessage(undefined);
                run(action.run);
              }
        }
        testID={`mobile-thread-action-${action.id}`}
        {...(action.value === undefined ? {} : { value: action.value })}
      />
    ));
  };

  if (choosingTime) {
    return (
      <BottomSheet
        onClose={() => setVisible(false)}
        onGone={props.onClose}
        size="fitted"
        testID="mobile-thread-row-actions"
        title={SNOOZE_COPY.until}
        visible={visible}
      >
        <CustomSnoozeTime
          busy={busy}
          message={tShared(message)}
          onLeave={
            props.customSnooze === true
              ? { label: SNOOZE_COPY.cancel, onPress: () => setVisible(false) }
              : {
                  label: SNOOZE_COPY.back,
                  onPress: () => {
                    setMessage(undefined);
                    setChoosingTime(false);
                  },
                }
          }
          onSnooze={(until) => {
            setMessage(undefined);
            run({ kind: "snooze", until });
          }}
          subject={formatScreenshotSafeLabel(props.row.title)}
        />
      </BottomSheet>
    );
  }
  return (
    <BottomSheet
      onClose={() => setVisible(false)}
      onGone={props.onClose}
      size="fitted"
      testID="mobile-thread-row-actions"
      title={formatScreenshotSafeLabel(props.row.title)}
      visible={visible}
    >
      <View style={styles.body}>
        {message === undefined ? null : <Text style={styles.message}>{tShared(message)}</Text>}
        {renaming ||
        props.snoozeOnly ||
        (props.onSelect === undefined && props.details === undefined) ? null : (
          <ListSection>
            {props.onSelect === undefined ? null : (
              <ListRow
                icon="checkmark-circle-outline"
                label={MOBILE_COPY.selectThreads}
                last={props.details === undefined}
                onPress={() => {
                  setVisible(false);
                  props.onSelect?.();
                }}
                testID="mobile-thread-action-select"
              />
            )}
            {props.details === undefined ? null : (
              <ListRow
                icon="information-circle-outline"
                label={rowDetailsLabel(props.details.shown)}
                last
                onPress={() => {
                  setVisible(false);
                  props.details?.toggle();
                }}
                testID="mobile-thread-action-details"
              />
            )}
          </ListSection>
        )}
        {renaming ? (
          <View style={styles.rename}>
            <TextInput
              autoFocus
              editable={!busy}
              onChangeText={setTitle}
              placeholderTextColor={colors.textTertiary}
              style={styles.input}
              testID="mobile-thread-rename-title"
              value={title}
            />
            <ToolButton
              disabled={busy || title.trim().length === 0}
              label={t("Rename")}
              onPress={() => {
                setMessage(undefined);
                run({ kind: "rename", title: title.trim() });
              }}
              primary
              testID="mobile-thread-rename-save"
            />
          </View>
        ) : null}
        {renaming || first === undefined ? null : (
          <ListSection title={first.kind === "action" ? undefined : first.label}>
            {offered(first, true)}
          </ListSection>
        )}
        {renaming || props.snoozeOnly || props.onMoveToFolder === undefined ? null : (
          <ListSection>
            <ListRow
              icon="folder-outline"
              label={MOBILE_COPY.moveToFolder}
              last
              onPress={() => {
                setVisible(false);
                props.onMoveToFolder?.();
              }}
              testID="mobile-thread-action-move-to-folder"
            />
          </ListSection>
        )}
        {renaming || (rest.length === 0 && props.onPromoteScratch === undefined) ? null : (
          <ListSection>
            {rest.map((offer, index) => (
              <Fragment key={index}>
                {offered(offer, index === rest.length - 1 && props.onPromoteScratch === undefined)}
              </Fragment>
            ))}
            {props.onPromoteScratch === undefined ? null : (
              <ListRow
                icon="folder-outline"
                label={MOBILE_COPY.promoteScratchAction}
                last
                onPress={() => {
                  setVisible(false);
                  props.onPromoteScratch?.();
                }}
                testID="mobile-thread-action-promote-scratch"
              />
            )}
          </ListSection>
        )}
      </View>
    </BottomSheet>
  );
}
