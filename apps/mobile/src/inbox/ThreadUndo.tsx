import { Alert } from "react-native";
import {
  restoreArchivedMobileThread,
  setMobileThreadRest,
  type MobileInboxRow,
  type MobileThreadRestResult,
} from "@octant/client-runtime";
import { useMobileThreads, type UndoableChange } from "./MobileThreadsContext";
import { reopenSettledThreads } from "./threadRowActions";
import { UndoNotice } from "./UndoNotice";

const sameThread = (left: MobileInboxRow, right: MobileInboxRow): boolean =>
  String(left.hostId) === String(right.hostId) &&
  left.mode === right.mode &&
  String(left.threadId) === String(right.threadId);

const UNREACHABLE: MobileThreadRestResult = {
  status: "refused",
  message: "The host could not be reached. Nothing changed.",
};

/** The way back from threads just settled or archived, over whichever list did it. */
export function ThreadUndo() {
  const { rows, undoable } = useMobileThreads();
  if (undoable === undefined) return null;
  // A settled thread is re-opened with the version its computer now holds, so
  // the notice waits until the list has read the settle.
  const held =
    undoable.verb === "settled"
      ? undoable.rows.flatMap((row) =>
          rows.filter((entry) => sameThread(entry, row) && entry.completedAt !== undefined),
        )
      : undoable.rows;
  return held.length === 0 ? null : <Undo change={undoable} held={held} />;
}

function Undo(props: {
  readonly change: UndoableChange;
  readonly held: ReadonlyArray<MobileInboxRow>;
}) {
  const { clearUndo, refresh, transportFor } = useMobileThreads();
  const { change, held } = props;
  const undo = async () => {
    clearUndo();
    const refused = await reopenSettledThreads(held, async (row) => {
      const transport = transportFor(row.hostId);
      if (transport === undefined) return UNREACHABLE;
      return change.verb === "archived"
        ? restoreArchivedMobileThread({ transport, row })
        : // The Undo of a Settle leaves the row's place and age as they were.
          setMobileThreadRest({ transport, row, action: { kind: "reopen", undoesSettle: true } });
    });
    const [first] = refused;
    if (first !== undefined) Alert.alert(change.text, first);
    void refresh();
  };
  return <UndoNotice onGone={clearUndo} onUndo={() => void undo()} text={change.text} />;
}
