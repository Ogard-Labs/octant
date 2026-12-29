import { useContext, useState } from "react";
import { Alert, StyleSheet } from "react-native";
import { MenuView } from "@expo/ui/community/menu";
import type { AndroidMenuItem } from "../ui/androidMenu";
import { useAndroidMenu } from "../ui/useAndroidMenu";
import { useTheme } from "../../design-system";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { MOBILE_COPY } from "../copy";
import { OPEN_BESIDE_ACTION, OpenBesideContext, openBesideFor } from "./openBeside";
import { ThreadRowActionsSheet } from "./ThreadRowActionsSheet";
import { rowDetailsLabel } from "./rowDetailsLabel";
import type { ThreadRowMenuProps } from "./ThreadRowMenu";
import {
  threadRowActions,
  type ThreadRowAction,
  type ThreadRowActionOffer,
} from "./threadRowActions";
import { useRowWatchOnly, useThreadRowAction } from "./useThreadRowAction";
import { tShared } from "../language/translate";

const PROMOTE_SCRATCH_ACTION = "promote-scratch";
const MOVE_TO_FOLDER_ACTION = "move-to-folder";
const DETAILS_ACTION = "details";

function item(action: ThreadRowAction): AndroidMenuItem {
  return {
    id: action.id,
    icon: action.icon,
    label: action.value === undefined ? action.label : `${action.label} · ${action.value}`,
  };
}

/** A choice opens a menu of its own; a refused action still says its name, and why once tapped. */
function offered(offer: ThreadRowActionOffer): AndroidMenuItem {
  if (offer.kind === "action") return item(offer.action);
  return offer.kind === "choice"
    ? { id: offer.id, label: offer.label, icon: offer.icon, items: offer.actions.map(item) }
    : { id: offer.id, label: offer.label, icon: offer.icon };
}

/** A thread row with its actions in a Material 3 dropdown menu on long press. */
export function ThreadRowMenu(props: ThreadRowMenuProps) {
  const { scheme } = useTheme();
  const [open, setOpen] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [customSnooze, setCustomSnooze] = useState(false);
  const watchOnly = useRowWatchOnly(props.row);
  const openBeside = openBesideFor(useContext(OpenBesideContext), props.row);
  const offers = threadRowActions(props.row, new Date(), { watchOnly });
  // More stands after everything else a person can do with the thread.
  const direct = offers.filter((offer) => offer.kind !== "choice" || offer.id !== "more");
  const { busy, run } = useThreadRowAction({
    row: props.row,
    transport: props.transport,
    onDone: props.onChanged,
    onFailed: (message) =>
      Alert.alert(formatScreenshotSafeLabel(props.row.title), tShared(message)),
    onAskTitle: () => {
      setRenaming(true);
      setOpen(true);
    },
    onAskWakeTime: () => {
      setCustomSnooze(true);
      setOpen(true);
    },
  });

  const actions = useAndroidMenu([
    ...(props.onSelect === undefined
      ? []
      : [
          {
            id: "select",
            label: MOBILE_COPY.selectThreads,
            icon: "checkbox-outline",
          } satisfies AndroidMenuItem,
        ]),
    ...(openBeside === undefined
      ? []
      : [
          {
            id: OPEN_BESIDE_ACTION,
            label: MOBILE_COPY.openBeside,
            icon: "albums-outline",
          } satisfies AndroidMenuItem,
        ]),
    ...(props.details === undefined
      ? []
      : [
          {
            id: DETAILS_ACTION,
            label: rowDetailsLabel(props.details.shown),
            icon: "information-circle-outline",
          } satisfies AndroidMenuItem,
        ]),
    ...direct.map(offered),
    ...(props.onMoveToFolder === undefined
      ? []
      : [
          {
            id: MOVE_TO_FOLDER_ACTION,
            label: MOBILE_COPY.moveToFolder,
            icon: "folder-outline",
          } satisfies AndroidMenuItem,
        ]),
    ...offers.slice(direct.length).map(offered),
    ...(props.onPromoteScratch === undefined
      ? []
      : [
          {
            id: PROMOTE_SCRATCH_ACTION,
            label: MOBILE_COPY.promoteScratchAction,
            icon: "folder-open-outline",
          } satisfies AndroidMenuItem,
        ]),
  ]);

  return (
    <>
      <MenuView
        actions={actions}
        colorScheme={scheme}
        onPressAction={({ nativeEvent }) => {
          if (nativeEvent.event === "select") {
            props.onSelect?.();
            return;
          }
          if (nativeEvent.event === OPEN_BESIDE_ACTION) {
            openBeside?.();
            return;
          }
          if (nativeEvent.event === DETAILS_ACTION) {
            props.details?.toggle();
            return;
          }
          if (nativeEvent.event === MOVE_TO_FOLDER_ACTION) {
            props.onMoveToFolder?.();
            return;
          }
          if (nativeEvent.event === PROMOTE_SCRATCH_ACTION) {
            props.onPromoteScratch?.();
            return;
          }
          const refused = offers.find(
            (offer) => offer.kind === "refused" && offer.id === nativeEvent.event,
          );
          if (refused?.kind === "refused") {
            Alert.alert(refused.label, tShared(refused.reason));
            return;
          }
          const action = threadRowActions(props.row, new Date(), { watchOnly })
            .flatMap((offer) =>
              offer.kind === "refused"
                ? []
                : offer.kind === "choice"
                  ? offer.actions
                  : [offer.action],
            )
            .find((entry) => entry.id === nativeEvent.event);
          if (action !== undefined && !busy) run(action.run);
        }}
        shouldOpenOnLongPress
        style={styles.row}
      >
        {props.children({ onOffer: () => setOpen(true) })}
      </MenuView>
      {open ? (
        <ThreadRowActionsSheet
          customSnooze={customSnooze}
          onChanged={props.onChanged}
          onSelect={props.onSelect}
          details={props.details}
          onClose={() => {
            setOpen(false);
            setRenaming(false);
            setCustomSnooze(false);
          }}
          onMoveToFolder={props.onMoveToFolder}
          onPromoteScratch={props.onPromoteScratch}
          renaming={renaming}
          row={props.row}
          transport={props.transport}
        />
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({ row: { alignSelf: "stretch" } });
