import { PLATFORM_NAMES } from "@octant/client-runtime/connect-words";
import type { ConnectHostStatus } from "@octant/contracts/octant-connect";
import { useRef, useState } from "react";
import { SettingRow, SettingsEmptyRow, SettingsState } from "../settings/primitives";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantDialogPresence } from "../ui/base/OctantDialogPresence";
import type { ConnectHost } from "./useConnectHost";

/** Whether anything about being accepted is left to do or to know here. */
export const connectStandingNeedsPerson = ({ asking, standing }: ConnectHostStatus): boolean =>
  asking.length > 0 || (standing.kind !== "in" && standing.kind !== "unknown");

/**
 * Accepting, once: who asks this computer to be let in, and what this computer
 * itself still waits for. Rows of one group, for Settings and first run alike.
 */
export function ConnectStandingRows(props: {
  readonly connect: ConnectHost;
  readonly status: ConnectHostStatus;
  readonly focusedSetting?: string | undefined;
}) {
  const { connect } = props;
  const { asking, standing } = props.status;
  const [problem, setProblem] = useState<string>();
  const [startingOver, setStartingOver] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const run = (command: Parameters<ConnectHost["run"]>[0]) => async () =>
    setProblem((await connect.run(command)).refused);
  const focused = props.focusedSetting === "connect-accept";
  return (
    <>
      {asking.map(({ code, joinId, name, platform }) => (
        <SettingRow
          description="Accept it only if its own screen shows this code."
          focused={focused}
          key={joinId}
          label={`Accept ${name}?`}
          more={`It says it is ${PLATFORM_NAMES[platform]}. Accepted, it can use all your computers, the ones you add later too. Not mine signs it out.`}
          scope="host"
          settingId={`connect-accept-${joinId}`}
        >
          <div className="row">
            <Code>{code}</Code>
            <OctantButton
              disabled={connect.busy}
              onClick={() => void run({ kind: "accept", joinId, code })()}
              size="sm"
              type="button"
            >
              Accept
            </OctantButton>
            <OctantButton
              disabled={connect.busy}
              onClick={() => void run({ kind: "decline", joinId })()}
              size="sm"
              type="button"
              variant="secondary"
            >
              Not mine
            </OctantButton>
          </div>
        </SettingRow>
      ))}
      {standing.kind !== "waiting" ? null : (
        <SettingRow
          description={
            standing.code === undefined
              ? "Open Octant on a computer you already use, and accept this one there."
              : "Accept it on a computer you already use, which must show the same code."
          }
          focused={focused}
          label="Waiting to be accepted"
          more="You do this once. Then all your computers connect by themselves. If none of the computers you had is left, start over: every computer and device must then be accepted again."
          scope="host"
          settingId="connect-accept"
        >
          <div className="row">
            {standing.code === undefined ? null : <Code>{standing.code}</Code>}
            <OctantButton
              aria-haspopup="dialog"
              disabled={connect.busy}
              onClick={(event) => {
                opener.current = event.currentTarget;
                setStartingOver(true);
              }}
              size="sm"
              type="button"
              variant="ghost"
            >
              Start over…
            </OctantButton>
          </div>
        </SettingRow>
      )}
      {standing.kind !== "confirm" ? null : (
        <SettingRow
          description="One of your computers accepted this one, and must have shown this code."
          focused={focused}
          label="Same code on the other computer?"
          scope="host"
          settingId="connect-accept"
        >
          <div className="row">
            <Code>{standing.code}</Code>
            <OctantButton
              disabled={connect.busy}
              onClick={() => void run({ kind: "confirm", code: standing.code, matches: true })()}
              size="sm"
              type="button"
            >
              Same code
            </OctantButton>
            <OctantButton
              disabled={connect.busy}
              onClick={() => void run({ kind: "confirm", code: standing.code, matches: false })()}
              size="sm"
              type="button"
              variant="secondary"
            >
              Not the same
            </OctantButton>
          </div>
        </SettingRow>
      )}
      {standing.kind !== "service-older" ? null : (
        <SettingsEmptyRow>
          This Octant Connect is older than this app, so it cannot connect your computers for you.
          Update it where it runs.
        </SettingsEmptyRow>
      )}
      {problem === undefined ? null : <SettingsState kind="error">{problem}</SettingsState>}
      <OctantDialogPresence>
        {!startingOver ? null : (
          <OctantConfirmDialog
            confirmLabel="Start over"
            destructive
            onCancel={() => setStartingOver(false)}
            onConfirm={() => {
              setStartingOver(false);
              void run({ kind: "start-over" })();
            }}
            restoreFocus={opener}
            title="Start over with this computer?"
          >
            Do this only if none of the computers you had is left. Your computers stop letting each
            other and your devices in through Octant Connect, until you accept each one again.
          </OctantConfirmDialog>
        )}
      </OctantDialogPresence>
    </>
  );
}

function Code(props: { readonly children: string }) {
  return (
    <code aria-label="Code" className="oct-meta--mono remote-pairing-code">
      {props.children}
    </code>
  );
}
