import { useSyncExternalStore } from "react";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import {
  busyTerminalPromptSnapshot,
  subscribeBusyTerminalPrompt,
  type BusyTerminalAction,
} from "./busyTerminalPrompt";

const ACTION_LABELS: Readonly<Record<BusyTerminalAction, string>> = {
  stop: "Stop terminal",
  close: "Close terminal",
  restart: "Restart terminal",
};

/** The question before a busy terminal is stopped, closed or restarted. */
export function BusyTerminalDialog(props: {
  readonly program: string;
  readonly action: BusyTerminalAction;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}) {
  return (
    <OctantConfirmDialog
      confirmLabel={ACTION_LABELS[props.action]}
      destructive
      onCancel={props.onCancel}
      onConfirm={props.onConfirm}
      title={`${ACTION_LABELS[props.action]} while ${props.program} runs?`}
    >
      {props.action === "restart"
        ? `Restarting the terminal stops ${props.program} and anything else running in it.`
        : `This stops ${props.program} and anything else running in the terminal.`}{" "}
      You can turn this question off under Settings › Editor & terminal.
    </OctantConfirmDialog>
  );
}

/**
 * The question a tab strip's close is waiting on, mounted at the application
 * root so it stands whichever strip asked.
 */
export function BusyTerminalClosePrompt() {
  const prompt = useSyncExternalStore(
    subscribeBusyTerminalPrompt,
    busyTerminalPromptSnapshot,
    busyTerminalPromptSnapshot,
  );
  return (
    <OctantDialogPresence>
      {prompt === undefined ? null : (
        <BusyTerminalDialog
          action={prompt.action}
          onCancel={() => prompt.answer(false)}
          onConfirm={() => prompt.answer(true)}
          program={prompt.program}
        />
      )}
    </OctantDialogPresence>
  );
}
