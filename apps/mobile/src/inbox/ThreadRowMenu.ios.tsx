import { useContext, useState } from "react";
import { Alert, StyleSheet } from "react-native";
import { MenuView, type MenuAction } from "@expo/ui/community/menu";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { systemSymbol } from "../ui/symbols";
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

function item(action: ThreadRowAction): MenuAction {
  const symbol = systemSymbol(action.icon);
  return {
    id: action.id,
    title: action.value === undefined ? action.label : `${action.label} · ${action.value}`,
    ...(symbol === undefined ? {} : { image: symbol }),
  };
}

/** A choice opens a menu of its own; a refused action still says its name, and why once tapped. */
function offered(offer: ThreadRowActionOffer): MenuAction {
  if (offer.kind === "action") return item(offer.action);
  const symbol = systemSymbol(offer.icon);
  const image = symbol === undefined ? {} : { image: symbol };
  return offer.kind === "choice"
    ? { id: offer.label, title: offer.label, ...image, subactions: offer.actions.map(item) }
    : { id: offer.id, title: offer.label, ...image };
}

/** A thread row with its actions in the system's menu, the row lifted over it. */
export function ThreadRowMenu(props: ThreadRowMenuProps) {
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
  return (
    <>
      <MenuView
        actions={[
          ...(props.onSelect === undefined
            ? []
            : [
                {
                  id: "select",
                  title: MOBILE_COPY.selectThreads,
                  image: "checkmark.circle",
                } satisfies MenuAction,
              ]),
          ...(openBeside === undefined
            ? []
            : [
                {
                  id: OPEN_BESIDE_ACTION,
                  title: MOBILE_COPY.openBeside,
                  image: "rectangle.split.2x1",
                } satisfies MenuAction,
              ]),
          ...(props.details === undefined
            ? []
            : [
                {
                  id: DETAILS_ACTION,
                  title: rowDetailsLabel(props.details.shown),
                  image: "info.circle",
                } satisfies MenuAction,
              ]),
          ...direct.map(offered),
          ...(props.onMoveToFolder === undefined
            ? []
            : [
                {
                  id: MOVE_TO_FOLDER_ACTION,
                  title: MOBILE_COPY.moveToFolder,
                  image: "folder",
                } satisfies MenuAction,
              ]),
          ...offers.slice(direct.length).map(offered),
          ...(props.onPromoteScratch === undefined
            ? []
            : [
                {
                  id: PROMOTE_SCRATCH_ACTION,
                  title: MOBILE_COPY.promoteScratchAction,
                  image: "folder",
                } satisfies MenuAction,
              ]),
        ]}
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
          // A menu has no room for a reason, so pressing the action says it.
          if (refused?.kind === "refused") {
            Alert.alert(refused.label, tShared(refused.reason));
            return;
          }
          // A row can stand for hours before its menu opens, so a snooze is
          // counted from the press and not from when the row was drawn.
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
