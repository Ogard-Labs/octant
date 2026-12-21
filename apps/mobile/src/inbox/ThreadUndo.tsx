import { useContext } from "react";
import { useIsFocused } from "@react-navigation/native";
import { OnWorkbenchStage } from "../navigation/stageBar";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { useMobileThreads } from "./MobileThreadsContext";
import { selectionNotice, undoThreadChanges, type UndoableChange } from "./threadChanges";
import { UndoNotice } from "./UndoNotice";
import { useSendThreadChange } from "./useThreadChanges";

/** Both the sidebar and the stage can be focused. The workbench owns their shared notice. */
export function ThreadUndo() {
  const focused = useIsFocused();
  const onWorkbench = useContext(OnWorkbenchStage);
  return focused && !onWorkbench ? <ThreadChangeResult /> : null;
}

/** The result and, for reversible changes, one way back. */
export function ThreadChangeResult() {
  const { threadNotice, clearThreadNotice, showThreadNotice, refresh, hostLabel } =
    useMobileThreads();
  const send = useSendThreadChange();
  if (threadNotice === undefined) return null;
  const undo = async (change: UndoableChange) => {
    clearThreadNotice();
    const outcome = await undoThreadChanges(change, send);
    if (outcome.refused.length > 0) showThreadNotice(selectionNotice("undo", outcome));
    void refresh();
  };
  const change = threadNotice.undo;
  return (
    <UndoNotice
      notice={threadNotice}
      onGone={clearThreadNotice}
      onUndo={change === undefined ? undefined : () => void undo(change)}
      reasons={threadNotice.refused
        ?.map(({ row, message }) =>
          [
            formatScreenshotSafeLabel(hostLabel(row.hostId)),
            formatScreenshotSafeLabel(row.title),
            message,
          ].join(" · "),
        )
        .join("\n")}
    />
  );
}
